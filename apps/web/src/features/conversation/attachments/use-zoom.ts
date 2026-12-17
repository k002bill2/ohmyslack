import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ATTACHMENT_COPY } from '../../../ui/copy.js';
import { captureAnchor, restoreAnchor, type Anchor, type Point } from './zoom-anchor.js';
import { useTouchZoom, type TouchZoomTarget } from './use-touch-zoom.js';

/**
 * 확대 공통 상태(이미지 뷰어 CMP-29 §2-21-12 · 문서 페이지형 CMP-42 docprev-pages): 배율 단계·상한 자르기·기준점 스크롤 유지·낭독 settle·
 * 본문 포커스 한정 키(+ = - 0)·Ctrl/⌘+휠·터치(핀치·두 번 탭). 무엇을 얼마나 그릴지(폭)는 부르는 쪽 몫이다.
 */
export const ZOOM_STEPS: readonly number[] = Object.freeze([0.5, 0.75, 1, 1.25, 1.5, 2, 3]);
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;
/** Ctrl/⌘+휠: 한 눈금(100px)당 ×1.1, 줄 단위 휠은 3줄 = 한 눈금. */
const WHEEL_NOTCH_PX = 100;
const WHEEL_LINE_PX = WHEEL_NOTCH_PX / 3;
const WHEEL_RATIO = 1.1;
/** 연속 휠 낭독은 마지막 값만 — 이 시간 동안 변화가 없을 때 1회. */
export const ZOOM_ANNOUNCE_SETTLE_MS = 300;
const EPSILON = 1e-6;

/** 상한 이하 단계 + 상한이 두 단계 사이면 상한(정수 % 내림)을 마지막 정지점으로. */
export function zoomStops(max: number = ZOOM_MAX): readonly number[] {
  const cap = Math.floor(max * 100 + EPSILON) / 100;
  const steps = ZOOM_STEPS.filter((s) => s <= cap + EPSILON);
  const last = steps[steps.length - 1];
  return last === undefined || last < cap - EPSILON ? [...steps, cap] : steps;
}

export function nextZoomStep(factor: number, direction: 1 | -1, max: number = ZOOM_MAX): number | null {
  const stops = zoomStops(max);
  if (direction > 0) return stops.find((s) => s > factor + EPSILON) ?? null;
  return [...stops].reverse().find((s) => s < factor - EPSILON) ?? null;
}

/** 연속 배율을 상한·하한 안으로, 표시 % 가 100이면 정확히 폭 맞춤(1)으로. */
export function clampFactor(factor: number, max: number = ZOOM_MAX): number {
  const clamped = Math.min(max, Math.max(ZOOM_MIN, factor));
  return Math.round(clamped * 100) === 100 ? 1 : clamped;
}

function wheelPixels(e: WheelEvent, body: HTMLElement): number {
  if (e.deltaMode === 1) return e.deltaY * WHEEL_LINE_PX;
  if (e.deltaMode === 2) return e.deltaY * body.clientHeight;
  return e.deltaY;
}

export function zoomAnnouncement(factor: number): string {
  return factor === 1 ? ATTACHMENT_COPY.zoomLevelFit : ATTACHMENT_COPY.zoomLevel(Math.round(factor * 100));
}

export interface ZoomOptions {
  readonly body: RefObject<HTMLElement | null>;
  /** 화면 점(없으면 본문 가운데) 아래 기준 요소 — 이미지 뷰어는 img, 문서는 그 점 아래 쪽 슬롯. */
  readonly anchorAt: (point?: Point) => HTMLElement | null;
  readonly maxFactor: number;
  readonly ready: boolean;
  /** false면 휠·터치 리스너 0(확대 대상이 없는 본문). 기본 true. */
  readonly enabled?: boolean;
  /** 값이 바뀌면 100%로(다른 본문). */
  readonly resetKey?: unknown;
  /** 본문 요소가 다시 마운트될 때 바뀌는 값(문서 뷰어 분할 ↔ 모달) — 휠·터치 리스너를 새 요소에 다시 붙인다. */
  readonly bodyKey?: unknown;
}

export interface Zoom {
  readonly factor: number;
  readonly ready: boolean;
  readonly percent: number;
  readonly isFit: boolean;
  readonly canZoomIn: boolean;
  readonly canZoomOut: boolean;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly fitToWidth: () => void;
  readonly announce: string;
  readonly onBodyKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}

interface Pending {
  readonly el: HTMLElement;
  readonly anchor: Anchor;
}

interface Latest {
  readonly factor: number;
  readonly ready: boolean;
  readonly max: number;
  readonly anchorAt: (point?: Point) => HTMLElement | null;
}

/**
 * Ctrl+휠은 React onWheel(passive)로는 preventDefault가 무시되므로 addEventListener(passive: false)로 붙인다 — 없으면 브라우저 확대가 함께 일어난다.
 */
