/**
 * docprev-pages: 문서 페이지형 뷰어(CMP-42) 확대 — PDF·Office·HWP·HTML 「전체 보기」(UI_STATES §2-21-2·§2-21-12, SPEC docprev-pages-design 2026-12-17).
 * 상한 = min(300%, 모든 쪽 중 가장 작은 1.5 × 원본 폭 / 폭 맞춤 폭), 확대는 CSS 폭(사용자 정의 속성 — transform 0), 쪽 단위 기준점 유지.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { DocumentPreviewView, type PreviewState } from '../../../src/features/conversation/attachments/DocumentPreview.js';
import { pageZoomWidth, pagesMaxFactor } from '../../../src/features/conversation/attachments/use-pages-zoom.js';
import { nextZoomStep, zoomStops } from '../../../src/features/conversation/attachments/use-zoom.js';
import { doubleTapFactor } from '../../../src/features/conversation/attachments/use-touch-zoom.js';
import { ATTACHMENT_COPY, DOCUMENT_PREVIEW_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

/** 본문 상자: 화면 (0, 100)에서 BODY_W × 700, 쪽 1131×1600, 쪽 간격 16. */
let BODY_W = 1131;
/** 본문 border-box 폭(null = BODY_W) — 세로 스크롤바만 생기고 사라지는 경우(상자 그대로, 내용 폭만 변화)를 흉내 낸다. */
let BOX_W: number | null = null;
const BODY_H = 700;
const BODY_TOP = 100;
const GAP = 16;

let frames: FrameRequestCallback[] = [];
/** 스크롤 자리 기억은 프레임당 1회 — 테스트가 프레임을 직접 넘긴다. */
function flushFrames(): void {
  const run = frames;
  frames = [];
  for (const cb of run) cb(0);
}

beforeEach(() => {
  BODY_W = 1131;
  BOX_W = null;
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('doc-preview-body') ? BODY_W : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('doc-preview-body') ? BODY_H : 0;
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollLeft');
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTop');
});

const pdf = (): AttachmentView => attachment({ mime: 'application/pdf', filename: '보고서.pdf', has_macros: false, byte_size: 1_000_000 });
const pagesOf = (n: number, width = 1131, height = 1600) => Array.from({ length: n }, (_, i) => ({ pageNo: i + 1, width, height }));
const readyPages = (n = 5, truncated = false, width = 1131): PreviewState => ({ name: 'ready', content: { kind: 'pages', pageCount: truncated ? 40 : n, truncated, pages: pagesOf(n, width) } });

function view(state: PreviewState, announce = '') {
  const props = { attachment: pdf(), state, announce, onRetry: vi.fn(), onClose: vi.fn() };
  const r = render(<DocumentPreviewView {...props} />);
  return { ...r, rerenderState: (s: PreviewState, a = announce) => r.rerender(<DocumentPreviewView {...props} state={s} announce={a} />) };
}

const dialog = () => screen.getByRole('dialog');
const body = () => dialog().querySelector('.doc-preview-body') as HTMLElement;
const group = () => within(dialog()).queryByRole('group', { name: DOCUMENT_PREVIEW_COPY.zoomGroup });
const btn = (name: string) => within(dialog()).getByRole('button', { name });
const level = () => dialog().querySelector('.image-zoom-level')?.textContent;
const list = () => dialog().querySelector('.doc-preview-pages') as HTMLElement;

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

const scrolls = new WeakMap<Element, { left: number; top: number }>();
function scrollOf(el: Element): { left: number; top: number } {
  const s = scrolls.get(el) ?? { left: 0, top: 0 };
  scrolls.set(el, s);
  return s;
}

/**
 * 스크롤 본문 + 배율에 따라 커지는 쪽 슬롯 기하 — 쪽 폭 = min(DOM의 --doc-body-w(없으면 본문 폭 = CSS 100%), 원본) × --doc-zoom.
 * 실제 CSS처럼 목록에 커밋된 사용자 정의 속성만 본다(테스트 변수 BODY_W를 직접 읽으면 커밋 전 복원을 놓친다 — 리뷰 P2-2).
 * 프로토타입에 걸어 분할 ↔ 모달로 다시 마운트된 본문·쪽에도 그대로 적용된다.
 */
