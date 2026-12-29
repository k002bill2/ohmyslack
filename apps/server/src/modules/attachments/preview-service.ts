import { HttpError } from '../../http/errors.js';
import {
  PREVIEW_DAILY_BYTES_PER_USER,
  PREVIEW_DEADLINE_MS,
  PREVIEW_CONVERTED_MIMES,
  PREVIEW_FAILED_JOB_COST_BYTES,
  PREVIEW_HTML_MAX_BYTES,
  PREVIEW_HTML_MIME,
  type AttachmentPreviewResponse,
  type AttachmentSnapshot,
  type PreviewConvertedMime,
} from '../../shared.js';
import type { OpsLogger } from '../ops/logger.js';
import type { AttachmentMeta } from './repo.js';
import { isExpired, type AttachmentsService } from './service.js';
import { createPreviewAvailability } from './preview-availability.js';
import type { JobOutcome, PreviewGate } from './preview-gate.js';
import type { CachedPreview, PreviewStore, PreviewToSave } from './preview-repo.js';
import type { ConversionResult, PreviewConverter, PreviewFilter } from './preview-worker.js';
import { createByteWindow, HUMAN_UPLOAD_BYTES_WINDOW_MS } from './upload-limits.js';

/**
 * 미리보기 상태 판정(정본: TRD §6-1-2 (2)·(3)·(5), DEV_DESIGN 6-8-1). 모든 요청은 즉시 응답한다(폴링 모델) — 가용성 재확인에 걸린 요청만 그 결과를 기다린다.
 * 순서: 기능 꺼짐(503) → 원본 만료 → 대상 형식 → DB 캐시 → 가용성(503) → 작업 중(202) → 실행 마감 기억(504) → docker 불가 기억(503)
 * → 일일 생성 바이트 상한(429) → 새 작업(202)·혼잡(503).
 * 작업은 결과를 커밋한 뒤에 게이트에서 빠지므로, DB 캐시는 `readStable`로 읽는다 — 읽는 사이 `gate.settledCount()`가 바뀌면(어느 첨부든
 * 작업이 끝남) 방금 커밋된 결과를 놓쳤을 수 있어 캐시를 다시 읽고, 전후 값이 같은 읽기의 「캐시 없음」만 믿고 새 작업을 낸다. 캐시가 가용성보다 먼저라 Docker 장애 중에도 이미 만든 결과는 보인다(QA P3). 꺼짐은 캐시보다 먼저다(SEC-02).
 * `unsupported`·`expired`는 매 요청 계산하고 저장하지 않는다(S3·S4에서 대상 형식이 늘어도 캐시 무효화가 필요 없게).
 * HTML(ADR-005 §7 D1 원안 복귀): 같은 게이트·상한으로 `sanitize-html` 작업을 돌리고 캐시는 `attachment_html_renders`만 본다 — 완료는 200 `rendered`,
 * 본문은 `/render`(sandbox iframe 전용). S4가 남긴 HTML PNG 행(`attachment_previews`)은 `/preview`·페이지 모두 읽지 않는다.
 * `PREVIEW_HTML_MAX_BYTES`를 넘는 HTML은 잘라 렌더하지 않는다 — 작업 없이 `too_large`(매 요청 계산, 저장 0).
 * 좁은 화면 HTML 스냅샷(TRD §6-1-2 (8), ADR-005 §7 D1-a): `snapshot()`이 저장된 정화본만 `html-snap` 작업으로 넘긴다 — 같은 게이트(키 `<id>:snap`,
 * 정화 작업과 별도 키)·같은 일일 바이트 창. 상태는 `rendered.snapshot`, 쪽은 기존 `page()`(HTML 첨부면 스냅샷 테이블).
 * 일일 바이트 창 기록(SNAP-SEC-01): 저장한 바이트, 슬롯을 마감까지 붙잡은 실행 마감 `timeout`은 고정 비용 `PREVIEW_FAILED_JOB_COST_BYTES`. 빠른 실패(저장된 실패)·docker 불가·버린 결과는 0.
 */
