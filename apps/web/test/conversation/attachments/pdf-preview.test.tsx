/**
 * FR-OPS-10 S2 웹(UI_STATES §2-21, COPY_GAPS G-179–G-194, TRD §6-1-2 (2)(3)(4)): PDF 카드 → CMP-42 뷰어 → `/preview` 재조회 → 페이지 PNG 목록.
 * 바이트는 JS로 받지 않는다 — 페이지는 `<img src>`가 직접(B7). 재조회는 createLatestRequests(REVIEW 3.13), 닫으면 타이머·요청 모두 끊는다.
 * 참고 출처: 일반 관념(폴링·이미지 지연 로드).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ATTACHMENT_DOC_MIMES,
  PREVIEW_ERROR_CODES,
  PREVIEW_POLL_INTERVAL_MS,
  type AttachmentView,
} from '../../../../../packages/shared/src/index.js';
import { DocumentAttachment } from '../../../src/features/conversation/attachments/DocumentAttachment.js';
import { DocumentPreviewView, type PreviewState } from '../../../src/features/conversation/attachments/DocumentPreview.js';
import { PREVIEW_PAGE_MIMES, previewKindOf } from '../../../src/features/conversation/attachments/preview-load.js';
import {
  PREVIEW_POLL_GIVE_UP_MS,
  createPreviewPoller,
  largestVisiblePage,
  previewErrorState,
} from '../../../src/features/conversation/attachments/preview-status.js';
import { routeRequest } from '../../../src/features/pwa/sw-routing.js';
import { ATTACHMENT_COPY, DOCUMENT_PREVIEW_COPY, ERROR_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

/* ── 가짜 IntersectionObserver: 지연 로드(rootMargin)·보이는 면적(threshold) 두 관찰자를 구분한다 ── */
type IoCallback = (entries: IntersectionObserverEntry[], observer: IntersectionObserver) => void;
class FakeIO {
  static all: FakeIO[] = [];
  readonly targets = new Set<Element>();
  constructor(
    readonly callback: IoCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    FakeIO.all.push(this);
  }
  observe(el: Element) {
    this.targets.add(el);
  }
  unobserve(el: Element) {
    this.targets.delete(el);
  }
  disconnect() {
    this.targets.clear();
  }
  takeRecords() {
    return [];
  }
}
const loaderIo = () => FakeIO.all.filter((o) => o.options.rootMargin !== undefined && o.targets.size > 0).at(-1);
const viewerIo = () => FakeIO.all.filter((o) => Array.isArray(o.options.threshold) && o.targets.size > 0).at(-1);
function slot(n: number): HTMLElement {
  const el = document.querySelector<HTMLElement>(`.doc-preview-page[data-page="${n}"]`);
  if (el === null) throw new Error(`페이지 자리 없음: ${n}`);
  return el;
}
function fire(io: FakeIO | undefined, items: readonly { readonly n: number; readonly area: number }[]) {
  if (io === undefined) throw new Error('관찰자 없음');
  const entries = items.map(({ n, area }) => ({
    target: slot(n),
    isIntersecting: area > 0,
    intersectionRatio: area > 0 ? 1 : 0,
    intersectionRect: { width: area, height: 1 },
  })) as unknown as IntersectionObserverEntry[];
  act(() => io.callback(entries, io as unknown as IntersectionObserver));
}

/* ── 가짜 fetch: /preview 응답 큐 ── */
type Reply = { readonly status: number; readonly body?: unknown; readonly retryAfter?: string } | { readonly offline: true } | Promise<Response>;
let replies: Reply[] = [];
let calls: string[] = [];
function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      const next = replies.shift();
      if (next === undefined) throw new Error(`응답 없음: ${url}`);
      if (next instanceof Promise) return next;
      if ('offline' in next) throw new TypeError('offline');
      const headers = new Headers({ 'content-type': 'application/json' });
      if (next.retryAfter !== undefined) headers.set('retry-after', next.retryAfter);
      return new Response(next.body === undefined ? null : JSON.stringify(next.body), { status: next.status, headers });
    }),
  );
}
const pending = (retryAfter = '1'): Reply => ({ status: 202, body: { status: 'pending' }, retryAfter });
const ready = (count: number, truncated = false): Reply => ({
  status: 200,
  body: { status: 'ready', page_count: count, truncated, pages: Array.from({ length: count }, (_, i) => ({ page_no: i + 1, width: 1131, height: 1600 })) },
});
const errorReply = (status: number, code?: string): Reply => ({ status, ...(code === undefined ? {} : { body: { error: { code, request_id: 'r' } } }) });