function geometry(pageW = 1131) {
  Object.defineProperty(HTMLElement.prototype, 'scrollLeft', { configurable: true, get(this: HTMLElement) { return scrollOf(this).left; }, set(this: HTMLElement, v: number) { scrollOf(this).left = v; } });
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', { configurable: true, get(this: HTMLElement) { return scrollOf(this).top; }, set(this: HTMLElement, v: number) { scrollOf(this).top = v; } });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('doc-preview-body')) return rect(0, BODY_TOP, BOX_W ?? BODY_W, BODY_H);
    const l = this.closest<HTMLElement>('.doc-preview-pages');
    const b = this.closest<HTMLElement>('.doc-preview-body');
    if (!this.classList.contains('doc-preview-page') || l === null || b === null) return rect(0, 0, 0, 0);
    const zoom = Number.parseFloat(l.style.getPropertyValue('--doc-zoom')) || 1;
    const bodyW = Number.parseFloat(l.style.getPropertyValue('--doc-body-w')) || BODY_W;
    const n = Number(this.dataset['page']);
    const w = Math.min(bodyW, pageW) * zoom;
    const h = (w * 1600) / pageW;
    const offset = Math.max(0, (BODY_W - w) / 2);
    const s = scrollOf(b);
    return rect(offset - s.left, BODY_TOP + (n - 1) * (h + GAP) - s.top, w, h);
  });
  const scroll = () => scrollOf(document.querySelector('.doc-preview-body') as HTMLElement);
  /** 본문 가운데 아래 쪽 번호와 쪽 안 세로 비율. */
  const center = () => {
    const y = BODY_TOP + BODY_H / 2;
    for (const s of document.querySelectorAll<HTMLElement>('.doc-preview-page')) {
      const r = s.getBoundingClientRect();
      if (y >= r.top && y <= r.bottom) return { page: Number(s.dataset['page']), fy: (y - r.top) / r.height, px: y - r.top };
    }
    return null;
  };
  return { scroll, center };
}

describe('상한 계산(SPEC §1)', () => {
  it('min(300%, 1.5 × 원본 / min(본문, 원본)) — 정수 % 내림, 혼합 문서는 모든 쪽 중 최소', () => {
    expect(pagesMaxFactor(1237, [1237])).toBe(1.5);
    expect(pagesMaxFactor(374, [1237])).toBe(3);
    expect(pagesMaxFactor(1237, [1600])).toBe(1.94);
    expect(pagesMaxFactor(844, [1237])).toBe(2.19);
    expect(pagesMaxFactor(1237, [600])).toBe(1.5);
    expect(pagesMaxFactor(1237, [1237, 1600])).toBe(1.5);
    expect(pagesMaxFactor(374, [1920])).toBe(3);
  });

  it('쪽 표시 폭 = min(본문, 원본) × 배율 — 100%는 지금과 같고 확대하면 어떤 쪽도 작아지지 않는다', () => {
    expect(pageZoomWidth(1237, 1237, 1)).toBe(1237);
    expect(pageZoomWidth(1237, 600, 1)).toBe(600);
    for (const w of [600, 1237, 1600]) expect(pageZoomWidth(1237, w, 1.25)).toBeGreaterThanOrEqual(pageZoomWidth(1237, w, 1));
  });

  it('단계: 상한 1.5 → 50…150, 1.94 → 마지막 정지점 194%, 3 → 300%', () => {
    expect(zoomStops(1.5)).toEqual([0.5, 0.75, 1, 1.25, 1.5]);
    expect(zoomStops(1.94)).toEqual([0.5, 0.75, 1, 1.25, 1.5, 1.94]);
    expect(zoomStops(3)).toEqual([0.5, 0.75, 1, 1.25, 1.5, 2, 3]);
    expect(nextZoomStep(1.5, 1, 1.94)).toBe(1.94);
    expect(nextZoomStep(1.94, 1, 1.94)).toBeNull();
  });

  it('두 번 탭 = 폭 맞춤 ↔ min(200%, 상한)', () => {
    expect(doubleTapFactor(1, 1.5)).toBe(1.5);
    expect(doubleTapFactor(1, 3)).toBe(2);
    expect(doubleTapFactor(1.5, 1.5)).toBe(1);
  });
});

