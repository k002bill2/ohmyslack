import type { FastifyInstance, FastifyReply, FastifyRequest, onRequestAsyncHookHandler, preHandlerAsyncHookHandler } from 'fastify';
import { BOT_ROUTE_PREFIX, markBotGuard } from '../../http/access.js';
import { HttpError } from '../../http/errors.js';
import { z } from 'zod';
import {
  STATUS_BOARD_BODY_MAX_BYTES,
  STATUS_BOARD_ERROR_CODES,
  statusBoardDismissRequestSchema,
  statusBoardFocusRequestSchema,
  statusBoardFocusResultRequestSchema,
  statusBoardPutRequestSchema,
  type StatusBoardFocusResponse,
  type StatusBoardPutRequest,
} from '../../shared.js';
import { requireAuth } from '../auth/guards.js';
import type { StatusBoardService } from './service.js';
import type { StatusBoardBotToken } from './store.js';

const boardParams = z.object({ bot_user_id: z.uuid() });
/** 항목 id·결과 코드만 오가는 작은 본문의 상한(dismiss·focus). */
const SMALL_BODY_MAX_BYTES = 1024;

function tooMany(reply: FastifyReply, retryAfterSeconds: number): HttpError {
  reply.header('retry-after', String(retryAfterSeconds));
  return new HttpError(429, STATUS_BOARD_ERROR_CODES.rateLimited);
}

