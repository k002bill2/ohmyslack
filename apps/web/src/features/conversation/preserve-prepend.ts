import { useLayoutEffect, useRef, type RefObject } from 'react';

/** 위로 스크롤 → 이전 페이지 트리거 여유(px, CMP-06). 레이아웃 토큰이 아닌 동작 임계값이다. */
export const LOAD_OLDER_THRESHOLD_PX = 200;

/** 앞에 내용이 붙은 뒤 보던 위치를 유지하는 scrollTop — 늘어난 높이만큼 내린다. */
export function prependScrollTop(prevTop: number, prevHeight: number, nextHeight: number): number {
  return prevTop + (nextHeight - prevHeight);
}

const hasItem = (el: HTMLElement, id: string) => Array.from(el.querySelectorAll<HTMLElement>('li[data-message-id]')).some((li) => li.dataset.messageId === id);

/**
 * CMP-06 이전 페이지 위치 보존: 같은 대화에서 첫 원문 id가 바뀌었고 이전 첫 원문이 아직 목록에 있으면(= 앞에 붙음),
 * 또는 목록 위쪽 상태 행(`topKey`: 불러오는 중·오류)이 바뀌었으면 늘어난(줄어든) 높이만큼 scrollTop을 옮긴다.
 * 대화 전환·첫 진입은 아무것도 안 한다(하단 고정이 맡는다). `usePinBottom`보다 먼저 호출한다 — 맨 아래 고정이면 그쪽이 마지막에 덮는다.
 * 브라우저 자동 앵커와 겹치지 않게 `.message-list`는 `overflow-anchor: none`(layout.css).
 */
export function usePreservePrepend(ref: RefObject<HTMLElement | null>, conversationKey: string, firstRootId: string | undefined, topKey = ''): void {
  const prev = useRef<{ key: string; first: string | undefined; top: string; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) {
      prev.current = null;
      return;
    }
    const p = prev.current;
    if (p !== null && p.key === conversationKey) {
      const prepended = p.first !== undefined && p.first !== firstRootId && hasItem(el, p.first);
      if ((prepended || p.top !== topKey) && el.scrollHeight !== p.height) el.scrollTop = prependScrollTop(el.scrollTop, p.height, el.scrollHeight);
    }
    prev.current = { key: conversationKey, first: firstRootId, top: topKey, height: el.scrollHeight };
  });
}
