import { useEffect, useState } from 'react';
import { createLatestRequests, settleAction, type ActionResult } from '../../data';
import { RETRY_LABEL, STATUS_BOARD_COPY } from '../../ui/copy.js';
import { loadFailureCause } from '../saved';

/** 데이터 소스 `dismissStatusItem`(204 = 스냅샷에서 이미 빠짐). */
export type StatusDismissHandler = (botUserId: string, itemId: string) => Promise<ActionResult<null>>;

export type RowDismissState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'failed'; readonly cause: string }
  | { readonly kind: 'gone' };

const IDLE: RowDismissState = Object.freeze({ kind: 'idle' });
const PENDING: RowDismissState = Object.freeze({ kind: 'pending' });
const GONE: RowDismissState = Object.freeze({ kind: 'gone' });

/**
 * 행 하나의 「확인」 요청 상태(UI_STATES §2-24-22). 행 id마다 진행 중 요청 하나만(REVIEW 3.13 `createLatestRequests`) —
 * 대기 중 다시 누르면 무시하고, 행이 사라지면(언마운트) 늦은 결과는 버린다. 204면 행은 데이터 소스가 이미 뺐다.
 * 404면 `onGone`(포커스 옮기기 + 목록 재조회 1회)을 상태를 바꾸기 **전에** 부른다 — 버튼이 사라져 포커스가 body로 빠지지 않게.
 * 분류 밖 예외(동기 throw·reject)는 `settleAction`이 일반 실패로 바꿔 대기 잠금이 풀린다.
 * 같은 행에서 `dismissable`·봇·항목 id가 바뀌면 진행 중 요청을 버리고 IDLE로 돌린다(번호 칩 선례 — 이전 실패·정리됨 표시가 남지 않게).
 */
export function useRowDismiss(run: StatusDismissHandler | undefined, dismissable: boolean, botUserId: string, itemId: string, onGone: () => void) {
  const [state, setState] = useState<RowDismissState>(IDLE);
  const [requests] = useState(() => createLatestRequests<'dismiss'>());
  useEffect(() => () => requests.abortAll(), [requests]);
  useEffect(() => {
    requests.abort('dismiss');
    setState(IDLE);
  }, [dismissable, botUserId, itemId, requests]);
  const start = () => {
    if (run === undefined || requests.size() > 0) return;
    const request = requests.start('dismiss');
    setState(PENDING);
    void settleAction(() => run(botUserId, itemId)).then((result) =>
      request.settle(() => {
        if (result.ok) setState(IDLE);
        else if (result.status === 404) {
          onGone();
          setState(GONE);
        } else setState(Object.freeze({ kind: 'failed', cause: loadFailureCause(result) }));
      }),
    );
  };
  return { state, start } as const;
}

/**
 * 행 끝 「확인」 버튼(★B): 링크 밖 형제(z-index 1 — 눌러도 이동 0). 세 글자(확인·확인 중…·다시 시도)를 한 칸에 겹쳐 폭 고정(번호 칩 선례).
 * 대기는 `aria-disabled`(`disabled` 아님 — 포커스 유지), 실패는 접근 이름 「{label} 확인 다시 시도」 + 상태 줄 설명.
 */
export function StatusRowDismissButton({ label, state, noteId, onClick }: { readonly label: string; readonly state: RowDismissState; readonly noteId: string; readonly onClick: () => void }) {
  const failed = state.kind === 'failed';
  const name = failed ? STATUS_BOARD_COPY.dismissRetryLabel(label) : STATUS_BOARD_COPY.dismissLabel(label);
  const active = state.kind === 'pending' ? 'pending' : failed ? 'retry' : 'idle';
  const faces = [
    ['idle', STATUS_BOARD_COPY.dismiss],
    ['pending', STATUS_BOARD_COPY.dismissPending],
    ['retry', RETRY_LABEL],
  ] as const;
  return (
    <button
      type="button"
      className="status-row-dismiss"
      aria-label={name}
      title={name}
      data-state={active}
      {...(state.kind === 'pending' ? { 'aria-disabled': true } : {})}
      {...(failed ? { 'aria-describedby': noteId } : {})}
      onClick={onClick}
    >
      {faces.map(([key, text]) => (
        <span key={key} className="status-row-dismiss-face" data-face={key} data-active={key === active ? '' : undefined} aria-hidden="true">
          {text}
        </span>
      ))}
    </button>
  );
}

/** 행 안 상태 줄(2열 마지막 자식): 실패 「확인하지 못했습니다. {원인}」 · 404 「이미 정리된 항목입니다」. 비어 있어도 렌더(role=status 낭독). */
export function StatusRowNote({ id, state }: { readonly id: string; readonly state: RowDismissState }) {
  const text = state.kind === 'failed' ? STATUS_BOARD_COPY.dismissFailed(state.cause) : state.kind === 'gone' ? STATUS_BOARD_COPY.dismissGone : '';
  return (
    <span id={id} className={state.kind === 'failed' ? 'status-row-note is-error' : 'status-row-note'} role="status">
      {text}
    </span>
  );
}
