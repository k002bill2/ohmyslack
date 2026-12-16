import { useEffect, type RefObject } from 'react';
import { captureAnchor, moveAnchor, type Anchor, type Point } from './zoom-anchor.js';

/** 두 번 탭: 두 탭의 끝 간격·위치 차이와 한 탭 안 이동 허용치(UI_STATES §2-21-12, docprev-pinch). */
export const DOUBLE_TAP_MS = 300;
export const TAP_SLOP_PX = 10;
/** 두 번 탭 확대 배율(폭 맞춤이 아니면 폭 맞춤으로). */
const DOUBLE_TAP_FACTOR = 2;

interface Pinch {
  readonly startFactor: number;
  readonly startDistance: number;
  readonly anchor: Anchor;
}

interface Tap {
  readonly x: number;
  readonly y: number;
  readonly t: number;
}

export interface TouchZoomTarget {
  readonly factor: () => number;
  readonly ready: () => boolean;
  /** 배율(자르기는 받는 쪽) + 기준점. 배율이 같으면 기준점으로 스크롤만(팬). */
  readonly zoomTo: (next: number, anchor: Anchor) => void;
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

/** 두 번 탭: 폭 맞춤 ↔ 200%. */
export function doubleTapFactor(factor: number): number {
  return factor === 1 ? DOUBLE_TAP_FACTOR : 1;
}

function twoPoints(list: TouchList): readonly [Point, Point] | null {
  const a = list[0];
  const b = list[1];
  return list.length === 2 && a !== undefined && b !== undefined ? [pointOf(a), pointOf(b)] : null;
}

/**
 * 본문 영역 위 터치 확대(docprev-pinch): 두 손가락 핀치(중점 아래 이미지 점 유지 + 중점 이동 = 팬, 프레임당 1회) · 한 손가락 두 번 탭.
 * 세 손가락 이상·touchcancel은 핀치 취소(배율 유지), 모든 손가락을 뗄 때까지 다시 시작하지 않는다. 한 손가락 이동은 기본 스크롤 그대로.
 * iOS Safari 페이지 확대(gesture 이벤트)는 본문에서만 막는다 — 본문 밖 OS 핀치는 그대로(viewport 불변, WCAG 1.4.4).
 */
export function useTouchZoom(body: RefObject<HTMLElement | null>, img: RefObject<HTMLImageElement | null>, target: RefObject<TouchZoomTarget>): void {
  useEffect(() => {
    const el = body.current;
    if (el === null) return undefined;
    let pinch: Pinch | null = null;
    let blocked = false;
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
      t.zoomTo(next, moveAnchor(el, pinch.anchor, midpoint(pts[0], pts[1])));
      if (t.factor() !== before) changed = true;
    };
    /** flush: 손을 뗄 때는 마지막 이동까지 반영, 취소(세 손가락·touchcancel)는 지금 배율 그대로. */
    const endPinch = (flush: boolean) => {
      if (pinch === null) return;
      if (flush && pending !== null) render();
      stopFrame();
      pinch = null;
      if (changed) target.current.announce();
      changed = false;
    };
    const startPinch = (pts: readonly [Point, Point]) => {
      const i = img.current;
      if (!target.current.ready() || i === null) return;
      pinch = { startFactor: target.current.factor(), startDistance: distance(pts[0], pts[1]), anchor: captureAnchor(el, i, midpoint(pts[0], pts[1])) };
      changed = false;
    };
    const onStart = (e: TouchEvent) => {
      const n = e.touches.length;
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
      const pts = twoPoints(e.touches);
      if (pts === null) return;
      if (e.cancelable) e.preventDefault();
      pending = pts;
      if (frame === null) frame = requestAnimationFrame(render);
    };
    const onEnd = (e: TouchEvent) => {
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
      const i = img.current;
      const t = target.current;
      if (!t.ready() || i === null) return;
      if (e.cancelable) e.preventDefault();
      t.zoomTo(doubleTapFactor(t.factor()), captureAnchor(el, i, at));
      t.announce();
    };
    const onGesture = (e: Event) => e.preventDefault();
    const active = { passive: false } as const;
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, active);
    el.addEventListener('touchend', onEnd, active);
    el.addEventListener('touchcancel', onEnd, { passive: true });
    el.addEventListener('gesturestart', onGesture, active);
    el.addEventListener('gesturechange', onGesture, active);
    return () => {
      stopFrame();
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('gesturestart', onGesture);
      el.removeEventListener('gesturechange', onGesture);
    };
  }, [body, img, target]);
}
