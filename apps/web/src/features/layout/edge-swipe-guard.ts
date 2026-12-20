import { useEffect } from 'react';
import { parseRoute } from '../../app/route.js';
import { parseMessageAnchor } from './message-anchor.js';
import { hasOpenParam, OPEN_THREAD_PARAM } from './open-target.js';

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

/**
 * 문서 2(본문 대상) 첫 항목: 로드 시점 주소가 쿼리 없는 `/c/:id#message-<uuid>`이면 그 대화 id, 아니면 null.
 * 첫 항목 URL은 POA 계약 그대로라 표식을 덧붙이지 않고, 로드 시점 주소를 메모리에만 기억한다(저장소·히스토리 API 0).
 */
export function coldBodyEntry(pathname: string, search: string, hash: string): string | null {
  const route = parseRoute(pathname);
  if (route.kind !== 'conversation' || search !== '' || parseMessageAnchor(hash) === null) return null;
  return route.conversationId;
}

export interface EdgeGuardInput {
  readonly pathname: string;
  readonly search: string;
  /** 셸이 선택한 대화. */
  readonly conversationId: string | null;
  /** 셸이 연 스레드 원문(열려 있으면 가드 off — 1번째 스와이프는 스레드 닫기). */
  readonly threadRootId: string | null;
  /** 설정·멤버·패널 화면이 덮고 있는가. */
  readonly covered: boolean;
  /** `coldBodyEntry` 결과(이 문서 로드 시점). */
  readonly coldBody: string | null;
}

/**
 * 가드 켜짐(UI_STATES §3-3 T7): 문서 1(`/` + `open` 쿼리) 또는 문서 2 첫 항목
 * (스레드 대상 = `open_thread` 쿼리, 본문 대상 = 로드 시점 `/c/:id#message-…` 대화의 쿼리 없는 주소).
 */
export function edgeGuardOn(input: EdgeGuardInput): boolean {
  if (input.covered || input.threadRootId !== null) return false;
  if (input.conversationId === null) return input.pathname === '/' && hasOpenParam(input.search);
  const route = parseRoute(input.pathname);
  if (route.kind !== 'conversation' || route.conversationId !== input.conversationId) return false;
  if (new URLSearchParams(input.search).has(OPEN_THREAD_PARAM)) return true;
  return input.coldBody === input.conversationId && input.search === '';
}
