import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { ATTACHMENT_COPY } from '../../../ui/copy.js';
import { useZoom, type Zoom } from './use-zoom.js';

export { ZOOM_ANNOUNCE_SETTLE_MS, ZOOM_STEPS, nextZoomStep, zoomAnnouncement } from './use-zoom.js';

/**
 * 이미지 뷰어 확대(CMP-29, UI_STATES §2-21-12, docprev-zoom). 배율 1 = 폭 맞춤 폭 F = min(본문 내용 폭, 원본 폭 + 테두리).
 * 확대는 img의 CSS 폭(사용자 정의 속성 --image-zoom-width, React style = CSSOM이라 CSP style-src 'self'와 충돌 없음) — transform은 스크롤 범위를 늘리지 않는다.
 */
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

export interface ImageZoom extends Zoom {
  /** 확대 중일 때만 — 사용자 정의 속성 하나(폭 맞춤이면 undefined, CSS가 폭을 정한다). */
  readonly imgStyle: CSSProperties | undefined;
}

/** 배율 상태·입력은 공통 `useZoom`(상한 300%), 여기서는 이미지 폭 맞춤 폭 F 측정과 img 폭만. naturalWidth가 null이면 로드 전(모든 동작 무반응). */
export function useImageZoom(body: RefObject<HTMLElement | null>, img: RefObject<HTMLImageElement | null>, naturalWidth: number | null): ImageZoom {
  const ready = naturalWidth !== null;
  const zoom = useZoom({ body, anchorAt: () => img.current, maxFactor: 3, ready });
  const [fit, setFit] = useState(0);
  const latestFactor = useRef(zoom.factor);
  latestFactor.current = zoom.factor;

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
      const factor = latestFactor.current;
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

  return {
    ...zoom,
    imgStyle: ready && zoom.factor !== 1 ? ({ '--image-zoom-width': `${Math.round(fit * zoom.factor)}px` } as CSSProperties) : undefined,
  };
}

/** 보조 줄 확대 컨트롤(.doc-preview-bar 안): [− 축소] [배율] [+ 확대] [폭 맞춤]. 끝 단계·로드 전은 aria-disabled(포커스 유지 — disabled 금지). */
export function ImageZoomControls({ zoom, label = ATTACHMENT_COPY.zoomGroup, fallbackFocus }: { readonly zoom: Zoom; readonly label?: string; readonly fallbackFocus?: RefObject<HTMLElement | null> }) {
  const group = useRef<HTMLDivElement>(null);
  // 컨트롤이 사라질 때(문서 뷰어 상태 전이) 포커스가 그 안에 있었으면 BODY 대신 본문 영역으로 — HtmlSizeToggle과 같은 규칙.
  useLayoutEffect(() => {
    const el = group.current;
    return () => {
      if (fallbackFocus !== undefined && el !== null && el.contains(document.activeElement)) fallbackFocus.current?.focus();
    };
  }, [fallbackFocus]);
  return (
    <div ref={group} className="image-zoom" role="group" aria-label={label}>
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
