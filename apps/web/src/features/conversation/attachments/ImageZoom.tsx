import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { ATTACHMENT_COPY } from '../../../ui/copy.js';

/**
 * 이미지 뷰어 확대(CMP-29, UI_STATES §2-21-12, docprev-zoom). 배율 1 = 폭 맞춤 폭 F = min(본문 내용 폭, 원본 폭 + 테두리).
 * 확대는 img의 CSS 폭(사용자 정의 속성 --image-zoom-width, React style = CSSOM이라 CSP style-src 'self'와 충돌 없음) — transform은 스크롤 범위를 늘리지 않는다.
 */
export const ZOOM_STEPS: readonly number[] = Object.freeze([0.5, 0.75, 1, 1.25, 1.5, 2, 3]);
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;
/** Ctrl+휠: 한 눈금(100px)당 ×1.1, 줄 단위 휠은 3줄 = 한 눈금. */
const WHEEL_NOTCH_PX = 100;
const WHEEL_LINE_PX = WHEEL_NOTCH_PX / 3;
const WHEEL_RATIO = 1.1;
/** 연속 휠 낭독은 마지막 값만 — 이 시간 동안 변화가 없을 때 1회. */
export const ZOOM_ANNOUNCE_SETTLE_MS = 300;
const EPSILON = 1e-6;

/** 확대 기준점: 본문 클라이언트 상자 기준 좌표(ax, ay)와 그 점이 가리키던 이미지 안 비율(fx, fy). */
interface Anchor {
  readonly ax: number;
  readonly ay: number;
  readonly fx: number;
  readonly fy: number;
}

export function nextZoomStep(factor: number, direction: 1 | -1): number | null {
  if (direction > 0) return ZOOM_STEPS.find((s) => s > factor + EPSILON) ?? null;
  return [...ZOOM_STEPS].reverse().find((s) => s < factor - EPSILON) ?? null;
}

/** 연속 배율을 상한·하한 안으로, 표시 % 가 100이면 정확히 폭 맞춤(1)으로. */
function clampFactor(factor: number): number {
  const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, factor));
  return Math.round(clamped * 100) === 100 ? 1 : clamped;
}

function px(value: string): number {
  return Number.parseFloat(value) || 0;
}

/** 폭 맞춤 폭: 본문 내용 폭(가로 안쪽 제외)과 원본 폭 + 이미지 가로 테두리 중 작은 값. */
function measureFit(body: HTMLElement, img: HTMLImageElement, naturalWidth: number): number {
  const b = getComputedStyle(body);
  const i = getComputedStyle(img);
  const content = body.clientWidth - px(b.paddingLeft) - px(b.paddingRight);
  return Math.max(0, Math.min(content, naturalWidth + px(i.borderLeftWidth) + px(i.borderRightWidth)));
}

function captureAnchor(body: HTMLElement, img: HTMLImageElement, point?: { readonly x: number; readonly y: number }): Anchor {
  const b = body.getBoundingClientRect();
  const r = img.getBoundingClientRect();
  const ax = point === undefined ? body.clientWidth / 2 : point.x - b.left - body.clientLeft;
  const ay = point === undefined ? body.clientHeight / 2 : point.y - b.top - body.clientTop;
  const vx = b.left + body.clientLeft + ax;
  const vy = b.top + body.clientTop + ay;
  return { ax, ay, fx: r.width > 0 ? (vx - r.left) / r.width : 0, fy: r.height > 0 ? (vy - r.top) / r.height : 0 };
}

/** 새 크기에서 기준점이 같은 이미지 지점을 가리키도록 스크롤(가운데 정렬로 바뀐 이미지 위치도 반영). */
function restoreAnchor(body: HTMLElement, img: HTMLImageElement, a: Anchor): void {
  const b = body.getBoundingClientRect();
  const r = img.getBoundingClientRect();
  const left = r.left - b.left - body.clientLeft + body.scrollLeft;
  const top = r.top - b.top - body.clientTop + body.scrollTop;
  body.scrollLeft = left + a.fx * r.width - a.ax;
  body.scrollTop = top + a.fy * r.height - a.ay;
}

