import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { markAccountGuard } from '../../http/access.js';
import { HttpError, toHttpError } from '../../http/errors.js';
import { STT_MAX_BYTES, STT_MAX_SECONDS, type SttStatusResponse, type SttTranscriptResponse } from '../../shared.js';
import { accountGuard, requireAuth } from '../auth/guards.js';
import type { AuthService } from '../auth/service.js';
import type { OpsLogger } from '../ops/logger.js';
import { probeAvailable, probeVad, STT_ACCOUNT_CONCURRENCY, type SttConfig } from './config.js';
import { createSttGate } from './gate.js';
import { createSttRateLimiter } from './rate-limit.js';
import { SttRunError, transcribe } from './runner.js';
import { judgeMedia } from './sniff.js';

/** 음성 입력 라우트(정본: TRD §3 stt 행·§6-3, PRD FR-MSG-13). 메인 리스너 사람 세션 전용(봇 리스너 미등록). */
export interface SttRouteDeps {
  readonly auth: AuthService;
  readonly config: SttConfig;
  readonly clock: () => number;
  readonly logger: OpsLogger;
}

/** 요청별 신호: deadline = 전체 기한, disconnected = 응답 전 연결 종료, any = 둘 중 먼저(대기열·자식 중단용). */
interface RequestSignals {
  readonly deadline: AbortSignal;
  readonly disconnected: AbortSignal;
  readonly any: AbortSignal;
}

/** 이 범위의 프레임워크 오류를 stt 코드로 바꿔 부모(전역) 오류 처리기로 넘긴다(응답 형식·거부 계측은 전역 그대로). */
function sttError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  const http = toHttpError(error);
  if (http.statusCode === 413) return new HttpError(413, 'stt_too_large');
  if (http.statusCode === 415) return new HttpError(415, 'stt_unsupported_media');
  return http;
}

/** deadline이 지났으면(대기열에서 기한 경과 포함) 504, 그 밖의 실패는 500. */
function runError(error: unknown, deadline: AbortSignal): HttpError {
  if (error instanceof SttRunError) return error.kind === 'timeout' ? new HttpError(504, 'stt_timeout') : new HttpError(500, 'stt_failed');
  if (deadline.aborted) return new HttpError(504, 'stt_timeout');
  return new HttpError(500, 'stt_failed');
}

/**
 * 검사 순서: Host·Origin(전역 onRequest) → 세션·CSRF(onRequest, 본문 수신 전) → 가용성 503 → 계정별 동시 1 429(본문 수신 전) → 본문 크기 413(파서)
 * → 빈 본문 400·형식 415 → 계정 속도 429 → 대기열 503 busy. 로그는 바이트 수·처리 ms·결과 코드만(전사 텍스트·오디오·stderr 없음).
 */
