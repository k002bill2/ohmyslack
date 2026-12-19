import type { FastifyInstance, FastifyReply, FastifyRequest, onRequestAsyncHookHandler, preHandlerAsyncHookHandler } from 'fastify';
import { BOT_ROUTE_PREFIX, markBotGuard } from '../../http/access.js';
import { HttpError } from '../../http/errors.js';
import { z } from 'zod';
import { STATUS_BOARD_BODY_MAX_BYTES, STATUS_BOARD_ERROR_CODES, statusBoardDismissRequestSchema, statusBoardPutRequestSchema, type StatusBoardPutRequest } from '../../shared.js';
import { requireAuth } from '../auth/guards.js';
import type { StatusBoardService } from './service.js';

const dismissParams = z.object({ bot_user_id: z.uuid() });

/**
 * 사람 메인 리스너 상태판 라우트(access account). `GET /api/status-boards`와 소유자 항목 확인
 * `POST /api/status-boards/:bot_user_id/dismiss`(ADR-008 개정 — 사람 쓰기 라우트는 이 1개뿐, 상태판 내용 PUT/DELETE는 봇 리스너만).
 * dismiss 판정 순서: 413(본문 1 KiB 초과 — 본문 수신 단계라 가드보다 먼저) → 401(세션)·403(CSRF, 계정 가드) → 400 `invalid_request`(경로 uuid·본문 스키마) → 404 `not_found`(존재 숨김) → 204.
 */
export function registerStatusBoardRoutes(app: FastifyInstance, deps: { readonly statusBoards: StatusBoardService; readonly account: preHandlerAsyncHookHandler }): void {
  app.get('/api/status-boards', { config: { access: 'account' }, preHandler: deps.account }, (request) => deps.statusBoards.listFor(requireAuth(request).user.id));
  app.post('/api/status-boards/:bot_user_id/dismiss', { config: { access: 'account' }, bodyLimit: 1024, preHandler: deps.account }, async (request, reply: FastifyReply) => {
    const params = dismissParams.safeParse(request.params);
    const body = statusBoardDismissRequestSchema.safeParse(request.body);
    if (!params.success || !body.success) throw new HttpError(400, 'invalid_request');
    await deps.statusBoards.dismiss(requireAuth(request).user.id, params.data.bot_user_id.toLowerCase(), body.data.item_id);
    return reply.code(204).send();
  });
}

export type StatusBoardRateDecision = { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number };

export interface BotStatusBoardRouteDeps {
  readonly statusBoards: StatusBoardService;
  /** 봇 Bearer 토큰 가드(bots 모듈 botTokenGuard). 본문을 받기 전(onRequest)에 실행한다. */
  readonly token: preHandlerAsyncHookHandler;
  /** 토큰 가드가 채운 봇 id. 없으면 401을 던진다. */
  readonly botUserIdOf: (request: FastifyRequest) => string;
  /** 봇별 PUT 버킷(검사와 기록이 같은 동기 구간). */
  readonly take: (botUserId: string) => StatusBoardRateDecision;
}

/** 선언 길이(없거나 형식 오류면 직렬화 길이). 로그용 크기만 — 내용은 기록하지 않는다. */
function byteSizeOf(request: FastifyRequest): number {
  const n = Number(request.headers['content-length']);
  return Number.isSafeInteger(n) && n >= 0 ? n : Buffer.byteLength(JSON.stringify(request.body ?? null));
}

/**
 * 봇 리스너 상태판 라우트(TRD §3, FR-BOT-12). 판정 순서 401 → 413 → 400(스키마) → 429 → 400(link):
 * 토큰은 onRequest(본문 수신 전, 미인증 대형 본문도 401), 본문 상한은 라우트 bodyLimit(413), 스키마·버킷은 preHandler,
 * link는 서비스. 스키마 위반은 버킷을 소비하지 않는다. 봇 리스너에는 GET 목록을 등록하지 않는다.
 */
export function registerBotStatusBoardRoutes(app: FastifyInstance, deps: BotStatusBoardRouteDeps): void {
  const url = `${BOT_ROUTE_PREFIX}status-board`;
  const config = { access: 'bot' as const };
  const bodies = new WeakMap<FastifyRequest, StatusBoardPutRequest>();
  const authenticate: onRequestAsyncHookHandler = async (request, reply) => {
    await deps.token.call(request.server, request, reply);
  };
  // onRequest 토큰 가드가 채운 봇 컨텍스트 확인(B9 레지스트리 표식 — 봇 토큰 가드만 request.bot을 채운다).
  const authenticated = markBotGuard(async (request: FastifyRequest): Promise<void> => {
    deps.botUserIdOf(request);
  });
  const validate: preHandlerAsyncHookHandler = async (request) => {
    const parsed = statusBoardPutRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, 'invalid_request');
    bodies.set(request, parsed.data);
  };
  const limit: preHandlerAsyncHookHandler = async (request, reply) => {
    const decision = deps.take(deps.botUserIdOf(request));
    if (!decision.ok) {
      reply.header('retry-after', String(decision.retryAfterSeconds));
      throw new HttpError(429, STATUS_BOARD_ERROR_CODES.rateLimited);
    }
  };
  app.put(url, { config, bodyLimit: STATUS_BOARD_BODY_MAX_BYTES, onRequest: authenticate, preHandler: [authenticated, validate, limit] }, (request) => {
    const body = bodies.get(request);
    if (body === undefined) throw new HttpError(400, 'invalid_request');
    return deps.statusBoards.put(deps.botUserIdOf(request), body, byteSizeOf(request));
  });
  app.delete(url, { config, onRequest: authenticate, preHandler: authenticated }, async (request, reply: FastifyReply) => {
    await deps.statusBoards.remove(deps.botUserIdOf(request));
    return reply.code(204).send();
  });
}
