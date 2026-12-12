import { useSyncExternalStore } from 'react';
import { TOUCH_FIRST_QUERY } from './no-auto-keyboard.js';

/** 길게 누르기(ms) — 메시지 액션·사이드바 행 메뉴·사이드바 끌기 들기(§2-22-16-2 T1) 공용. */
export const LONG_PRESS_MS = 500;
/** 길게 누르는 동안 허용 이동(px). 넘으면 스크롤로 본다(들기 전) / 끌기 시작(들린 뒤). */
export const MOVE_TOLERANCE_PX = 10;

/** `matchMedia`가 없는 환경(SSR·jsdom 기본)은 데스크톱(false)으로 본다. */
function hasMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function';
}

function snapshot(): boolean {
  return hasMatchMedia() && window.matchMedia(TOUCH_FIRST_QUERY).matches;
}

function subscribe(onChange: () => void): () => void {
  if (!hasMatchMedia()) return () => undefined;
  const list = window.matchMedia(TOUCH_FIRST_QUERY);
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

/**
 * 터치 우선 기기면 true — 메시지 액션을 폭과 무관하게 길게 누르기 → 액션 시트로 연다(UI_STATES §2-15-2).
 * 목록·스레드 패널에서 한 번씩만 부르고 `actionMode`로 내려 준다(메시지마다 구독하지 않는다).
 */
export function useTouchActions(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
