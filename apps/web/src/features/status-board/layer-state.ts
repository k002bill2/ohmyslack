import { useState } from 'react';
import type { StatusSummary } from './summarize.js';

export interface StatusLayerState {
  /** 펼침(허용·숨김 아님일 때만 true). 단일 낭독기 조건(§2-24-7)에도 쓴다. */
  readonly expanded: boolean;
  /** 「이 세션에서 숨기기」(메모리만 — 새로고침·계정 전환 때 초기화). */
  readonly hidden: boolean;
  readonly setExpanded: (next: boolean) => void;
  readonly hide: () => void;
}

/**
 * 진행 현황 레이어 접힘/펼침·세션 숨김(UI_STATES §2-24-15·§2-24-16, ST12) — 메모리 `useState`만(B7 저장 0).
 * - 숨긴 뒤 `alert`가 0 → 1 이상으로 새로 생기면 다시 보인다(접힘으로).
 * - `open`이 0 → 1 이상이 되면 접힘으로 돌아온다(all_done → collapsed). open 0 동안은 펼침 값을 유지해 「미완료 작업 없음」 낭독 조건을 지킨다.
 * - 허용 조건(펼친 사이드바·compact 아님·`/status` 아님)이 깨지면 접는다. `sessionKey`(계정)가 바뀌면 전부 초기화.
 */
export function useStatusLayerState(summary: Pick<StatusSummary, 'open' | 'alert'>, options: { readonly allowed: boolean; readonly sessionKey: string | undefined }): StatusLayerState {
  const [expanded, setExpanded] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [seen, setSeen] = useState({ open: summary.open, alert: summary.alert, allowed: options.allowed, key: options.sessionKey });
  if (seen.open !== summary.open || seen.alert !== summary.alert || seen.allowed !== options.allowed || seen.key !== options.sessionKey) {
    setSeen({ open: summary.open, alert: summary.alert, allowed: options.allowed, key: options.sessionKey });
    if (seen.key !== options.sessionKey) {
      setHidden(false);
      setExpanded(false);
    } else {
      if (hidden && seen.alert === 0 && summary.alert > 0) setHidden(false);
      if ((seen.open === 0 && summary.open > 0) || !options.allowed) setExpanded(false);
    }
  }
  return {
    expanded: expanded && !hidden && options.allowed,
    hidden,
    setExpanded,
    hide: () => {
      setHidden(true);
      setExpanded(false);
    },
  };
}
