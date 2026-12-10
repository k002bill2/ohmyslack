import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { markAccountGuard } from '../../http/access.js';
import { HttpError } from '../../http/errors.js';
import { PREVIEW_MAX_PAGES } from '../../shared.js';
import { accountGuard, requireAuth } from '../auth/guards.js';
import type { AuthService } from '../auth/service.js';
import type { AttachmentMeta } from './repo.js';
import { attachmentCspOnSend, attachmentGuard } from './routes.js';
import type { AttachmentsService } from './service.js';
import { PREVIEW_BUSY_RETRY_AFTER_S, PreviewBusyError, PreviewQuotaError, type PreviewService } from './preview-service.js';

/** 미리보기 오류에 Retry-After를 붙인다(503 busy = 실행 마감, 429 = 일일 창). */
function retryAfterOnError(reply: FastifyReply, error: unknown): void {
  if (error instanceof PreviewBusyError) reply.header('retry-after', String(PREVIEW_BUSY_RETRY_AFTER_S));
  if (error instanceof PreviewQuotaError) reply.header('retry-after', String(error.retryAfterSeconds));
}

/**
 * 미리보기 라우트(정본: TRD §3 R3.18·§6-1-2 (2), DEV_DESIGN 6-8-1). 메인 리스너(사람 세션)에만 등록한다 — 봇 리스너 0.
 * 접근은 다운로드와 같은 `attachment` 메타 가드(첨부 → 대화 → assertAccess(read)). HTML은 `/render`가 격리 컨테이너 정화 결과만 sandbox iframe용으로 낸다
 * (ADR-005 §7 D1 원안 복귀, TRD §6-1-2 (7)).
 */
export interface PreviewRouteDeps {
  readonly auth: AuthService;
  readonly attachments: AttachmentsService;
  readonly preview: PreviewService;
}

/** 쪽 번호: 1..PREVIEW_MAX_PAGES의 10진 정수 표기만(0·앞자리 0·지수·부호는 404). 가드 뒤 처리기에서 판정해 401·404 순서를 지킨다. */
const PAGE_NO = /^[1-9]\d?$/;

function pageNoOf(request: FastifyRequest): number {
  const raw = (request.params as { n?: unknown }).n;
  if (typeof raw !== 'string' || !PAGE_NO.test(raw)) throw new HttpError(404, 'not_found');
  const n = Number(raw);
  if (n > PREVIEW_MAX_PAGES) throw new HttpError(404, 'not_found');
  return n;
}

/**
 * `/render` 응답 CSP(TRD §5-1 S6-1): 스크립트 0·외부 요청 0·opaque origin, 같은 출처 iframe 삽입만 허용. 전역 S6 CSP(`frame-ancestors 'none'`)를
 * 이 경로에서만 대체한다 — 첨부 다운로드 `ATTACHMENT_CSP`와 같은 라우트 onSend 방식(전역 onSend 뒤에 돈다).
 */
export const RENDER_CSP = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'";

/**
 * `/render` 오류 본문(COPY_GAPS G-199, 승인 필요): iframe 안에 그대로 보이므로 JSON 대신 사람이 읽는 한 줄(리뷰 P3 #3·QA P3-1 —
 * rendered 뒤 만료·킬 스위치·프레임 새로고침). 상태 코드는 그대로 두고 본문은 모든 오류에서 같다(401·404 존재 은닉·503 구분 없음).
 */
export const RENDER_ERROR_TEXT = '미리보기를 표시할 수 없습니다. 창을 닫고 다시 열어 주세요.';

export async function renderHeadersOnSend(_request: FastifyRequest, reply: FastifyReply, payload: unknown): Promise<unknown> {
  reply
    .header('content-security-policy', RENDER_CSP)
    .header('x-content-type-options', 'nosniff')
    .header('referrer-policy', 'no-referrer')
    .header('x-dns-prefetch-control', 'off')
    .header('cache-control', 'no-store');
  if (reply.statusCode < 400) return payload;
  reply.header('content-type', 'text/plain; charset=utf-8');
  return RENDER_ERROR_TEXT;
}

const headerOf = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/**
 * Fetch Metadata(TRD §6-1-2 (2), SEC F-06): 같은 출처 문서의 iframe 적재만 통과. 최상위 직접 열기·다른 출처 삽입·헤더 없는 요청은 404.
 * 접근 판정(preHandler 가드) 뒤에 보므로 존재 은닉 순서는 그대로다.
 */
function sameOriginIframe(request: FastifyRequest): boolean {
  return headerOf(request, 'sec-fetch-dest') === 'iframe' && headerOf(request, 'sec-fetch-site') === 'same-origin';
}

function guarded(request: FastifyRequest): AttachmentMeta {
  if (request.attachmentAccess === undefined) throw new HttpError(404, 'not_found');
  return request.attachmentAccess;
}

export function registerPreviewRoutes(app: FastifyInstance, deps: PreviewRouteDeps): void {
  const account = markAccountGuard(accountGuard(deps.auth));
  const guard = attachmentGuard(deps.attachments);
  app.get('/api/attachments/:id/preview', { config: { access: 'attachment' }, preHandler: [account, guard] }, async (request, reply) => {
    try {
      const result = await deps.preview.preview(guarded(request), requireAuth(request).user.id);
      if (result.status === 202) reply.header('retry-after', '1');
      reply.code(result.status);
      return result.body;
    } catch (error) {
      retryAfterOnError(reply, error);
      throw error;
    }
  });
  // 좁은 화면 HTML 스냅샷 요청(TRD §6-1-2 (8)): 같은 `attachment` 가드, 본문 없음, 멱등(진행 중·완료면 그대로). 202면 Retry-After 1초(웹은 GET /preview로 재조회).
  app.post('/api/attachments/:id/preview/snapshot', { config: { access: 'attachment' }, preHandler: [account, guard] }, async (request, reply) => {
    try {
      const result = await deps.preview.snapshot(guarded(request), requireAuth(request).user.id);
      if (result.status === 202) reply.header('retry-after', '1');
      reply.code(result.status);
      return result.body;
    } catch (error) {
      retryAfterOnError(reply, error);
      throw error;
    }
  });
  app.get(
    '/api/attachments/:id/preview/pages/:n',
    { config: { access: 'attachment' }, preHandler: [account, guard], onSend: attachmentCspOnSend },
    async (request, reply) => {
      const png = await deps.preview.page(guarded(request), pageNoOf(request));
      reply
        .header('content-type', 'image/png')
        .header('content-disposition', 'inline')
        .header('cache-control', 'no-store')
        .header('x-content-type-options', 'nosniff');
      return png;
    },
  );
  app.get(
    '/api/attachments/:id/render',
    { config: { access: 'attachment' }, preHandler: [account, guard], onSend: renderHeadersOnSend },
    async (request, reply) => {
      const meta = guarded(request);
      if (!sameOriginIframe(request)) throw new HttpError(404, 'not_found');
      const html = await deps.preview.render(meta);
      reply.header('content-type', 'text/html; charset=utf-8').header('content-disposition', 'inline');
      return html;
    },
  );
}