function wheelPixels(e: WheelEvent, body: HTMLElement): number {
  if (e.deltaMode === 1) return e.deltaY * WHEEL_LINE_PX;
  if (e.deltaMode === 2) return e.deltaY * body.clientHeight;
  return e.deltaY;
}

export function zoomAnnouncement(factor: number): string {
  return factor === 1 ? ATTACHMENT_COPY.zoomLevelFit : ATTACHMENT_COPY.zoomLevel(Math.round(factor * 100));
}

export interface ImageZoom {
  readonly ready: boolean;
  readonly percent: number;
  readonly isFit: boolean;
  readonly canZoomIn: boolean;
  readonly canZoomOut: boolean;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly fitToWidth: () => void;
  /** 확대 중일 때만 — 사용자 정의 속성 하나(폭 맞춤이면 undefined, CSS가 폭을 정한다). */
  readonly imgStyle: CSSProperties | undefined;
  readonly announce: string;
  readonly onBodyKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}

/**
 * 배율 상태 + 기준점 스크롤 유지 + 본문 포커스 한정 키(+ = - 0) + Ctrl+휠. naturalWidth가 null이면 로드 전(모든 동작 무반응).
 * Ctrl+휠은 React onWheel(passive)로는 preventDefault가 무시되므로 addEventListener(passive: false)로 붙인다 — 없으면 브라우저 확대가 함께 일어난다.
 */
export function useImageZoom(body: RefObject<HTMLElement | null>, img: RefObject<HTMLImageElement | null>, naturalWidth: number | null): ImageZoom {
  const ready = naturalWidth !== null;
  const [factor, setFactor] = useState(1);
  const [fit, setFit] = useState(0);
  const [announce, setAnnounce] = useState('');
  const latest = useRef({ factor, ready });
  latest.current = { factor, ready };
  const pending = useRef<Anchor | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    const b = body.current;
    const i = img.current;
    if (naturalWidth === null || b === null || i === null) return;
    // 같은 본문 상자(border-box 폭·높이)·같은 배율에서 F가 A→B→A로 돌아오면(배율 경계에서 세로 스크롤바가 생겼다 사라지기를 반복) 지금 값을 유지한다.
    // 높이도 기준에 넣는다 — 창 높이 변경으로 스크롤바가 생기고 없어지는 것은 정당한 변화라 F가 따라가야 한다(2차 리뷰 P3-1).
    let history: { readonly width: number; readonly height: number; readonly factor: number; readonly fits: readonly number[] } = { width: -1, height: -1, factor: -1, fits: [] };
    const measure = () => {
      const next = measureFit(b, i, naturalWidth);
      const { width, height } = b.getBoundingClientRect();
      const { factor } = latest.current;
      const fits = history.width === width && history.height === height && history.factor === factor ? history.fits : [];
      if (fits.length >= 2 && next === fits[fits.length - 2] && next !== fits[fits.length - 1]) return;
      history = { width, height, factor, fits: [...fits.slice(-1), next] };
      setFit(next);
    };
    measure();
    // 본문 영역 크기 변화마다 다시 잰다 — 창 크기·회전뿐 아니라 세로 스크롤바 생김/사라짐(내용 폭 변화)도 잡는다(QA 관찰 1).
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(b);
    return () => observer.disconnect();
  }, [body, img, naturalWidth]);

  useLayoutEffect(() => {
    const a = pending.current;
    pending.current = null;
    if (a !== null && body.current !== null && img.current !== null) restoreAnchor(body.current, img.current, a);
  }, [factor, body, img]);

  const apply = useCallback(
    (next: number, point?: { readonly x: number; readonly y: number }) => {
      const b = body.current;
      const i = img.current;
      if (!latest.current.ready || b === null || i === null || next === latest.current.factor) return false;
      pending.current = captureAnchor(b, i, point);
      latest.current = { ...latest.current, factor: next };
      setFactor(next);
      return true;
    },
    [body, img],
  );

  const step = useCallback(
    (next: number | null) => {
      if (next === null || !apply(next)) return;
      if (settle.current !== null) clearTimeout(settle.current);
      settle.current = null;
      setAnnounce(zoomAnnouncement(next));
    },
    [apply],
  );

  useWheelZoom(body, apply, latest, settle, setAnnounce);
  useEffect(() => () => {
    if (settle.current !== null) clearTimeout(settle.current);
  }, []);

  const zoomIn = () => step(nextZoomStep(factor, 1));
  const zoomOut = () => step(nextZoomStep(factor, -1));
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
    ready,
    percent: Math.round(factor * 100),
    isFit: factor === 1,
    canZoomIn: ready && nextZoomStep(factor, 1) !== null,
    canZoomOut: ready && nextZoomStep(factor, -1) !== null,
    zoomIn,
    zoomOut,
    fitToWidth,
    imgStyle: ready && factor !== 1 ? ({ '--image-zoom-width': `${Math.round(fit * factor)}px` } as CSSProperties) : undefined,
    announce,
    onBodyKeyDown,
  };
}