describe('보조 줄 확대 컨트롤(SPEC §2·§6)', () => {
  it('PDF ready → 보조 줄 오른쪽 그룹 「문서 확대/축소」 [축소][100%][확대][폭 맞춤(눌림)], Tab 순서 끝 = 축소 → 확대 → 폭 맞춤 → 본문', () => {
    view(readyPages());
    const g = group();
    expect(g).not.toBeNull();
    expect(g?.closest('.doc-preview-bar')).not.toBeNull();
    expect(level()).toBe('100%');
    expect(btn(ATTACHMENT_COPY.zoomFit).getAttribute('aria-pressed')).toBe('true');
    const order = [...dialog().querySelectorAll<HTMLElement>('a[href], button, [tabindex="0"]')];
    expect(order.slice(-4)).toEqual([btn(ATTACHMENT_COPY.zoomOut), btn(ATTACHMENT_COPY.zoomIn), btn(ATTACHMENT_COPY.zoomFit), body()]);
    expect(body().classList.contains('doc-preview-body-pages')).toBe(true);
  });

  it('1280 세로 쪽(본문 1237 = 원본 1237): + 2회 → 150%에서 확대 aria-disabled(포커스 유지), 확대는 사용자 정의 속성만(transform 0)', () => {
    BODY_W = 1237;
    view(readyPages(5, false, 1237));
    const zoomIn = btn(ATTACHMENT_COPY.zoomIn);
    zoomIn.focus();
    fireEvent.click(zoomIn);
    fireEvent.click(zoomIn);
    expect(level()).toBe('150%');
    expect(zoomIn.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(zoomIn);
    fireEvent.click(zoomIn);
    expect(level()).toBe('150%');
    const l = list();
    expect(l.classList.contains('doc-preview-pages-zoomed')).toBe(true);
    expect(l.style.getPropertyValue('--doc-zoom')).toBe('1.5');
    expect(l.style.getPropertyValue('--doc-body-w')).toBe('1237px');
    expect(l.style.transform).toBe('');
    const slot = dialog().querySelector<HTMLElement>('.doc-preview-page[data-page="2"]');
    expect(slot?.style.getPropertyValue('--doc-page-w')).toBe('1237px');
    fireEvent.click(btn(ATTACHMENT_COPY.zoomFit));
    expect(l.classList.contains('doc-preview-pages-zoomed')).toBe(false);
    expect(l.getAttribute('style') ?? '').toBe('');
    expect(slot?.getAttribute('style') ?? '').toBe('');
  });

  it('390(본문 374, 원본 1237): 300%까지 단계 이동', () => {
    BODY_W = 374;
    view(readyPages(5, false, 1237));
    const seen: (string | null | undefined)[] = [];
    for (let i = 0; i < 5; i += 1) {
      fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
      seen.push(level());
    }
    expect(seen).toEqual(['125%', '150%', '200%', '300%', '300%']);
  });

  it('키 + = - 0은 본문 포커스일 때만, 수식키·IME 조합은 무시', () => {
    BODY_W = 374;
    view(readyPages());
    const b = body();
    fireEvent.keyDown(b, { key: '+' });
    expect(level()).toBe('125%');
    fireEvent.keyDown(b, { key: '=', ctrlKey: true });
    fireEvent.keyDown(b, { key: '=', isComposing: true });
    expect(level()).toBe('125%');
    fireEvent.keyDown(b, { key: '=' });
    expect(level()).toBe('150%');
    fireEvent.keyDown(b, { key: '-' });
    expect(level()).toBe('125%');
    fireEvent.keyDown(b, { key: '0' });
    expect(level()).toBe('100%');
    fireEvent.keyDown(btn(ATTACHMENT_COPY.zoomIn), { key: '+' });
    expect(level()).toBe('100%');
  });

  it('Ctrl+휠: preventDefault + 연속 확대, 상한(150%)에서 자르고 낭독은 settle 뒤 1회', () => {
    vi.useFakeTimers();
    view(readyPages());
    const b = body();
    const status = dialog().querySelector('.doc-preview-zoom-status') as HTMLElement;
    for (let i = 0; i < 10; i += 1) {
      const e = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true });
      act(() => void b.dispatchEvent(e));
      expect(e.defaultPrevented).toBe(true);
    }
    expect(level()).toBe('150%');
    expect(status.textContent).toBe('');
    act(() => vi.advanceTimersByTime(300));
    expect(status.textContent).toBe('배율 150%');
  });
});

