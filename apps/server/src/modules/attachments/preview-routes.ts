import type { FastifyInstance, FastifyRequest } from 'fastify';
import { markAccountGuard } from '../../http/access.js';
import { HttpError } from '../../http/errors.js';
import { PREVIEW_MAX_PAGES } from '../../shared.js';
import { accountGuard, requireAuth } from '../auth/guards.js';
import type { AuthService } from '../auth/service.js';
import type { AttachmentMeta } from './repo.js';
import { attachmentCspOnSend, attachmentGuard } from './routes.js';
import type { AttachmentsService } from './service.js';
import { PREVIEW_BUSY_RETRY_AFTER_S, PreviewBusyError, PreviewQuotaError, type PreviewService } from './preview-service.js';

/**
 * 미리보기 라우트(정본: TRD §3 R3.18·§6-1-2 (2), DEV_DESIGN 6-8-1). 메인 리스너(사람 세션)에만 등록한다 — 봇 리스너 0.
 * 접근은 다운로드와 같은 `attachment` 메타 가드(첨부 → 대화 → assertAccess(read)). HTML 렌더 전용 `/render`는 폐기(ADR-005 §7 D1 개정 — HTML도 이 `/preview` PNG 경로)라 등록하지 않는다.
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
      if (error instanceof PreviewBusyError) reply.header('retry-after', String(PREVIEW_BUSY_RETRY_AFTER_S));
      if (error instanceof PreviewQuotaError) reply.header('retry-after', String(error.retryAfterSeconds));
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
}