export interface PreviewServiceDeps {
  readonly attachments: AttachmentsService;
  readonly store: PreviewStore;
  readonly gate: PreviewGate;
  readonly converter: PreviewConverter;
  /** `PREVIEW_ENABLED`. false면 캐시가 있어도 `/preview`·페이지 모두 503 `preview_unavailable`(ADR-005 §6 킬 스위치, SEC-02). */
  readonly enabled: boolean;
  /** 기동 시 판정(설정 활성 && docker 실행 가능 && 이미지 존재). false면 캐시가 없는 첨부만 `probe`로 다시 확인하고, 그래도 false면 503 `preview_unavailable`. */
  readonly available: boolean;
  /** 가용성 재확인(preview-availability.ts). 없으면 기동 판정을 유지한다. */
  readonly probe?: () => Promise<boolean>;
  readonly clock: () => number;
  readonly logger?: OpsLogger;
  /** 사용자별 일일 생성 바이트 상한(기본 PREVIEW_DAILY_BYTES_PER_USER, 테스트만 덮는다). */
  readonly dailyBytesPerUser?: number;
  /** `PREVIEW_HTML_SNAPSHOT_ENABLED`(기본 true). false면 `rendered.snapshot` 생략, `snapshot()`·HTML `page()` 503(실제 크기 `/render`는 그대로). */
  readonly snapshotEnabled?: boolean;
}

export interface SnapshotReply {
  readonly status: 200 | 202;
  readonly body: AttachmentSnapshot;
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
  /** 좁은 화면 HTML 스냅샷 요청(TRD §6-1-2 (8)) — 멱등: 이미 있거나 진행 중이면 그대로, 정화본이 없으면 409 `preview_not_ready`. */
  snapshot(meta: AttachmentMeta, userId: string): Promise<SnapshotReply>;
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
const SNAPSHOT_PENDING: SnapshotReply = Object.freeze({ status: 202, body: Object.freeze({ status: 'pending' as const }) });
/** 스냅샷 게이트 키 — 같은 첨부의 정화 작업(키 = 첨부 ID)에 합류하거나 그 마감 기억에 막히지 않게 분리한다. */
const snapshotKey = (attachmentId: string): string => `${attachmentId}:snap`;

/** 캐시 읽는 사이 작업이 끝나 다시 읽는 최대 횟수(첫 읽기 제외). */
const STABLE_READ_RETRIES = 3;

interface StableRead<T> {
  readonly value: T;
  /** 마지막 읽기 직전의 `settledCount()`. */
  readonly before: number;
  /** 이미 쓴 다시 읽기 횟수(첫 읽기 제외, 상한 STABLE_READ_RETRIES). */
  readonly tries: number;
}

/**
 * 읽는 동안 게이트에서 끝난 작업이 없을 때까지 캐시를 다시 읽는다(FR-OPS-10). 안정 여부는 여기서 판정하지 않는다 — 이 함수가 끝나고
 * 호출부가 재개하기까지 마이크로태스크가 지나므로 그 사이 작업이 끝날 수 있다. 호출부가 제출 직전 동기 지점에서 `isStable`로 확인한다.
 */
async function readStable<T>(gate: PreviewGate, read: () => Promise<T>, triesSoFar = 0): Promise<StableRead<T>> {
  let before = gate.settledCount();
  let value = await read();
  let tries = triesSoFar;
  for (; gate.settledCount() !== before && tries < STABLE_READ_RETRIES; tries += 1) {
    before = gate.settledCount();
    value = await read();
  }
  return { value, before, tries };
}

/** 마지막 읽기 이후 끝난 작업이 없음 — 동기 코드로 바로 제출할 때만 의미가 있다(await를 넘기면 다시 확인). */
const isStable = (gate: PreviewGate, read: StableRead<unknown>): boolean => gate.settledCount() === read.before;

/** 변환 결과 → 페이지 캐시 저장 모양. 페이지 필터가 정화 HTML을 내면 계약 위반 — conversion_failed. */
function pagesToSave(result: Exclude<ConversionResult, { kind: 'timeout' | 'unavailable' }>): PreviewToSave {
  if (result.kind === 'ready') return { status: 'ready', truncated: result.truncated, pages: result.pages.map((p) => ({ pageNo: p.pageNo, width: p.width, height: p.height, png: p.png })) };
  return { status: 'failed', code: result.kind === 'failed' ? result.code : 'conversion_failed' };
}

const savedBytes = (preview: PreviewToSave): number => (preview.status === 'ready' ? preview.pages.reduce((sum, p) => sum + p.png.length, 0) : 0);

const pagesBody = (cached: Extract<CachedPreview, { status: 'ready' }>) => ({
  page_count: cached.pageCount,
  truncated: cached.truncated,
  pages: cached.pages.map((p) => ({ page_no: p.pageNo, width: p.width, height: p.height })),
});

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
  const snapshotEnabled = deps.snapshotEnabled ?? true;
  const availability = createPreviewAvailability({ initial: deps.available, probe: deps.enabled ? deps.probe : undefined, clock, logger: deps.logger });
  const quota = createByteWindow(deps.dailyBytesPerUser ?? PREVIEW_DAILY_BYTES_PER_USER, HUMAN_UPLOAD_BYTES_WINDOW_MS);

