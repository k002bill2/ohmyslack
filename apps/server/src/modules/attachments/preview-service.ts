import { HttpError } from '../../http/errors.js';
import { PREVIEW_DAILY_BYTES_PER_USER, PREVIEW_DEADLINE_MS, PREVIEW_CONVERTED_MIMES, PREVIEW_HTML_MAX_BYTES, PREVIEW_HTML_MIME, type AttachmentPreviewResponse, type PreviewConvertedMime } from '../../shared.js';
import type { OpsLogger } from '../ops/logger.js';
import type { AttachmentMeta } from './repo.js';
import { isExpired, type AttachmentsService } from './service.js';
import type { JobOutcome, PreviewGate } from './preview-gate.js';
import type { PreviewStore } from './preview-repo.js';
import type { ConversionResult, PreviewConverter, PreviewFilter } from './preview-worker.js';
import { createByteWindow, HUMAN_UPLOAD_BYTES_WINDOW_MS } from './upload-limits.js';

/**
 * 미리보기 상태 판정(정본: TRD §6-1-2 (2)·(3)·(5), DEV_DESIGN 6-8-1). 모든 요청은 즉시 응답한다(폴링 모델).
 * 순서: 기능 꺼짐(503) → 원본 만료 → 대상 형식 → DB 캐시 → 가용성(503) → 작업 중(202) → 실행 마감 기억(504) → docker 불가 기억(503)
 * → 일일 생성 바이트 상한(429) → 새 작업(202)·혼잡(503). 캐시가 가용성보다 먼저라 Docker 장애 중에도 이미 만든 결과는 보인다(QA P3). 꺼짐은 캐시보다 먼저다(SEC-02).
 * `unsupported`·`expired`는 매 요청 계산하고 저장하지 않는다(S3·S4에서 대상 형식이 늘어도 캐시 무효화가 필요 없게).
 * HTML(ADR-005 §7 D1 원안 복귀): 같은 게이트·상한으로 `sanitize-html` 작업을 돌리고 캐시는 `attachment_html_renders`만 본다 — 완료는 200 `rendered`,
 * 본문은 `/render`(sandbox iframe 전용). S4가 남긴 HTML PNG 행(`attachment_previews`)은 `/preview`·페이지 모두 읽지 않는다.
 * `PREVIEW_HTML_MAX_BYTES`를 넘는 HTML은 잘라 렌더하지 않는다 — 작업 없이 `too_large`(매 요청 계산, 저장 0).
 */
export interface PreviewServiceDeps {
  readonly attachments: AttachmentsService;
  readonly store: PreviewStore;
  readonly gate: PreviewGate;
  readonly converter: PreviewConverter;
  /** `PREVIEW_ENABLED`. false면 캐시가 있어도 `/preview`·페이지 모두 503 `preview_unavailable`(ADR-005 §6 킬 스위치, SEC-02). */
  readonly enabled: boolean;
  /** 기동 시 1회 판정(설정 활성 && docker 실행 가능 && 이미지 존재). false면 캐시가 없는 첨부만 503 `preview_unavailable`. */
  readonly available: boolean;
  readonly clock: () => number;
  readonly logger?: OpsLogger;
  /** 사용자별 일일 생성 바이트 상한(기본 PREVIEW_DAILY_BYTES_PER_USER, 테스트만 덮는다). */
  readonly dailyBytesPerUser?: number;
}

export interface PreviewReply {
  readonly status: 200 | 202;
  readonly body: AttachmentPreviewResponse;
}

export interface PreviewService {
  preview(meta: AttachmentMeta, userId: string): Promise<PreviewReply>;
  /** `ready` 미리보기의 n쪽 PNG. 없거나 범위 밖·원본 만료·PNG 변환 대상 아님(HTML 포함)이면 404. */
  page(meta: AttachmentMeta, pageNo: number): Promise<Buffer>;
  /** 정화 HTML 본문(TRD §6-1-2 (7)). 판정 MIME이 text/html이 아니거나 원본 만료·정화 결과 없음이면 404. */
  render(meta: AttachmentMeta): Promise<Buffer>;
  close(): Promise<void>;
}

