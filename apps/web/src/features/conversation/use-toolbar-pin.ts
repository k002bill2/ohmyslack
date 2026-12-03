import { useEffect, useRef, type RefObject } from 'react';

const SHIFT = '--msg-toolbar-shift';
/** 고정 기준 스크롤 영역(UI_STATES §2-15-2 2번과 같은 두 곳). 없으면 뷰포트 위쪽(0). */
const SCROLLER = '.message-list, .thread-panel';

function toolbarOf(item: HTMLElement): HTMLElement | null {
  for (const child of Array.from(item.children)) if (child.classList.contains('msg-toolbar')) return child as HTMLElement;
  return null;
}

/**
 * 떠 있는 툴바의 내림량(px). 기본 위치 top = 현재 top − 현재 shift(CSS 값을 옮겨 적지 않고 실측).
 * 간격 = 툴바 `scroll-margin-top`(CSS에서 `var(--space-1)`) — 계산값은 px라 rem 토큰을 직접 파싱하지 않는다.
 * 툴바가 absolute가 아니면(compact 시트·hover: none 인라인) null = 고정하지 않음.
 */
export function toolbarShift(item: HTMLElement, scroller: HTMLElement | null): number | null {
  const toolbar = toolbarOf(item);
  if (toolbar === null) return null;
  const style = getComputedStyle(toolbar);
  if (style.position !== 'absolute') return null;
  const current = parseFloat(item.style.getPropertyValue(SHIFT)) || 0;
  const bar = toolbar.getBoundingClientRect();
  const baseTop = bar.top - current;
  const visibleTop = (scroller === null ? 0 : scroller.getBoundingClientRect().top) + (parseFloat(style.scrollMarginTop) || 0);
  const max = Math.max(0, item.getBoundingClientRect().height - bar.height);
  return Math.min(max, Math.max(0, visibleTop - baseTop));
}

/**
 * UI_STATES §2-15-2 「본문을 가리지 않는 규칙」 1번: 긴 항목의 위쪽 경계가 스크롤 영역 위로 지나가 있으면
 * 떠 있는 툴바(와 기본 배치 메시지 메뉴)를 보이는 위쪽 바로 아래로 내린다(`li`의 CSSOM 사용자 속성 — CSP상 마크업 style 금지).
 * hover·focus-within·`open`(메뉴·반응 선택기 열림 = 툴바 `data-open`과 같은 값)인 항목 1개만 스크롤·resize를 듣고,
 * 상태가 끝나면 해제하고 속성을 지운다. `open`이 이벤트 없이 false가 되어도(포인터·포커스가 이미 떠난 뒤 닫힘) 즉시 해제한다.
 */
export function useToolbarPin(item: RefObject<HTMLElement | null>, open: boolean): void {
  const openRef = useRef(open);
  openRef.current = open;
  const release = useRef<(() => void) | null>(null);
  useEffect(() => {
    const el = item.current;
    if (el === null) return;
    let hovered = false;
    let scroller: HTMLElement | Window | null = null;
    const apply = () => {
      const shift = toolbarShift(el, el.closest<HTMLElement>(SCROLLER));
      if (shift === null || shift <= 0) el.style.removeProperty(SHIFT);
      else el.style.setProperty(SHIFT, `${shift}px`);
    };
    const active = () => hovered || el.matches(':focus-within') || openRef.current;
    const stop = () => {
      if (scroller !== null) {
        scroller.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
        scroller = null;
      }
      el.style.removeProperty(SHIFT);
    };
    function onScroll() {
      if (active()) apply();
      else stop();
    }
    const start = () => {
      if (scroller === null) {
        scroller = el.closest<HTMLElement>(SCROLLER) ?? window;
        scroller.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll, { passive: true });
      }
      apply();
    };
    const onEnter = () => {
      hovered = true;
      start();
    };
    const onLeave = () => {
      hovered = false;
      if (!active()) stop();
    };
    const onFocusOut = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
      if (!hovered && !openRef.current) stop();
    };
    release.current = () => {
      if (!active()) stop();
    };
    el.addEventListener('pointerenter', onEnter);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('focusin', start);
    el.addEventListener('focusout', onFocusOut);
    return () => {
      el.removeEventListener('pointerenter', onEnter);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('focusin', start);
      el.removeEventListener('focusout', onFocusOut);
      release.current = null;
      stop();
    };
  }, [item]);
  useEffect(() => {
    if (!open) release.current?.();
  }, [open]);
}