export function useZoom({ body, anchorAt, maxFactor, ready, enabled = true, resetKey, bodyKey }: ZoomOptions): Zoom {
  const [factor, setFactor] = useState(1);
  const [announce, setAnnounce] = useState('');
  const [shownKey, setShownKey] = useState(resetKey);
  if (shownKey !== resetKey) {
    setShownKey(resetKey);
    setFactor(1);
    setAnnounce('');
  }
  const latest = useRef<Latest>({ factor, ready, max: maxFactor, anchorAt });
  latest.current = { factor, ready, max: maxFactor, anchorAt };
  const pending = useRef<Pending | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    const p = pending.current;
    pending.current = null;
    // 다른 본문으로 바뀌어(다시 시도·보기 전환) 떨어져 나간 옛 기준 요소는 버린다.
    if (p !== null && p.el.isConnected && body.current !== null) restoreAnchor(body.current, p.el, p.anchor);
  }, [factor, body]);

  const clearSettle = useCallback(() => {
    if (settle.current !== null) clearTimeout(settle.current);
    settle.current = null;
  }, []);

  const apply = useCallback(
    (next: number, point?: Point) => {
      const b = body.current;
      const el = latest.current.anchorAt(point);
      if (!latest.current.ready || b === null || el === null || next === latest.current.factor) return false;
      pending.current = { el, anchor: captureAnchor(b, el, point) };
      latest.current = { ...latest.current, factor: next };
      setFactor(next);
      return true;
    },
    [body],
  );

  // 레이아웃이 바뀌어 상한이 지금 배율보다 낮아지면 상한으로 내리고 1회 낭독.
  useEffect(() => {
    if (!ready || factor <= maxFactor + EPSILON) return;
    const next = clampFactor(maxFactor, maxFactor);
    if (!apply(next)) return;
    clearSettle();
    setAnnounce(zoomAnnouncement(next));
  }, [ready, factor, maxFactor, apply, clearSettle]);

  const step = (next: number | null) => {
    if (next === null || !apply(next)) return;
    clearSettle();
    setAnnounce(zoomAnnouncement(next));
  };

  useWheelZoom(body, enabled, bodyKey, apply, latest, settle, setAnnounce);
  // 터치 확대(docprev-pinch): 배율은 자르고, 같은 배율이면 기준점 스크롤만(핀치 중 팬). 아직 그려지지 않은 기준점이 있으면 그것을 바꾼다.
  const touch = useRef<TouchZoomTarget>({ factor: () => 1, maxFactor: () => ZOOM_MAX, ready: () => false, anchorAt: () => null, zoomTo: () => undefined, announce: () => undefined });
  touch.current = {
    factor: () => latest.current.factor,
    maxFactor: () => latest.current.max,
    ready: () => latest.current.ready,
    anchorAt: (point) => latest.current.anchorAt(point),
    zoomTo: (next, anchor, el) => {
      const b = body.current;
      if (!latest.current.ready || b === null) return;
      const f = clampFactor(next, latest.current.max);
      if (f === latest.current.factor) {
        if (pending.current !== null) pending.current = { el, anchor };
        else restoreAnchor(b, el, anchor);
        return;
      }
      pending.current = { el, anchor };
      latest.current = { ...latest.current, factor: f };
      setFactor(f);
    },
    announce: () => {
      clearSettle();
      setAnnounce(zoomAnnouncement(latest.current.factor));
    },
  };
  useTouchZoom(body, touch, enabled, bodyKey);
  // 다른 본문(resetKey)·언마운트면 옛 본문의 휠 낭독 타이머를 끊는다 — 새 본문 낭독을 덮지 않게(REVIEW 3.13).
  useEffect(() => clearSettle, [resetKey, clearSettle]);

  const zoomIn = () => step(nextZoomStep(factor, 1, maxFactor));
  const zoomOut = () => step(nextZoomStep(factor, -1, maxFactor));
  const fitToWidth = () => step(1);
  const onBodyKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.key === 'Process') return;
    const action = e.key === '+' || e.key === '=' ? zoomIn : e.key === '-' ? zoomOut : e.key === '0' ? fitToWidth : null;
    if (action === null) return;
    e.preventDefault();
    action();
  };
  return {
    factor,
    ready,
    percent: Math.round(factor * 100),
    isFit: factor === 1,
    canZoomIn: ready && nextZoomStep(factor, 1, maxFactor) !== null,
    canZoomOut: ready && nextZoomStep(factor, -1, maxFactor) !== null,
    zoomIn,
    zoomOut,
    fitToWidth,
    announce,
    onBodyKeyDown,
  };
}

/** 본문 위 Ctrl/⌘+휠(트랙패드 핀치 포함): 항상 기본 동작(브라우저 확대)을 막고, 준비된 뒤에만 포인터 기준 연속 확대. 낭독은 멈춘 뒤 마지막 값 1회. */
function useWheelZoom(
  body: RefObject<HTMLElement | null>,
  enabled: boolean,
  bodyKey: unknown,
  apply: (next: number, point?: Point) => boolean,
  latest: RefObject<Latest>,
  settle: RefObject<ReturnType<typeof setTimeout> | null>,
  setAnnounce: (text: string) => void,
): void {
  useEffect(() => {
    const el = body.current;
    if (el === null || !enabled) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const notches = Math.max(-1, Math.min(1, -wheelPixels(e, el) / WHEEL_NOTCH_PX));
      const next = clampFactor(latest.current.factor * WHEEL_RATIO ** notches, latest.current.max);
      if (!apply(next, { x: e.clientX, y: e.clientY })) return;
      if (settle.current !== null) clearTimeout(settle.current);
      settle.current = setTimeout(() => {
        settle.current = null;
        setAnnounce(zoomAnnouncement(latest.current.factor));
      }, ZOOM_ANNOUNCE_SETTLE_MS);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (settle.current !== null) clearTimeout(settle.current);
      settle.current = null;
    };
  }, [body, enabled, bodyKey, apply, latest, settle, setAnnounce]);
}
