import { Transform } from 'node:stream';
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  onRequestAsyncHookHandler,
  preHandlerAsyncHookHandler,
  preParsingAsyncHookHandler,
  RouteHandlerMethod,
} from 'fastify';
import { z } from 'zod';
import { markAccountGuard, markConversationGuard } from '../../http/access.js';
import { HttpError } from '../../http/errors.js';
import {
  ATTACHMENT_DOC_MAX_BYTES,
  ATTACHMENT_FILENAME_HEADER,
  ATTACHMENT_HUMAN_CONCURRENT_UPLOADS,
  attachmentUploadQuerySchema,
  isAttachmentFileMime,
  isAttachmentTextMime,
  type AttachmentUploadResponse,
  type AttachmentView,
} from '../../shared.js';
import { accountGuard, requireAuth } from '../auth/guards.js';
import type { AuthService } from '../auth/service.js';
import type { ConversationsService } from '../conversations/service.js';
import { conversationRefGuard, conversationRefOf } from '../sync/routes.js';
import type { AttachmentMeta, InTxCheck } from './repo.js';
import { isExpired, type AttachmentsService } from './service.js';
import { attachmentDisposition } from './filename.js';
import { declaredType } from './sniff.js';
import { createHumanUploadLimiter, type HumanUploadLimiter, type UploadDecision } from './upload-limits.js';

/** 첨부 라우트(정본: TRD §3 attachments 행, §6-1, DEV_DESIGN 2-4 `attachment` 행). 사람·봇 라우트가 아래 처리 본문을 공유한다. */
export interface AttachmentRouteDeps {
  readonly auth: AuthService;
  readonly conversations: ConversationsService;
  readonly attachments: AttachmentsService;
  readonly clock: () => number;
}

const idParams = z.object({ id: z.uuid() });

/** 형식이 틀린 ID도 "없는 대상"과 같은 404다(존재 은폐). */
export function attachmentPathId(request: FastifyRequest): string {
  const parsed = idParams.safeParse(request.params);
  if (!parsed.success) throw new HttpError(404, 'not_found');
  return parsed.data.id;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** `attachment` 메타 가드가 해석·판정한 첨부(처리기가 다시 조회하지 않는다). */
    attachmentAccess?: AttachmentMeta;
  }
}

/** 다운로드 응답 CSP(TRD §6-1·§5-1 S6): 전역 S6 CSP를 이 응답에서만 대체한다. */
export const ATTACHMENT_CSP = "sandbox; default-src 'none'";

export function toAttachmentView(meta: AttachmentMeta, now: number): AttachmentView {
  return {
    id: meta.id,
    mime: meta.mime,
    byte_size: meta.byteSize,
    duration_ms: meta.durationMs,
    width: meta.width,
    height: meta.height,
    ...(isAttachmentFileMime(meta.mime) ? { filename: meta.filename, has_macros: meta.hasMacros } : {}),
    expires_at: meta.expiresAt.toISOString(),
    expired: isExpired(meta, now),
  };
}

/** 업로드 처리 본문(사람·봇 공용). 대화 write 접근은 호출자의 assertAccess 가드가 먼저 판정한다. */
export async function uploadAs(
  service: AttachmentsService,
  uploaderId: string,
  request: FastifyRequest,
  reply: FastifyReply,
  now: () => number,
  check?: InTxCheck,
): Promise<AttachmentUploadResponse> {
  const query = attachmentUploadQuerySchema.safeParse(request.query);
  if (!query.success) throw new HttpError(400, 'invalid_request');
  const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
  const rawName = request.headers[ATTACHMENT_FILENAME_HEADER];
  if (Array.isArray(rawName)) throw new HttpError(400, 'invalid_request');
  const meta = await service.upload(uploaderId, query.data.conversation_id, declaredType(request.headers['content-type']), body, rawName, check);
  reply.code(201);
  return { attachment_id: meta.id, attachment: toAttachmentView(meta, now()) };
}

type ByteRange = { readonly start: number; readonly end: number } | 'full' | 'unsatisfiable';

/**
 * 단일 범위만 206으로 처리한다(iOS 오디오 재생, TRD §6-1). 다중 범위·문법 오류는 Range를 무시하고 전체 200
 * (RFC 9110 §14.2: 서버는 Range를 무시할 수 있다). 문법은 맞지만 시작이 크기 이상이면 416.
 */
