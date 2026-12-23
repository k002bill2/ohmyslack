import { useEffect, useRef, useState } from 'react';
import type { StatusBoardFocusOutcome } from '../../../../../packages/shared/src/status-board.js';
import { createLatestRequests, settleAction, type ActionResult, type StatusBoardItemView, type StatusBoardView } from '../../data';
import { STATUS_BOARD_COPY } from '../../ui/copy.js';
import { loadFailureCause } from '../saved';
import { CheckIcon, RefreshIcon } from './icons.js';
import { isRequestItem } from './stages.js';

/** 데이터 소스 `focusStatusItem`(서버가 Mac 결과를 기다렸다가 답한다). */
export type StatusFocusLaneHandler = (botUserId: string, itemId: string) => Promise<ActionResult<StatusBoardFocusOutcome>>;

type Face = 'idle' | 'pending' | 'opened' | 'ended' | 'no_reply' | 'failed';
/** `status` = 결과 낭독 문구(결과가 아니면 빈 문자열). */
export interface LaneFocusState {
  readonly face: Face;
  readonly status: string;
}

/** 화면이 들고 있는 레인별 상태. 행·칸반 항목은 이것만 받는다(없으면 버튼 0). */
export interface LaneFocus {
  readonly stateOf: (botUserId: string, itemId: string) => LaneFocusState;
  readonly press: (botUserId: string, itemId: string) => void;
}

/** 「Mac에서 열림」을 보이는 시간 — 시선이 Orca로 갔다가 돌아올 만큼(번호 칩 1.6초보다 길게). */
const OPENED_NOTE_MS = 4_000;

const c = STATUS_BOARD_COPY;
const IDLE: LaneFocusState = Object.freeze({ face: 'idle', status: '' });
const PENDING: LaneFocusState = Object.freeze({ face: 'pending', status: '' });
const ENDED: LaneFocusState = Object.freeze({ face: 'ended', status: c.focusEndedStatus });
const OUTCOMES: Readonly<Record<StatusBoardFocusOutcome, LaneFocusState>> = Object.freeze({
  opened: Object.freeze({ face: 'opened', status: c.focusDoneStatus }),
  ended: ENDED,
  no_reply: Object.freeze({ face: 'no_reply', status: c.focusNoReplyStatus }),
  failed: Object.freeze({ face: 'failed', status: c.focusMacFailedStatus }),
});

/** 버튼을 그리는 항목: `focus`가 있는 진행 중 레인만(요청 항목에 잘못 붙어도 그리지 않는다). */
export const isFocusableLane = (item: StatusBoardItemView): boolean => item.focus === true && item.state === 'running' && !isRequestItem(item);

/** 404는 레인이 막 끝난 경우 — 「세션 종료됨」. 시간 초과·응답 형식 오류는 보냈는지 알 수 없어 「확인하지 못했습니다」. */
function stateOfResult(result: ActionResult<StatusBoardFocusOutcome>): LaneFocusState {
  if (result.ok) return OUTCOMES[result.value];
  if (result.status === 404) return ENDED;
  const unknown = result.status === 'network' && result.timedOut === true;
  return Object.freeze({ face: 'failed', status: unknown ? c.focusUnknownStatus : c.focusFailedStatus(loadFailureCause(result)) });
}

const keyOf = (botUserId: string, itemId: string) => `${botUserId} ${itemId}`;

/**
 * 레인별 「Orca에서 보기」 상태(UI_STATES §2-24-24). 화면이 봇 id + 항목 id로 들고 있어 칸반↔목록 전환에도 남고, 화면을 떠나면 버린다.
 * 레인마다 진행 중 요청 하나(REVIEW 3.13 `createLatestRequests`) — 대기·종료 중에 누르면 무시한다. 화면을 떠나도 POST는 끊지 않고 늦은 결과만 버린다
 * (끊으면 서버가 아직 가져가지 않은 요청을 취소한다). 버튼 조건을 잃은 항목은 상태·타이머·요청 손잡이를 함께 버린다.
 */
