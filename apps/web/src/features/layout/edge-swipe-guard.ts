import { useEffect } from 'react';
import { parseRoute } from '../../app/route.js';
import { hasColdMark } from './cold-mark.js';
import { isOpenEntry } from './cold-entry.js';

/** 왼쪽 가장자리에서 터치 시작을 막는 폭(px) — iOS 뒤로 스와이프 시작 영역(UI_STATES §3-3 T7). */
export const EDGE_GUARD_PX = 24;

const LISTENER_OPTIONS = Object.freeze({ passive: false, capture: true });

/** 가장자리 안이어도 터치 시작을 막지 않는 조작 요소 — 탭(click)이 사라지지 않게(헤더 ‹·작성기·목록 행·멘션 후보). */
export const EDGE_GUARD_EXEMPT_SELECTOR =
  'button, a[href], input, textarea, select, label, [role="button"], [role="link"], [role="option"], [contenteditable]:not([contenteditable="false"])';

/** 터치 대상 요소 — iOS WebKit은 글자 위 터치의 target으로 Text 노드를 줄 수 있어 부모 요소로 정규화한다. */
const elementOf = (target: EventTarget | null): Element | null =>
  target instanceof Element ? target : target instanceof Node ? target.parentElement : null;

const startsOnControl = (target: EventTarget | null): boolean => (elementOf(target)?.closest(EDGE_GUARD_EXEMPT_SELECTOR) ?? null) !== null;

/**
 * enabled일 때만 문서 touchstart(passive:false·capture)에서 한 손가락이 왼쪽 가장자리 `EDGE_GUARD_PX` 안에서 시작하면 막는다
 * (`EDGE_GUARD_EXEMPT_SELECTOR` 조작 요소 위에서 시작한 터치는 제외).
 * 종료된 앱을 알림으로 연 창에서 iOS가 아래에 둔 빈 페이지로 스와이프가 닿지 않게(T7). 그 밖에는 리스너 0.
 */
export function useEdgeSwipeGuard(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return undefined;
    const onTouchStart = (event: TouchEvent) => {
      const first = event.touches.length === 1 ? event.touches[0] : undefined;
      if (first !== undefined && first.clientX <= EDGE_GUARD_PX && !startsOnControl(event.target)) event.preventDefault();
    };
    document.addEventListener('touchstart', onTouchStart, LISTENER_OPTIONS);
    return () => document.removeEventListener('touchstart', onTouchStart, LISTENER_OPTIONS);
  }, [enabled]);
}

/** 앱 안 가장자리 스와이프 뒤로: 놓은 뒤 밀려나기·되돌아오기 시간(ms) — `--motion-base`와 같은 값. */
export const EDGE_BACK_SETTLE_MS = 200;

/** 홈 화면 앱(standalone 표시 모드) 쿼리 — 가드는 이 모드에서만(일반 브라우저·데스크톱은 0). */
export const STANDALONE_QUERY = '(display-mode: standalone)';

/** 홈 화면 앱으로 떠 있는가: standalone 표시 모드 또는 iOS `navigator.standalone`. */
export function isStandalone(): boolean {
  const mode = typeof window.matchMedia === 'function' && window.matchMedia(STANDALONE_QUERY).matches;
  return mode || (navigator as Navigator & { readonly standalone?: boolean }).standalone === true;
}

export interface EdgeGuardInput {
  readonly pathname: string;
  readonly search: string;
  /** 셸이 선택한 대화. */
  readonly conversationId: string | null;
  /** 셸이 연 스레드 원문(열려 있으면 가드 off — 1번째 스와이프는 스레드 닫기). */
  readonly threadRootId: string | null;
  /** 설정 화면·히스토리를 쌓은 패널 화면이 덮고 있는가. */
  readonly covered: boolean;
  /** 홈 화면 앱(`isStandalone`). */
  readonly standalone: boolean;
}

/**
 * 가드 켜짐(UI_STATES §3-3 T7): 홈 화면 앱에서만, 문서 1(`/` + `open` 쿼리) 또는 콜드 표식(`cold=1`)이 붙은
 * 문서 2 첫 항목(본문·스레드 대상 모두 — 재방문 push·링크 복사·웜 폴백 주소엔 표식이 없다).
 */
export function edgeGuardOn(input: EdgeGuardInput): boolean {
  if (!input.standalone || input.covered || input.threadRootId !== null) return false;
  if (input.conversationId === null) return isOpenEntry(input.pathname, input.search);
  const route = parseRoute(input.pathname);
  return route.kind === 'conversation' && route.conversationId === input.conversationId && hasColdMark(input.search);
}