export function registerSttRoutes(app: FastifyInstance, deps: SttRouteDeps): void {
  const available = probeAvailable(deps.config);
  // VAD 사용 여부도 시작 시 1회 판정해 내부에만 보관한다(응답 계약 불변).
  const vad = probeVad(deps.config);
  const status: SttStatusResponse = Object.freeze({ available, max_seconds: STT_MAX_SECONDS, max_bytes: STT_MAX_BYTES });
  const account = markAccountGuard(accountGuard(deps.auth));
  app.get('/api/stt/status', { config: { access: 'account' }, preHandler: account }, async () => status);

  const limiter = createSttRateLimiter(deps.clock);
  const gate = createSttGate();
  const authenticate = accountGuard(deps.auth);
  // 전체 기한(STT_TIMEOUT_MS)은 요청 도착(onRequest) 시점부터 센다 — 본문 수신·대기열 대기·실행을 모두 포함.
  // 타이머 하나가 기한 신호(대기열·자식 종료용)를 끊고, 그때 아직 본문을 받는 중이면 직접 504를 보내고 연결을 닫는다.
  const deadlines = new WeakMap<FastifyRequest, RequestSignals>();
  const receiving = new WeakSet<FastifyRequest>();
  const startDeadline = (request: FastifyRequest, reply: FastifyReply): RequestSignals => {
    const controller = new AbortController();
    // 응답을 끝내기 전에 연결이 닫히면(클라이언트 종료) 대기열 대기·자식 실행을 멈춘다. 보낼 대상이 없으므로 기록만 한다.
    const disconnect = new AbortController();
    reply.raw.once('close', () => {
      if (!reply.raw.writableFinished) disconnect.abort(new Error('client_closed'));
    });
    receiving.add(request);
    const timer = setTimeout(() => {
      controller.abort(new HttpError(504, 'stt_timeout'));
      if (!receiving.has(request) || reply.sent) return;
      receiving.delete(request);
      // 남은 본문 수신을 멈춘다: 응답을 보낸 뒤 이 연결만 끊는다(다른 연결·라우트 무관).
      reply.raw.once('finish', () => request.raw.destroy());
      void reply.header('connection', 'close').send(new HttpError(504, 'stt_timeout'));
    }, deps.config.timeoutMs);
    reply.raw.once('close', () => clearTimeout(timer));
    return { deadline: controller.signal, disconnected: disconnect.signal, any: AbortSignal.any([controller.signal, disconnect.signal]) };
  };
  const bodyReceived = async (request: FastifyRequest): Promise<void> => {
    receiving.delete(request);
  };
  // 계정별 동시 업로드 자리(attachments concurrentUploadGuard와 같은 방식): 본문 버퍼링 전에 잡고, 응답 소켓 close에서 정확히 1회 돌려준다.
  const active = new Map<string, number>();
  const giveBack = (userId: string): void => {
    const left = (active.get(userId) ?? 1) - 1;
    if (left <= 0) active.delete(userId);
    else active.set(userId, left);
  };
  const earlyGuard = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    deadlines.set(request, startDeadline(request, reply));
    // 종료 감시는 비동기 인증 전에 건다: 인증 대기 중 연결이 닫히면 자리를 배정하지 않는다.
    let closed = false;
    let heldBy: string | undefined;
    reply.raw.once('close', () => {
      closed = true;
      if (heldBy === undefined) return;
      const userId = heldBy;
      heldBy = undefined;
      giveBack(userId);
    });
    await authenticate.call(app, request, reply);
    if (!available) throw new HttpError(503, 'stt_unavailable');
    const userId = requireAuth(request).user.id;
    if (closed || request.raw.socket?.destroyed === true) throw new HttpError(400, 'invalid_request');
    const used = active.get(userId) ?? 0;
    if (used >= STT_ACCOUNT_CONCURRENCY) {
      reply.header('retry-after', '1');
      throw new HttpError(429, 'stt_rate_limited');
    }
    active.set(userId, used + 1);
    heldBy = userId;
  };
  const record = (bytes: number, started: number, statusCode: number, code: string): void => {
    deps.logger.log({ event: 'stt_result', byte_size: bytes, duration_ms: Math.max(0, deps.clock() - started), status_code: statusCode, error_code: code });
  };

  app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: STT_MAX_BYTES }, (_request, body, done) => done(null, body));
    scope.setErrorHandler((error) => {
      throw sttError(error);
    });
    scope.post(
      '/api/stt',
      { config: { access: 'account' }, bodyLimit: STT_MAX_BYTES, onRequest: [earlyGuard], preValidation: [bodyReceived], preHandler: [account] },
      async (request, reply): Promise<SttTranscriptResponse | undefined> => {
        const userId = requireAuth(request).user.id;
        const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
        const verdict = judgeMedia(request.headers['content-type'], body);
        if (!verdict.ok) throw new HttpError(verdict.status, verdict.code);
        const rate = limiter.take(userId);
        if (!rate.ok) {
          reply.header('retry-after', String(rate.retryAfterSeconds));
          throw new HttpError(429, 'stt_rate_limited');
        }
        const signals = deadlines.get(request);
        const deadline = signals?.deadline ?? AbortSignal.timeout(deps.config.timeoutMs);
        const stop = signals?.any ?? deadline;
        const cleanupFailed = (): void => deps.logger.log({ event: 'stt_cleanup_failed' });
        const job = gate.run(() => transcribe(deps.config, verdict.demuxer, body, vad, stop, cleanupFailed), stop);
        if (job === undefined) throw new HttpError(503, 'stt_busy');
        const started = deps.clock();
        try {
          const text = await job;
          record(body.length, started, 200, 'ok');
          return { text };
        } catch (error) {
          const http = runError(error, deadline);
          // 클라이언트가 먼저 끊었으면 응답할 대상이 없다: 결과만 기록한다(응답 계약 불변).
          // 이때 throw하면 전역 오류 처리기가 http_error 5xx를 한 번 더 남긴다: 응답 경로를 넘겨받고(hijack) 끝낸다.
          if (signals?.disconnected.aborted === true && !deadline.aborted) {
            record(body.length, started, 499, 'client_closed');
            reply.hijack();
            return undefined;
          }
          record(body.length, started, http.statusCode, http.code);
          throw http;
        }
      },
    );
  });
}