/** 본문 위 Ctrl+휠(트랙패드 핀치 포함): 항상 기본 동작(브라우저 확대)을 막고, 로드 뒤에만 포인터 기준 연속 확대. 낭독은 멈춘 뒤 마지막 값 1회. */
function useWheelZoom(
  body: RefObject<HTMLElement | null>,
  apply: (next: number, point?: { readonly x: number; readonly y: number }) => boolean,
  latest: RefObject<{ readonly factor: number; readonly ready: boolean }>,
  settle: RefObject<ReturnType<typeof setTimeout> | null>,
  setAnnounce: (text: string) => void,
): void {
  useEffect(() => {
    const el = body.current;
    if (el === null) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const notches = Math.max(-1, Math.min(1, -wheelPixels(e, el) / WHEEL_NOTCH_PX));
      const next = clampFactor(latest.current.factor * WHEEL_RATIO ** notches);
      if (!apply(next, { x: e.clientX, y: e.clientY })) return;
      if (settle.current !== null) clearTimeout(settle.current);
      settle.current = setTimeout(() => {
        settle.current = null;
        setAnnounce(zoomAnnouncement(latest.current.factor));
      }, ZOOM_ANNOUNCE_SETTLE_MS);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [body, apply, latest, settle, setAnnounce]);
}

/** 보조 줄 확대 컨트롤(.doc-preview-bar 안): [− 축소] [배율] [+ 확대] [폭 맞춤]. 끝 단계·로드 전은 aria-disabled(포커스 유지 — disabled 금지). */
export function ImageZoomControls({ zoom }: { readonly zoom: ImageZoom }) {
  return (
    <div className="image-zoom" role="group" aria-label={ATTACHMENT_COPY.zoomGroup}>
      <button type="button" className="image-zoom-step" aria-label={ATTACHMENT_COPY.zoomOut} aria-disabled={zoom.canZoomOut ? undefined : true} onClick={zoom.zoomOut}>
        −
      </button>
      <span className="image-zoom-level">{zoom.percent}%</span>
      <button type="button" className="image-zoom-step" aria-label={ATTACHMENT_COPY.zoomIn} aria-disabled={zoom.canZoomIn ? undefined : true} onClick={zoom.zoomIn}>
        +
      </button>
      <button type="button" className="image-zoom-fit" aria-pressed={zoom.isFit} aria-disabled={zoom.ready ? undefined : true} onClick={zoom.fitToWidth}>
        {ATTACHMENT_COPY.zoomFit}
      </button>
    </div>
  );
}
