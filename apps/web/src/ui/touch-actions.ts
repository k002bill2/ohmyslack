import { useSyncExternalStore } from 'react';
import { TOUCH_FIRST_QUERY } from './no-auto-keyboard.js';

/** 길게 누르기(ms) — 메시지 액션·사이드바 행 메뉴·사이드바 끌기 들기(§2-22-16-2 T1) 공용. */
export const LONG_PRESS_MS = 500;
/** 길게 누르는 동안 허용 이동(px). 넘으면 스크롤로 본다(들기 전) / 끌기 시작(들린 뒤). */
export const MOVE_TOLERANCE_PX = 10;

/** 길게 누르기를 뗀 뒤 따라오는 클릭을 기다리는 최대 시간(ms). 그 안에 클릭이 없으면 삼키기를 푼다. */
export const FOLLOWING_CLICK_MS = 600;

/**
 * 길게 누르기로 메뉴·시트를 연 뒤 브라우저가 합성하는 클릭 1회를 문서 전체에서 삼킨다.
 * 시트는 포털로 손가락 아래에 열리므로, 누른 요소 안의 클릭만 삼키면 시트 항목이 실행된다.
 * 새 누르기(pointerdown)·키 입력이 오거나, 손을 뗀 뒤 `FOLLOWING_CLICK_MS` 안에 클릭이 없으면 푼다.
 * `released` = 이미 손을 뗀 뒤 부르는지(뗄 때 여는 사이드바 끌기) — 아니면 다음 pointerup부터 시간을 잰다.
 * 반환 = 해제 함수(언마운트 정리용, 여러 번 불러도 안전).
 */
export function swallowFollowingClick(released: boolean): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const dispose = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    window.removeEventListener('click', click, true);
    window.removeEventListener('pointerdown', dispose, true);
    window.removeEventListener('keydown', dispose, true);
    window.removeEventListener('pointerup', arm, true);
    window.removeEventListener('pointercancel', arm, true);
  };
  const click = (e: MouseEvent) => {
    dispose();
    e.preventDefault();
    e.stopPropagation();
  };
  const arm = () => {
    if (timer === null) timer = setTimeout(dispose, FOLLOWING_CLICK_MS);
  };
  window.addEventListener('click', click, true);
  window.addEventListener('pointerdown', dispose, true);
  window.addEventListener('keydown', dispose, true);
  if (released) arm();
  else {
    window.addEventListener('pointerup', arm, true);
    window.addEventListener('pointercancel', arm, true);
  }
  return dispose;
}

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
