import { useEffect, useRef, useState } from 'react';
import type { ActionFailure, ActionResult } from '../../data/index.js';
import { ERROR_COPY, THREAD_MUTE_COPY } from '../../ui/copy.js';

/** 토글 콜백: mute=true → PUT, false → DELETE `/api/threads/{root_id}/mute`. */
export type ThreadMuteToggle = (rootId: string, mute: boolean) => Promise<ActionResult<null>>;

/** 끄기 토글 실패 안내(G-150–G-153, UI_STATES §2-19-4). 저장 토글(`saveFailureNote`)과 같은 분기. */
export function threadMuteFailureNote(f: ActionFailure): string {
  if (f.status === 'network') return f.timedOut === true ? THREAD_MUTE_COPY.unconfirmed : THREAD_MUTE_COPY.failed(ERROR_COPY.network);
  if (f.status === 409 && f.code === 'thread_mute_limit') return THREAD_MUTE_COPY.limit;
  if (f.status === 404) return THREAD_MUTE_COPY.notFound;
  const cause = f.status === 429 ? ERROR_COPY.rateLimited : f.status >= 500 ? ERROR_COPY.server : f.status === 400 ? ERROR_COPY.badRequest : ERROR_COPY.notFound;
  return THREAD_MUTE_COPY.failed(cause);
}

export interface ThreadMuteDeps {
  readonly rootId: string;
  /** 끈 스레드 원문 id. undefined = 첫 조회 전(확인 전 — 토글 aria-disabled, 눌러도 요청 0). */
  readonly mutedIds: ReadonlySet<string> | undefined;
  readonly onToggle: ThreadMuteToggle | undefined;
  /** 연결 끊김 — aria-disabled + 누르면 G-149. */
  readonly disabled: boolean;
  /** 이 스레드 쓰기가 다른 토글(헤더·메뉴)에서 비행 중 — aria-disabled, 눌러도 요청 0. */
  readonly inFlight?: boolean;
  readonly announce: ((text: string) => void) | undefined;
  /** 실패·끊김 항목 안내(`role="alert"`). */
  readonly note: (text: string) => void;
}

/**
 * 스레드 알림 토글(UI_STATES §2-19-4): 낙관적 표시 없음 — 서버 2xx 뒤 `mutedThreadIds`가 바뀌어 라벨·표지가 갱신된다.
 * 스레드당 요청 1개만 비행(그동안 aria-disabled), 끊김이면 요청 없이 G-149, 성공만 live 영역 낭독(G-148).
 */
export function useThreadMuteToggle({ rootId, mutedIds, onToggle, disabled, inFlight = false, announce, note }: ThreadMuteDeps) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const muted = mutedIds?.has(rootId) === true;
  const toggle = () => {
    if (onToggle === undefined || busy || inFlight) return;
    if (disabled) {
      note(THREAD_MUTE_COPY.offline);
      return;
    }
    if (mutedIds === undefined) return;
    const next = !muted;
    setBusy(true);
    void onToggle(rootId, next).then((result) => {
      if (!alive.current) return;
      setBusy(false);
      if (result.ok) announce?.(next ? THREAD_MUTE_COPY.mutedDone : THREAD_MUTE_COPY.unmutedDone);
      else note(threadMuteFailureNote(result));
    });
  };
  return { muted, busy, toggle, label: muted ? THREAD_MUTE_COPY.unmute : THREAD_MUTE_COPY.mute, inert: busy || inFlight || disabled || mutedIds === undefined };
}