describe('쪽 위치 유지(SPEC §3-2)', () => {
  it('5쪽 가운데(fy 0.5)에서 확대·축소·Ctrl+휠 → 같은 쪽·쪽 안 위치 차 ≤ 1px, 폭 맞춤 복귀 시 가로 0', () => {
    BODY_W = 374;
    view(readyPages());
    const g = geometry();
    const h = (374 * 1600) / 1131;
    g.scroll().top = 4 * (h + GAP) + h / 2 - BODY_H / 2;
    expect(g.center()?.page).toBe(5);
    const before = g.center();
    fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
    fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
    const after = g.center();
    expect(after?.page).toBe(5);
    expect(Math.abs((after?.fy ?? 0) - (before?.fy ?? 0)) * (after ? (374 * 1.5 * 1600) / 1131 : 0)).toBeLessThanOrEqual(1);
    const wheel = new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, clientX: 187, clientY: BODY_TOP + BODY_H / 2, bubbles: true, cancelable: true });
    act(() => void body().dispatchEvent(wheel));
    expect(g.center()?.page).toBe(5);
    expect(Math.abs((g.center()?.fy ?? 0) - 0.5)).toBeLessThan(0.002);
    fireEvent.click(btn(ATTACHMENT_COPY.zoomFit));
    expect(g.center()?.page).toBe(5);
    expect(g.scroll().left).toBe(0);
  });
});

describe('상태 규칙(SPEC §5)·낭독(§6)', () => {
  it('loading·converting·unavailable·busy·failed·expired → 그룹 0, 사라질 때 포커스가 그룹에 있었으면 본문 영역(BODY 아님)', () => {
    const states: PreviewState[] = [
      { name: 'loading' },
      { name: 'converting' },
      { name: 'unavailable', code: 'unsupported' },
      { name: 'busy' },
      { name: 'failed', failure: { kind: 'offline' } as never },
      { name: 'expired' },
    ];
    for (const s of states) {
      const v = view(readyPages());
      const zoomIn = btn(ATTACHMENT_COPY.zoomIn);
      zoomIn.focus();
      v.rerenderState(s);
      expect(group()).toBeNull();
      expect(document.activeElement).toBe(body());
      cleanup();
    }
  });

  it('「다시 시도」로 새 본문(새 pages) → 배율 100%로 초기화', () => {
    BODY_W = 374;
    const v = view(readyPages());
    fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
    expect(level()).toBe('125%');
    v.rerenderState({ name: 'loading' });
    v.rerenderState(readyPages());
    expect(level()).toBe('100%');
  });

  it('배율 낭독은 확대용 status(상태 status와 다른 요소) 1회, 상태 낭독(G-193) 내용 불변', () => {
    BODY_W = 374;
    view(readyPages(), DOCUMENT_PREVIEW_COPY.ready);
    const statuses = within(dialog()).getAllByRole('status');
    expect(statuses).toHaveLength(2);
    fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
    expect(statuses[0]?.textContent).toBe(DOCUMENT_PREVIEW_COPY.ready);
    expect(statuses[1]?.textContent).toBe('배율 125%');
  });

  it('텍스트·CSV·HTML iframe → 그룹 0, 뷰어 안 wheel·touch*·gesture* 리스너 0, 페이지 보기 본문 클래스(touch-action) 0', () => {
    const spy = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    const contents: PreviewState[] = [
      { name: 'ready', content: { kind: 'text', text: 'hello' } },
      { name: 'ready', content: { kind: 'csv', table: { header: ['a'], body: [['1']], numeric: [false], truncatedRows: false, truncatedCols: false }, bytesTruncated: false } as never },
      { name: 'ready', content: { kind: 'html', snapshot: false } },
    ];
    for (const s of contents) {
      spy.mockClear();
      view(s);
      expect(group()).toBeNull();
      expect(body().classList.contains('doc-preview-body-pages')).toBe(false);
      const inViewer = (i: number) => (spy.mock.contexts[i] as HTMLElement).closest('.doc-preview') !== null;
      const zoomInputs = spy.mock.calls.filter((c, i) => /^(wheel|touch|gesture)/.test(String(c[0])) && inViewer(i));
      expect(zoomInputs).toHaveLength(0);
      cleanup();
    }
  });
});