/** 503 `preview_busy`의 Retry-After(초) — 슬롯은 최장 실행 마감 하나가 지나면 다시 돈다. */
export const PREVIEW_BUSY_RETRY_AFTER_S = Math.ceil(PREVIEW_DEADLINE_MS / 1000);

/**
 * 판정 MIME(업로드 판정이 저장한 값 — 재판정 없음) → 고정 필터 이름. S2 PDF + S3 Office(Word·Excel·PowerPoint의 OOXML·매크로 OOXML·OLE)
 * + S4 HWP·HWPX(H2Orestart). HTML은 PNG가 아니라 `sanitize-html`(아래 filterOf).
 * 매크로 문서도 변환한다(매크로 비실행 — 이미지 잠금 설정, TRD §6-1-2 (3)). 그 밖 텍스트 계열은 unsupported(웹이 원문으로 그림).
 */
const FILTER_BY_MIME: Readonly<Record<PreviewConvertedMime, PreviewFilter>> = Object.freeze({
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-word.document.macroEnabled.12': 'docm',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel.sheet.macroEnabled.12': 'xlsm',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.ms-powerpoint.presentation.macroEnabled.12': 'pptm',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/x-hwp': 'hwp',
  'application/hwp+zip': 'hwpx',
});

const isPageMime = (mime: string): mime is PreviewConvertedMime => (PREVIEW_CONVERTED_MIMES as readonly string[]).includes(mime);

function filterOf(mime: string): PreviewFilter | undefined {
  if (mime === PREVIEW_HTML_MIME) return 'sanitize-html';
  return isPageMime(mime) ? FILTER_BY_MIME[mime] : undefined;
}

const notFound = (): HttpError => new HttpError(404, 'not_found');
const previewUnavailable = (): HttpError => new HttpError(503, 'preview_unavailable');
const unavailable = (code: 'unsupported' | 'expired' | 'encrypted' | 'conversion_failed' | 'too_large'): PreviewReply => ({ status: 200, body: { status: 'unavailable', code } });
const PENDING: PreviewReply = Object.freeze({ status: 202, body: Object.freeze({ status: 'pending' as const }) });

export class PreviewBusyError extends HttpError {
  constructor() {
    super(503, 'preview_busy');
  }
}

/** 429 `preview_quota_exceeded` — 라우트가 Retry-After를 붙인다. */
export class PreviewQuotaError extends HttpError {
  constructor(readonly retryAfterSeconds: number) {
    super(429, 'preview_quota_exceeded');
  }
}

