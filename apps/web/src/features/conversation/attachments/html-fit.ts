import { useLayoutEffect, useState, type RefObject } from 'react';
import { PREVIEW_SNAPSHOT_PAGE_WIDTH_PX } from '../../../../../../packages/shared/src/index.js';

/**
 * HTML 「보기 크기」 기준 폭(DESIGN_REFERENCE §6-7, UI_STATES §2-21-5): 본문 영역이 이보다 좁을 때만 「실제 크기 / 전체 보기」 전환과 스냅샷 요청.
 * 서버 스냅샷 쪽 폭(`PREVIEW_SNAPSHOT_PAGE_WIDTH_PX`)과 같은 값 — 이 폭 이상(일반 웹 브라우저)은 정화 iframe이 문서 레이아웃을 그대로 그린다.
 */
export const HTML_FIT_WIDTH = PREVIEW_SNAPSHOT_PAGE_WIDTH_PX;

/** 좁은 화면 HTML 보기 크기(G-200·G-201): 「실제 크기」 = 정화 iframe(변형 없음, 기본), 「전체 보기」 = 서버 스냅샷 페이지 이미지(ADR-005 §7 D1-a). */
export type HtmlSizeMode = 'actual' | 'pages';

/**
 * 요소의 content-box 폭(ResizeObserver — 회전·창 크기 변경 반영, 해제는 언마운트·비활성 때). 관찰 전·ResizeObserver 없음 = null.
 * `frame`: 감싸개 식별 값(분할 슬롯 또는 null = 모달) — 바뀌면 ref 요소가 새로 마운트되므로 새 요소를 다시 관찰한다(docprev-split).
 */
export function useContentWidth(ref: RefObject<HTMLElement | null>, enabled: boolean, frame: unknown = null): number | null {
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
  }, [ref, enabled, frame]);
  return width;
}
