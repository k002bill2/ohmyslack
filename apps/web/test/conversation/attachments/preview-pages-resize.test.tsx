/**
 * FR-OPS-10 페이지 보기 회전·창 폭 변경(QA P3-1, UI_STATES §2-21-2): 본문 영역 폭이 바뀌면 쪽 이미지가 폭에 비례해 커지는데 scrollTop은 그대로라
 * 다른 쪽이 보였다. 폭이 바뀌면 직전 현재 쪽의 머리로 되돌린다 — PDF·Office·HWP·HTML 「전체 보기」가 같은 PreviewPages를 쓴다.
 */
import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreviewPages } from '../../../src/features/conversation/attachments/PreviewPages.js';

type IO = { readonly cb: IntersectionObserverCallback; readonly options?: IntersectionObserverInit | undefined };
type RO = { readonly cb: ResizeObserverCallback; readonly targets: Set<Element> };
let ios: IO[] = [];
let ros: RO[] = [];

beforeEach(() => {
  ios = [];
  ros = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        readonly cb: IntersectionObserverCallback,
        readonly options?: IntersectionObserverInit,
      ) {
        ios.push(this);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly targets = new Set<Element>();
      constructor(readonly cb: ResizeObserverCallback) {
        ros.push(this);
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
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PAGES = Object.freeze(Array.from({ length: 5 }, (_, i) => ({ pageNo: i + 1, width: 1131, height: 1600 })));

function Harness({ onCurrent }: { readonly onCurrent: (n: number) => void }) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root} data-testid="root">
      <PreviewPages attachmentId="a1" name="report.pdf" pageCount={5} truncated={false} pages={PAGES} root={root} onCurrent={onCurrent} onFailures={() => undefined} onPageError={() => undefined} />
    </div>
  );
}

function resize(el: Element, width: number) {
  for (const o of ros) {
    if (!o.targets.has(el)) continue;
    const entry = { target: el, contentRect: { width, height: 800 } } as unknown as ResizeObserverEntry;
    act(() => o.cb([entry], o as unknown as ResizeObserver));
  }
}

/** 보이는 면적이 가장 큰 쪽을 n으로 만든다(뷰어 관찰자 = threshold가 있는 쪽). */
function show(container: HTMLElement, n: number) {
  const viewer = ios.find((o) => o.options?.threshold !== undefined);
  const target = container.querySelector(`[data-page="${n}"]`);
  if (viewer === undefined || target === null) throw new Error('관찰자·쪽 없음');
  const entry = { target, isIntersecting: true, intersectionRect: { width: 374, height: 500 } } as unknown as IntersectionObserverEntry;
  act(() => viewer.cb([entry], viewer as unknown as IntersectionObserver));
}

function scrollable(el: HTMLElement, top: number, rectTop: number) {
  let value = top;
  Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => value, set: (v: number) => (value = v) });
  el.getBoundingClientRect = () => ({ top: rectTop, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: rectTop, toJSON: () => ({}) });
}

function at(el: Element, top: number) {
  (el as HTMLElement).getBoundingClientRect = () => ({ top, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) });
}

describe('PreviewPages 본문 폭 변경(QA P3-1)', () => {
  it('폭이 바뀌면 직전 현재 쪽의 머리로 되돌리고, 첫 알림·같은 폭은 위치를 건드리지 않는다', () => {
    const onCurrent = vi.fn();
    const { getByTestId, container } = render(<Harness onCurrent={onCurrent} />);
    const root = getByTestId('root');
    scrollable(root, 1000, 100);
    show(container, 3);
    expect(onCurrent).toHaveBeenLastCalledWith(3);
    const page3 = container.querySelector('[data-page="3"]');
    if (page3 === null) throw new Error('3쪽 없음');
    at(page3, 400);
    resize(root, 374);
    expect(root.scrollTop).toBe(1000);
    resize(root, 786);
    expect(root.scrollTop).toBe(1300);
    resize(root, 786);
    expect(root.scrollTop).toBe(1300);
  });

  it('ResizeObserver가 없는 브라우저에서도 그대로 그린다(관찰 0)', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const { container } = render(<Harness onCurrent={() => undefined} />);
    expect(container.querySelectorAll('[data-page]')).toHaveLength(5);
  });
});
