import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { HttpError } from '../../http/errors.js';
import { PREVIEW_TEXT_MAX_BYTES } from '../../shared.js';
import type { AttachmentsService } from './service.js';

/** 미리보기 라우트(DEV_DESIGN 6-8-1, TRD §6-1-2). 메인 리스너만 등록한다(봇 리스너 0). */
export interface PreviewRouteDeps {
  readonly attachments: AttachmentsService;
  /** 세션 가드 + `attachment` 메타 가드(호출자가 다운로드 라우트와 같은 것을 넘긴다). */
  readonly preHandler: preHandlerAsyncHookHandler[];
}

/** HTML 렌더 응답 CSP(TRD §5-1 S6-1): 스크립트 0·외부 요청 0, 같은 출처 iframe 삽입만 허용. */
export const RENDER_CSP = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'";

/** 앞 `max` 바이트로 자르되 UTF-8 문자를 쪼개지 않는다: 경계 뒤가 연속 바이트면 그 문자의 리드까지 물러난다. */
export function cutUtf8(bytes: Buffer, max: number): Buffer {
  if (bytes.length <= max) return bytes;
  let end = max;
  while (end > max - 3 && end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end);
}

/**
 * 전역 onSend(S6 CSP)보다 **뒤**에 도는 라우트 onSend로 렌더 응답 CSP를 바꾼다(`attachmentCspOnSend`와 같은 방식).
 * 오류 응답을 포함한 이 라우트의 모든 응답에 DNS prefetch 차단을 붙인다(TRD §6-1-2 (7), R3.20).
 */
async function renderCspOnSend(_request: FastifyRequest, reply: FastifyReply, payload: unknown): Promise<unknown> {
  reply.header('content-security-policy', RENDER_CSP).header('x-dns-prefetch-control', 'off');
  return payload;
}

/** Fetch Metadata 판정(TRD §6-1-2 (2)): 같은 출처 iframe 요청만 렌더한다 — 최상위 직접 열기·다른 출처 삽입·헤더 없음은 거부. */
function isSameOriginIframe(request: FastifyRequest): boolean {
  return request.headers['sec-fetch-dest'] === 'iframe' && request.headers['sec-fetch-site'] === 'same-origin';
}

/**
 * 판정 MIME `text/html`만 렌더한다(그 밖 404). 서버는 HTML을 파싱·수정하지 않는다(TRD §6-1-2 (7)).
 * 접근 판정(preHandler) 뒤에 렌더 판정을 하므로 미인증 401·비참여자 404(존재 은닉)는 Fetch Metadata와 무관하다.
 * 저장소에서는 앞 PREVIEW_TEXT_MAX_BYTES + 1바이트만 읽는다(`cutUtf8`이 경계 다음 바이트 `bytes[max]`를 본다). 자동 HEAD도 같은 처리기다.
 */
async function renderHtml(attachments: AttachmentsService, request: FastifyRequest, reply: FastifyReply): Promise<Buffer> {
  const meta = request.attachmentAccess;
  if (meta === undefined || meta.mime !== 'text/html' || !isSameOriginIframe(request)) throw new HttpError(404, 'not_found');
  const { bytes } = await attachments.readPrefix(meta, PREVIEW_TEXT_MAX_BYTES + 1);
  reply
    .header('content-type', 'text/html; charset=utf-8')
    .header('content-disposition', 'inline')
    .header('cache-control', 'no-store')
    .header('x-content-type-options', 'nosniff')
    .header('referrer-policy', 'no-referrer');
  return cutUtf8(bytes, PREVIEW_TEXT_MAX_BYTES);
}

/** `GET /api/attachments/{id}/render` — `attachment` 메타, 사람 세션만(TRD §3, §6-1-2 (7)). */
export function registerRenderRoute(app: FastifyInstance, deps: PreviewRouteDeps): void {
  app.get(
    '/api/attachments/:id/render',
    { config: { access: 'attachment' }, preHandler: deps.preHandler, onSend: renderCspOnSend },
    (request, reply) => renderHtml(deps.attachments, request, reply),
  );
}