describe('20쪽 끝 안내(SPEC §3-3)·CSS(§3-1)', () => {
  it('확대 중에도 안내는 목록 안, CSS: 확대 시 sticky·폭 = --doc-body-w, 쪽 폭 = min(본문, 원본) × 배율, transform 0', () => {
    BODY_W = 374;
    view(readyPages(20, true));
    fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
    const note = dialog().querySelector('.doc-preview-note');
    expect(note?.parentElement).toBe(list());
    const css = readFileSync(resolve(__dirname, '../../../src/features/conversation/attachments/doc-preview.css'), 'utf8');
    expect(css).toMatch(/\.doc-preview-pages-zoomed\s*>\s*\.doc-preview-note\s*\{[^}]*position:\s*sticky;[^}]*inset-inline-start:\s*0;[^}]*width:\s*var\(--doc-body-w\)/);
    expect(css).toMatch(/width:\s*calc\(min\(var\(--doc-body-w\),\s*var\(--doc-page-w\)\)\s*\*\s*var\(--doc-zoom\)\)/);
    expect(css).toMatch(/\.doc-preview-body-pages\s*\{[^}]*touch-action:\s*pan-x pan-y/);
    expect(css).not.toMatch(/doc-preview-pages-zoomed[^{]*\{[^}]*transform/);
  });
});

describe('확대 중 본문 폭 변경·두 번 탭(SPEC §3-2·§4)', () => {
  it('확대 중 폭이 바뀌면 쪽 머리가 아니라 보던 자리(쪽 + 쪽 안 비율)로, 배율 %는 유지', () => {
    const ros: { cb: ResizeObserverCallback; el: Element | null }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly rec: { cb: ResizeObserverCallback; el: Element | null };
        constructor(cb: ResizeObserverCallback) {
          this.rec = { cb, el: null };
          ros.push(this.rec);
        }
        observe(el: Element) {
          this.rec.el = el;
        }
        unobserve() {}
        disconnect() {}
      },
    );
    BODY_W = 374;
    view(readyPages());
    const g = geometry();
    // 실브라우저처럼 같은 턴의 모든 옵저버를 한 act 안에서 — 옵저버 사이에 React가 커밋하지 않는다(리뷰 P2-2).
    const resize = (w: number) => {
      act(() => {
        for (const o of ros) if (o.el === body()) o.cb([{ target: body(), contentRect: { width: w, height: BODY_H } } as unknown as ResizeObserverEntry], {} as ResizeObserver);
      });
    };
    resize(374);
    fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
    fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
    const h = (374 * 1.5 * 1600) / 1131;
    g.scroll().top = 2 * (h + GAP) + h * 0.3 - BODY_H / 2;
    // 3쪽이 현재 쪽(관찰자 대신 위치로) — 스크롤 이벤트가 자리를 잡는다.
    const viewerSlot = dialog().querySelector('.doc-preview-page[data-page="3"]');
    expect(viewerSlot).not.toBeNull();
    fireEvent.scroll(body());
    act(() => flushFrames());
    expect(g.center()?.page).toBe(3);
    BODY_W = 500;
    resize(500);
    expect(level()).toBe('150%');
    expect(g.center()?.page).toBe(3);
    expect(Math.abs((g.center()?.fy ?? 0) - 0.3)).toBeLessThan(0.002);
  });

  it('세로 스크롤바 진동(같은 상자, 내용 폭 A→B→A)은 폭을 붙잡고 — 그 뒤에도 스크롤 자리를 기억해 실제 폭 변경에서 새로 본 쪽으로 간다(리뷰 P3-2)', () => {
    const ros: { cb: ResizeObserverCallback; el: Element | null }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly rec: { cb: ResizeObserverCallback; el: Element | null };
        constructor(cb: ResizeObserverCallback) {
          this.rec = { cb, el: null };
          ros.push(this.rec);
        }
        observe(el: Element) {
          this.rec.el = el;
        }
        unobserve() {}
        disconnect() {}
      },
    );
    BODY_W = 500;
    BOX_W = 500;
    view(readyPages(8));
    const g = geometry();
    const resize = (w: number) => {
      BODY_W = w;
      act(() => {
        for (const o of ros) if (o.el === body()) o.cb([{ target: body(), contentRect: { width: w, height: BODY_H } } as unknown as ResizeObserverEntry], {} as ResizeObserver);
      });
    };
    resize(500);
    fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
    fireEvent.click(btn(ATTACHMENT_COPY.zoomIn));
    const h = (500 * 1.5 * 1600) / 1131;
    g.scroll().top = 1 * (h + GAP) + h * 0.5 - BODY_H / 2;
    fireEvent.scroll(body());
    act(() => flushFrames());
    expect(g.center()?.page).toBe(2);
    resize(485);
    resize(500);
    resize(485);
    expect(list().style.getPropertyValue('--doc-body-w')).toBe('500px');
    g.scroll().top = 3 * (h + GAP) + h * 0.25 - BODY_H / 2;
    fireEvent.scroll(body());
    act(() => flushFrames());
    expect(g.center()?.page).toBe(4);
    BOX_W = 700;
    resize(700);
    expect(list().style.getPropertyValue('--doc-body-w')).toBe('700px');
    expect(g.center()?.page).toBe(4);
    expect(Math.abs((g.center()?.fy ?? 0) - 0.25)).toBeLessThan(0.002);
  });

  it('두 번 탭: 1280 세로 쪽(상한 150%)은 폭 맞춤 → 150% → 폭 맞춤', () => {
    BODY_W = 1237;
    view(readyPages(5, false, 1237));
    geometry();
    const tap = (t: number) => {
      const mk = (type: string, touches: number, ts: number) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        const pts = [{ identifier: 0, clientX: 300, clientY: 400 }];
        Object.defineProperty(e, 'touches', { value: touches > 0 ? pts : [] });
        Object.defineProperty(e, 'changedTouches', { value: pts });
        Object.defineProperty(e, 'timeStamp', { value: ts });
        return e;
      };
      act(() => void body().dispatchEvent(mk('touchstart', 1, t)));
      act(() => void body().dispatchEvent(mk('touchend', 0, t + 50)));
    };
    tap(0);
    tap(150);
    expect(level()).toBe('150%');
    tap(1000);
    tap(1150);
    expect(level()).toBe('100%');
  });
});

