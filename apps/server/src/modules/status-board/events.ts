import type { StatusBoard } from '../../shared.js';

/** 상태판 변경(FR-BOT-12, commit 후 발행). 실시간 계층이 그 봇 owner 본인의 사람 연결에만 `status_board.updated`를 보낸다. board null = 삭제. */
export interface StatusBoardChanged {
  readonly ownerUserId: string;
  readonly botUserId: string;
  readonly board: StatusBoard | null;
}

export type StatusBoardChangedListener = (event: StatusBoardChanged) => void;

export interface StatusBoardEvents {
  changed(event: StatusBoardChanged): void;
  onChanged(listener: StatusBoardChangedListener): () => void;
}

export function createStatusBoardEvents(): StatusBoardEvents {
  const listeners = new Set<StatusBoardChangedListener>();
  return {
    changed(event) {
      for (const listener of listeners) listener(event);
    },
    onChanged(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