  const log = (result: ConversionResult['kind'] | 'encrypted' | 'conversion_failed' | 'discarded', started: number, byteSize: number): void =>
    deps.logger?.log({ event: 'preview_result', error_code: result, duration_ms: Math.max(0, clock() - started), byte_size: byteSize });

  /**
   * 작업을 만든 사용자의 일일 바이트 창에 기록한다(합류자는 세지 않음). 슬롯을 마감까지 붙잡은 timeout만 고정 비용 — 작은 입력으로
   * 마감까지 슬롯만 반복 점유하는 경로를 같은 창으로 묶는다(SNAP-SEC-01·S3-SEC-02·TM-ATT-15 R-1). 빨리 끝난 정상 실패(암호 PDF 등)는 0.
   */
  const charge = (userId: string, bytes: number): void => {
    if (bytes > 0) quota.record(userId, bytes, clock());
  };
  /** 저장 결과 → 기록 바이트: 버림(-1)·저장된 실패(0)는 0, 그 밖은 저장한 바이트. */
  const costOf = (stored: number): number => Math.max(0, stored);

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
      if (result.kind === 'timeout') charge(userId, PREVIEW_FAILED_JOB_COST_BYTES);
      log(result.kind, started, bytes.length);
      return result.kind;
    }
    const stored = await save(meta.id, filter, result, new Date(clock()));
    charge(userId, costOf(stored));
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
    const preview = pagesToSave(result);
    const saved = await store.saveIfAlive(id, preview, at);
    return !saved ? -1 : savedBytes(preview);
  };

  /** 스냅샷 작업: 입력 = 저장된 정화본(원본 바이트 아님). 결과는 스냅샷 테이블에만, 실패 코드는 conversion_failed 하나(스냅샷에 encrypted 없음). */
  const snapshotJob = (meta: AttachmentMeta, userId: string) => async (signal: AbortSignal): Promise<JobOutcome> => {
    const started = clock();
    const html = await store.html(meta.id);
    if (html === undefined) return 'done';
    const result = await converter({ bytes: html, filter: 'html-snap' }, signal);
    if (result.kind === 'timeout' || result.kind === 'unavailable') {
      if (result.kind === 'timeout') charge(userId, PREVIEW_FAILED_JOB_COST_BYTES);
      log(result.kind, started, html.length);
      return result.kind;
    }
    const preview = pagesToSave(result.kind === 'failed' ? { kind: 'failed', code: 'conversion_failed' } : result);
    const saved = await store.saveSnapshotIfAlive(meta.id, preview, new Date(clock()));
    const stored = saved ? savedBytes(preview) : -1;
    charge(userId, costOf(stored));
    log(stored < 0 ? 'discarded' : preview.status === 'failed' ? 'conversion_failed' : 'ready', started, html.length);
    return 'done';
  };

  /** 스냅샷 상태(TRD §6-1-2 (8)): DB 캐시 → 게이트(진행 중·마감 기억) → none. docker 불가 기억은 none(요청이 503으로 알린다). */
  const snapshotState = async (attachmentId: string): Promise<AttachmentSnapshot> => {
    const cached = await store.getSnapshot(attachmentId);
    if (cached?.status === 'ready') return { status: 'ready', ...pagesBody(cached) };
    if (cached?.status === 'failed') return { status: 'unavailable', code: 'conversion_failed' };
    const state = gate.state(snapshotKey(attachmentId));
    if (state === 'pending') return { status: 'pending' };
    if (state === 'timeout') return { status: 'unavailable', code: 'timeout' };
    return { status: 'none' };
  };

  /** DB 캐시 → 응답(없으면 undefined). HTML은 정화 캐시만, 그 밖은 PNG 캐시만 본다. */
  const cachedReply = async (meta: AttachmentMeta, filter: PreviewFilter): Promise<PreviewReply | undefined> => {
    if (filter === 'sanitize-html') {
      const html = await store.getHtml(meta.id);
      if (html === undefined) return undefined;
      if (html.status === 'failed') return unavailable(html.code);
      return { status: 200, body: snapshotEnabled ? { status: 'rendered', snapshot: await snapshotState(meta.id) } : { status: 'rendered' } };
    }
    const cached = await store.get(meta.id);
    if (cached?.status === 'failed') return unavailable(cached.code);
    if (cached?.status === 'ready') return { status: 200, body: { status: 'ready', ...pagesBody(cached) } };
    return undefined;
  };

  const service: PreviewService = {
    async preview(meta, userId) {
      if (!deps.enabled) throw previewUnavailable();
      if (isExpired(meta, clock())) return unavailable('expired');
      const filter = filterOf(meta.mime);
      if (filter === undefined) return unavailable('unsupported');
      if (filter === 'sanitize-html' && meta.byteSize > PREVIEW_HTML_MAX_BYTES) return unavailable('too_large');
      const read = await readStable(gate, () => cachedReply(meta, filter));
      const cached = read.value;
      if (cached !== undefined) return cached;
      if (!availability.isAvailable()) {
        if (!(await availability.recheck())) throw previewUnavailable();
        // 기다리는 사이 삭제·만료·저장되거나 접근 권한을 잃었을 수 있어, 라우트 가드와 같은 판정으로 최신 첨부 정보를 받아 처음부터 다시 판정한다(true는 유지되므로 1회뿐).
        return service.preview(await attachments.resolveAccess(userId, meta.id, 'read'), userId);
      }
      const state = gate.state(meta.id);
      if (state === 'pending') return PENDING;
      if (state === 'timeout') throw new HttpError(504, 'preview_timeout');
      if (state === 'unavailable') throw previewUnavailable();
      // 마지막 읽기 이후 작업이 끝났으면(연속 종료·재개 전 1틱 포함) 제출하지 않는다 — 웹이 GET을 계속 폴링하므로 다음 요청이 다시 판정한다.
      // 이 확인부터 제출까지 await가 없어 그 사이 작업이 끝날 수 없다.
      if (!isStable(gate, read)) return PENDING;
      const allowed = quota.check(userId, 1, clock());
      if (!allowed.ok) throw new PreviewQuotaError(allowed.retryAfterSeconds);
      if (gate.submit(meta.id, userId, job(meta, filter, userId)) === 'busy') throw new PreviewBusyError();
      return PENDING;
    },
    async page(meta, pageNo) {
      if (!deps.enabled) throw previewUnavailable();
      const html = meta.mime === PREVIEW_HTML_MIME;
      if (html && !snapshotEnabled) throw previewUnavailable();
      if (isExpired(meta, clock()) || (!html && !isPageMime(meta.mime))) throw notFound();
      const png = html ? await store.snapshotPage(meta.id, pageNo) : await store.page(meta.id, pageNo);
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
    async snapshot(meta, userId) {
      if (!deps.enabled || !snapshotEnabled) throw previewUnavailable();
      if (meta.mime !== PREVIEW_HTML_MIME || isExpired(meta, clock())) throw notFound();
      const html = await store.getHtml(meta.id);
      if (html === undefined) throw new HttpError(409, 'preview_not_ready');
      if (html.status === 'failed') return { status: 200, body: { status: 'unavailable', code: 'conversion_failed' } };
      // 재개한 뒤에도 안정되지 않았으면 같은 재시도 한도 안에서 다시 읽는다. 끝내 안정되지 않아도 제출한다 — 웹은 POST를 한 번만 보내므로
      // 202만 주면 GET이 'none'(스냅샷 실패)을 본다. 중복 변환 1회는 낭비일 뿐 결과는 맞다.
      let read = await readStable(gate, () => snapshotState(meta.id));
      while (!isStable(gate, read) && read.tries < STABLE_READ_RETRIES) read = await readStable(gate, () => snapshotState(meta.id), read.tries + 1);
      const current = read.value;
      if (current.status === 'pending') return SNAPSHOT_PENDING;
      if (current.status !== 'none') return { status: 200, body: current };
      if (!availability.isAvailable()) {
        if (!(await availability.recheck())) throw previewUnavailable();
        return service.snapshot(await attachments.resolveAccess(userId, meta.id, 'read'), userId);
      }
      if (gate.state(snapshotKey(meta.id)) === 'unavailable') throw previewUnavailable();
      const allowed = quota.check(userId, 1, clock());
      if (!allowed.ok) throw new PreviewQuotaError(allowed.retryAfterSeconds);
      if (gate.submit(snapshotKey(meta.id), userId, snapshotJob(meta, userId)) === 'busy') throw new PreviewBusyError();
      return SNAPSHOT_PENDING;
    },
    close: () => gate.close(),
  };
  return service;
}
