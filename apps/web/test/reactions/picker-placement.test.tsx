/**
 * UI_STATES §2-15 선택기 「배치」: 스크롤 영역(.message-list / .thread-panel) 아래로 넘치면 data-flip="up",
 * 위로도 넘치면 남은 공간(더 넓은 쪽)으로 max-block-size 사용자 속성을 줄인다. 창 크기 변경 시 열린 동안만 재계산.
 * jsdom은 레이아웃이 없어 getBoundingClientRect를 모의한다.
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReactionPicker } from '../../src/features/conversation/ReactionPicker.js';

const SCROLLER = { top: 100, bottom: 500 };
/** 선택기 높이와 아래·위로 펼쳤을 때의 top. */
let geo = { height: 200, downTop: 200, upBottom: 180 };

function rect(top: number, bottom: number): DOMRect {
  return { top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList.contains('message-list')) return rect(SCROLLER.top, SCROLLER.bottom);
    if (this.classList.contains('reaction-picker')) {
      const el = this as HTMLElement;
      const max = Number.parseFloat(el.style.getPropertyValue('--reaction-picker-max') || 'Infinity');
      const h = Math.min(geo.height, max);
      return el.dataset['flip'] === 'up' ? rect(geo.upBottom - h, geo.upBottom) : rect(geo.downTop, geo.downTop + h);
    }
    return rect(0, 0);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open() {
  render(
    <div className="message-list">
      <div className="msg-item">
        <ReactionPicker variant="popover" reactions={undefined} selfId="me" onPick={() => {}} onClose={() => {}} />
      </div>
    </div>,
  );
  return document.querySelector<HTMLElement>('.reaction-picker')!;
}

describe('ReactionPicker popover 배치', () => {
  it('아래 공간이 충분하면 그대로(flip 없음·크기 속성 없음)', () => {
    geo = { height: 200, downTop: 200, upBottom: 180 };
    const el = open();
    expect(el.dataset['flip']).toBeUndefined();
    expect(el.style.getPropertyValue('--reaction-picker-max')).toBe('');
  });

  it('스크롤 영역 아래로 넘치면 data-flip="up"', () => {
    geo = { height: 200, downTop: 420, upBottom: 400 };
    const el = open();
    expect(el.dataset['flip']).toBe('up');
    expect(el.style.getPropertyValue('--reaction-picker-max')).toBe('');
  });

  it('위·아래 모두 모자라면 더 넓은 쪽으로 펼치고 max-block-size를 남은 공간으로 줄인다', () => {
    // 아래 남은 공간 500-380=120, 위 남은 공간 360-100=260 → 위로, 260px.
    geo = { height: 400, downTop: 380, upBottom: 360 };
    const el = open();
    expect(el.dataset['flip']).toBe('up');
    expect(el.style.getPropertyValue('--reaction-picker-max')).toBe('260px');
  });

  it('위·아래 모두 모자라고 아래가 더 넓으면 아래로 두고 줄인다', () => {
    // 아래 500-150=350, 위 130-100=30.
    geo = { height: 400, downTop: 150, upBottom: 130 };
    const el = open();
    expect(el.dataset['flip']).toBeUndefined();
    expect(el.style.getPropertyValue('--reaction-picker-max')).toBe('350px');
  });

  it('창 크기 변경 시 다시 계산한다', () => {
    geo = { height: 200, downTop: 200, upBottom: 180 };
    const el = open();
    expect(el.dataset['flip']).toBeUndefined();
    geo = { height: 200, downTop: 420, upBottom: 400 };
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(el.dataset['flip']).toBe('up');
    geo = { height: 200, downTop: 200, upBottom: 180 };
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(el.dataset['flip']).toBeUndefined();
  });

  it('열린 동안 스크롤 영역이 스크롤되면(앵커 이동) 다시 계산한다', () => {
    geo = { height: 200, downTop: 200, upBottom: 180 };
    const el = open();
    geo = { height: 200, downTop: 420, upBottom: 400 };
    act(() => {
      document.querySelector('.message-list')!.dispatchEvent(new Event('scroll'));
    });
    expect(el.dataset['flip']).toBe('up');
  });

  it('닫히면(언마운트) resize 리스너를 해제한다', () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    geo = { height: 200, downTop: 200, upBottom: 180 };
    open();
    cleanup();
    expect(remove.mock.calls.some(([type]) => type === 'resize')).toBe(true);
  });
});
