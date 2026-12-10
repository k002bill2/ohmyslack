import {
  PREVIEW_DEADLINE_MS,
  PREVIEW_KILL_GRACE_MS,
  PREVIEW_POLL_INTERVAL_MS,
  PREVIEW_QUEUE_WAIT_MAX_MS,
  PREVIEW_UNAVAILABLE_CODES,
  attachmentPreviewResponseSchema,
  type AttachmentSnapshot,
  type PreviewErrorCode,
} from '../../../../../../packages/shared/src/index.js';
import { REQUEST_TIMEOUT_MS } from '../../../data/api.js';
import { createLatestRequests } from '../../../data/index.js';
import { TIMED_OUT, timer } from './preview-load.js';
import type { PreviewState } from './preview-state.js';

/**
 * 미리보기 변환 상태 조회·재조회(정본: TRD §6-1-2 (2)·(3)·(4), UI_STATES §2-21-3·§2-21-10 1).
 * 202 `pending`이면 서버 `Retry-After`(없으면 `PREVIEW_POLL_INTERVAL_MS`) 뒤 다시 묻고, 첫 202부터 `PREVIEW_POLL_GIVE_UP_MS`가 지나도
 * `pending`이면 멈추고 결과 미확인 실패로 보인다(정상 경로는 서버 504·503이 먼저 온다). 참고 출처: 일반 관념(폴링).
 */

/** TRD §6-1-2 (3) 「★5초」 — 서버 대기 상한·실행 마감·2차 마감을 다 기다린 뒤 웹이 더 기다리는 여유. */
export const PREVIEW_POLL_GIVE_UP_MARGIN_MS = 5_000;
/** 웹 재조회 중단 시점 = 대기 상한 + 실행 마감 + 2차 마감 + 여유(TRD §6-1-2 (3): 275 + 35 + 20 + 5 = 335초). */
export const PREVIEW_POLL_GIVE_UP_MS = PREVIEW_QUEUE_WAIT_MAX_MS + PREVIEW_DEADLINE_MS + PREVIEW_KILL_GRACE_MS + PREVIEW_POLL_GIVE_UP_MARGIN_MS;

/** 조회 1회 결과: 화면 상태로 끝났거나, 변환 중이라 `retryAfterMs` 뒤 다시 물어야 한다. */
export type PreviewPoll = { readonly kind: 'state'; readonly state: PreviewState } | { readonly kind: 'pending'; readonly retryAfterMs: number };

type PreviewFetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * 서버 오류 code → 웹 상태(UI_STATES §2-21-3) 표. 키가 shared `PREVIEW_ERROR_CODES` 전부라 코드가 늘면 여기서 타입 오류가 난다.
 * `status`가 표와 다르면(게이트웨이 응답 등) code가 같아도 일반 실패로 본다.
 */
const PREVIEW_ERROR_STATES: Readonly<Record<PreviewErrorCode, { readonly status: number; readonly state: PreviewState }>> = Object.freeze({
  preview_busy: { status: 503, state: { name: 'busy' } },
  preview_unavailable: { status: 503, state: { name: 'unavailable', code: 'preview_unavailable' } },
  preview_timeout: { status: 504, state: { name: 'unavailable', code: 'timeout' } },
  preview_quota_exceeded: { status: 429, state: { name: 'unavailable', code: 'quota_exceeded' } },
});

function isPreviewErrorCode(code: string | undefined): code is PreviewErrorCode {
  return code !== undefined && Object.hasOwn(PREVIEW_ERROR_STATES, code);
}

/** 오류 응답(2xx 밖) → 상태. 404는 만료·삭제·접근 상실(존재 은폐 — §2-0)이라 `expired`. */
export function previewErrorState(status: number, code: string | undefined): PreviewState {
  if (status === 404) return { name: 'expired' };
  if (isPreviewErrorCode(code)) {
    const mapped = PREVIEW_ERROR_STATES[code];
    if (mapped.status === status) return mapped.state;
  }
  return { name: 'failed', failure: code === undefined ? { status } : { status, code } };
}

/** `Retry-After` 정수 초 → ms. 없거나 정수 초 꼴이 아니면 `PREVIEW_POLL_INTERVAL_MS`. */
export function retryAfterMs(header: string | null): number {
  if (header === null || !/^\d+$/.test(header.trim())) return PREVIEW_POLL_INTERVAL_MS;
  return Number(header.trim()) * 1000;
}

