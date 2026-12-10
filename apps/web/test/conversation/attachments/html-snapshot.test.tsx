/**
 * FR-OPS-10 좁은 화면 HTML 「보기 크기」(UI_STATES §2-21-5, ADR-005 §7 D1-a, COPY_GAPS G-200·G-201~G-204 — docprev-snap): 본문 영역 폭 W < 1280에서만
 * 「실제 크기」(기본, 정화 iframe) / 「전체 보기」(서버 스냅샷 페이지 PNG, PreviewPages 재사용). 스냅샷 요청은 뷰어를 열어 좁은 화면이 확인될 때 1회.
 * W ≥ 1280(일반 웹 브라우저)은 지금과 같음 — 전환·요청 0. 참고 출처: docprev-snap 스파이크·영환님 결정 2026-12-10.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentSnapshot, AttachmentView } from '../../../../../packages/shared/src/index.js';
import type { ActionResult } from '../../../src/data/index.js';
import { DocumentAttachment } from '../../../src/features/conversation/attachments/DocumentAttachment.js';
import { DocumentPreviewHost } from '../../../src/features/conversation/attachments/preview-host.js';
import { DOCUMENT_PREVIEW_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

class NoopIO {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

type Observer = { readonly cb: ResizeObserverCallback; readonly targets: Set<Element>; disconnected: boolean };
let observers: Observer[] = [];

function resize(el: Element, width: number) {
  for (const o of [...observers]) {
    if (!o.targets.has(el)) continue;
    const entry = { target: el, contentRect: { width, height: 600 } } as unknown as ResizeObserverEntry;
    act(() => o.cb([entry], o as unknown as ResizeObserver));
  }
}

const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
const pagesOf = (n: number) => Array.from({ length: n }, (_, i) => ({ page_no: i + 1, width: 1138, height: 1600 }));
const READY: AttachmentSnapshot = { status: 'ready', page_count: 2, truncated: false, pages: pagesOf(2) };

let gets: string[] = [];
let previewReplies: Array<() => Response> = [];
let posts: string[] = [];
let snapReply: () => Promise<ActionResult<AttachmentSnapshot>> = async () => ({ ok: true, value: READY });
const requestSnapshot = (id: string): Promise<ActionResult<AttachmentSnapshot>> => {
  posts.push(id);
  return snapReply();
};

beforeEach(() => {
  observers = [];
  gets = [];
  posts = [];
  previewReplies = [];
  snapReply = async () => ({ ok: true, value: READY });
  vi.stubGlobal('IntersectionObserver', NoopIO);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly targets = new Set<Element>();
      disconnected = false;
      constructor(readonly cb: ResizeObserverCallback) {
        observers.push(this);
      }
      observe(el: Element) {
        this.targets.add(el);
      }
      unobserve(el: Element) {
        this.targets.delete(el);
      }
      disconnect() {
        this.targets.clear();
        this.disconnected = true;
      }
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/preview')) {
        gets.push(url);
        const next = previewReplies.shift();
        return next === undefined ? json({ status: 'rendered', snapshot: { status: 'none' } }) : next();
      }
      return new Response('<p>원문</p>', { status: 206 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const view: AttachmentView = attachment({ mime: 'text/html', filename: 'page.html', has_macros: false, byte_size: 120 });

async function open(withHost = true) {
  render(withHost ? <DocumentPreviewHost requestSnapshot={requestSnapshot}><DocumentAttachment attachment={view} /></DocumentPreviewHost> : <DocumentAttachment attachment={view} />);
  const button = screen.getAllByRole('button').find((b) => b.getAttribute('aria-label')?.startsWith('page.html 미리보기'));
  if (button === undefined) throw new Error('미리보기 버튼 없음');
  await act(async () => {
    fireEvent.click(button);
  });
  await waitFor(() => expect(region().querySelector('iframe')).not.toBeNull());
}

const dialog = () => screen.getByRole('dialog');
const region = () => dialog().querySelector('.doc-preview-body') as HTMLElement;
const sizeGroup = () => within(dialog()).queryByRole('group', { name: DOCUMENT_PREVIEW_COPY.sizeMode.group });
const sizeButton = (mode: 'actual' | 'pages') => within(sizeGroup() as HTMLElement).getByRole('button', { name: DOCUMENT_PREVIEW_COPY.sizeMode[mode] });
const pressed = () => within(sizeGroup() as HTMLElement).getAllByRole('button').map((b) => `${b.textContent}:${b.getAttribute('aria-pressed')}`);
const pageImgs = () => [...region().querySelectorAll('img.doc-preview-page-img')];
/** 쪽 자리(지연 로드 — IntersectionObserver 없는 jsdom에서는 1쪽만 img, 나머지는 자리 그림). */
const pageSlots = () => [...region().querySelectorAll('.doc-preview-page')];
const iframe = () => region().querySelector('iframe');
const text = () => dialog().textContent ?? '';

