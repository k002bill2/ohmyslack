import { useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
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
export const elementOf = (target: EventTarget | null): Element | null =>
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
/** 첫 판정 이동 거리(px): 수평(dx > 이 값, dx > |dy|)이면 제스처, 아니면 포기. */
export const EDGE_BACK_SLOP_PX = 6;
/** 놓을 때 화면 폭 대비 이 비율을 넘으면 뒤로. */
export const EDGE_BACK_DISTANCE_RATIO = 0.33;
/** 또는 마지막 구간 속도(px/ms)가 이 값을 넘고 dx가 `EDGE_BACK_FLICK_MIN_PX`를 넘으면 뒤로. */
export const EDGE_BACK_FLICK_PX_PER_MS = 0.5;
export const EDGE_BACK_FLICK_MIN_PX = 40;
/** 하층(돌아갈 화면) 시차: 끌기 전 화면 폭의 이 비율만큼 왼쪽에 있다가 진행률을 따라 0으로 온다. */
export const EDGE_BACK_PARALLAX = 0.3;
/** 하층을 덮는 막의 끌기 전 불투명도 — 진행률을 따라 0으로 옅어진다. */
export const EDGE_BACK_SCRIM_MAX = 0.1;

/** 진행률 p(= dx / 폭, 0~1)에서 하층 translateX(px). */
export const edgeUnderlayOffset = (p: number, width: number): number => -EDGE_BACK_PARALLAX * width * (1 - p);
/** 진행률 p에서 막 불투명도. */
export const edgeScrimOpacity = (p: number): number => EDGE_BACK_SCRIM_MAX * (1 - p);

/** 끌리는 화면 아래에 표시 전용으로 까는 「돌아갈 화면」. 마운트·해제만 소유자가 하고, 위치·막은 훅이 스타일로 직접 쓴다(매 프레임 재렌더 없음). */
export interface EdgeUnderlay {
  /** 제스처 후보 시작 — 마운트. */
  readonly show: () => void;
  /** 후보·끌기 끝 — 해제. `landed`면 뒤로 확정(같은 커밋에서 실제 화면으로 바뀐다). */
  readonly hide: (landed: boolean) => void;
  readonly layer: () => HTMLElement | null;
  readonly scrim: () => HTMLElement | null;
}

/** 앱 안 스와이프 뒤로의 대상: 움직일 최상단 화면과 그 화면 「뒤로」 버튼의 처리기. */
export interface EdgeBackTarget {
  /** 화면 식별(스레드·대화별로 다름) — 바뀌면 진행 중 끌기·settle·하층을 버리고 새 화면으로 다시 시작한다. */
  readonly key: string;
  readonly surface: () => HTMLElement | null;
  readonly onBack: () => void;
  readonly underlay?: EdgeUnderlay;
}

const MOVE_OPTIONS = Object.freeze({ passive: false, capture: true });
const PASSIVE_CAPTURE = Object.freeze({ passive: true, capture: true });

interface Sample {
  readonly x: number;
  readonly t: number;
}
interface Drag {
  readonly surface: HTMLElement;
  readonly startX: number;
  readonly startY: number;
  /** 시작 때 화면 폭 — 끄는 동안 하층·끌린 화면이 같은 기준을 쓴다. */
  readonly width: number;
  phase: 'pending' | 'drag' | 'off';
  motion: boolean;
  samples: readonly Sample[];
}

const reducedMotion = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const surfaceWidth = (el: HTMLElement): number => el.getBoundingClientRect().width || window.innerWidth;

function place(el: HTMLElement, x: number | null, mode: 'drag' | 'settle' | null): void {
  el.style.transform = x === null ? '' : `translateX(${x}px)`;
  if (mode === null) delete el.dataset.edgeSwipe;
  else el.dataset.edgeSwipe = mode;
}

/** 하층·막을 진행률 위치로(null이면 원래대로 — `data-edge-layer`가 없으면 CSS가 숨긴다). */
function placeUnderlay(underlay: EdgeUnderlay | null, at: { readonly p: number; readonly width: number } | null, mode: 'drag' | 'settle' | null): void {
  const layer = underlay?.layer() ?? null;
  const scrim = underlay?.scrim() ?? null;
  if (layer !== null) layer.style.transform = at === null ? '' : `translateX(${edgeUnderlayOffset(at.p, at.width)}px)`;
  if (scrim !== null) scrim.style.opacity = at === null ? '' : String(edgeScrimOpacity(at.p));
  for (const el of [layer, scrim]) {
    if (el === null) continue;
    if (mode === null) delete el.dataset.edgeLayer;
    else el.dataset.edgeLayer = mode;
  }
}

/** 플릭 속도를 재는 최근 시간 창(ms) — 마지막 이동 뒤 이보다 오래 멈췄다 놓으면 속도 0. */
const FLICK_WINDOW_MS = 100;

/** 끌리는 화면을 가리는 모달 층(UI_STATES §2-8·§4-2 모달 격리·busy 닫기 잠금) — 포털 없이 화면 안에 그려지는 Dialog 포함. */
export const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], .dialog-backdrop';