/** shared enum 밖 `unavailable` code(새 서버 코드)는 스키마가 거부하므로 먼저 골라 `conversion_failed`로 본다(§2-21-3 「모르는 code」). */
function isUnknownUnavailable(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false;
  const { status, code } = body as { status?: unknown; code?: unknown };
  return status === 'unavailable' && !(PREVIEW_UNAVAILABLE_CODES as readonly unknown[]).includes(code);
}

const UNCONFIRMED_STATE: PreviewState = { name: 'failed', failure: { status: 'network', timedOut: true } };
const UNCONFIRMED: PreviewPoll = Object.freeze({ kind: 'state', state: UNCONFIRMED_STATE });

/** 2xx 본문 → 조회 결과. shared 계약과 다르면 결과를 확인하지 못한 것(`response_contract`와 같은 분류 — G-188 미확인). */
function successPoll(body: unknown, retryAfter: string | null): PreviewPoll {
  if (isUnknownUnavailable(body)) return { kind: 'state', state: { name: 'unavailable', code: 'conversion_failed' } };
  const parsed = attachmentPreviewResponseSchema.safeParse(body);
  if (!parsed.success) return UNCONFIRMED;
  const res = parsed.data;
  if (res.status === 'pending') return { kind: 'pending', retryAfterMs: retryAfterMs(retryAfter) };
  if (res.status === 'unavailable') return { kind: 'state', state: res.code === 'expired' ? { name: 'expired' } : { name: 'unavailable', code: res.code } };
  if (res.status === 'rendered') return { kind: 'state', state: { name: 'ready', content: { kind: 'html', snapshot: res.snapshot !== undefined } } };
  const pages = res.pages.map((p) => ({ pageNo: p.page_no, width: p.width, height: p.height }));
  const content = { kind: 'pages', pageCount: res.page_count, truncated: res.truncated, pages } as const;
  return { kind: 'state', state: { name: res.truncated ? 'partial' : 'ready', content } };
}

/** 2xx 본문 → 조회 결과 판정기(기본 `/preview` 본문, 스냅샷 재조회는 `readSnapshotStatus`). */
export type PollReader = (body: unknown, retryAfter: string | null) => PreviewPoll;

const SNAPSHOT_FAILED: PreviewPoll = { kind: 'state', state: { name: 'unavailable', code: 'conversion_failed' } };

/**
 * 스냅샷 상태(TRD §6-1-2 (8)) → 조회 결과: pending = 재조회, ready = 페이지 본문, unavailable(timeout·conversion_failed) = 실패.
 * `none`은 요청 뒤에는 작업이 사라졌다는 뜻(대기 상한·docker 불가) — 실패로 본다.
 */
export function snapshotPoll(snapshot: AttachmentSnapshot, retryAfter: string | null): PreviewPoll {
  if (snapshot.status === 'pending') return { kind: 'pending', retryAfterMs: retryAfterMs(retryAfter) };
  if (snapshot.status === 'ready') {
    const pages = snapshot.pages.map((p) => ({ pageNo: p.page_no, width: p.width, height: p.height }));
    const content = { kind: 'pages', pageCount: snapshot.page_count, truncated: snapshot.truncated, pages } as const;
    return { kind: 'state', state: { name: snapshot.truncated ? 'partial' : 'ready', content } };
  }
  if (snapshot.status === 'unavailable' && snapshot.code === 'timeout') return { kind: 'state', state: { name: 'unavailable', code: 'timeout' } };
  return SNAPSHOT_FAILED;
}

/** 스냅샷 재조회(`GET /preview`의 `rendered.snapshot`): 필드가 없거나(기능이 도중에 꺼짐) 계약과 다르면 실패로 본다. */
export const readSnapshotStatus: PollReader = (body, retryAfter) => {
  const parsed = attachmentPreviewResponseSchema.safeParse(body);
  if (!parsed.success || parsed.data.status !== 'rendered' || parsed.data.snapshot === undefined) return SNAPSHOT_FAILED;
  return snapshotPoll(parsed.data.snapshot, retryAfter);
};

