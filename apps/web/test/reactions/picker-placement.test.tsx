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


/**
 * 트리거 기준 배치(anchor): 연 버튼(칩 행·툴바·메뉴 경유 returnTo)에 붙어 뜬다.
 * 값은 위치 기준 요소(.msg-item) 좌표계의 사용자 속성 --reaction-picker-x/-y + data-at="anchor".
 */
describe('ReactionPicker popover 트리거 기준 배치', () => {
  const ITEM = { left: 100, top: 300, width: 800, height: 120 };
  const PICKER = { width: 300, height: 200 };
  // jsdom은 CSS를 계산하지 않아 간격(--space-1)은 모의 rect가 흉내 낸다(기본 0, 경계 케이스는 4px).
  let GAP = 0;
  let trigger = { left: 120, top: 400, width: 30, height: 20 };
  let area = { top: 0, bottom: 1000 };

  const box = (left: number, top: number, width: number, height: number) =>
    ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

  beforeEach(() => {
    vi.restoreAllMocks();
    GAP = 0;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.classList.contains('message-list')) return box(0, area.top, 1200, area.bottom - area.top);
      if (this.classList.contains('msg-item')) return box(ITEM.left, ITEM.top, ITEM.width, ITEM.height);
      if (this.classList.contains('trigger')) return box(trigger.left, trigger.top, trigger.width, trigger.height);
      if (this.classList.contains('reaction-picker')) {
        const el = this as HTMLElement;
        const x = Number.parseFloat(el.style.getPropertyValue('--reaction-picker-x') || '0');
        const y = Number.parseFloat(el.style.getPropertyValue('--reaction-picker-y') || '0');
        const max = Number.parseFloat(el.style.getPropertyValue('--reaction-picker-max') || 'Infinity');
        const h = Math.min(PICKER.height, max);
        const left = ITEM.left + x;
        return el.dataset['flip'] === 'up'
          ? box(left, ITEM.top + ITEM.height - y - GAP - h, PICKER.width, h)
          : box(left, ITEM.top + y + GAP, PICKER.width, h);
      }
      return box(0, 0, 0, 0);
    });
  });

  function openAnchored(withAnchor = true, detach = false) {
    const anchor = { current: null as HTMLElement | null };
    function Harness() {
      return (
        <div className="message-list">
          <div className="msg-item">
            <button
              type="button"
              className="trigger"
              ref={(b) => {
                anchor.current = b;
              }}
            />
            <ReactionPicker variant="popover" reactions={undefined} selfId="me" onPick={() => {}} onClose={() => {}} {...(withAnchor ? { anchor } : {})} />
          </div>
        </div>
      );
    }
    render(<Harness />);
    if (detach) {
      const b = anchor.current!;
      b.remove();
      anchor.current = b;
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
    }
    return document.querySelector<HTMLElement>('.reaction-picker')!;
  }
  const px = (el: HTMLElement, name: string) => el.style.getPropertyValue(name);

  it('a. 칩 행 버튼(항목 왼쪽 아래): 트리거 왼쪽 끝 정렬, 트리거 바로 아래', () => {
    trigger = { left: 120, top: 400, width: 30, height: 20 };
    area = { top: 0, bottom: 1000 };
    const el = openAnchored();
    expect(el.dataset['at']).toBe('anchor');
    expect(el.dataset['flip']).toBeUndefined();
    expect(px(el, '--reaction-picker-x')).toBe('20px'); // 120 − 100
    expect(px(el, '--reaction-picker-y')).toBe('120px'); // 420 − 300
    expect(px(el, '--reaction-picker-max')).toBe('');
  });

  it('b. 툴바 버튼(항목 오른쪽 위): 선택기 오른쪽 끝 = 트리거 오른쪽 끝', () => {
    trigger = { left: 820, top: 290, width: 30, height: 20 };
    area = { top: 0, bottom: 1000 };
    const el = openAnchored();
    expect(el.dataset['at']).toBe('anchor');
    expect(px(el, '--reaction-picker-x')).toBe('450px'); // 850 − 100 − 300
    expect(px(el, '--reaction-picker-y')).toBe('10px'); // 310 − 300
  });

  it('c. 아래로 넘치면 data-flip="up" + 트리거 바로 위 기준값', () => {
    trigger = { left: 120, top: 400, width: 30, height: 20 };
    area = { top: 0, bottom: 500 };
    const el = openAnchored();
    expect(el.dataset['at']).toBe('anchor');
    expect(el.dataset['flip']).toBe('up');
    expect(px(el, '--reaction-picker-y')).toBe('20px'); // 항목.bottom 420 − 트리거.top 400
    expect(px(el, '--reaction-picker-max')).toBe('');
  });

  it('c2. 위·아래 모두 모자라면 트리거 기준 남은 공간이 더 넓은 쪽으로 줄인다', () => {
    trigger = { left: 120, top: 400, width: 30, height: 20 };
    area = { top: 250, bottom: 500 };
    const el = openAnchored();
    // 아래 500 − 420 = 80, 위 400 − 250 = 150 → 위, 150px.
    expect(el.dataset['flip']).toBe('up');
    expect(px(el, '--reaction-picker-max')).toBe('150px');
  });

  it('c3. 간격 4px: 위로 줄여도 선택기가 스크롤 영역 위를 넘지 않는다(간격을 뺀 공간)', () => {
    GAP = 4;
    trigger = { left: 120, top: 400, width: 30, height: 20 };
    area = { top: 250, bottom: 500 };
    const el = openAnchored();
    // 아래 500 − 420 − 4 = 76, 위 400 − 250 − 4 = 146 → 위, 146px.
    expect(el.dataset['flip']).toBe('up');
    expect(px(el, '--reaction-picker-max')).toBe('146px');
    const r = el.getBoundingClientRect();
    expect(r.top).toBeGreaterThanOrEqual(area.top);
    expect(r.bottom).toBeLessThanOrEqual(area.bottom);
  });

  it('c4. 간격 4px: 아래로 줄여도 선택기가 스크롤 영역 아래를 넘지 않는다(간격을 뺀 공간)', () => {
    GAP = 4;
    trigger = { left: 120, top: 330, width: 30, height: 20 };
    area = { top: 320, bottom: 500 };
    const el = openAnchored();
    // 아래 500 − 350 − 4 = 146, 위 330 − 320 − 4 = 6 → 아래, 146px.
    expect(el.dataset['flip']).toBeUndefined();
    expect(px(el, '--reaction-picker-max')).toBe('146px');
    const r = el.getBoundingClientRect();
    expect(r.top).toBeGreaterThanOrEqual(area.top);
    expect(r.bottom).toBeLessThanOrEqual(area.bottom);
  });

  it('d. 트리거가 오른쪽 끝에 붙어 넘치면 [0, 항목폭 − 선택기폭]으로 clamp', () => {
    trigger = { left: 40, top: 400, width: 30, height: 20 }; // 왼쪽 절반이지만 항목 왼쪽 밖
    area = { top: 0, bottom: 1000 };
    const left = openAnchored();
    expect(px(left, '--reaction-picker-x')).toBe('0px');
    cleanup();
    trigger = { left: 900, top: 400, width: 60, height: 20 }; // 오른쪽 끝 960 > 항목 오른쪽 900
    const right = openAnchored();
    expect(px(right, '--reaction-picker-x')).toBe('500px'); // 800 − 300
  });

  it('e. anchor가 분리(disconnected)되면 기존 배치로 저하', () => {
    trigger = { left: 120, top: 400, width: 30, height: 20 };
    area = { top: 0, bottom: 1000 };
    const el = openAnchored(true, true);
    expect(el.dataset['at']).toBeUndefined();
    expect(px(el, '--reaction-picker-x')).toBe('');
    expect(px(el, '--reaction-picker-y')).toBe('');
  });

  it('f. 컨트롤: anchor prop이 없으면 트리거 기준 배치를 하지 않는다', () => {
    trigger = { left: 120, top: 400, width: 30, height: 20 };
    area = { top: 0, bottom: 1000 };
    const el = openAnchored(false);
    expect(el.dataset['at']).toBeUndefined();
    expect(px(el, '--reaction-picker-x')).toBe('');
  });
});