export function useLaneFocus(run: StatusFocusLaneHandler | undefined, boards: readonly StatusBoardView[] | undefined, onGone: () => void): LaneFocus | undefined {
  const [states, setStates] = useState<ReadonlyMap<string, LaneFocusState>>(new Map());
  const [requests] = useState(() => createLatestRequests<string>());
  const timers = useRef<ReadonlyMap<string, ReturnType<typeof setTimeout>>>(new Map());

  const stopTimer = (key: string) => {
    clearTimeout(timers.current.get(key));
    timers.current = new Map([...timers.current].filter(([k]) => k !== key));
  };
  const put = (key: string, state: LaneFocusState) => setStates((prev) => new Map(prev).set(key, state));

  useEffect(
    () => () => {
      requests.forget();
      timers.current.forEach((t) => clearTimeout(t));
      timers.current = new Map();
    },
    [requests],
  );
  useEffect(() => {
    const live = new Set((boards ?? []).flatMap((b) => b.items.filter(isFocusableLane).map((i) => keyOf(b.botUserId, i.id))));
    const gone = [...states.keys()].filter((key) => !live.has(key));
    if (gone.length === 0) return;
    gone.forEach((key) => {
      requests.abort(key);
      stopTimer(key);
    });
    setStates((prev) => new Map([...prev].filter(([key]) => live.has(key))));
  }, [boards, states, requests]);

  if (run === undefined) return undefined;
  const stateOf = (botUserId: string, itemId: string) => states.get(keyOf(botUserId, itemId)) ?? IDLE;
  const press = (botUserId: string, itemId: string) => {
    const { face } = stateOf(botUserId, itemId);
    const key = keyOf(botUserId, itemId);
    // `face`는 마지막으로 그린 값이라, 다시 그려지기 전의 두 번째 누름은 요청 손잡이로 막는다.
    if (face === 'pending' || face === 'ended' || requests.has(key)) return;
    stopTimer(key);
    const request = requests.start(key);
    put(key, PENDING);
    void settleAction(() => run(botUserId, itemId)).then((result) =>
      request.settle(() => {
        const next = stateOfResult(result);
        put(key, next);
        if (next.face === 'opened') timers.current = new Map(timers.current).set(key, setTimeout(() => put(key, IDLE), OPENED_NOTE_MS));
        if (!result.ok && result.status === 404) onGone();
      }),
    );
  };
  return { stateOf, press };
}

const FACES: readonly (readonly [Face, string])[] = [
  ['idle', c.focusLane],
  ['pending', c.focusPending],
  ['opened', c.focusDone],
  ['ended', c.focusEnded],
  ['no_reply', c.focusNoReply],
  ['failed', c.focusFailed],
];

/**
 * 「Orca에서 보기」 버튼 + 결과 낭독 줄(항상 렌더). 링크 밖 형제(z-index 1 — 눌러도 이동 0), 여섯 글자를 한 칸에 겹쳐 폭 고정(「확인」 선례).
 * 대기·종료는 `aria-disabled`(`disabled` 아님 — 포커스 유지). 실패의 자세한 원인은 낭독 줄에만 있고 `aria-describedby`로 잇는다.
 */
export function StatusRowFocus({ label, state, noteId, onClick }: { readonly label: string; readonly state: LaneFocusState; readonly noteId: string; readonly onClick: () => void }) {
  const retry = state.face === 'no_reply' || state.face === 'failed';
  const text = FACES.find(([face]) => face === state.face)?.[1] ?? c.focusLane;
  const name = retry ? c.focusRetryLabel(label, text) : c.focusLabel(label, text);
  return (
    <>
      <button
        type="button"
        className="status-row-focus"
        aria-label={name}
        title={name}
        data-state={state.face}
        {...(state.face === 'pending' || state.face === 'ended' ? { 'aria-disabled': true } : {})}
        {...(state.face === 'failed' ? { 'aria-describedby': noteId } : {})}
        onClick={onClick}
      >
        {FACES.map(([face, faceText]) => (
          <span key={face} className="status-row-focus-face" data-face={face} data-active={face === state.face ? '' : undefined} aria-hidden="true">
            {face === 'opened' && <CheckIcon size={12} />}
            {(face === 'no_reply' || face === 'failed') && <RefreshIcon size={12} />}
            {faceText}
          </span>
        ))}
      </button>
      <span id={noteId} className="visually-hidden" role="status">
        {state.status}
      </span>
    </>
  );
}