/** 모달이 열려 있거나(화면 안·inert 배경) 모달 층에서 시작한 터치면 제스처 금지. */
const blockedByModal = (surface: HTMLElement, from: Element | null): boolean =>
  surface.closest('[inert]') !== null || (from?.closest(MODAL_SELECTOR) ?? null) !== null || surface.querySelector(MODAL_SELECTOR) !== null;

/** 놓은 지점·최근 `FLICK_WINDOW_MS` 창 속도로 뒤로 여부(놓은 touchend가 마지막 이동보다 늦게·같은 x로 와도 창 안 가장 이른 점 기준). */
function passes(drag: Drag, end: Sample, width: number): boolean {
  const dx = end.x - drag.startX;
  if (dx > width * EDGE_BACK_DISTANCE_RATIO) return true;
  const last = drag.samples[drag.samples.length - 1];
  if (last === undefined || dx <= EDGE_BACK_FLICK_MIN_PX || end.t - last.t > FLICK_WINDOW_MS) return false;
  const ref = drag.samples.find((s) => s.t >= end.t - FLICK_WINDOW_MS && s.t < end.t);
  return ref !== undefined && (end.x - ref.x) / (end.t - ref.t) > EDGE_BACK_FLICK_PX_PER_MS;
}

/**
 * 시스템 뒤로 항목이 없는 콜드 창(UI_STATES §3-3 T7)에서 앱이 그리는 왼쪽 가장자리 스와이프 뒤로. target이 null이면 리스너 0.
 * 가장자리 `EDGE_GUARD_PX` 안 한 손가락 시작 → 첫 이동이 수평이면 제스처(이후 touchmove 막음), 세로면 포기.
 * touchstart는 막지 않는다 — 터치 시작 차단은 `useEdgeSwipeGuard` 한 곳. 이동 없이 끝난 탭은 아무것도 막지 않는다.
 */
