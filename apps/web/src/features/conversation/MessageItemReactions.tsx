import { useLayoutEffect, useRef, type RefObject } from 'react';
import { BookmarkIcon } from '../../ui/BookmarkIcon.js';
import { ClockIcon } from '../../ui/icons.js';
import { REACTION_COPY, SAVED_COPY } from '../../ui/copy.js';
import { reactorNames, type Reactions } from './reactions.js';

export interface MessageItemReactionsProps {
  readonly reactions: Reactions;
  readonly selfId: string | undefined;
  readonly nameOf?: ((id: string) => string | undefined) | undefined;
  /** 연결 끊김(§2-15-1): 칩·「반응 추가」는 `aria-disabled`, 누르면 안내만. */
  readonly disabled: boolean;
  readonly onToggle: (emoji: string) => void;
  /** 없으면 칩 끝 「반응 추가」를 그리지 않는다(편집 중·반응 불가). */
  readonly onAdd?: ((button: HTMLButtonElement) => void) | undefined;
  readonly addExpanded?: boolean;
  /** 저장됨(FR-MSG-12) — 칩 줄 맨 앞에 북마크 표시(버튼 아님·탭 순서 밖, UI_STATES §2-16-3). 반응 0개여도 줄을 그린다. */
  readonly saved?: boolean;
  /** 나중에 알림(FR-MSG-16) — 저장 표시 바로 뒤 시계 + 시각(버튼 아님·탭 순서 밖, U §2-20-4). 반응 0개여도 줄을 그린다. */
  readonly reminder?: { readonly text: string; readonly label: string };
  /** 포커스 보존의 마지막 대상(메시지 항목). */
  readonly itemRef: RefObject<HTMLElement | null>;
}

export function SmilePlusIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M13.5 8.5A5.5 5.5 0 1 1 7.5 2.5" />
        <path d="M5.5 9.5s.8 1.2 2 1.2 2-1.2 2-1.2M5.8 6.2h0M9.2 6.2h0M11.5 1.5v4M9.5 3.5h4" />
      </g>
    </svg>
  );
}

/** CMP-36 칩 행 — `role="group"`, 칩마다 `aria-pressed`·접근 이름 G-86·`title` G-87. */
/** 「저장됨」 표시(G-94) — 칩과 같은 높이의 채운 북마크, 상호작용 없음. 접근 이름은 `role="img"` + `aria-label`. */
function SavedMark() {
  return (
    <span className="msg-saved-mark" role="img" aria-label={SAVED_COPY.marker} title={SAVED_COPY.marker}>
      <BookmarkIcon filled size={15} />
    </span>
  );
}

/** 「나중에 알림」 표지(G-167·G-168) — 상호작용 없음, 접근 이름은 `role="img"` + `aria-label`. */
function ReminderMark({ text, label }: { readonly text: string; readonly label: string }) {
  return (
    <span className="msg-reminder-mark" role="img" aria-label={label} title={label}>
      <ClockIcon size={15} />
      <span className="msg-reminder-time">{text}</span>
    </span>
  );
}

export function MessageItemReactions({ reactions, selfId, nameOf, disabled, onToggle, onAdd, addExpanded = false, saved = false, reminder, itemRef }: MessageItemReactionsProps) {
  const group = useRef<HTMLDivElement>(null);
  /** 포커스가 있던 칩의 위치 — 그 칩이 사라지면 다음 → 이전 → 「반응 추가」 → 항목(§2-15-4). */
  const focused = useRef<{ readonly emoji: string; readonly index: number } | null>(null);
  useLayoutEffect(() => {
    const last = focused.current;
    if (last === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && group.current?.contains(active) === true) return;
    if (active !== null && active !== document.body) return;
    focused.current = null;
    const chips = group.current ? [...group.current.querySelectorAll<HTMLButtonElement>('.msg-reaction')] : [];
    const target = chips[last.index] ?? chips[last.index - 1] ?? group.current?.querySelector<HTMLButtonElement>('.msg-reaction-add') ?? itemRef.current;
    target?.focus();
  }, [reactions, itemRef]);
  // 마지막 칩이 사라져 행 자체가 없어지면 → 메시지 항목(body로 떨어지지 않게).
  useLayoutEffect(
    () => () => {
      if (focused.current === null) return;
      const item = itemRef.current;
      queueMicrotask(() => {
        if (document.activeElement === null || document.activeElement === document.body) item?.focus();
      });
    },
    [itemRef],
  );
  if (reactions.length === 0 && !saved && reminder === undefined) return null;
  // 칩이 없고 저장 표시만 있는 줄은 「반응」 그룹이 아니다.
  const groupProps = reactions.length === 0 ? {} : { role: 'group', 'aria-label': REACTION_COPY.group };
  return (
    <div ref={group} className="msg-reactions" {...groupProps}>
      {saved && <SavedMark />}
      {reminder !== undefined && <ReminderMark text={reminder.text} label={reminder.label} />}
      {reactions.map((r, index) => {
        const mine = selfId !== undefined && r.user_ids.includes(selfId);
        const names = r.user_ids.length === 0 ? null : reactorNames(r.user_ids, r.count, selfId, nameOf);
        return (
          <button
            key={r.emoji}
            type="button"
            className="msg-reaction"
            aria-pressed={mine}
            aria-label={REACTION_COPY.chipLabel(r.emoji, r.count, names, mine)}
            {...(names === null ? {} : { title: names })}
            {...(disabled ? { 'aria-disabled': true } : {})}
            onFocus={() => (focused.current = { emoji: r.emoji, index })}
            onBlur={() => {
              // 칩이 사라져 blur된 경우는 layout effect가 처리한다 — 사용자가 옮긴 경우만 기록을 지운다.
              queueMicrotask(() => {
                if (document.activeElement !== null && document.activeElement !== document.body) focused.current = null;
              });
            }}
            onClick={() => onToggle(r.emoji)}
          >
            <span className="msg-reaction-emoji">{r.emoji}</span>
            <span className="msg-reaction-count">{r.count}</span>
          </button>
        );
      })}
      {onAdd !== undefined && (
        <button
          type="button"
          className="msg-reaction-add"
          aria-label={REACTION_COPY.add}
          title={REACTION_COPY.add}
          aria-haspopup="dialog"
          aria-expanded={addExpanded}
          {...(disabled ? { 'aria-disabled': true } : {})}
          onClick={(e) => onAdd(e.currentTarget)}
        >
          <SmilePlusIcon />
        </button>
      )}
    </div>
  );
}
