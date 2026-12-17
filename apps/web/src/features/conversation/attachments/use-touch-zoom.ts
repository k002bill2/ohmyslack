import { useEffect, type RefObject } from 'react';
import { captureAnchor, moveAnchor, type Anchor, type Point } from './zoom-anchor.js';

/** 두 번 탭: 두 탭의 끝 간격·위치 차이와 한 탭 안 이동 허용치(UI_STATES §2-21-12, docprev-pinch). */
export const DOUBLE_TAP_MS = 300;
export const TAP_SLOP_PX = 10;
/** 두 번 탭 확대 배율(폭 맞춤이 아니면 폭 맞춤으로) — 상한이 더 낮으면 상한. */
const DOUBLE_TAP_FACTOR = 2;
const DEFAULT_MAX = 3;

interface Pinch {
  readonly startFactor: number;
  readonly startDistance: number;
  readonly anchor: Anchor;
  readonly el: HTMLElement;
}

interface Tap {
  readonly x: number;
  readonly y: number;
  readonly t: number;
}

export interface TouchZoomTarget {
  readonly factor: () => number;
  readonly maxFactor: () => number;
  readonly ready: () => boolean;
  /** 화면 점 아래 기준 요소(이미지 img · 문서 쪽 슬롯). */
  readonly anchorAt: (point?: Point) => HTMLElement | null;
  /** 배율(자르기는 받는 쪽) + 기준점(el 안 비율). 배율이 같으면 기준점으로 스크롤만(팬). */
  readonly zoomTo: (next: number, anchor: Anchor, el: HTMLElement) => void;
  /** 제스처가 끝났을 때 현재 배율 1회 낭독. */
  readonly announce: () => void;
}

interface TouchLike {
  readonly clientX: number;
  readonly clientY: number;
}