export function useEdgeSwipeBack(target: EdgeBackTarget | null): void {
  const latest = useRef(target);
  latest.current = target;
  const key = target?.key ?? null;
  // layout effect: 다음 화면이 같은 DOM을 이어 쓰므로(대화 C1 → C2) 옛 위치가 그려지기 전에 정리한다.
  useLayoutEffect(() => {
    if (key === null) return undefined;
    let drag: Drag | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settling: HTMLElement | null = null;
    /** 뒤로 확정 settle 중 — 끝날 때까지 새 터치 무시. */
    let committing = false;
    /** 지금 마운트를 요청해 둔 하층. */
    let shown: EdgeUnderlay | null = null;
    const move = (surface: HTMLElement, x: number, width: number, mode: 'drag' | 'settle') => {
      place(surface, x, mode);
      placeUnderlay(shown, { p: x / width, width }, mode);
    };
    const reset = (surface: HTMLElement) => {
      place(surface, null, null);
      placeUnderlay(shown, null, null);
    };
    const release = (landed = false) => {
      const underlay = shown;
      shown = null;
      underlay?.hide(landed);
    };
    const clearSettle = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (settling !== null) reset(settling);
      settling = null;
    };
    /** 진행 중 후보·끌기를 버린다: 끌던 화면 원위치 + 하층 해제(되돌아오기 settle 중이면 해제는 그 타이머가 맡는다). */
    const abandon = () => {
      if (drag?.phase === 'drag') reset(drag.surface);
      if (drag !== null) drag.phase = 'off';
      if (settling === null) release();
    };
    const sample = (event: TouchEvent, list: TouchList): Sample | null => {
      const touch = list[0];
      return touch === undefined ? null : { x: touch.clientX, t: event.timeStamp };
    };
    const onStart = (event: TouchEvent) => {
      if (committing) return;
      abandon();
      drag = null;
      const first = event.touches.length === 1 ? event.touches[0] : undefined;
      const surface = latest.current?.surface() ?? null;
      const from = elementOf(event.target);
      if (first === undefined || first.clientX > EDGE_GUARD_PX || surface === null || from === null || !surface.contains(from)) return;
      if (blockedByModal(surface, from)) return;
      drag = { surface, startX: first.clientX, startY: first.clientY, width: surfaceWidth(surface), phase: 'pending', motion: false, samples: [{ x: first.clientX, t: event.timeStamp }] };
      if (shown === null && !reducedMotion()) {
        shown = latest.current?.underlay ?? null;
        shown?.show();
      }
    };
    const onMove = (event: TouchEvent) => {
      if (drag === null || drag.phase === 'off') return;
      const touch = event.touches.length === 1 ? event.touches[0] : undefined;
      if (touch === undefined) {
        abandon();
        return;
      }
      const dx = touch.clientX - drag.startX;
      const dy = touch.clientY - drag.startY;
      if (drag.phase === 'pending' && Math.abs(dx) <= EDGE_BACK_SLOP_PX && Math.abs(dy) <= EDGE_BACK_SLOP_PX) return;
      if ((drag.phase === 'pending' && (dx <= EDGE_BACK_SLOP_PX || dx <= Math.abs(dy))) || blockedByModal(drag.surface, null)) {
        abandon();
        return;
      }
      if (drag.phase === 'pending') {
        clearSettle();
        drag.phase = 'drag';
        drag.motion = !reducedMotion();
      }
      event.preventDefault();
      const point = sample(event, event.touches);
      if (point !== null) drag.samples = [...drag.samples, point].filter((s) => s.t >= point.t - FLICK_WINDOW_MS);
      if (drag.motion) move(drag.surface, Math.min(Math.max(dx, 0), drag.width), drag.width, 'drag');
    };
    const onEnd = (event: TouchEvent) => {
      const current = drag;
      if (current === null || current.phase !== 'drag') {
        abandon();
        drag = null;
        return;
      }
      drag = null;
      event.preventDefault();
      const end = sample(event, event.changedTouches) ?? current.samples[current.samples.length - 1]!;
      const width = current.width;
      const back = event.type === 'touchend' && passes(current, end, width);
      if (!current.motion) {
        release();
        if (back) latest.current?.onBack();
        return;
      }
      clearSettle();
      move(current.surface, back ? width : 0, width, 'settle');
      settling = current.surface;
      committing = back;
      timer = setTimeout(() => {
        timer = undefined;
        settling = null;
        committing = false;
        const now = latest.current;
        if (back && current.surface.isConnected && now?.surface() === current.surface) {
          // 뒤로와 하층 해제를 한 커밋으로 끝낸 뒤 원위치 — 두 커밋 사이에 옛 화면이 x=0에 그려지지 않게.
          const underlay = shown;
          flushSync(() => {
            now.onBack();
            release(true);
          });
          place(current.surface, null, null);
          placeUnderlay(underlay, null, null);
          return;
        }
        reset(current.surface);
        // 되돌아오는 동안 새 후보가 시작됐으면 그 후보가 같은 하층을 이어 쓴다.
        if (drag === null || drag.phase === 'off') release();
      }, EDGE_BACK_SETTLE_MS);
    };
    document.addEventListener('touchstart', onStart, PASSIVE_CAPTURE);
    document.addEventListener('touchmove', onMove, MOVE_OPTIONS);
    document.addEventListener('touchend', onEnd, MOVE_OPTIONS);
    document.addEventListener('touchcancel', onEnd, MOVE_OPTIONS);
    return () => {
      document.removeEventListener('touchstart', onStart, PASSIVE_CAPTURE);
      document.removeEventListener('touchmove', onMove, MOVE_OPTIONS);
      document.removeEventListener('touchend', onEnd, MOVE_OPTIONS);
      document.removeEventListener('touchcancel', onEnd, MOVE_OPTIONS);
      clearSettle();
      abandon();
    };
  }, [key]);
}

/**
 * 스와이프 착지 포커스: 스크립트 포커스는 직전 포인터 포커스가 없으면 `:focus-visible`이 되므로(「뒤로」 탭과 다름) 표식을 붙여
 * CSS가 「메시지 작업」을 펼치지 않게 한다(conversation.css `[data-swipe-focus]`). 키를 누르거나 포커스가 떠나면 뗀다.
 */
export function focusAfterSwipe(el: HTMLElement): void {
  const onBlur = () => {
    // 앱 전환의 창 blur는 포커스가 그대로다 — 돌아왔을 때 펼쳐지지 않게 유지.
    if (document.activeElement !== el) drop();
  };
  const drop = () => {
    delete el.dataset.swipeFocus;
    el.removeEventListener('blur', onBlur);
    el.removeEventListener('keydown', drop);
  };
  el.dataset.swipeFocus = '';
  el.addEventListener('blur', onBlur);
  el.addEventListener('keydown', drop);
  el.focus();
}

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
