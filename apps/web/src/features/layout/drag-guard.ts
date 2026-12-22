import { useEffect } from 'react';
import { elementOf, MODAL_SELECTOR } from './edge-swipe-guard.js';

/** 끌기로 보기 시작하는 이동(px). 탭의 떨림보다 크고, iOS가 스크롤을 시작해 더는 막을 수 없게 되는 거리보다 작아야 한다. */
export const DRAG_GUARD_SLOP_PX = 3;

const PASSIVE = Object.freeze({ passive: true });
const ACTIVE = Object.freeze({ passive: false });
const CONTENT_EDITABLE = '[contenteditable]:not([contenteditable="false"])';
/** 여기서 시작한 끌기는 조작·글자 선택이다. */
const FIELD_SELECTOR = `input, textarea, select, ${CONTENT_EDITABLE}`;
/** 포커스가 있으면 화면 키보드가 떠 있을 수 있는 요소 — 그때는 iOS가 화면을 옮겨 가려진 곳을 보여 준다. */
const TYPING_SELECTOR = `input:not([type='checkbox'], [type='radio'], [type='button'], [type='file']), textarea, ${CONTENT_EDITABLE}`;

interface Drag {
  readonly from: Element;
  readonly startX: number;
  readonly startY: number;
  lastY: number;
  /** 마지막 세로 이동(아래 = 양수). 0 = 아직 끌기로 정하지 않음. */
  step: number;
}

/** 손가락이 dy만큼 갈 때(아래 = 양수) 따라 움직일 세로 스크롤 상자가 조상에 있는가. */
function canScroll(from: Element, dy: number): boolean {
  for (let el: Element | null = from; el !== null && el !== document.body; el = el.parentElement) {
    // 크기는 정수로 반올림돼 끝에 닿아도 1px까지 남아 보인다.
    const room = dy > 0 ? el.scrollTop : el.scrollHeight - el.clientHeight - el.scrollTop;
    if (room > 1 && /^(?:auto|scroll)$/u.test(getComputedStyle(el).overflowY)) return true;
  }
  return false;
}

/** 이 끌기를 브라우저에 맡겨야 하는가: 확대 이동·입력·글자 선택. */
const leaveToBrowser = (): boolean =>
  (window.visualViewport?.scale ?? 1) > 1 || document.activeElement?.matches(TYPING_SELECTOR) === true || document.getSelection()?.isCollapsed === false;

/**
 * 터치 기기의 compact에서, 스크롤할 곳이 없는 세로 끌기(머리·하단 바·짧은 목록·목록 끝)를 막는다(UI_STATES §2-16-4).
 * 그대로 두면 iOS가 문서 전체를 끌어 고정된 하단 바까지 움직인다 — 스크롤 여유는 CSS로 알 수 없어 여기서 판정한다.
 */
export function useDragGuard(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return undefined;
    let drag: Drag | null = null;
    const onStart = (event: TouchEvent) => {
      drag = null;
      const first = event.touches.length === 1 ? event.touches[0] : undefined;
      const from = elementOf(event.target);
      if (first === undefined || from === null || from.closest(`${FIELD_SELECTOR}, ${MODAL_SELECTOR}`) !== null) return;
      drag = { from, startX: first.clientX, startY: first.clientY, lastY: first.clientY, step: 0 };
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (drag === null || touch === undefined) return;
      if (drag.step === 0) {
        const dx = Math.abs(touch.clientX - drag.startX);
        const dy = Math.abs(touch.clientY - drag.startY);
        if (Math.max(dx, dy) <= DRAG_GUARD_SLOP_PX) return;
        if (dx >= dy || leaveToBrowser()) {
          drag = null;
          return;
        }
      }
      // 옆으로만 움직인 순간에는 직전 방향을 이어 쓴다.
      drag.step = touch.clientY - drag.lastY || drag.step;
      drag.lastY = touch.clientY;
      if (event.cancelable && !canScroll(drag.from, drag.step)) event.preventDefault();
    };
    document.addEventListener('touchstart', onStart, PASSIVE);
    document.addEventListener('touchmove', onMove, ACTIVE);
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
    };
  }, [enabled]);
}
