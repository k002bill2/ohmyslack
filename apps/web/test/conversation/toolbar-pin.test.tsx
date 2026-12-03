/**
 * UI_STATES §2-15-2 「본문을 가리지 않는 규칙」 1번: 떠 있는 툴바가 스크롤 영역 위로 나가면 보이는 위쪽(+ --space-1)으로 내려온다.
 * jsdom은 레이아웃·미디어쿼리가 없어 getBoundingClientRect·getComputedStyle을 모의한다.
 * 모의 툴바 rect는 CSS(`top: calc(-1 * var(--space-4) + var(--msg-toolbar-shift, 0px))`)를 흉내 내 현재 shift만큼 내려간다.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToolbarPin } from '../../src/features/conversation/use-toolbar-pin.js';
import { MessageItem } from '../../src/features/conversation/index.js';

const GAP = 4; // 모의 --space-1(px)
const TOOLBAR_H = 40;
const TOOLBAR_OFFSET = -16; // 모의 -1 * --space-4

interface Layout {
  scrollerTop: number;
  itemTop: number;
  itemH: number;
  position: string;
}
let layout: Layout;

function rect(top: number, height: number): DOMRect {
  return { top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
}
const shiftOf = (li: HTMLElement) => li.style.getPropertyValue('--msg-toolbar-shift');

beforeEach(() => {
  layout = { scrollerTop: 100, itemTop: -200, itemH: 1000, position: 'absolute' };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('message-list') || this.classList.contains('thread-panel')) return rect(layout.scrollerTop, 600);
    if (this.classList.contains('msg-item')) return rect(layout.itemTop, layout.itemH);
    if (this.classList.contains('msg-toolbar')) {
      const li = this.closest<HTMLElement>('.msg-item');
      const shift = li === null ? 0 : parseFloat(shiftOf(li)) || 0;
      return rect(layout.itemTop + TOOLBAR_OFFSET + shift, TOOLBAR_H);
    }
    return rect(0, 0);
  });
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
    const s = real(el, pseudo);
    if (!(el as HTMLElement).classList.contains('msg-toolbar')) return s;
    return new Proxy(s, {
      get(target, key) {
        if (key === 'position') return layout.position;
        if (key === 'scrollMarginTop') return `${GAP}px`;
        const v = Reflect.get(target, key);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Harness({ open = false, scroller = 'message-list' }: { readonly open?: boolean; readonly scroller?: string }) {
  const item = useRef<HTMLLIElement>(null);
  useToolbarPin(item, open);
  return (
    <div className={scroller}>
      <ul>
        <li ref={item} className="msg-item" tabIndex={-1} data-testid="item">
          <span>본문</span>
          <div className="msg-toolbar" role="toolbar" data-open={open ? 'true' : undefined}>
            <button type="button">답글</button>
          </div>
        </li>
      </ul>
    </div>
  );
}
const toolbarTop = (li: HTMLElement) => (li.querySelector('.msg-toolbar') as HTMLElement).getBoundingClientRect().top;

describe('useToolbarPin — 긴 항목의 떠 있는 툴바를 보이는 위쪽에 고정', () => {
  it('a. 항목 위쪽이 스크롤 영역 위로 300px 지나간 hover → 툴바 top = 영역 top + 간격', () => {
    const { getByTestId } = render(<Harness />);
    const li = getByTestId('item');
    fireEvent.pointerEnter(li);
    expect(parseFloat(shiftOf(li))).toBeGreaterThan(0);
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
  });

  it('b. 항목 위쪽이 보이면 속성 없음(내림량 0, 지금과 같음)', () => {
    layout.itemTop = 300;
    const { getByTestId } = render(<Harness />);
    const li = getByTestId('item');
    fireEvent.pointerEnter(li);
    expect(shiftOf(li)).toBe('');
  });

  it('c. 항목 아래쪽만 조금 보이면 항목 높이 − 툴바 높이로 상한(툴바가 항목 밖으로 안 나감)', () => {
    layout.itemTop = -950; // 항목 아래쪽 50px만 보임(영역 top 100 기준이면 영역 안 0px — 더 아래로 못 내려감)
    const { getByTestId } = render(<Harness />);
    const li = getByTestId('item');
    fireEvent.pointerEnter(li);
    expect(parseFloat(shiftOf(li))).toBe(layout.itemH - TOOLBAR_H);
    const tb = (li.querySelector('.msg-toolbar') as HTMLElement).getBoundingClientRect();
    expect(tb.bottom).toBeLessThanOrEqual(layout.itemTop + layout.itemH);
  });

  it('c2. 항목이 툴바보다 낮으면 내림량 0(음수 상한은 0)', () => {
    layout.itemTop = 50;
    layout.itemH = 20;
    const { getByTestId } = render(<Harness />);
    const li = getByTestId('item');
    fireEvent.pointerEnter(li);
    expect(shiftOf(li)).toBe('');
  });

  it('d. hover 중 scroll → 재계산, pointerleave(포커스 없음) → 속성 제거·리스너 해제', () => {
    layout.itemTop = 300;
    const { getByTestId, container } = render(<Harness />);
    const li = getByTestId('item');
    const scroller = container.querySelector('.message-list') as HTMLElement;
    fireEvent.pointerEnter(li);
    expect(shiftOf(li)).toBe('');
    layout.itemTop = -200;
    fireEvent.scroll(scroller);
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
    layout.itemTop = -400;
    fireEvent.scroll(scroller);
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
    fireEvent.pointerLeave(li);
    expect(shiftOf(li)).toBe('');
    fireEvent.scroll(scroller);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(shiftOf(li)).toBe('');
  });

  it('e. focusin(키보드)으로도 동작, 툴바 data-open 중 pointerleave여도 유지', () => {
    const { getByTestId, rerender } = render(<Harness />);
    const li = getByTestId('item');
    act(() => li.focus());
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
    act(() => li.blur());
    expect(shiftOf(li)).toBe('');

    rerender(<Harness open />);
    fireEvent.pointerEnter(li);
    fireEvent.pointerLeave(li);
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
  });

  it('e3. 메뉴가 열린 채 포인터·포커스가 떠난 뒤 이벤트 없이 닫히면(open → false) 즉시 속성 제거·리스너 해제', () => {
    const { getByTestId, container, rerender } = render(<Harness open />);
    const li = getByTestId('item');
    const scroller = container.querySelector('.message-list') as HTMLElement;
    const removed = vi.spyOn(scroller, 'removeEventListener');
    fireEvent.pointerEnter(li);
    fireEvent.pointerLeave(li);
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
    rerender(<Harness />);
    expect(shiftOf(li)).toBe('');
    expect(removed).toHaveBeenCalledWith('scroll', expect.any(Function));
    const measured = vi.mocked(HTMLElement.prototype.getBoundingClientRect).mock.calls.length;
    fireEvent.scroll(scroller);
    expect(vi.mocked(HTMLElement.prototype.getBoundingClientRect).mock.calls.length).toBe(measured);
    expect(shiftOf(li)).toBe('');
  });

  it('e4. 컨트롤: hover 중이면 open → false여도 고정 유지', () => {
    const { getByTestId, container, rerender } = render(<Harness open />);
    const li = getByTestId('item');
    fireEvent.pointerEnter(li);
    rerender(<Harness />);
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
    layout.itemTop = -400;
    fireEvent.scroll(container.querySelector('.message-list') as HTMLElement);
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
  });

  it('e2. 스레드 패널도 스크롤 영역으로 본다', () => {
    const { getByTestId } = render(<Harness scroller="thread-panel" />);
    const li = getByTestId('item');
    fireEvent.pointerEnter(li);
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
  });

  it('f. 툴바가 absolute가 아닌 모드(hover: none 인라인 등)면 no-op', () => {
    layout.position = 'static';
    const { getByTestId } = render(<Harness />);
    const li = getByTestId('item');
    fireEvent.pointerEnter(li);
    expect(shiftOf(li)).toBe('');
  });
});

describe('MessageItem이 useToolbarPin을 쓴다', () => {
  it('툴바 모드 메시지 hover → --msg-toolbar-shift', () => {
    const { container } = render(
      <div className="message-list">
        <ul>
          <MessageItem
            message={{ id: 'm1', author: '홍길동', authorId: 'u1', createdAt: '2026-12-03T01:00:00Z', body: '긴 본문' }}
            onReply={() => {}}
            actionMode="toolbar"
          />
        </ul>
      </div>,
    );
    const li = container.querySelector('.msg-item') as HTMLElement;
    expect(li.querySelector(':scope > .msg-toolbar')).not.toBeNull();
    fireEvent.pointerEnter(li);
    expect(toolbarTop(li)).toBe(layout.scrollerTop + GAP);
  });
});