export function createPreviewService(deps: PreviewServiceDeps): PreviewService {
  const { attachments, store, gate, converter, clock } = deps;
  const quota = createByteWindow(deps.dailyBytesPerUser ?? PREVIEW_DAILY_BYTES_PER_USER, HUMAN_UPLOAD_BYTES_WINDOW_MS);

  const log = (result: ConversionResult['kind'] | 'encrypted' | 'conversion_failed' | 'discarded', started: number, byteSize: number): void =>
    deps.logger?.log({ event: 'preview_result', error_code: result, duration_ms: Math.max(0, clock() - started), byte_size: byteSize });

  const job = (meta: AttachmentMeta, filter: PreviewFilter, userId: string) => async (signal: AbortSignal): Promise<JobOutcome> => {
    const started = clock();
    let bytes: Buffer;
    try {
      bytes = (await attachments.read(meta)).bytes;
    } catch {
      return 'done';
    }
    const result = await converter({ bytes, filter }, signal);
    if (result.kind === 'timeout' || result.kind === 'unavailable') {
      log(result.kind, started, bytes.length);
      return result.kind;
    }
    const stored = await save(meta.id, filter, result, new Date(clock()));
    // 저장한 바이트(PNG 합·정화 HTML)만 작업을 만든 사용자의 일일 상한에 기록한다(합류자는 세지 않음).
    if (stored > 0) quota.record(userId, stored, clock());
    log(stored < 0 ? 'discarded' : result.kind === 'failed' ? result.code : 'ready', started, bytes.length);
    return 'done';
  };

  /** 결과 저장(원본 생존 재확인). 반환: 저장한 바이트 수(실패 결과 0), 원본이 사라져 버렸으면 -1. HTML 필터는 정화 캐시에만 쓴다. */
  const save = async (id: string, filter: PreviewFilter, result: Exclude<ConversionResult, { kind: 'timeout' | 'unavailable' }>, at: Date): Promise<number> => {
    if (filter === 'sanitize-html') {
      // 정화 필터가 PNG 결과를 내면 계약 위반(출력 판정이 막지만 타입상 남음) — conversion_failed로 저장한다.
      const render = result.kind === 'html' ? { status: 'ready' as const, html: result.html } : { status: 'failed' as const, code: 'conversion_failed' as const };
      const saved = await store.saveHtmlIfAlive(id, render, at);
      return !saved ? -1 : render.status === 'ready' ? render.html.length : 0;
    }
    const preview =
      result.kind === 'ready'
        ? { status: 'ready' as const, truncated: result.truncated, pages: result.pages.map((p) => ({ pageNo: p.pageNo, width: p.width, height: p.height, png: p.png })) }
        : result.kind === 'failed'
          ? { status: 'failed' as const, code: result.code }
          : { status: 'failed' as const, code: 'conversion_failed' as const };
    const saved = await store.saveIfAlive(id, preview, at);
    return !saved ? -1 : preview.status === 'ready' ? preview.pages.reduce((sum, p) => sum + p.png.length, 0) : 0;
  };

  /** DB 캐시 → 응답(없으면 undefined). HTML은 정화 캐시만, 그 밖은 PNG 캐시만 본다. */
  const cachedReply = async (meta: AttachmentMeta, filter: PreviewFilter): Promise<PreviewReply | undefined> => {
    if (filter === 'sanitize-html') {
      const html = await store.getHtml(meta.id);
      if (html === undefined) return undefined;
      return html.status === 'failed' ? unavailable(html.code) : { status: 200, body: { status: 'rendered' } };
    }
    const cached = await store.get(meta.id);
    if (cached?.status === 'failed') return unavailable(cached.code);
    if (cached?.status === 'ready') {
      const pages = cached.pages.map((p) => ({ page_no: p.pageNo, width: p.width, height: p.height }));
      return { status: 200, body: { status: 'ready', page_count: cached.pageCount, truncated: cached.truncated, pages } };
    }
    return undefined;
  };

  return {
    async preview(meta, userId) {
      if (!deps.enabled) throw previewUnavailable();
      if (isExpired(meta, clock())) return unavailable('expired');
      const filter = filterOf(meta.mime);
      if (filter === undefined) return unavailable('unsupported');
      if (filter === 'sanitize-html' && meta.byteSize > PREVIEW_HTML_MAX_BYTES) return unavailable('too_large');
      const cached = await cachedReply(meta, filter);
      if (cached !== undefined) return cached;
      if (!deps.available) throw previewUnavailable();
      const state = gate.state(meta.id);
      if (state === 'pending') return PENDING;
      if (state === 'timeout') throw new HttpError(504, 'preview_timeout');
      if (state === 'unavailable') throw previewUnavailable();
      const allowed = quota.check(userId, 1, clock());
      if (!allowed.ok) throw new PreviewQuotaError(allowed.retryAfterSeconds);
      if (gate.submit(meta.id, userId, job(meta, filter, userId)) === 'busy') throw new PreviewBusyError();
      return PENDING;
    },
    async page(meta, pageNo) {
      if (!deps.enabled) throw previewUnavailable();
      if (isExpired(meta, clock()) || !isPageMime(meta.mime)) throw notFound();
      const png = await store.page(meta.id, pageNo);
      if (png === undefined) throw notFound();
      return png;
    },
    async render(meta) {
      if (meta.mime !== PREVIEW_HTML_MIME) throw notFound();
      if (!deps.enabled) throw previewUnavailable();
      if (isExpired(meta, clock())) throw notFound();
      const html = await store.html(meta.id);
      if (html === undefined) throw notFound();
      return html;
    },
    close: () => gate.close(),
  };
}