export function parseRange(header: string | undefined, size: number): ByteRange {
  if (header === undefined) return 'full';
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return 'full';
  const [, rawStart = '', rawEnd = ''] = match;
  if (rawStart === '' && rawEnd === '') return 'full';
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1);
  if (rawEnd !== '' && Number(rawEnd) < start) return 'full';
  if (start >= size) return 'unsatisfiable';
  return { start, end };
}

/** 사람 다운로드의 문서·텍스트 응답 형식(TRD §6-1-1 (6), 실기 r3). */
const ATTACHMENT_OPAQUE_FILE_TYPE = 'application/octet-stream';

/** 다운로드 응답 형식: 문서·텍스트를 불투명 바이트로 보낼지(사람 라우트만) — 봇 라우트는 기본값(원래 mime). */
export interface DownloadOptions {
  readonly opaqueFiles?: boolean;
}

/**
 * 봇 다운로드에서 활성 콘텐츠로 해석될 수 있는 텍스트 계열(file-types-ext ★): 저장 MIME은 그대로 두고 응답만 `text/plain`으로 내린다.
 * attachment + sandbox CSP + nosniff는 그대로(THREAT_MODEL TM-ATT-12).
 */
const INERT_TEXT_MIMES: ReadonlySet<string> = new Set(['text/html', 'application/xml']);

function downloadContentType(mime: string, file: boolean, options: DownloadOptions): string {
  if (!file) return mime;
  // iOS 홈 화면 앱은 범위 안 PDF·텍스트를 창 안에 열어 돌아올 수 없다 — octet-stream이면 다운로드 시트로 받는다(실기 r3).
  if (options.opaqueFiles === true) return ATTACHMENT_OPAQUE_FILE_TYPE;
  if (!isAttachmentTextMime(mime)) return mime;
  return `${INERT_TEXT_MIMES.has(mime) ? 'text/plain' : mime}; charset=utf-8`;
}

/** 다운로드 처리 본문(사람·봇 공용). 첨부는 가드가 해석·판정해 둔 것을 쓴다. */
export async function downloadAs(
  service: AttachmentsService,
  meta: AttachmentMeta,
  request: FastifyRequest,
  reply: FastifyReply,
  options: DownloadOptions = {},
): Promise<Buffer | undefined> {
  const { bytes } = await service.read(meta);
  // 문서·텍스트 계열은 `attachment` + RFC 6266/5987 파일명, 미디어는 기존 `inline`(TRD §6-1-1 (6)).
  const file = isAttachmentFileMime(meta.mime);
  reply
    .header('content-type', downloadContentType(meta.mime, file, options))
    .header('content-disposition', file ? attachmentDisposition(meta.filename ?? 'document') : 'inline')
    .header('accept-ranges', 'bytes')
    .header('cache-control', 'no-store')
    .header('x-content-type-options', 'nosniff');
  const range = parseRange(typeof request.headers.range === 'string' ? request.headers.range : undefined, bytes.length);
  if (range === 'unsatisfiable') {
    reply.code(416).header('content-range', `bytes */${bytes.length}`);
    return undefined;
  }
  if (range === 'full') return bytes;
  reply.code(206).header('content-range', `bytes ${range.start}-${range.end}/${bytes.length}`);
  return bytes.subarray(range.start, range.end + 1);
}

/** 전역 onSend(S6 CSP)보다 **뒤**에 도는 라우트 onSend로 첨부 응답 CSP를 sandbox로 바꾼다. */
export async function attachmentCspOnSend(_request: FastifyRequest, reply: FastifyReply, payload: unknown): Promise<unknown> {
  reply.header('content-security-policy', ATTACHMENT_CSP);
  return payload;
}

/**
 * 업로드 라우트는 별도 캡슐 범위에 등록한다: 이 범위에서만 원시 바이트 파서(모든 Content-Type → Buffer)와 25 MiB body 상한을 쓴다.
 * 전역 64 KiB 상한·JSON 파서는 다른 라우트에 그대로 남는다(TRD §6-1-1 (4) "업로드 라우트 body 상한 26,214,400").
 */
