import { useEffect, type RefObject } from 'react';

/**
 * 분할 뷰어(UI_STATES §2-21 A′)의 포커스 소실 복구 — 모달 `Dialog`의 안전망과 같은 판정(REVIEW 3.14, BODY 금지).
 * 영역 안에서 마지막으로 포커스를 받은 요소가 영역에서 빠지거나 `:disabled`가 되고 포커스가 BODY(또는 그 요소)에 남으면
 * `fallback`(본문 영역)으로 옮긴다. 영역 밖(스레드)으로 포커스가 옮겨 가면 추적을 그만둔다.
 */
export function useSplitLostFocus(box: RefObject<HTMLElement | null>, fallback: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = box.current;
    if (el === null || typeof MutationObserver === 'undefined') return undefined;
    let tracked: Element | null = el.contains(document.activeElement) ? document.activeElement : null;
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof Element) tracked = e.target;
    };
    const onFocusOut = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && !el.contains(e.relatedTarget)) tracked = null;
    };
    el.addEventListener('focusin', onFocusIn);
    el.addEventListener('focusout', onFocusOut);
    const observer = new MutationObserver(() => {
      if (tracked === null || tracked === el) return;
      const gone = !el.contains(tracked) || tracked.matches(':disabled');
      const active = document.activeElement;
      if (gone && (active === null || active === document.body || active === tracked)) fallback.current?.focus();
    });
    observer.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
    return () => {
      observer.disconnect();
      el.removeEventListener('focusin', onFocusIn);
      el.removeEventListener('focusout', onFocusOut);
    };
  }, [box, fallback]);
}
