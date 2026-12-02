import { useEffect, useRef, useState } from 'react';
import type { ActionFailure, ActionResult } from '../../data/index.js';
import { ERROR_COPY, SAVED_COPY } from '../../ui/copy.js';
import { SAVED_MAX_PER_USER } from '../../../../../packages/shared/src/index.js';

/** 저장 토글 실패 안내(G-104·G-105·G-105b·G-106). 목록 「저장 취소」도 같은 규칙을 쓴다. */
export function saveFailureNote(save: boolean, f: ActionFailure): string {
  if (f.status === 'network') {
    if (f.timedOut === true) return SAVED_COPY.unconfirmed;
    return (save ? SAVED_COPY.saveFailed : SAVED_COPY.unsaveFailed)(ERROR_COPY.network);
  }
  if (f.status === 409 && f.code === 'saved_limit') return SAVED_COPY.limit(SAVED_MAX_PER_USER);
  if (f.status === 404) return SAVED_COPY.notFound;
  const cause = f.status === 429 ? ERROR_COPY.rateLimited : f.status >= 500 ? ERROR_COPY.server : f.status === 400 ? ERROR_COPY.badRequest : ERROR_COPY.notFound;
  return (save ? SAVED_COPY.saveFailed : SAVED_COPY.unsaveFailed)(cause);
}

export interface SaveDeps {
  readonly messageId: string;
  readonly saved: boolean;
  readonly onSave: ((id: string, save: boolean) => Promise<ActionResult<null>>) | undefined;
  readonly disabled: boolean;
  readonly announce: ((text: string) => void) | undefined;
  readonly note: (text: string) => void;
}

/**
 * 메시지 저장 토글(UI_STATES §2-16-1·6): 낙관적 표시 없음 — 서버 2xx 뒤 `savedIds`가 바뀌어 표지·라벨이 갱신된다.
 * 메시지당 요청 1개만 비행(그동안 항목 aria-disabled), 끊김이면 요청 없이 G-101, 성공만 live 영역 낭독(G-103).
 */
export function useSaveToggle({ messageId, saved, onSave, disabled, announce, note }: SaveDeps) {
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const toggle = () => {
    if (onSave === undefined || busy) return;
    if (disabled) {
      note(SAVED_COPY.offline);
      return;
    }
    const next = !saved;
    setBusy(true);
    void onSave(messageId, next).then((result) => {
      if (!alive.current) return;
      setBusy(false);
      if (result.ok) announce?.(next ? SAVED_COPY.saved : SAVED_COPY.unsaved);
      else note(saveFailureNote(next, result));
    });
  };
  return { busy, toggle, label: saved ? SAVED_COPY.unsave : SAVED_COPY.save, inert: busy || disabled };
}