function pointOf(t: TouchLike): Point {
  return { x: t.clientX, y: t.clientY };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** 핀치 배율 = 시작 배율 × (현재 거리 / 시작 거리). */
export function pinchFactor(startFactor: number, startDistance: number, currentDistance: number): number {
  return startDistance > 0 ? (startFactor * currentDistance) / startDistance : startFactor;
}

/** 두 번 탭: 폭 맞춤 ↔ min(200%, 상한). */
export function doubleTapFactor(factor: number, max: number = DEFAULT_MAX): number {
  return factor === 1 ? Math.min(DOUBLE_TAP_FACTOR, max) : 1;
}

function twoPoints(list: TouchList): readonly [Point, Point] | null {
  const a = list[0];
  const b = list[1];
  return list.length === 2 && a !== undefined && b !== undefined ? [pointOf(a), pointOf(b)] : null;
}

/**
 * 본문 영역 위 터치 확대(docprev-pinch): 두 손가락 핀치(중점 아래 이미지 점 유지 + 중점 이동 = 팬, 프레임당 1회) · 한 손가락 두 번 탭.
 * 세 손가락 이상·touchcancel은 핀치 취소(배율 유지), 모든 손가락을 뗄 때까지 다시 시작하지 않는다. 한 손가락 이동은 기본 스크롤 그대로.
 * Safari gesture 이벤트는 본문에서 막고, 터치 핀치 중이 아니면(데스크톱 트랙패드) scale로 배율을 적용한다 — 본문에서만 막는다 — 본문 밖 OS 핀치는 그대로(viewport 불변, WCAG 1.4.4).
 */
export function useTouchZoom(body: RefObject<HTMLElement | null>, target: RefObject<TouchZoomTarget>, enabled = true, bodyKey?: unknown): void {
  useEffect(() => {
    const el = body.current;
    if (el === null || !enabled) return undefined;
    let pinch: Pinch | null = null;
    let blocked = false;
    let touchCount = 0;
    let changed = false;
    let pending: readonly [Point, Point] | null = null;
    let frame: number | null = null;
    let tap: Tap | null = null;
    let lastTap: Tap | null = null;

    const stopFrame = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      pending = null;
    };
    const render = () => {
      frame = null;
      const pts = pending;
      pending = null;
      if (pinch === null || pts === null) return;
      const t = target.current;
      const next = pinchFactor(pinch.startFactor, pinch.startDistance, distance(pts[0], pts[1]));
      const before = t.factor();
      t.zoomTo(next, moveAnchor(el, pinch.anchor, midpoint(pts[0], pts[1])), pinch.el);
      if (t.factor() !== before) changed = true;
    };
    /** flush: 손을 뗄 때는 마지막 이동까지 반영, 취소(세 손가락·touchcancel)는 지금 배율 그대로. */
    const endPinch = (flush: boolean) => {
      if (pinch === null) return;
      if (flush && pending !== null) {
        if (frame !== null) cancelAnimationFrame(frame);
        render();
      }
      stopFrame();
      pinch = null;
      if (changed) target.current.announce();
      changed = false;
    };
    const startPinch = (pts: readonly [Point, Point]) => {
      const mid = midpoint(pts[0], pts[1]);
      const i = target.current.anchorAt(mid);
      if (!target.current.ready() || i === null) return;
      pinch = { startFactor: target.current.factor(), startDistance: distance(pts[0], pts[1]), anchor: captureAnchor(el, i, mid), el: i };
      changed = false;
    };
    const onStart = (e: TouchEvent) => {
      const n = e.touches.length;
      touchCount = n;
      if (n >= 3) {
        endPinch(false);
        blocked = true;
      }
      tap = null;
      if (blocked) return;
      const first = e.touches[0];
      if (n === 1 && first !== undefined) tap = { ...pointOf(first), t: e.timeStamp };
      const pts = twoPoints(e.touches);
      if (pts !== null) {
        lastTap = null;
        startPinch(pts);
      }
    };
    const onMove = (e: TouchEvent) => {
      const first = e.touches[0];
      if (tap !== null && (first === undefined || distance(tap, pointOf(first)) > TAP_SLOP_PX)) tap = null;
      if (pinch === null) return;
      if (!e.cancelable) {
        endPinch(false);
        blocked = true;
        return;
      }
      const pts = twoPoints(e.touches);
      if (pts === null) return;
      e.preventDefault();
      pending = pts;
      if (frame === null) frame = requestAnimationFrame(render);
    };
    const onEnd = (e: TouchEvent) => {
      touchCount = e.touches.length;
      if (e.type === 'touchcancel') {
        endPinch(false);
        tap = null;
        lastTap = null;
        blocked = e.touches.length > 0;
        return;
      }
      if (pinch !== null && e.touches.length < 2) endPinch(true);
      if (e.touches.length === 0) blocked = false;
      const lifted = e.changedTouches[0];
      if (tap === null || e.touches.length > 0 || lifted === undefined) return;
      const end: Tap = { ...pointOf(lifted), t: e.timeStamp };
      tap = null;
      if (lastTap !== null && end.t - lastTap.t <= DOUBLE_TAP_MS && distance(end, lastTap) <= TAP_SLOP_PX) {
        lastTap = null;
        toggle(end, e);
        return;
      }
      lastTap = end;
    };
    const toggle = (at: Point, e: TouchEvent) => {
      const t = target.current;
      const i = t.anchorAt(at);
      if (!t.ready() || i === null) return;
      if (e.cancelable) e.preventDefault();
      t.zoomTo(doubleTapFactor(t.factor(), t.maxFactor()), captureAnchor(el, i, at), i);
      t.announce();
    };
    // macOS Safari 트랙패드 핀치(gesture 이벤트): 시작 배율 × scale. 손가락이 하나라도 닿아 있으면(iOS 터치 핀치) 막기만(이중 적용 0 — 터치 경로가 처리).
    let gesture: { readonly startFactor: number; readonly anchor: Anchor; readonly el: HTMLElement } | null = null;
    let gestureScale: number | null = null;
    let gestureFrame: number | null = null;
    let gestureChanged = false;
    const gestureRender = () => {
      gestureFrame = null;
      const g = gesture;
      const scale = gestureScale;
      gestureScale = null;
      if (g === null || scale === null) return;
      const t = target.current;
      const before = t.factor();
      t.zoomTo(g.startFactor * scale, g.anchor, g.el);
      if (t.factor() !== before) gestureChanged = true;
    };
    const stopGesture = () => {
      if (gestureFrame !== null) cancelAnimationFrame(gestureFrame);
      gestureFrame = null;
      gestureScale = null;
      gesture = null;
      gestureChanged = false;
    };
    const gesturePoint = (e: Event): Point | undefined => {
      const { clientX, clientY } = e as Event & { readonly clientX?: number; readonly clientY?: number };
      return typeof clientX === 'number' && typeof clientY === 'number' ? { x: clientX, y: clientY } : undefined;
    };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      const at = gesturePoint(e);
      const i = target.current.anchorAt(at);
      if (touchCount > 0 || pinch !== null || blocked || !target.current.ready() || i === null) return;
      gesture = { startFactor: target.current.factor(), anchor: captureAnchor(el, i, at), el: i };
      gestureChanged = false;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      if (gesture === null || touchCount > 0 || pinch !== null || blocked) return;
      const scale = (e as Event & { readonly scale?: number }).scale;
      if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) return;
      gestureScale = scale;
      if (gestureFrame === null) gestureFrame = requestAnimationFrame(gestureRender);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      if (gesture === null) return;
      if (gestureScale !== null) {
        if (gestureFrame !== null) cancelAnimationFrame(gestureFrame);
        gestureRender();
      }
      const changed = gestureChanged;
      stopGesture();
      if (changed) target.current.announce();
    };
    const active = { passive: false } as const;
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, active);
    el.addEventListener('touchend', onEnd, active);
    el.addEventListener('touchcancel', onEnd, { passive: true });
    el.addEventListener('gesturestart', onGestureStart, active);
    el.addEventListener('gesturechange', onGestureChange, active);
    el.addEventListener('gestureend', onGestureEnd, active);
    return () => {
      stopFrame();
      stopGesture();
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [body, target, enabled, bodyKey]);
}