describe('FR-OPS-10 좁은 화면 HTML 보기 크기 — 실제 크기 / 전체 보기(G-200·G-201)', () => {
  it('W ≥ 1280(일반 웹 브라우저): 전환 없음·스냅샷 요청 0, 정화 iframe 그대로', async () => {
    await open();
    resize(region(), 1440);
    await act(async () => undefined);
    expect(sizeGroup()).toBeNull();
    expect(posts).toEqual([]);
    expect(iframe()?.getAttribute('sandbox')).toBe('');
  });

  it('처음 여는 경로: GET /preview 202(정화 중) → rendered 뒤에만 폭을 재고 스냅샷 요청 1회(정화 전 요청 0 — 409 경로 없음)', async () => {
    previewReplies = [
      () => new Response(JSON.stringify({ status: 'pending' }), { status: 202, headers: { 'content-type': 'application/json', 'retry-after': '0' } }),
      () => json({ status: 'rendered', snapshot: { status: 'none' } }),
    ];
    await open();
    expect(gets).toHaveLength(2);
    expect(posts).toEqual([]);
    resize(region(), 374);
    await waitFor(() => expect(posts).toEqual([view.id]));
    expect(sizeGroup()).not.toBeNull();
  });

  it('W < 1280: 스냅샷 요청 1회, 「실제 크기」 기본(iframe 즉시), 회전·재측정·모드 전환으로 다시 요청하지 않음', async () => {
    await open();
    resize(region(), 374);
    await waitFor(() => expect(posts).toEqual([view.id]));
    expect(pressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.sizeMode.actual}:true`, `${DOCUMENT_PREVIEW_COPY.sizeMode.pages}:false`]);
    expect(iframe()).not.toBeNull();
    resize(region(), 828);
    resize(region(), 374);
    fireEvent.click(sizeButton('pages'));
    fireEvent.click(sizeButton('actual'));
    await act(async () => undefined);
    expect(posts).toHaveLength(1);
  });

  it('「전체 보기」: 준비 중이면 G-202(iframe 없음) → GET /preview 재조회로 준비되면 자동으로 쪽 이미지(alt G-182)·안내 G-204, 누른 버튼에 포커스 유지', async () => {
    snapReply = async () => ({ ok: true, value: { status: 'pending' } });
    previewReplies = [() => json({ status: 'rendered', snapshot: { status: 'none' } }), () => json({ status: 'rendered', snapshot: { status: 'pending' } }, { 'retry-after': '0' })];
    await open();
    resize(region(), 374);
    await waitFor(() => expect(posts).toHaveLength(1));
    const pages = sizeButton('pages');
    pages.focus();
    previewReplies.push(() => json({ status: 'rendered', snapshot: READY }));
    fireEvent.click(pages);
    expect(pressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.sizeMode.actual}:false`, `${DOCUMENT_PREVIEW_COPY.sizeMode.pages}:true`]);
    await waitFor(() => expect(pageSlots()).toHaveLength(2), { timeout: 3000 });
    expect(pageImgs()).toHaveLength(1);
    expect(iframe()).toBeNull();
    expect(pageImgs()[0]?.getAttribute('alt')).toBe(DOCUMENT_PREVIEW_COPY.pageAlt('page.html', 1));
    expect(pageImgs()[0]?.getAttribute('src')).toBe(`/api/attachments/${view.id}/preview/pages/1`);
    expect(text()).toContain(DOCUMENT_PREVIEW_COPY.snapshot.note);
    expect(document.activeElement).toBe(sizeButton('pages'));
    expect(posts).toHaveLength(1);
  });

  it('준비 중 화면은 기존 변환 중 자리(스피너 + G-202), 실제 크기로 돌아가면 iframe', async () => {
    snapReply = () => new Promise(() => undefined);
    await open();
    resize(region(), 374);
    await waitFor(() => expect(posts).toHaveLength(1));
    fireEvent.click(sizeButton('pages'));
    expect(text()).toContain(DOCUMENT_PREVIEW_COPY.snapshot.converting);
    expect(region().querySelector('.doc-preview-spinner')).not.toBeNull();
    expect(iframe()).toBeNull();
    fireEvent.click(sizeButton('actual'));
    expect(iframe()).not.toBeNull();
  });

  it('실패(unavailable·오류·네트워크): 실패 안내 G-203 + 실제 크기 유지, 전환 숨김, 포커스는 대화상자 안(BODY 아님), 뷰어 상태는 그대로', async () => {
    let fail: (r: ActionResult<AttachmentSnapshot>) => void = () => undefined;
    snapReply = () => new Promise((resolve) => (fail = resolve));
    await open();
    resize(region(), 374);
    await waitFor(() => expect(posts).toHaveLength(1));
    const pages = sizeButton('pages');
    pages.focus();
    fireEvent.click(pages);
    await act(async () => fail({ ok: true, value: { status: 'unavailable', code: 'conversion_failed' } }));
    expect(sizeGroup()).toBeNull();
    expect(text()).toContain(DOCUMENT_PREVIEW_COPY.snapshot.failed);
    expect(iframe()).not.toBeNull();
    expect(dialog().querySelector('.doc-preview')?.getAttribute('data-state')).toBe('ready');
    expect(document.activeElement).not.toBe(document.body);
    expect(dialog().contains(document.activeElement)).toBe(true);
  });

  for (const [label, result] of [
    ['503 preview_busy', { ok: false, status: 503, code: 'preview_busy' }],
    ['404', { ok: false, status: 404 }],
    ['네트워크', { ok: false, status: 'network' }],
  ] as const) {
    it(`요청 실패(${label})도 같은 실패 안내 — 뷰어 전체를 만료·실패로 바꾸지 않음`, async () => {
      snapReply = async () => result;
      await open();
      resize(region(), 374);
      await waitFor(() => expect(text()).toContain(DOCUMENT_PREVIEW_COPY.snapshot.failed));
      expect(sizeGroup()).toBeNull();
      expect(iframe()).not.toBeNull();
      expect(dialog().querySelector('.doc-preview')?.getAttribute('data-state')).toBe('ready');
    });
  }

  it('서버 기능 꺼짐(rendered에 snapshot 필드 없음)·요청 함수 없음(단독 카드): 좁은 화면이어도 전환·요청 0', async () => {
    previewReplies = [() => json({ status: 'rendered' })];
    await open();
    resize(region(), 374);
    await act(async () => undefined);
    expect(sizeGroup()).toBeNull();
    expect(posts).toEqual([]);
    cleanup();
    await open(false);
    resize(region(), 374);
    await act(async () => undefined);
    expect(sizeGroup()).toBeNull();
    expect(posts).toEqual([]);
  });

  it('회전 유지: 「전체 보기」 374 → 828 그대로, 1440이면 iframe·전환 없음, 다시 374면 「전체 보기」 — 요청은 처음 1회뿐', async () => {
    await open();
    resize(region(), 374);
    await waitFor(() => expect(posts).toHaveLength(1));
    fireEvent.click(sizeButton('pages'));
    await waitFor(() => expect(pageSlots()).toHaveLength(2));
    resize(region(), 828);
    expect(pageSlots()).toHaveLength(2);
    resize(region(), 1440);
    expect(sizeGroup()).toBeNull();
    expect(iframe()).not.toBeNull();
    resize(region(), 374);
    expect(pageSlots()).toHaveLength(2);
    expect(posts).toHaveLength(1);
  });

  it('「원문」 보기에서는 전환 없음, 「미리보기」로 돌아와도 다시 요청하지 않음', async () => {
    await open();
    resize(region(), 374);
    await waitFor(() => expect(posts).toHaveLength(1));
    await act(async () => {
      fireEvent.click(within(dialog()).getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }));
    });
    await waitFor(() => expect(region().querySelector('pre')).not.toBeNull());
    expect(sizeGroup()).toBeNull();
    await act(async () => {
      fireEvent.click(within(dialog()).getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.render }));
    });
    await waitFor(() => expect(iframe()).not.toBeNull());
    resize(region(), 374);
    await act(async () => undefined);
    expect(posts).toHaveLength(1);
  });

  it('Tab 순서 = 「미리보기」·「원문」 → 「실제 크기」·「전체 보기」 → 본문 영역 → iframe 보초·iframe', async () => {
    await open();
    resize(region(), 374);
    await waitFor(() => expect(sizeGroup()).not.toBeNull());
    const order = [...dialog().querySelectorAll<HTMLElement>('button, [tabindex], iframe')].map((el) => (el === region() ? 'region' : el.getAttribute('data-frame-guard') ?? (el.tagName === 'IFRAME' ? 'iframe' : (el.textContent?.trim() ?? ''))));
    const i = (s: string) => order.indexOf(s);
    expect(i(DOCUMENT_PREVIEW_COPY.viewMode.source)).toBeLessThan(i(DOCUMENT_PREVIEW_COPY.sizeMode.actual));
    expect(i(DOCUMENT_PREVIEW_COPY.sizeMode.pages)).toBeLessThan(i('region'));
    expect(i('region')).toBeLessThan(i('before'));
    expect(i('before') + 1).toBe(i('iframe'));
  });

  it('닫으면 ResizeObserver 해제·이후 재조회 0', async () => {
    snapReply = async () => ({ ok: true, value: { status: 'pending' } });
    previewReplies = [() => json({ status: 'rendered', snapshot: { status: 'none' } })];
    await open();
    resize(region(), 374);
    await waitFor(() => expect(posts).toHaveLength(1));
    fireEvent.click(within(dialog()).getByRole('button', { name: /닫기/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const before = gets.length;
    await new Promise((r) => setTimeout(r, 1200));
    expect(gets.length).toBe(before);
    expect(observers.every((o) => o.disconnected)).toBe(true);
  });
});
