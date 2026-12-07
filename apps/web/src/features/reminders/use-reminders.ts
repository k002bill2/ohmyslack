import { useEffect, useRef, useState } from 'react';
import type { ActionFailure, ActionResult, ReminderMark } from '../../data/index.js';
import { ERROR_COPY, REMINDER_COPY } from '../../ui/copy.js';
import { REMINDER_MAX_AHEAD_MS, REMINDER_MIN_LEAD_MS } from '../../../../../packages/shared/src/reminders.js';
import { formatReminderAt } from './reminder-time.js';

/** 알림 걸기·바꾸기(PUT, `remindAt` UTC ISO)·지우기(DELETE) 콜백. */
export type ReminderSet = (messageId: string, remindAt: string) => Promise<ActionResult<null>>;
export type ReminderClear = (messageId: string) => Promise<ActionResult<null>>;

/** G-161 — 범위 수치는 TRD §5 상수에서 채운다. */
export const REMINDER_OUT_OF_RANGE = REMINDER_COPY.outOfRange(REMINDER_MIN_LEAD_MS / 60_000, REMINDER_MAX_AHEAD_MS / 86_400_000);

/** 알림 쓰기 실패 안내(G-161·G-163–G-166, U §2-20-6). 저장·스레드 알림 끄기와 같은 분기. */
export function reminderFailureNote(set: boolean, f: ActionFailure): string {
  const failed = set ? REMINDER_COPY.failed : REMINDER_COPY.clearFailed;
  if (f.status === 'network') return f.timedOut === true ? REMINDER_COPY.unconfirmed : failed(ERROR_COPY.network);
  if (f.status === 400 && f.code === 'invalid_reminder_time') return REMINDER_OUT_OF_RANGE;
  if (f.status === 404) return REMINDER_COPY.notFound;
  if (f.status === 409 && f.code === 'reminder_limit') return REMINDER_COPY.limit;
  const cause = f.status === 429 ? ERROR_COPY.rateLimited : f.status >= 500 ? ERROR_COPY.server : f.status === 400 ? ERROR_COPY.badRequest : ERROR_COPY.notFound;
  return failed(cause);
}

/** 메뉴·시트 항목 한 줄(키 = U §2-20-2 `remind`·`remindChange`·`remindClear`). */
export interface ReminderMenuItem {
  readonly key: 'remind' | 'remindChange' | 'remindClear';
  readonly label: string;
  readonly ariaDisabled: boolean;
  readonly onSelect: () => void;
}

export interface ReminderDeps {
  readonly messageId: string;
  /** 메시지 id → 알림. undefined = 목록 확인 전(항목 aria-disabled, 눌러도 동작 0). */
  readonly marks: ReadonlyMap<string, ReminderMark> | undefined;
  readonly onSet: ReminderSet | undefined;
  readonly onClear: ReminderClear | undefined;
  /** 연결 끊김 — aria-disabled + 누르면 G-175, 요청 0. */
  readonly disabled: boolean;
  /** 이 메시지 쓰기가 다른 곳(메뉴·화면)에서 비행 중 — aria-disabled. */
  readonly inFlight: boolean;
  readonly announce: ((text: string) => void) | undefined;
  /** 실패·끊김 안내(`role="alert"`). */
  readonly note: (text: string) => void;
}

/**
 * 메시지 하나의 알림 동작(U §2-20-2·§2-20-3): 낙관적 표시 없음 — 서버 2xx 뒤 `reminders`가 바뀌어 표지·라벨이 갱신된다.
 * 「…」 항목은 Dialog를 열고(호출자가 `dialog`로 렌더), 「알림 지우기」는 바로 DELETE. 성공만 live 영역 낭독(G-162).
 */
export function useReminderActions(deps: ReminderDeps) {
  const { messageId, marks, onSet, onClear, disabled, inFlight, announce, note } = deps;
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const mark = marks?.get(messageId);
  const inert = marks === undefined || inFlight || busy || disabled;
  /** 끊김이면 안내만, 확인 전·비행 중이면 아무것도 하지 않는다. 진행해도 되면 true. */
  const ready = (): boolean => {
    if (disabled) {
      note(REMINDER_COPY.offline);
      return false;
    }
    return marks !== undefined && !inFlight && !busy;
  };
  const open = () => {
    if (onSet !== undefined && ready()) setDialog(true);
  };
  const clear = () => {
    if (onClear === undefined || !ready()) return;
    setBusy(true);
    void onClear(messageId).then((result) => {
      if (!alive.current) return;
      setBusy(false);
      if (result.ok) announce?.(REMINDER_COPY.cleared);
      else note(reminderFailureNote(false, result));
    });
  };
  /** Dialog 「알림 설정」: 2xx면 Dialog를 닫고(포커스는 Dialog 규칙대로 트리거) G-162 낭독. 실패는 Dialog가 그린다. */
  const submit = async (remindAt: string): Promise<ActionResult<null>> => {
    if (onSet === undefined) return { ok: false, status: 'network' };
    const result = await onSet(messageId, remindAt);
    if (result.ok && alive.current) {
      setDialog(false);
      announce?.(REMINDER_COPY.setDone(formatReminderAt(remindAt, new Date())));
    }
    return result;
  };
  const items: readonly ReminderMenuItem[] =
    mark === undefined
      ? [{ key: 'remind', label: REMINDER_COPY.menuSet, ariaDisabled: inert, onSelect: open }]
      : [
          { key: 'remindChange', label: REMINDER_COPY.menuChange, ariaDisabled: inert, onSelect: open },
          { key: 'remindClear', label: REMINDER_COPY.menuClear, ariaDisabled: inert, onSelect: clear },
        ];
  return { mark, items, dialog, closeDialog: () => setDialog(false), open, clear, submit, inert };
}