async function jsonOrNull(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function errorCodeOf(body: unknown): string | undefined {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * `GET /preview` 1회(같은 출처 쿠키, `no-store`). 시간 상한 `REQUEST_TIMEOUT_MS`는 결과 미확인 실패, 응답 없는 오류는 네트워크 실패.
 * 중단(signal)은 그대로 던진다 — 호출자의 `createLatestRequests`가 버린다.
 */
export async function fetchPreviewStatus(url: string, signal: AbortSignal, fetchFn: PreviewFetch = (u, i) => fetch(u, i), read: PollReader = successPoll): Promise<PreviewPoll> {
  const limit = timer(REQUEST_TIMEOUT_MS);
  try {
    const request = fetchFn(url, { credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' }, signal }).then(async (res) => ({
      res,
      body: await jsonOrNull(res),
    }));
    const outcome = await Promise.race([request, limit.done]);
    if (outcome === TIMED_OUT) return UNCONFIRMED;
    const { res, body } = outcome;
    if (res.ok) return read(body, res.headers.get('retry-after'));
    return { kind: 'state', state: previewErrorState(res.status, errorCodeOf(body)) };
  } catch (err) {
    if (signal.aborted) throw err;
    return { kind: 'state', state: { name: 'failed', failure: { status: 'network' } } };
  } finally {
    limit.clear();
  }
}

/** `/preview`가 내는 본문 종류: 문서 PNG 페이지(`pages`) 또는 정화 HTML(`html`, `PREVIEW_HTML_MIME`). */
export type PolledContentKind = 'pages' | 'html';

/**
 * 첨부 형식이 기대하는 본문 종류와 다른 준비 응답(문서에 `rendered`, HTML에 페이지 `ready`)은 계약 불일치 — 결과 미확인 실패로 본다
 * (스키마 불일치와 같은 분류, G-188). PDF 뷰어가 `/render` iframe을 붙이거나 HTML 뷰어가 페이지를 그리지 않게 한다.
 */
export function expectContent(state: PreviewState, expected: PolledContentKind): PreviewState {
  return 'content' in state && state.content.kind !== expected ? UNCONFIRMED_STATE : state;
}

export interface PreviewPoller {
  /** 진행 중 요청·재조회 타이머를 끊고 처음부터 다시 묻는다(열기·「다시 시도」). */
  readonly start: () => void;
  /** 첫 조회 없이 `retryAfterMs` 뒤 재조회부터(호출자가 이미 `pending`을 받음). 그동안 `converting`. */
  readonly resume: (retryAfterMs: number) => void;
  /** 진행 중 요청·재조회 타이머를 모두 끊는다(닫기·카드 전환). 늦게 도착한 응답은 반영되지 않는다(REVIEW 3.13). */
  readonly stop: () => void;
}

/**
 * 재조회 루프. 요청은 `createLatestRequests` 한 키로만 내므로 새 요청·`stop` 뒤 늦게 온 이전 응답은 `onState`에 닿지 않는다.
 * 타이머도 `stop`이 끊는다 — 닫은 뒤 재조회 요청 0(UI-PV-14).
 */
export function createPreviewPoller(url: string, onState: (state: PreviewState) => void, fetchFn?: PreviewFetch, read?: PollReader): PreviewPoller {
  const requests = createLatestRequests<'status'>();
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  const clearPoll = () => {
    clearTimeout(pollTimer);
    pollTimer = undefined;
  };
  const poll = (since: number | null) => {
    const request = requests.start('status');
    void fetchPreviewStatus(url, request.signal, fetchFn, read).then(
      (result) =>
        request.settle(() => {
          if (result.kind === 'state') return onState(result.state);
          const started = since ?? Date.now();
          const left = started + PREVIEW_POLL_GIVE_UP_MS - Date.now();
          if (left <= 0) return onState(UNCONFIRMED_STATE);
          onState({ name: 'converting' });
          pollTimer = setTimeout(() => {
            pollTimer = undefined;
            poll(started);
          }, Math.min(result.retryAfterMs, left));
        }),
      () => undefined,
    );
  };
  const stop = () => {
    clearPoll();
    requests.abortAll();
  };
  return Object.freeze({
    start: () => {
      stop();
      poll(null);
    },
    /** 이미 한 번 `pending`을 받은 뒤(스냅샷 요청 응답) 재조회부터 시작한다 — 첫 요청 없이 `retryAfterMs` 뒤 조회. */
    resume: (retryAfter: number) => {
      stop();
      const started = Date.now();
      onState({ name: 'converting' });
      pollTimer = setTimeout(() => {
        pollTimer = undefined;
        poll(started);
      }, retryAfter);
    },
    stop,
  });
}

/** 보이는 면적(px²)이 가장 큰 페이지 번호(같으면 앞 페이지). 보이는 페이지가 없으면 null — UI_STATES §2-21-2 「페이지 n / N」. */
export function largestVisiblePage(areas: ReadonlyMap<number, number>): number | null {
  let best: number | null = null;
  let bestArea = 0;
  for (const [page, area] of [...areas].sort(([a], [b]) => a - b)) {
    if (area > bestArea) {
      best = page;
      bestArea = area;
    }
  }
  return best;
}
