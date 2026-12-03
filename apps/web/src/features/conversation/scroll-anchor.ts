import { useLayoutEffect, useRef, type RefObject } from 'react';
import { isAtBottom, isPinned, useObserveContent } from './pin-bottom.js';

/** 위로 스크롤 → 이전 페이지 트리거 여유(px, CMP-06). 레이아웃 토큰이 아닌 동작 임계값이다. */
export const LOAD_OLDER_THRESHOLD_PX = 200;
/** 자동 연속 이전 페이지 조회(재평가)의 최소 간격(ms) — 직전 응답 뒤 이만큼 지나야 다음 요청(겹치는 페이지 폭주 방지, CMP-06). 스크롤(앵커 보정 scroll 포함)도 같은 간격이고 「다시 시도」만 제한하지 않는다. */
export const LOAD_OLDER_AUTO_GAP_MS = 300;

/** 앵커가 기록 때보다 아래로 밀린 만큼(+) 또는 올라간 만큼(-) scrollTop을 옮길 양. 0이면 손대지 않는다(사용자 스크롤은 내용 좌표를 바꾸지 않음). */
export function contentShift(prevContentTop: number, nowContentTop: number): number {
  return nowContentTop - prevContentTop;
}

/** 기록한 앵커: 대화 키, 스크롤 상자 위쪽에 보이는 첫 메시지 id와 내용 좌표(contentTop = li.top - el.top + scrollTop), 그때 맨 아래였나. */
interface Anchor {
  readonly key: string;
  readonly id: string | null;
  readonly contentTop: number;
  readonly atBottom: boolean;
}

const items = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('li[data-message-id]'));
const offsetOf = (li: HTMLElement, top: number) => li.getBoundingClientRect().top - top;

/**
 * 스크롤 상자 위쪽 가장자리 아래에 (일부라도) 보이는 첫 메시지. 직계 메시지 li(상태 행·구분선 제외)는 위에서 아래로 쌓여 bottom이
 * 단조 증가하므로 이분 탐색한다 — 스크롤마다 레이아웃 읽기 O(log n)(Codex r3 P3).
 */
export function firstVisibleItem(el: HTMLElement): HTMLElement | undefined {
  const lis: HTMLElement[] = [];
  for (const c of Array.from(el.children)) if (c instanceof HTMLElement && c.matches('li[data-message-id]')) lis.push(c);
  const top = el.getBoundingClientRect().top;
  let lo = 0;
  let hi = lis.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((lis[mid] as HTMLElement).getBoundingClientRect().bottom > top) hi = mid;
    else lo = mid + 1;
  }
  return lis[lo];
}

/** 상자 위쪽 가장자리 아래에 (일부라도) 보이는 첫 메시지와 그 내용 좌표. */
function readAnchor(el: HTMLElement, key: string): Anchor {
  const top = el.getBoundingClientRect().top;
  const li = firstVisibleItem(el);
  return { key, id: li?.dataset.messageId ?? null, contentTop: li === undefined ? 0 : offsetOf(li, top) + el.scrollTop, atBottom: isAtBottom(el) };
}

/**
 * CMP-06 위치 보존(UI_STATES §2-4): 위로 올려 읽는 중 보던 첫 메시지(앵커)가 화면에서 같은 자리에 있게 한다.
 * 앞에 이전 페이지·상태 행이 붙거나(커밋) 위쪽 이미지가 늦게 레이아웃돼도(ResizeObserver) 앵커가 밀린 만큼만 scrollTop을 옮긴다.
 * 수동 앵커가 정본: 목록 CSS의 overflow-anchor: none으로 native 이중 보정을 차단한다. 사용자 스크롤은 내용 좌표 변화에 섞이지 않는다.
 * 대화 전환·첫 진입·맨 아래 고정(`usePinBottom` 고정 상태 — 코드가 맞춘 위치가 늦은 레이아웃으로 바닥과 어긋난 #110 placed 포함)·알림 대상 강조 중·앵커가 사라짐(삭제)은 보정하지 않고 다시 기록만 한다.
 * `usePinBottom` 다음에 호출한다 — 고정이면 pin이 먼저 맨 아래로 내리고 여기서는 맨 아래로 기록된다. 반환값은 목록 `onScroll`에서 부른다(기록).
 */
export function useScrollAnchor(ref: RefObject<HTMLElement | null>, conversationKey: string): () => void {
  const anchor = useRef<Anchor | null>(null);
  const key = useRef(conversationKey);
  key.current = conversationKey;
  // ResizeObserver 콜백은 첫 렌더의 함수를 계속 쓰므로 ref만 읽는다.
  const record = () => {
    const el = ref.current;
    anchor.current = el === null ? null : readAnchor(el, key.current);
  };
  const restore = () => {
    const el = ref.current;
    const a = anchor.current;
    if (el !== null && a !== null && a.key === key.current && !a.atBottom && !isPinned(el) && a.id !== null && el.querySelector('[data-highlighted="true"]') === null) {
      const li = items(el).find((x) => x.dataset.messageId === a.id);
      if (li !== undefined) {
        const d = contentShift(a.contentTop, offsetOf(li, el.getBoundingClientRect().top) + el.scrollTop);
        if (d !== 0) el.scrollTop += d;
      }
    }
    record();
  };
  useLayoutEffect(restore);
  useObserveContent(ref, restore);
  return record;
}
