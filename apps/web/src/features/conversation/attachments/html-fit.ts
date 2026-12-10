import { useLayoutEffect, useState, type RefObject } from 'react';

/** HTML 맞춤 보기 기준 폭(DESIGN_REFERENCE §6-7, UI_STATES §2-21-5): 본문 영역이 이보다 좁으면 문서를 이 폭으로 그린 뒤 축소한다. */
export const HTML_FIT_WIDTH = 1280;

/** 좁은 화면 HTML 보기 크기(G-200): 「화면 맞춤」 = 1280 레이아웃 축소, 「실제 크기」 = 변형 없음(iframe 폭 = 본문 폭, 문서 자체 반응형). */
export type HtmlFitMode = 'fit' | 'actual';

/** 본문 영역 폭 W에서의 축소 배율 — W < 기준 폭이면 W / 기준 폭, 그 밖(측정 전·0·음수 포함)은 1(축소 없음). */
export function fitScale(width: number): number {
  return Number.isFinite(width) && width > 0 && width < HTML_FIT_WIDTH ? width / HTML_FIT_WIDTH : 1;
}

/** 요소의 content-box 폭(ResizeObserver — 회전·창 크기 변경 반영, 해제는 언마운트·비활성 때). 관찰 전·ResizeObserver 없음 = null. */
export function useContentWidth(ref: RefObject<HTMLElement | null>, enabled: boolean): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || el === null || typeof ResizeObserver === 'undefined') {
      setWidth(null);
      return undefined;
    }
    const ro = new ResizeObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last !== undefined) setWidth(last.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, enabled]);
  return width;
}
