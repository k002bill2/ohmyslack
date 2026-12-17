import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { PreviewPage } from './preview-state.js';
import type { Point } from './zoom-anchor.js';
import { useZoom, ZOOM_MAX, type Zoom } from './use-zoom.js';

/**
 * 문서 페이지형 뷰어 확대(CMP-42 — PDF·Office·HWP·HTML 「전체 보기」, UI_STATES §2-21-2, SPEC docprev-pages-design 2026-12-17).
 * 쪽 i 표시 폭 = min(본문 내용 폭, 쪽 i 원본 폭) × 배율 — 100%는 지금 CSS와 같고, 확대하면 어떤 쪽도 작아지지 않는다.
 * 확대는 CSS 폭(사용자 정의 속성 --doc-zoom·--doc-body-w·--doc-page-w, React style = CSSOM) — transform 0.
 */
/** 선명 기준: 원본 1px이 최대 1.5 CSS px. */
export const PAGE_SHARP_RATIO = 1.5;

/** 동적 상한 = min(300%, 모든 쪽 중 가장 작은 1.5 × 원본 폭 / min(본문, 원본 폭)), 정수 % 내림. 본문 폭을 아직 모르면(0) 폭 맞춤 = 원본으로 본다. */
export function pagesMaxFactor(bodyWidth: number, widths: readonly number[]): number {
  const caps = widths.filter((w) => w > 0).map((w) => (PAGE_SHARP_RATIO * w) / (bodyWidth > 0 ? Math.min(bodyWidth, w) : w));
  const raw = Math.min(ZOOM_MAX, ...caps, caps.length === 0 ? PAGE_SHARP_RATIO : ZOOM_MAX);
  return Math.floor(raw * 100 + 1e-6) / 100;
}

export function pageZoomWidth(bodyWidth: number, pageWidth: number, factor: number): number {
  return Math.min(bodyWidth, pageWidth) * factor;
}

function px(value: string): number {
  return Number.parseFloat(value) || 0;
}

/** 본문 내용 폭(가로 안쪽 제외) — 확대 폭 맞춤 폭·커밋 대기 판정 기준. */
export function contentWidth(body: HTMLElement): number {
  const s = getComputedStyle(body);
  return Math.max(0, body.clientWidth - px(s.paddingLeft) - px(s.paddingRight));
}

/** 화면 점(없으면 본문 가운데) 아래 쪽 슬롯 — 쪽 사이 간격이면 세로로 가장 가까운 쪽. slots를 주면 DOM 질의 대신 그것만 본다(쪽 순서). */
export function pageSlotAt(body: HTMLElement, point?: Point, slots?: Iterable<HTMLElement>): HTMLElement | null {
  const b = body.getBoundingClientRect();
  const y = point?.y ?? b.top + body.clientTop + body.clientHeight / 2;
  let best: HTMLElement | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const slot of slots ?? body.querySelectorAll<HTMLElement>('.doc-preview-page')) {
    const r = slot.getBoundingClientRect();
    const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (d < bestDistance) {
      best = slot;
      bestDistance = d;
    }
    if (d === 0) break;
  }
  return best;
}

export interface PagesZoom extends Zoom {
  /** 페이지 보기가 그려지는 중(ready·partial) — false면 컨트롤·리스너 0. */
  readonly enabled: boolean;
  /** 확대 중일 때만 — PreviewPages가 목록·쪽 슬롯에 사용자 정의 속성으로 건다. */
  readonly layout: PagesZoomLayout | null;
  /** 지금 본문 폭의 동적 상한 — 배율이 이보다 크면 하향 커밋 대기. */
  readonly maxFactor: number;
  /** 마지막 측정에서 보이기로 정한 본문 폭(진동 가드가 붙잡으면 DOM 폭과 다를 수 있다) — 커밋 대기 판정은 DOM 폭이 아니라 이것과 비교한다. */
  readonly decidedWidth: () => number;
}

export interface PagesZoomLayout {
  readonly factor: number;
  readonly bodyWidth: number;
}

/** 목록 style(확대 중일 때만). */
export function pagesListStyle(layout: PagesZoomLayout): CSSProperties {
  return { '--doc-zoom': String(layout.factor), '--doc-body-w': `${layout.bodyWidth}px` } as CSSProperties;
}

/**
 * pages가 null이면(페이지 보기 아님·준비 전) 꺼짐. pages 배열이 바뀌면(다른 본문) 100%로.
 * bodyKey = 본문 요소를 다시 마운트시키는 값(분할 자리) — 바뀌면 새 본문에 측정·리스너를 다시 건다.
 */
export function usePagesZoom(body: RefObject<HTMLElement | null>, pages: readonly PreviewPage[] | null, bodyKey?: unknown): PagesZoom {
  const enabled = pages !== null && pages.length > 0;
  const [bodyWidth, setBodyWidth] = useState(0);
  const latestFactor = useRef(1);
  const decided = useRef(0);
  useLayoutEffect(() => {
    const b = body.current;
    if (!enabled || b === null) return undefined;
    // 같은 본문 상자(border-box 폭·높이)·같은 배율에서 폭이 A→B→A로 돌아오면(확대 높이가 경계에 걸려 세로 스크롤바가 생겼다 사라지기를 반복) 지금 값을 유지 — useImageZoom과 같은 규칙.
    let history: { readonly width: number; readonly height: number; readonly factor: number; readonly seen: readonly number[] } = { width: -1, height: -1, factor: -1, seen: [] };
    const measure = () => {
      const next = contentWidth(b);
      const { width, height } = b.getBoundingClientRect();
      const factor = latestFactor.current;
      const seen = history.width === width && history.height === height && history.factor === factor ? history.seen : [];
      if (seen.length >= 2 && next === seen[seen.length - 2] && next !== seen[seen.length - 1]) return;
      history = { width, height, factor, seen: [...seen.slice(-1), next] };
      decided.current = next;
      setBodyWidth(next);
    };
    measure();
    // 창 크기·회전·분할 전환으로 본문 폭이 바뀌면 다시 잰다 — 배율 %는 유지, 폭 맞춤 폭·상한만 다시 계산.
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(b);
    return () => observer.disconnect();
  }, [body, enabled, bodyKey]);
  const maxFactor = enabled ? pagesMaxFactor(bodyWidth, pages.map((p) => p.width)) : ZOOM_MAX;
  const zoom = useZoom({
    body,
    anchorAt: (point) => (body.current === null ? null : pageSlotAt(body.current, point)),
    maxFactor,
    ready: enabled,
    enabled,
    resetKey: pages,
    bodyKey,
  });
  latestFactor.current = zoom.factor;
  const decidedWidth = useCallback(() => decided.current, []);
  return { ...zoom, enabled, maxFactor, decidedWidth, layout: enabled && zoom.factor !== 1 ? { factor: zoom.factor, bodyWidth } : null };
}