describe('분할 ↔ 모달 전환(SPEC §3-2·§5)', () => {
  it('분할에서 확대한 뒤 모달로 바뀌어도(본문 요소 다시 마운트) 새 본문의 Ctrl+휠을 막고 배율이 움직인다', () => {
    BODY_W = 374;
    const slot = document.createElement('div');
    document.body.append(slot);
    const props = { attachment: pdf(), state: readyPages(), announce: '', onRetry: vi.fn(), onClose: vi.fn() };
    const r = render(<DocumentPreviewView {...props} splitSlot={slot} />);
    const splitBody = slot.querySelector('.doc-preview-body') as HTMLElement;
    fireEvent.keyDown(splitBody, { key: '+' });
    expect(slot.querySelector('.image-zoom-level')?.textContent).toBe('125%');
    r.rerender(<DocumentPreviewView {...props} splitSlot={null} />);
    const modalBody = body();
    expect(modalBody).not.toBe(splitBody);
    expect(level()).toBe('125%');
    const e = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true });
    act(() => void modalBody.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    expect(level()).not.toBe('125%');
    slot.remove();
  });
});

describe('리뷰 P2-1·P2-2 — 낭독 타이머·분할 → 모달 상한 하향·HTML 전체 보기·핀치 상한', () => {
  it('Ctrl+휠 직후 300ms 안에 새 본문(다시 시도)이 오면 옛 본문의 settle 낭독이 새 본문에 쓰이지 않는다', () => {
    vi.useFakeTimers();
    BODY_W = 374;
    const v = view(readyPages());
    const e = new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true });
    act(() => void body().dispatchEvent(e));
    expect(level()).toBe('110%');
    v.rerenderState({ name: 'loading' });
    v.rerenderState(readyPages());
    act(() => vi.advanceTimersByTime(300));
    expect(level()).toBe('100%');
    expect(dialog().querySelector('.doc-preview-zoom-status')?.textContent).toBe('');
  });

  it('분할(본문 844) 200% 10쪽 → 모달(1237): --doc-body-w 커밋 뒤 10쪽·쪽 안 비율 유지, 상한 150%로 내려가고 낭독 1회', () => {
    BODY_W = 844;
    const slot = document.createElement('div');
    document.body.append(slot);
    const props = { attachment: pdf(), state: readyPages(12, false, 1237), announce: '', onRetry: vi.fn(), onClose: vi.fn() };
    const r = render(<DocumentPreviewView {...props} splitSlot={slot} />);
    const g = geometry(1237);
    const splitBody = slot.querySelector('.doc-preview-body') as HTMLElement;
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(splitBody, { key: '+' });
    expect(slot.querySelector('.image-zoom-level')?.textContent).toBe('200%');
    const h = (844 * 2 * 1600) / 1237;
    g.scroll().top = 9 * (h + GAP) + h * 0.4 - BODY_H / 2;
    fireEvent.scroll(splitBody);
    act(() => flushFrames());
    expect(g.center()?.page).toBe(10);
    BODY_W = 1237;
    r.rerender(<DocumentPreviewView {...props} splitSlot={null} />);
    expect(level()).toBe('150%');
    expect(list().style.getPropertyValue('--doc-body-w')).toBe('1237px');
    expect(g.center()?.page).toBe(10);
    expect(Math.abs((g.center()?.fy ?? 0) - 0.4)).toBeLessThan(0.002);
    expect(dialog().querySelector('.doc-preview-zoom-status')?.textContent).toBe('배율 150%');
    slot.remove();
  });

  it('HTML 「전체 보기」: 준비 중(G-202)·실패(G-203)는 그룹 0, 준비되면 그룹 — 「실제 크기」로 돌아가면 그룹이 사라지고 포커스는 누른 버튼, 다시 「전체 보기」는 100%', () => {
    BODY_W = 374;
    const html = attachment({ mime: 'text/html', filename: '안내.html', has_macros: false, byte_size: 10_000 });
    const state: PreviewState = { name: 'ready', content: { kind: 'html', snapshot: true } };
    // 「보기 크기」 전환은 본문 content-box 폭(ResizeObserver)이 1280 미만일 때만 — 관찰 시작 때 지금 폭을 알린다.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(readonly cb: ResizeObserverCallback) {}
        observe(el: Element) {
          this.cb([{ target: el, contentRect: { width: BODY_W, height: BODY_H } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    const snapReady: PreviewState = { name: 'ready', content: { kind: 'pages', pageCount: 3, truncated: false, pages: pagesOf(3, 1138) } };
    const props = { attachment: html, state, announce: '', onRetry: vi.fn(), onClose: vi.fn(), htmlMode: 'render' as const, onHtmlMode: vi.fn() };
    const r = render(<DocumentPreviewView {...props} snapshot={{ state: { name: 'converting' }, request: vi.fn() }} />);
    fireEvent.click(btn(DOCUMENT_PREVIEW_COPY.sizeMode.pages));
    expect(within(dialog()).getByText(DOCUMENT_PREVIEW_COPY.snapshot.converting)).not.toBeNull();
    expect(group()).toBeNull();
    r.rerender(<DocumentPreviewView {...props} snapshot={{ state: snapReady, request: vi.fn() }} />);
    expect(group()).not.toBeNull();
    fireEvent.keyDown(body(), { key: '+' });
    expect(level()).toBe('125%');
    const actual = btn(DOCUMENT_PREVIEW_COPY.sizeMode.actual);
    actual.focus();
    fireEvent.click(actual);
    expect(group()).toBeNull();
    expect(document.activeElement).toBe(actual);
    fireEvent.click(btn(DOCUMENT_PREVIEW_COPY.sizeMode.pages));
    expect(level()).toBe('100%');
    r.rerender(<DocumentPreviewView {...props} snapshot={{ state: { name: 'failed', failure: { status: 'network' } } as PreviewState, request: vi.fn() }} />);
    expect(within(dialog()).getByText(DOCUMENT_PREVIEW_COPY.snapshot.failed)).not.toBeNull();
    expect(group()).toBeNull();
  });

  it('두 손가락 핀치: 1280 세로 쪽(상한 150%)은 3배로 벌려도 150%에서 자른다', () => {
    BODY_W = 1237;
    view(readyPages(5, false, 1237));
    geometry(1237);
    const touch = (type: string, pts: readonly (readonly [number, number])[]) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      const list = pts.map(([clientX, clientY], identifier) => ({ identifier, clientX, clientY }));
      Object.defineProperty(e, 'touches', { value: type === 'touchend' ? [] : list });
      Object.defineProperty(e, 'changedTouches', { value: list });
      act(() => void body().dispatchEvent(e));
    };
    touch('touchstart', [[550, 400], [650, 400]]);
    touch('touchmove', [[450, 400], [750, 400]]);
    act(() => flushFrames());
    touch('touchend', [[450, 400], [750, 400]]);
    act(() => flushFrames());
    expect(level()).toBe('150%');
    expect(btn(ATTACHMENT_COPY.zoomIn).getAttribute('aria-disabled')).toBe('true');
  });
});