/** 응답을 다 쓰기 전에 연결이 닫히면 끊기는 신호. 요청 본문을 다 읽은 것(request 'close')은 끊김이 아니다. */
function disconnectSignal(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  // 인증 중에 이미 끊겼으면 'close'가 지나갔으므로 곧바로 알린다.
  if (reply.raw.destroyed) controller.abort();
  reply.raw.once('close', () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  return controller.signal;
}

/**
 * 사람 메인 리스너 상태판 라우트(access account). `GET /api/status-boards`와 소유자 항목 확인
 * `POST /api/status-boards/:bot_user_id/dismiss`(ADR-008 §7), 작업 탭 열기 요청
 * `POST /api/status-boards/:bot_user_id/focus`(§8) — 사람 쓰기 라우트는 이 2개뿐, 상태판 내용 PUT/DELETE는 봇 리스너만.
 * dismiss 판정 순서: 400(Host)·403(Origin) — 메인 앱 전역 onRequest라 본문 수신 전 → 413(본문 1 KiB 초과 — 본문 수신 단계라 가드보다 먼저) → 401(세션)·403(CSRF, 계정 가드) → 400 `invalid_request`(경로 uuid·본문 스키마) → 404 `not_found`(존재 숨김) → 204.
 * focus도 같은 순서이고 404 뒤에 429(봇당 대기·요청당 대기자 상한) → 200 `{outcome}`(결과가 올 때까지 최대 12초 기다린다).
 */
export function registerStatusBoardRoutes(app: FastifyInstance, deps: { readonly statusBoards: StatusBoardService; readonly account: preHandlerAsyncHookHandler }): void {
  app.get('/api/status-boards', { config: { access: 'account' }, preHandler: deps.account }, (request) => deps.statusBoards.listFor(requireAuth(request).user.id));
  app.post('/api/status-boards/:bot_user_id/dismiss', { config: { access: 'account' }, bodyLimit: SMALL_BODY_MAX_BYTES, preHandler: deps.account }, async (request, reply: FastifyReply) => {
    const params = boardParams.safeParse(request.params);
    const body = statusBoardDismissRequestSchema.safeParse(request.body);
    if (!params.success || !body.success) throw new HttpError(400, 'invalid_request');
    await deps.statusBoards.dismiss(requireAuth(request).user.id, params.data.bot_user_id.toLowerCase(), body.data.item_id);
    return reply.code(204).send();
  });
  let closing = false;
  app.post(
    '/api/status-boards/:bot_user_id/focus',
    { config: { access: 'account' }, bodyLimit: SMALL_BODY_MAX_BYTES, preHandler: deps.account },
    async (request, reply: FastifyReply): Promise<StatusBoardFocusResponse> => {
      const disconnected = disconnectSignal(reply);
      const params = boardParams.safeParse(request.params);
      const body = statusBoardFocusRequestSchema.safeParse(request.body);
      if (!params.success || !body.success) throw new HttpError(400, 'invalid_request');
      const result = await deps.statusBoards.focus(requireAuth(request).user.id, params.data.bot_user_id.toLowerCase(), body.data.item_id, disconnected);
      if (result.kind === 'busy') throw tooMany(reply, result.retryAfterSeconds);
      // 종료 중에 나가는 응답의 keep-alive 연결은 유휴로 남아 server.close()를 붙잡는다 — 이 응답 뒤에 닫는다.
      if (closing) reply.header('connection', 'close');
      return { outcome: result.outcome };
    },
  );
  // preClose는 server.close()(진행 중 요청을 기다린다)보다 먼저 돈다. onClose는 그 뒤라 대기 중인 POST가 종료를 12초까지 막는다.
  app.addHook('preClose', async () => {
    closing = true;
    deps.statusBoards.closeFocus();
  });
}

export type StatusBoardRateDecision = { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number };

export interface BotStatusBoardRouteDeps {
  readonly statusBoards: StatusBoardService;
  /** 봇 Bearer 토큰 가드(bots 모듈 botTokenGuard). 본문을 받기 전(onRequest)에 실행한다. */
  readonly token: preHandlerAsyncHookHandler;
  /** 토큰 가드가 채운 봇 id. 없으면 401을 던진다. */
  readonly botUserIdOf: (request: FastifyRequest) => string;
  /** 토큰 가드가 확인한 봇과 토큰 id. 없으면 401을 던진다. focus가 본문 수신 뒤 토큰 폐기를 다시 확인할 때 쓴다. */
  readonly botTokenOf: (request: FastifyRequest) => StatusBoardBotToken;
  /** 봇별 PUT 버킷(검사와 기록이 같은 동기 구간). */
  readonly take: (botUserId: string) => StatusBoardRateDecision;
  /** 봇별 focus claim 버킷(PUT과 따로 센다). */
  readonly takeFocusClaim: (botUserId: string) => StatusBoardRateDecision;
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
 * focus claim은 본문과 Content-Type 없이 받는다: 401 → 429 → 401(봇·토큰 재확인) → 200. 본문이나 Content-Type을 보내면 429보다 먼저
 * 413(1 KiB 초과)·400(빈 본문에 application/json 등)·415(그 밖의 형식)가 난다. result는 401 → 413·415·400 → 404(claim된 자기 id 아님, DB 전)
 * → 401(재확인) → 404(그 사이 끝남) → 204(ADR-008 §8).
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
  const limitBy = (take: BotStatusBoardRouteDeps['take']): preHandlerAsyncHookHandler => async (request, reply) => {
    const decision = take(deps.botUserIdOf(request));
    if (!decision.ok) throw tooMany(reply, decision.retryAfterSeconds);
  };
  app.put(url, { config, bodyLimit: STATUS_BOARD_BODY_MAX_BYTES, onRequest: authenticate, preHandler: [authenticated, validate, limitBy(deps.take)] }, (request) => {
    const body = bodies.get(request);
    if (body === undefined) throw new HttpError(400, 'invalid_request');
    return deps.statusBoards.put(deps.botUserIdOf(request), body, byteSizeOf(request));
  });
  app.delete(url, { config, onRequest: authenticate, preHandler: authenticated }, async (request, reply: FastifyReply) => {
    await deps.statusBoards.remove(deps.botUserIdOf(request));
    return reply.code(204).send();
  });
  app.post(`${url}/focus/claim`, { config, bodyLimit: SMALL_BODY_MAX_BYTES, onRequest: authenticate, preHandler: [authenticated, limitBy(deps.takeFocusClaim)] }, (request) =>
    deps.statusBoards.claimFocus(deps.botTokenOf(request)),
  );
  app.post(`${url}/focus/result`, { config, bodyLimit: SMALL_BODY_MAX_BYTES, onRequest: authenticate, preHandler: authenticated }, async (request, reply: FastifyReply) => {
    const body = statusBoardFocusResultRequestSchema.safeParse(request.body);
    if (!body.success) throw new HttpError(400, 'invalid_request');
    await deps.statusBoards.reportFocus(deps.botTokenOf(request), body.data);
    return reply.code(204).send();
  });
}
