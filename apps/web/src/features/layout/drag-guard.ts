import { useEffect } from 'react';
import { LONG_PRESS_MS, MOVE_TOLERANCE_PX } from '../../ui/touch-actions.js';
import { elementOf, MODAL_SELECTOR } from './edge-swipe-guard.js';

/** 끌기로 보기 시작하는 이동(px). 막은 터치는 iOS에서 탭이 되지 않을 수 있어 탭의 떨림보다 크고, iOS가 스크롤을 시작해 더는 막을 수 없게 되는 거리보다 작아야 한다. */
export const DRAG_GUARD_SLOP_PX = 3;
/** 스크롤 상자 밖의 바·머리·본문 작성기 — refresh.css의 touch-action이 이동을 처음부터 막는다(목록이 같아야 한다). */
export const STILL_SELECTOR =
  ".tab-bar, .conversation-header, .sidebar-header, .sidebar-tools, .search-title, .search-filter-chips, .search-count, .search-sort, .search-back, .conversation-pane > .composer-notice, [data-composer='main']";

const PASSIVE = Object.freeze({ passive: true });
const ACTIVE = Object.freeze({ passive: false });
const CONTENT_EDITABLE = '[contenteditable]:not([contenteditable="false"])';
const FIELD_SELECTOR = `input, textarea, select, ${CONTENT_EDITABLE}`;
/** 글 입력칸. 나머지 입력(range·date·체크박스·select)에서 시작한 끌기는 조작이다. */
const TEXT_FIELD_SELECTOR = `input:is(:not([type]), [type='text'], [type='search'], [type='email'], [type='password'], [type='tel'], [type='url']), textarea, ${CONTENT_EDITABLE}`;
/** 포커스가 있으면 화면 키보드가 떠 있을 수 있는 요소 — 그때는 iOS가 화면을 옮겨 가려진 곳을 보여 준다. */
const TYPING_SELECTOR = `input:not([type='checkbox'], [type='radio'], [type='button'], [type='file']), textarea, ${CONTENT_EDITABLE}`;

interface Drag {
  readonly startX: number;
  readonly startY: number;
  readonly startedAt: number;
  readonly inField: boolean;
  readonly slop: number;
  lastY: number;
  /** 마지막 세로 이동(아래 = 양수). 0 = 아직 끌기로 정하지 않음. */
  step: number;
  /** 시작점을 감싼 세로 스크롤 상자. 끌기마다 한 번 모은다. */
  readonly boxes: readonly Element[];
}

/** 시작점(자신 포함)을 감싼 세로 스크롤 상자. 지금 넘치지 않아도 담는다 — 끄는 동안 내용이 늘 수 있다. */
function scrollBoxes(from: Element): readonly Element[] {
  const boxes: Element[] = [];
  for (let el: Element | null = from; el !== null && el !== document.body; el = el.parentElement) {
    if (/^(?:auto|scroll)$/u.test(getComputedStyle(el).overflowY)) boxes.push(el);
  }
  return boxes;
}

/** 손가락이 dy만큼 갈 때(아래 = 양수) 상자가 따라 움직일 수 있는가. 아래쪽 끝은 크기가 정수로 반올림돼 1px까지 남아 보인다. */
const hasRoom = (box: Element, dy: number): boolean =>
  dy > 0 ? box.scrollTop > 0 : box.scrollHeight - box.clientHeight - box.scrollTop > 1;

const zoomed = (): boolean => (window.visualViewport?.scale ?? 1) > 1;

/** 이 끌기를 브라우저에 맡겨야 하는가: 확대 이동·입력·글자 선택·입력칸을 길게 누른 뒤의 커서 이동. */
const leaveToBrowser = (drag: Drag, now: number): boolean =>
  zoomed() ||
  document.activeElement?.matches(TYPING_SELECTOR) === true ||
  document.getSelection()?.isCollapsed === false ||
  (drag.inField && now - drag.startedAt >= LONG_PRESS_MS);

function begin(event: TouchEvent): Drag | null {
  const first = event.touches.length === 1 ? event.touches[0] : undefined;
  const from = elementOf(event.target);
  if (first === undefined || from === null || from.closest(MODAL_SELECTOR) !== null) return null;
  const field = from.closest(FIELD_SELECTOR);
  if (field !== null && !field.matches(TEXT_FIELD_SELECTOR)) return null;
  const boxes = scrollBoxes(from);
  // 이동이 이미 막힌 곳에서는 떨린 탭을 취소하지 않는다. 그보다 큰 끌기만 한 번 더 막는다. 그 안의 스크롤 상자는 이동이 다시 허용된 곳이다.
  const slop = field === null && boxes.length === 0 && from.closest(STILL_SELECTOR) !== null ? MOVE_TOLERANCE_PX : DRAG_GUARD_SLOP_PX;
  return { startX: first.clientX, startY: first.clientY, startedAt: event.timeStamp, inField: field !== null, slop, lastY: first.clientY, step: 0, boxes };
}

/**
 * 터치 기기의 compact에서, 스크롤할 곳이 없는 세로 끌기(머리·하단 바·짧은 목록·목록 끝)를 막는다(UI_STATES §2-16-4).
 * 그대로 두면 iOS가 문서 전체를 끌어 고정된 하단 바까지 움직인다 — 스크롤 여유는 CSS로 알 수 없어 여기서 판정한다.
 */
export function useDragGuard(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return undefined;
    let drag: Drag | null = null;
    const onStart = (event: TouchEvent) => {
      drag = begin(event);
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (drag === null || touch === undefined) return;
      if (drag.step === 0) {
        const dx = Math.abs(touch.clientX - drag.startX);
        const dy = Math.abs(touch.clientY - drag.startY);
        if (Math.max(dx, dy) <= drag.slop) return;
        if (dx >= dy || leaveToBrowser(drag, event.timeStamp)) {
          drag = null;
          return;
        }
      }
      // 옆으로만 움직인 순간에는 직전 방향을 이어 쓴다.
      const step = touch.clientY - drag.lastY || drag.step;
      drag.step = step;
      drag.lastY = touch.clientY;
      if (event.cancelable && !drag.boxes.some((box) => hasRoom(box, step))) event.preventDefault();
    };
    // 손가락이 하나라도 떨어지면 끝 — 다음 touchstart 전에는 다시 켜지지 않는다.
    const onEnd = () => {
      drag = null;
    };
    document.addEventListener('touchstart', onStart, PASSIVE);
    document.addEventListener('touchmove', onMove, ACTIVE);
    document.addEventListener('touchend', onEnd, PASSIVE);
    document.addEventListener('touchcancel', onEnd, PASSIVE);
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
    };
  }, [enabled]);

  // CSS는 확대 여부를 모른다 — 확대한 동안 refresh.css의 touch-action을 풀어 화면을 옮길 수 있게 한다.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!enabled || viewport == null || typeof viewport.addEventListener !== 'function') return undefined;
    const root = document.documentElement;
    const mark = () => root.toggleAttribute('data-zoomed', zoomed());
    mark();
    viewport.addEventListener('resize', mark);
    return () => {
      viewport.removeEventListener('resize', mark);
      root.removeAttribute('data-zoomed');
    };
  }, [enabled]);
}