beforeEach(() => {
  vi.useFakeTimers();
  FakeIO.all = [];
  vi.stubGlobal('IntersectionObserver', FakeIO);
  replies = [];
  calls = [];
  stubFetch();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

function pdf(over: Partial<AttachmentView> = {}): AttachmentView {
  return attachment({ mime: 'application/pdf', filename: '운용보고서.pdf', has_macros: false, byte_size: 3_800_000, ...over });
}

function previewButton(): HTMLElement {
  const found = screen.getAllByRole('button').find((b) => b.classList.contains('doc-preview-open'));
  if (found === undefined) throw new Error('미리보기 버튼 없음');
  return found;
}

async function openPdf(view: AttachmentView = pdf()) {
  render(<DocumentAttachment attachment={view} />);
  const button = previewButton();
  button.focus();
  await act(async () => {
    fireEvent.click(button);
  });
  await flush();
  return button;
}

const dialog = () => screen.getByRole('dialog');
const region = () => dialog().querySelector('.doc-preview-body') as HTMLElement;
const state = () => dialog().querySelector('.doc-preview')?.getAttribute('data-state');
const code = () => dialog().querySelector('.doc-preview')?.getAttribute('data-code');
const status = () => dialog().querySelector('[role="status"]')?.textContent;
const statusCalls = () => calls.filter((u) => u.endsWith('/preview')).length;
const imgs = () => [...dialog().querySelectorAll<HTMLImageElement>('.doc-preview-page img')];

describe('FR-OPS-10 PDF 미리보기(S2 웹)', () => {
  it('FR-OPS-10 PDF 카드만 미리보기 버튼이 있고 202는 Retry-After 간격으로 재조회해 ready면 페이지 이미지를 지연 로드하며 닫으면 재조회를 멈춘다', async () => {
    replies = [pending('2'), ready(3)];
    const button = await openPdf();
    expect(calls[0]).toMatch(/^\/api\/attachments\/[0-9a-f-]+\/preview$/);
    expect(state()).toBe('converting');
    expect(region().textContent).toContain(DOCUMENT_PREVIEW_COPY.converting);
    // Retry-After: 2 → 2초 전에는 재조회 0, 2초에 1회.
    await flush(1999);
    expect(statusCalls()).toBe(1);
    await flush(1);
    expect(statusCalls()).toBe(2);
    expect(state()).toBe('ready');
    // 처음엔 1쪽만 이미지(바이트는 img src가 직접 — JS fetch는 /preview뿐).
    expect(imgs().map((i) => i.getAttribute('src'))).toEqual([calls[0]?.replace(/\/preview$/, '/preview/pages/1')]);
    expect(calls.every((u) => u.endsWith('/preview'))).toBe(true);
    // 닫으면 포커스는 카드 버튼, 이후 재조회 0.
    fireEvent.keyDown(region(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    await flush(60_000);
    expect(statusCalls()).toBe(2);
  });

  it('UI-PV-1 PDF·Office 카드만 미리보기 버튼(웹 대상 목록 상수 하나로 판정, S3) — HWP는 버튼 0이고 목록에 한 줄 추가하면 같은 판정을 탄다', () => {
    for (const mime of ATTACHMENT_DOC_MIMES) {
      const listed = (PREVIEW_PAGE_MIMES as readonly string[]).includes(mime);
      expect(previewKindOf(mime)).toBe(listed ? 'pages' : null);
      render(<DocumentAttachment attachment={pdf({ mime, filename: 'x.bin' })} />);
      expect(screen.queryAllByRole('button').filter((b) => b.classList.contains('doc-preview-open'))).toHaveLength(listed ? 1 : 0);
      cleanup();
    }
    // S3: 문서 9종(12 MIME) 중 HWP 2종(S4)을 뺀 전부 — PDF + Word·Excel·PowerPoint(OOXML·매크로 OOXML·OLE).
    const hwp: readonly string[] = ['application/hwp+zip', 'application/x-hwp'];
    expect([...PREVIEW_PAGE_MIMES].sort()).toEqual(ATTACHMENT_DOC_MIMES.filter((mime) => !hwp.includes(mime)).sort());
    render(<DocumentAttachment attachment={pdf()} />);
    const button = previewButton();
    expect(button.getAttribute('aria-label')).toBe('운용보고서.pdf 미리보기, PDF, 3.6MB');
    expect(button.querySelector('[role="status"]')).toBeNull();
    expect(button.contains(screen.getByRole('link'))).toBe(false);
    cleanup();
    render(<DocumentAttachment attachment={pdf({ expired: true })} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('FR-OPS-10 Office 매크로 문서(S3) — 카드에서 열면 같은 페이지 뷰로 ready 쪽 이미지를 그리고 뷰어 머리에 「매크로 포함」 표지가 붙는다', async () => {
    replies = [ready(2)];
    await openPdf(attachment({ mime: 'application/vnd.ms-word.document.macroEnabled.12', filename: '결재.docm', has_macros: true, byte_size: 120_000 }));
    expect(state()).toBe('ready');
    expect(imgs()).toHaveLength(1);
    expect(dialog().querySelector('.doc-macros')?.textContent).toBe(ATTACHMENT_COPY.macros);
  });

  it('UI-PV-10 pending 2회 → role=status 텍스트 변경 1회(G-180), 이어 ready → G-193 1회 — 상태 요소는 열 때부터 빈 채로 마운트', async () => {
    let releaseFirst!: (r: Response) => void;
    replies = [new Promise<Response>((r) => (releaseFirst = r)), pending(), ready(1)];
    render(<DocumentAttachment attachment={pdf()} />);
    await act(async () => {
      fireEvent.click(previewButton());
    });
    const live = dialog().querySelector('[role="status"]') as HTMLElement;
    expect(live.textContent).toBe('');
    const seen: string[] = [];
    const observer = new MutationObserver(() => seen.push(live.textContent ?? ''));
    observer.observe(live, { childList: true, characterData: true, subtree: true });
    await act(async () => releaseFirst(new Response(JSON.stringify({ status: 'pending' }), { status: 202, headers: { 'retry-after': '1' } })));
    await flush();
    await flush(PREVIEW_POLL_INTERVAL_MS);
    expect(statusCalls()).toBe(2);
    await flush(PREVIEW_POLL_INTERVAL_MS);
    await flush();
    observer.disconnect();
    expect(seen.filter((t, i) => t !== seen[i - 1])).toEqual([DOCUMENT_PREVIEW_COPY.converting, DOCUMENT_PREVIEW_COPY.ready]);
    expect(state()).toBe('ready');
  });

  it('UI-PV-10 처음부터 ready면 낭독 0, pending 뒤 busy·처음부터 unavailable도 원인 문장 1회', async () => {
    replies = [ready(1)];
    await openPdf();
    expect(status()).toBe('');
    cleanup();
    replies = [pending(), errorReply(503, 'preview_busy')];
    await openPdf();
    await flush(PREVIEW_POLL_INTERVAL_MS);
    expect(state()).toBe('busy');
    expect(status()).toBe(DOCUMENT_PREVIEW_COPY.busy);
    cleanup();
    replies = [{ status: 200, body: { status: 'unavailable', code: 'encrypted' } }];
    await openPdf();
    expect(status()).toBe(DOCUMENT_PREVIEW_COPY.unavailable.encrypted[0]);
  });

  it('UI-PV-11 unavailable 코드 4종·모르는 코드 → G-185 + 「원본 받기」 download 링크, 200 expired·404 → G-61·머리 「받기」 0', async () => {
    const cases: readonly [unknown, string, string][] = [
      ['unsupported', 'unsupported', DOCUMENT_PREVIEW_COPY.unavailable.unsupported[0]],
      ['encrypted', 'encrypted', DOCUMENT_PREVIEW_COPY.unavailable.encrypted[0]],
      ['conversion_failed', 'conversion_failed', DOCUMENT_PREVIEW_COPY.unavailable.conversion_failed[0]],
      ['새_코드', 'conversion_failed', DOCUMENT_PREVIEW_COPY.unavailable.conversion_failed[0]],
    ];
    for (const [sent, dataCode, cause] of cases) {
      const view = pdf();
      replies = [{ status: 200, body: { status: 'unavailable', code: sent } }];
      await openPdf(view);
      expect(state()).toBe('unavailable');
      expect(code()).toBe(dataCode);
      expect(region().textContent).toContain(cause);
      const original = within(region()).getByRole('link');
      expect(original.getAttribute('href')).toBe(`/api/attachments/${view.id}`);
      expect(original.hasAttribute('download')).toBe(true);
      cleanup();
    }
    for (const reply of [{ status: 200, body: { status: 'unavailable', code: 'expired' } }, errorReply(404, 'not_found')]) {
      replies = [reply];
      await openPdf();
      expect(state()).toBe('expired');
      expect(region().textContent).toContain(ATTACHMENT_COPY.expired);
      expect(dialog().querySelector('.dialog-header a[download]')).toBeNull();
      cleanup();
    }
  });

  it('UI-PV-12 503 preview_busy → G-187 + 「다시 시도」, 누르면 요청 +1·loading·포커스 본문 영역', async () => {
    let release!: (r: Response) => void;
    replies = [errorReply(503, 'preview_busy'), new Promise<Response>((r) => (release = r))];
    await openPdf();
    expect(state()).toBe('busy');
    expect(region().textContent).toContain(DOCUMENT_PREVIEW_COPY.busy);
    await act(async () => {
      fireEvent.click(within(region()).getByRole('button', { name: ATTACHMENT_COPY.retry }));
    });
    expect(statusCalls()).toBe(2);
    expect(state()).toBe('loading');
    expect(document.activeElement).toBe(region());
    await act(async () => release(new Response(JSON.stringify({ status: 'pending' }), { status: 202 })));
    expect(state()).toBe('converting');
  });

  it('UI-PV-13 429 preview_quota_exceeded·503 preview_unavailable·504 preview_timeout은 unavailable 문구 + 「원본 받기」, 다른 429·5xx·네트워크는 G-188 + 「다시 시도」, 시간 초과는 미확인, 400·403은 다시 시도 0', async () => {
    const mapped: readonly [Reply, string, readonly [string, string]][] = [
      [errorReply(429, 'preview_quota_exceeded'), 'quota_exceeded', DOCUMENT_PREVIEW_COPY.unavailable.quota_exceeded],
      [errorReply(503, 'preview_unavailable'), 'preview_unavailable', DOCUMENT_PREVIEW_COPY.unavailable.preview_unavailable],
      [errorReply(504, 'preview_timeout'), 'timeout', DOCUMENT_PREVIEW_COPY.unavailable.timeout],
    ];
    for (const [reply, dataCode, [cause, hint]] of mapped) {
      replies = [reply];
      await openPdf();
      expect(state()).toBe('unavailable');
      expect(code()).toBe(dataCode);
      expect(region().textContent).toContain(cause);
      expect(region().textContent).toContain(hint);
      expect(within(region()).getByRole('link').textContent).toBe(DOCUMENT_PREVIEW_COPY.downloadOriginal);
      expect(within(region()).queryByRole('button')).toBeNull();
      cleanup();
    }
    const retryable: readonly [Reply, string][] = [
      [errorReply(429, 'rate_limited'), `${DOCUMENT_PREVIEW_COPY.failed} ${ERROR_COPY.rateLimited}`],
      [errorReply(500), `${DOCUMENT_PREVIEW_COPY.failed} ${ERROR_COPY.server}`],
      [errorReply(502), `${DOCUMENT_PREVIEW_COPY.failed} ${ERROR_COPY.server}`],
      [{ offline: true }, `${DOCUMENT_PREVIEW_COPY.failed} ${ERROR_COPY.network}`],
    ];
    for (const [reply, text] of retryable) {
      replies = [reply];
      await openPdf();
      expect(state()).toBe('failed');
      expect(region().textContent).toContain(text);
      expect(within(region()).getByRole('button', { name: ATTACHMENT_COPY.retry })).toBeTruthy();
      cleanup();
    }
    replies = [new Promise<Response>(() => undefined)];
    await openPdf();
    await flush(20_000);
    expect(state()).toBe('failed');
    expect(region().textContent).toContain(DOCUMENT_PREVIEW_COPY.unconfirmed);
    cleanup();
    for (const s of [400, 403]) {
      replies = [errorReply(s)];
      await openPdf();
      expect(state()).toBe('failed');
      expect(within(region()).queryByRole('button')).toBeNull();
      expect(within(region()).getByRole('link').textContent).toBe(DOCUMENT_PREVIEW_COPY.downloadOriginal);
      cleanup();
    }
  });

  it('UI-PV-13 서버 오류 code → 웹 상태 매핑은 표 하나 — shared PREVIEW_ERROR_CODES 전부가 일반 실패가 아닌 상태로 간다', () => {
    const expected: Record<string, PreviewState> = {
      preview_busy: { name: 'busy' },
      preview_unavailable: { name: 'unavailable', code: 'preview_unavailable' },
      preview_timeout: { name: 'unavailable', code: 'timeout' },
      preview_quota_exceeded: { name: 'unavailable', code: 'quota_exceeded' },
    };
    const status: Record<string, number> = { preview_busy: 503, preview_unavailable: 503, preview_timeout: 504, preview_quota_exceeded: 429 };
    for (const c of PREVIEW_ERROR_CODES) expect(previewErrorState(status[c] ?? 0, c)).toEqual(expected[c]);
    // 본문 없는 게이트웨이 503·504는 일반 실패(재시도 가능).
    expect(previewErrorState(503, undefined)).toEqual({ name: 'failed', failure: { status: 503 } });
    expect(previewErrorState(504, undefined)).toEqual({ name: 'failed', failure: { status: 504 } });
  });

  it('UI-PV-14 「다시 시도」 뒤 이전 요청 응답이 늦게 와도 상태 불변', async () => {
    let releaseOld!: (r: Response) => void;
    let releaseNew!: (r: Response) => void;
    replies = [new Promise<Response>((r) => (releaseOld = r)), new Promise<Response>((r) => (releaseNew = r))];
    await openPdf();
    await flush(20_000);
    expect(state()).toBe('failed');
    await act(async () => {
      fireEvent.click(within(region()).getByRole('button', { name: ATTACHMENT_COPY.retry }));
    });
    expect(statusCalls()).toBe(2);
    expect(state()).toBe('loading');
    await act(async () => releaseOld(new Response(JSON.stringify({ status: 'ready', page_count: 1, truncated: false, pages: [{ page_no: 1, width: 10, height: 10 }] }), { status: 200 })));
    await flush();
    expect(state()).toBe('loading');
    await act(async () => releaseNew(new Response(JSON.stringify({ status: 'pending' }), { status: 202 })));
    await flush();
    expect(state()).toBe('converting');
  });

  it('UI-PV-14 재조회 루프를 다시 시작하면 진행 중이던 이전 조회 응답은 onState에 닿지 않는다', async () => {
    const releases: ((r: Response) => void)[] = [];
    const fetchFn = vi.fn(() => new Promise<Response>((r) => releases.push(r)));
    const seen: PreviewState[] = [];
    const poller = createPreviewPoller('/api/attachments/a/preview', (s) => seen.push(s), fetchFn);
    poller.start();
    poller.start();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await act(async () => releases[0]?.(new Response(JSON.stringify({ status: 'unavailable', code: 'encrypted' }), { status: 200 })));
    expect(seen).toEqual([]);
    await act(async () => releases[1]?.(new Response(JSON.stringify({ status: 'unavailable', code: 'unsupported' }), { status: 200 })));
    expect(seen).toEqual([{ name: 'unavailable', code: 'unsupported' }]);
    poller.stop();
  });

  it('UI-PV-14 닫은 뒤 도착한 응답은 반영되지 않고 닫은 뒤 재조회 요청 0', async () => {
    let releaseOld!: (r: Response) => void;
    replies = [errorReply(503, 'preview_busy'), new Promise<Response>((r) => (releaseOld = r)), pending()];
    await openPdf();
    const retry = () => fireEvent.click(within(region()).getByRole('button', { name: ATTACHMENT_COPY.retry }));
    await act(async () => retry());
    expect(state()).toBe('loading');
    // 응답 전 닫기 → 늦게 온 이전 응답은 버린다.
    fireEvent.keyDown(region(), { key: 'Escape' });
    await act(async () => releaseOld(new Response(JSON.stringify({ status: 'ready', page_count: 1, truncated: false, pages: [{ page_no: 1, width: 10, height: 10 }] }), { status: 200 })));
    expect(screen.queryByRole('dialog')).toBeNull();
    // 다시 열면 새 요청(pending)만 반영된다.
    await act(async () => {
      fireEvent.click(previewButton());
    });
    await flush();
    expect(state()).toBe('converting');
    fireEvent.keyDown(region(), { key: 'Escape' });
    const before = statusCalls();
    await flush(60_000);
    expect(statusCalls()).toBe(before);
  });

  it('202가 TRD 재조회 중단 시점(PREVIEW_POLL_GIVE_UP_MS)까지 이어지면 재조회를 멈추고 G-188 미확인 문장', async () => {
    replies = Array.from({ length: 400 }, () => pending('1'));
    await openPdf();
    await flush(PREVIEW_POLL_GIVE_UP_MS + 1000);
    expect(state()).toBe('failed');
    expect(region().textContent).toContain(DOCUMENT_PREVIEW_COPY.unconfirmed);
    const n = statusCalls();
    await flush(10_000);
    expect(statusCalls()).toBe(n);
    expect(PREVIEW_POLL_GIVE_UP_MS).toBe(335_000);
  });

  it('Retry-After가 없거나 숫자가 아니면 PREVIEW_POLL_INTERVAL_MS 간격', async () => {
    replies = [{ status: 202, body: { status: 'pending' } }, { status: 202, body: { status: 'pending' }, retryAfter: 'soon' }, ready(1)];
    await openPdf();
    await flush(PREVIEW_POLL_INTERVAL_MS - 1);
    expect(statusCalls()).toBe(1);
    await flush(1);
    expect(statusCalls()).toBe(2);
    await flush(PREVIEW_POLL_INTERVAL_MS);
    expect(statusCalls()).toBe(3);
    expect(state()).toBe('ready');
  });

  it('UI-PV-7 12쪽 ready: 열 때 1쪽만 요청하고 근처에 들어온 쪽만 더 요청, 끝까지 보면 12개, alt G-182·lazy·async·서버 크기 속성', async () => {
    replies = [ready(12)];
    const view = pdf();
    await openPdf(view);
    expect(imgs()).toHaveLength(1);
    expect(dialog().querySelectorAll('.doc-preview-page')).toHaveLength(12);
    const loader = loaderIo();
    expect(loader?.options.root).toBe(region());
    expect(loader?.options.rootMargin).toBe('100% 0px');
    fire(loader, [{ n: 2, area: 1 }, { n: 3, area: 1 }]);
    expect(imgs()).toHaveLength(3);
    fire(loader, Array.from({ length: 12 }, (_, i) => ({ n: i + 1, area: 1 })));
    expect(imgs()).toHaveLength(12);
    imgs().forEach((img, i) => {
      expect(img.getAttribute('alt')).toBe(DOCUMENT_PREVIEW_COPY.pageAlt('운용보고서.pdf', i + 1));
      expect(img.getAttribute('src')).toBe(`/api/attachments/${view.id}/preview/pages/${i + 1}`);
      expect(img.getAttribute('loading')).toBe('lazy');
      expect(img.getAttribute('decoding')).toBe('async');
      expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual(['1131', '1600']);
      expect(img.hasAttribute('style')).toBe(false);
    });
  });

  it('UI-PV-8 보이는 면적이 가장 큰 페이지가 메타 「페이지 n / 12」, 그 요소 aria-live=off', async () => {
    replies = [ready(12)];
    await openPdf();
    const pageOf = () => dialog().querySelector('.doc-preview-page-of') as HTMLElement;
    expect(pageOf().textContent).toBe(DOCUMENT_PREVIEW_COPY.pageOf(1, 12));
    expect(pageOf().getAttribute('aria-live')).toBe('off');
    fire(viewerIo(), [{ n: 1, area: 100 }, { n: 2, area: 300 }]);
    expect(pageOf().textContent).toBe(DOCUMENT_PREVIEW_COPY.pageOf(2, 12));
    fire(viewerIo(), [{ n: 1, area: 0 }, { n: 2, area: 50 }, { n: 3, area: 400 }]);
    expect(pageOf().textContent).toBe(DOCUMENT_PREVIEW_COPY.pageOf(3, 12));
    expect(largestVisiblePage(new Map([[4, 10], [5, 10], [6, 3]]))).toBe(4);
    expect(largestVisiblePage(new Map())).toBeNull();
  });

  it('UI-PV-9 truncated → 마지막 페이지 뒤 G-183 role=note 1개·data-state=partial, 페이지 이미지 실패 → 그 자리 G-191 + 다시 시도(그 페이지만, 포커스 그 자리)', async () => {
    replies = [ready(2, true)];
    await openPdf();
    expect(state()).toBe('partial');
    const notes = within(region()).getAllByRole('note');
    expect(notes.map((n) => n.textContent)).toEqual([DOCUMENT_PREVIEW_COPY.truncatedPages(2)]);
    expect(slot(2).compareDocumentPosition(notes[0] as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();

    replies = [ready(2)];
    await openPdf();
    expect(state()).toBe('ready');
    const queried = statusCalls();
    const first = imgs()[0] as HTMLImageElement;
    replies = [ready(2)];
    act(() => {
      fireEvent.error(first);
    });
    await flush();
    expect(state()).toBe('partial');
    expect(slot(1).textContent).toContain(DOCUMENT_PREVIEW_COPY.pageFailed(1));
    expect(imgs()).toHaveLength(0);
    act(() => {
      fireEvent.click(within(slot(1)).getByRole('button', { name: ATTACHMENT_COPY.retry }));
    });
    expect(document.activeElement).toBe(slot(1));
    expect(imgs()).toHaveLength(1);
    expect(state()).toBe('ready');
    // 쪽 오류 재확인 1회(만료 아님)만 — 쪽 「다시 시도」 자체는 /preview를 다시 부르지 않는다.
    expect(statusCalls()).toBe(queried + 1);
  });

  it('쪽 이미지 오류 → /preview 1회 재확인: 404·unavailable expired면 뷰어 전체 expired(G-61)', async () => {
    replies = [ready(2)];
    await openPdf();
    const queried = statusCalls();
    replies = [errorReply(404)];
    act(() => {
      fireEvent.error(imgs()[0] as HTMLImageElement);
    });
    await flush();
    expect(statusCalls()).toBe(queried + 1);
    expect(state()).toBe('expired');
    expect(region().textContent).toContain(ATTACHMENT_COPY.expired);
    cleanup();

    replies = [ready(2)];
    await openPdf();
    replies = [{ status: 200, body: { status: 'unavailable', code: 'expired' } }];
    act(() => {
      fireEvent.error(imgs()[0] as HTMLImageElement);
    });
    await flush();
    expect(state()).toBe('expired');
  });

  it('쪽 이미지 오류 → 재확인이 만료가 아니면 쪽 자리 G-191 유지, 진행 중 재확인에 합류하고 뷰어당 1회만', async () => {
    replies = [ready(3)];
    await openPdf();
    fire(loaderIo(), [{ n: 2, area: 1 }]);
    const queried = statusCalls();
    let answer: (res: Response) => void = () => undefined;
    replies = [new Promise<Response>((resolve) => (answer = resolve))];
    act(() => {
      fireEvent.error(imgs()[0] as HTMLImageElement);
    });
    act(() => {
      fireEvent.error(imgs()[0] as HTMLImageElement);
    });
    await flush();
    expect(statusCalls()).toBe(queried + 1);
    await act(async () => {
      answer(new Response(JSON.stringify({ status: 'ready', page_count: 3, truncated: false, pages: [] }), { status: 500 }));
    });
    await flush();
    expect(state()).toBe('partial');
    expect(slot(1).textContent).toContain(DOCUMENT_PREVIEW_COPY.pageFailed(1));
    expect(slot(2).textContent).toContain(DOCUMENT_PREVIEW_COPY.pageFailed(2));
    act(() => {
      fireEvent.click(within(slot(1)).getByRole('button', { name: ATTACHMENT_COPY.retry }));
    });
    act(() => {
      fireEvent.error(imgs()[0] as HTMLImageElement);
    });
    await flush();
    expect(statusCalls()).toBe(queried + 1);
    expect(slot(1).textContent).toContain(DOCUMENT_PREVIEW_COPY.pageFailed(1));
  });

  it('쪽 이미지 오류 재확인 중 닫으면 늦은 404 응답은 반영되지 않는다(REVIEW 3.13)', async () => {
    replies = [ready(2)];
    await openPdf();
    let answer: (res: Response) => void = () => undefined;
    replies = [new Promise<Response>((resolve) => (answer = resolve))];
    act(() => {
      fireEvent.error(imgs()[0] as HTMLImageElement);
    });
    await flush();
    act(() => {
      fireEvent.keyDown(dialog(), { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => {
      answer(new Response(null, { status: 404 }));
    });
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(previewButton()).toBeTruthy();
  });

  it('UI-PV-18 페이지형 ready·partial도 data-state가 §2-21-3 첫 열과 같다', () => {
    const view = pdf();
    const pages = [{ pageNo: 1, width: 100, height: 141 }];
    const cases: readonly [PreviewState, string][] = [
      [{ name: 'ready', content: { kind: 'pages', pageCount: 1, truncated: false, pages } }, 'ready'],
      [{ name: 'partial', content: { kind: 'pages', pageCount: 1, truncated: true, pages } }, 'partial'],
      [{ name: 'unavailable', code: 'quota_exceeded' }, 'unavailable'],
    ];
    for (const [s, name] of cases) {
      render(<DocumentPreviewView attachment={view} state={s} onRetry={vi.fn()} onClose={vi.fn()} announce="" />);
      expect(dialog().querySelector('.doc-preview')?.getAttribute('data-state')).toBe(name);
      cleanup();
    }
  });

  it('review3 P3-1 다시 불러오면(loading → 새 ready) 이전 쪽 실패 수·현재 쪽을 버린다 — ready 첫 렌더부터 data-state ≠ partial, 「페이지 1 / n」', () => {
    const pages = [{ pageNo: 1, width: 100, height: 141 }, { pageNo: 2, width: 100, height: 141 }];
    const readyState = (): PreviewState => ({ name: 'ready', content: { kind: 'pages', pageCount: 2, truncated: false, pages } });
    const props = { attachment: pdf(), onRetry: vi.fn(), onClose: vi.fn(), announce: '' };
    const { rerender } = render(<DocumentPreviewView {...props} state={readyState()} />);
    const pageOf = () => dialog().querySelector('.doc-preview-page-of')?.textContent;
    fire(viewerIo(), [{ n: 1, area: 10 }, { n: 2, area: 300 }]);
    act(() => {
      fireEvent.error(imgs()[0] as HTMLImageElement);
    });
    expect(state()).toBe('partial');
    expect(pageOf()).toBe(DOCUMENT_PREVIEW_COPY.pageOf(2, 2));
    rerender(<DocumentPreviewView {...props} state={{ name: 'loading' }} />);
    const root = dialog().querySelector('.doc-preview') as HTMLElement;
    const shown: (string | null)[] = [];
    const observer = new MutationObserver((records) => shown.push(...records.map((r) => r.oldValue)));
    observer.observe(root, { attributes: true, attributeFilter: ['data-state'], attributeOldValue: true });
    rerender(<DocumentPreviewView {...props} state={readyState()} />);
    shown.push(...observer.takeRecords().map((r) => r.oldValue), root.getAttribute('data-state'));
    observer.disconnect();
    expect(shown).not.toContain('partial');
    expect(state()).toBe('ready');
    expect(pageOf()).toBe(DOCUMENT_PREVIEW_COPY.pageOf(1, 2));
  });

  it('미리보기 API·페이지 PNG는 서비스 워커가 손대지 않는다(bypass, B7)', () => {
    const req = (path: string) => ({ url: `https://app.test${path}`, method: 'GET', mode: 'no-cors', headers: new Headers() });
    const shell = new Set(['/index.html']);
    expect(routeRequest(req('/api/attachments/a/preview'), 'https://app.test', shell)).toBe('bypass');
    expect(routeRequest(req('/api/attachments/a/preview/pages/1'), 'https://app.test', shell)).toBe('bypass');
  });
});