export function registerUploadRoute(
  app: FastifyInstance,
  url: string,
  options: { readonly access: 'account' | 'bot'; readonly preHandler: preHandlerAsyncHookHandler[]; readonly onRequest?: onRequestAsyncHookHandler[]; readonly preParsing?: preParsingAsyncHookHandler[] },
  handler: RouteHandlerMethod,
): void {
  app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: ATTACHMENT_DOC_MAX_BYTES }, (_request, body, done) => done(null, body));
    scope.post(
      url,
      { config: { access: options.access }, bodyLimit: ATTACHMENT_DOC_MAX_BYTES, onRequest: options.onRequest ?? [], preParsing: options.preParsing ?? [], preHandler: options.preHandler },
      handler,
    );
  });
}

/**
 * 사람 계정 동시 업로드 상한(TRD §6-1-1 (2) ★, 초과 429). body를 버퍼에 쌓기 **전**(onRequest)에 세션을 확인하고 자리를 잡는다.
 * 종료 감시는 비동기 인증 **전**에 건다: 인증 대기 중 연결이 닫히면 자리를 배정하지 않는다. 배정한 자리는 응답 소켓이 닫힐 때
 * (정상·오류·중단·타임아웃 모두 `close`) 정확히 1회 돌려준다. 메모리 상태(단일 프로세스).
 */
export function concurrentUploadGuard(auth: AuthService, max: number = ATTACHMENT_HUMAN_CONCURRENT_UPLOADS): onRequestAsyncHookHandler {
  const active = new Map<string, number>();
  const authenticate = accountGuard(auth);
  const giveBack = (userId: string): void => {
    const left = (active.get(userId) ?? 1) - 1;
    if (left <= 0) active.delete(userId);
    else active.set(userId, left);
  };
  return async (request, reply) => {
    let closed = false;
    let heldBy: string | undefined;
    reply.raw.once('close', () => {
      closed = true;
      if (heldBy === undefined) return;
      const userId = heldBy;
      heldBy = undefined;
      giveBack(userId);
    });
    await authenticate.call(request.server, request, reply);
    const userId = requireAuth(request).user.id;
    // 인증을 기다리는 사이 클라이언트가 끊었으면 자리를 잡지 않는다(잡으면 `close`가 다시 오지 않아 영구 누수).
    if (closed || request.raw.socket?.destroyed === true) throw new HttpError(400, 'invalid_request');
    const used = active.get(userId) ?? 0;
    if (used >= max) throw new HttpError(429, 'rate_limited');
    active.set(userId, used + 1);
    heldBy = userId;
  };
}

/**
 * 사람 업로드의 대화 write 판정을 body 수신 **전**(onRequest)에 한다(SR-D2-01, 봇 `admit`과 같은 순서: 인증 → 대화 접근).
 * 비참여·삭제 대화는 25 MiB body를 기다리지 않고 404. preHandler의 같은 판정은 body를 받는 사이의 권한 회수를 잡으려고 유지한다.
 */
export function earlyConversationWriteGuard(conversations: ConversationsService): onRequestAsyncHookHandler {
  return async (request) => {
    await conversations.assertAccess(requireAuth(request).user.id, conversationRefOf(request, 'query'), 'write');
  };
}

/** 상한에 기록할 선언 길이. 없으면(chunked) undefined, 상한 초과·형식 오류는 'invalid'(기록 없이 본문 파서의 413·400에 맡긴다). */
function declaredUploadBytes(request: FastifyRequest): number | undefined | 'invalid' {
  const raw = request.headers['content-length'];
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 && n <= ATTACHMENT_DOC_MAX_BYTES ? n : 'invalid';
}

function rejectUpload(reply: FastifyReply, decision: UploadDecision): void {
  if (decision.ok) return;
  reply.header('retry-after', String(decision.retryAfterSeconds));
  throw new HttpError(429, 'rate_limited');
}

/**
 * 사람 업로드 사용자별 상한(SR-D-02, 봇 `admit`/`settle`과 같은 구조). `admit`(onRequest, 대화 판정 뒤·body 전)은 미결속 상한을
 * 선판정하고 건수(분)·선언 길이 바이트(일)를 기록한다. 길이 미상(chunked)은 일 바이트 잔여가 없으면 바로 429, 있으면 건수만 기록하고
 * 바이트는 `settle`(preHandler)이 받은 길이로 판정한다. 기록한 건수·바이트는 뒤의 413·415 거부에도 되돌리지 않는다(봇과 같은 규칙).
 */
