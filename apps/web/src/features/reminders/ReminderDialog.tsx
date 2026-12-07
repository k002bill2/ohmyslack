import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ActionResult } from '../../data/index.js';
import { Dialog } from '../../ui/Dialog.js';
import { CANCEL_LABEL, REMINDER_COPY } from '../../ui/copy.js';
import { REMINDER_PRESETS, formatReminderAt, inReminderRange, isToday, parseLocalInput, reminderRange, reminderTime, toLocalInput, type ReminderChoice } from './reminder-time.js';
import { REMINDER_OUT_OF_RANGE, reminderFailureNote } from './use-reminders.js';
import './reminders.css';

export interface ReminderDialogProps {
  /** 기존 알림 시각(바꾸기). 있으면 「직접 선택」에 이 값을 채워 연다. */
  readonly current?: string | undefined;
  /** 연결 끊김 — 「알림 설정」 aria-disabled, 누르면 G-175, 요청 0. */
  readonly disabled: boolean;
  /** `remindAt` UTC ISO로 요청. 2xx면 소유자가 Dialog를 닫는다. */
  readonly onSubmit: (remindAt: string) => Promise<ActionResult<null>>;
  readonly onClose: () => void;
}

const CHOICES: readonly ReminderChoice[] = [...REMINDER_PRESETS, 'custom'];

/**
 * CMP-41 시각 선택 Dialog(U §2-20-3, CMP-18 재사용): 라디오 5개 + 계산된 절대 시각(기기 시간대), 「직접 선택」이면 `datetime-local`.
 * 범위 밖이면 G-161·확정 버튼 aria-disabled(요청 0). 실패는 Dialog 유지 + 오류 줄(`role="alert"`). 요청 중에는 닫기 잠금(busy).
 */
export function ReminderDialog({ current, disabled, onSubmit, onClose }: ReminderDialogProps) {
  const base = useId();
  /** 표시·범위 판정·전송의 기준 시각 하나. 연 순간으로 잡고, 「알림 설정」을 누른 순간 그 시각으로 다시 잡는다. */
  const [clock, setClock] = useState(() => new Date());
  const customRef = useRef<HTMLInputElement>(null);
  const [choice, setChoice] = useState<ReminderChoice>(current === undefined ? 'min20' : 'custom');
  const [custom, setCustom] = useState(() => (current === undefined ? '' : toLocalInput(new Date(current))));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ readonly text: string; readonly seq: number } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const range = reminderRange(clock);
  const customAt = parseLocalInput(custom);
  const customValid = customAt !== null && inReminderRange(customAt, clock);
  const outOfRange = choice === 'custom' && custom !== '' && !customValid;
  const blocked = busy || (choice === 'custom' && !customValid);
  const showError = (text: string) => setError((prev) => ({ text, seq: (prev?.seq ?? 0) + 1 }));

  const confirm = async () => {
    if (busy) return;
    if (disabled) {
      showError(REMINDER_COPY.offline);
      return;
    }
    // 제출 순간을 기준 시각으로 다시 잡는다 — 선택지 시각 줄·범위 판정이 전송 값과 같아진다.
    const now = new Date();
    setClock(now);
    const at = choice === 'custom' ? customAt : reminderTime(choice, now);
    if (at === null) return;
    if (choice === 'custom' && !inReminderRange(at, now)) {
      // 연 뒤 시간이 흘러 범위 밖이 됐다 — 다시 그린 G-161·aria-invalid를 입력에서 읽게 한다(조용한 무반응 금지).
      customRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const result = await onSubmit(at.toISOString());
    if (!alive.current) return;
    setBusy(false);
    if (!result.ok) showError(reminderFailureNote(true, result));
  };

  const hint = (c: ReminderChoice): string | null => {
    if (c === 'custom') return null;
    const at = reminderTime(c, clock);
    const time = formatReminderAt(at, clock);
    return isToday(at, clock) ? REMINDER_COPY.today(time) : time;
  };

  return createPortal(
    <Dialog title={REMINDER_COPY.title} onClose={onClose} busy={busy}>
      <form
        className="reminder-dialog"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <div role="radiogroup" aria-label={REMINDER_COPY.choiceGroup} className="reminder-choices">
          {CHOICES.map((c) => {
            const id = `${base}-${c}`;
            const text = hint(c);
            return (
              <div key={c} className="reminder-choice">
                <input
                  type="radio"
                  id={id}
                  name={`${base}-choice`}
                  value={c}
                  checked={choice === c}
                  onChange={() => setChoice(c)}
                  {...(text === null ? {} : { 'aria-describedby': `${id}-hint` })}
                />
                <label id={`${id}-label`} htmlFor={id}>
                  {REMINDER_COPY.choices[c]}
                </label>
                {text !== null && (
                  <span id={`${id}-hint`} className="reminder-choice-hint">
                    {text}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {choice === 'custom' && (
          <div className="reminder-custom">
            <input
              ref={customRef}
              type="datetime-local"
              className="reminder-custom-input"
              aria-labelledby={`${base}-custom-label`}
              min={toLocalInput(range.min)}
              max={toLocalInput(range.max)}
              value={custom}
              {...(outOfRange ? { 'aria-invalid': true, 'aria-describedby': `${base}-range` } : {})}
              onChange={(e) => setCustom(e.currentTarget.value)}
            />
            {outOfRange && (
              <p id={`${base}-range`} className="reminder-out-of-range">
                {REMINDER_OUT_OF_RANGE}
              </p>
            )}
          </div>
        )}
        {error !== null && (
          <p key={error.seq} className="reminder-error" role="alert">
            {error.text}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            {CANCEL_LABEL}
          </button>
          <button type="submit" className="btn btn-primary" {...(blocked || disabled ? { 'aria-disabled': true } : {})} {...(busy ? { 'aria-busy': true } : {})}>
            {REMINDER_COPY.confirm}
          </button>
        </div>
      </form>
    </Dialog>,
    document.body,
  );
}