export function humanUploadGuards(
  attachments: AttachmentsService,
  limiter: HumanUploadLimiter,
): { admit: onRequestAsyncHookHandler; count: preParsingAsyncHookHandler; settle: preHandlerAsyncHookHandler } {
  const unsized = new WeakMap<FastifyRequest, { received: number; settled: boolean }>();
  const admit: onRequestAsyncHookHandler = async (request, reply) => {
    const bytes = declaredUploadBytes(request);
    if (bytes === 'invalid') return;
    const userId = requireAuth(request).user.id;
    await attachments.assertUnboundRoom(userId, bytes ?? 0);
    if (bytes === undefined) {
      const state = { received: 0, settled: false };
      unsized.set(request, state);
      // 본문 파서가 413·400으로 끝내거나 클라이언트가 끊어 settle(preHandler)에 못 닿아도, 응답 소켓이 닫힐 때 실제 받은 바이트를 한 번 기록한다.
      reply.raw.once('close', () => {
        if (state.settled) return;
        state.settled = true;
        limiter.recordBytes(userId, state.received);
      });
      rejectUpload(reply, limiter.checkBytes(userId, 1));
    }
    rejectUpload(reply, limiter.take(userId, bytes ?? 0));
  };
  const count: preParsingAsyncHookHandler = async (request, _reply, payload) => {
    const state = unsized.get(request);
    if (state === undefined) return payload;
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        state.received += chunk.length;
        done(null, chunk);
      },
    });
    payload.once('error', (error) => counter.destroy(error));
    return payload.pipe(counter);
  };
  const settle: preHandlerAsyncHookHandler = async (request, reply) => {
    const state = unsized.get(request);
    if (state === undefined || state.settled) return;
    state.settled = true;
    rejectUpload(reply, limiter.takeBytes(requireAuth(request).user.id, Buffer.isBuffer(request.body) ? request.body.length : 0));
  };
  return { admit, count, settle };
}

/** `attachment` 메타 가드: 첨부 ID → 대화 해석 → assertAccess(read) 하나(B2). 표식이 없으면 레지스트리가 등록을 거부한다. */
export function attachmentGuard(service: AttachmentsService): preHandlerAsyncHookHandler {
  return markConversationGuard(async (request: FastifyRequest): Promise<void> => {
    request.attachmentAccess = await service.resolveAccess(requireAuth(request).user.id, attachmentPathId(request), 'read');
  });
}

function guarded(request: FastifyRequest): AttachmentMeta {
  if (request.attachmentAccess === undefined) throw new HttpError(404, 'not_found');
  return request.attachmentAccess;
}

/**
 * 사람 라우트. 업로드는 URL이 경로 변수 없이 고정(`?conversation_id=`)이라 snapshot·read-state와 같은 `account` 메타 + 표식 붙은
 * assertAccess(write) 가드다. 다운로드는 `attachment` 메타(DEV_DESIGN 2-4).
 */
export function registerAttachmentRoutes(app: FastifyInstance, deps: AttachmentRouteDeps): void {
  const account = markAccountGuard(accountGuard(deps.auth));
  const limits = humanUploadGuards(deps.attachments, createHumanUploadLimiter(deps.clock));
  registerUploadRoute(
    app,
    '/api/attachments',
    {
      access: 'account',
      onRequest: [concurrentUploadGuard(deps.auth), earlyConversationWriteGuard(deps.conversations), limits.admit],
      preParsing: [limits.count],
      preHandler: [account, conversationRefGuard(deps.conversations, 'query', 'write'), limits.settle],
    },
    (request, reply) => uploadAs(deps.attachments, requireAuth(request).user.id, request, reply, deps.clock),
  );
  app.get(
    '/api/attachments/:id',
    { config: { access: 'attachment' }, preHandler: [account, attachmentGuard(deps.attachments)], onSend: attachmentCspOnSend },
    (request, reply) => downloadAs(deps.attachments, guarded(request), request, reply, { opaqueFiles: true }),
  );
}
