import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ActionFailure, ConnectionState, Message, ReminderEntry, Space } from '../../data/index.js';
import { REMINDER_COPY, SAVED_COPY } from '../../ui/copy.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { MessageSummary, loadFailureCause, savedItemHref } from '../saved/index.js';
import { ReminderDialog } from './ReminderDialog.js';
import { formatReminderAt, isPastReminder } from './reminder-time.js';
import { reminderFailureNote, type ReminderClear, type ReminderSet } from './use-reminders.js';
import type { ActionResult } from '../../data/index.js';
import './reminders.css';

export interface RemindersProps {
  /** 목록(데이터 소스 스냅샷, `remind_at` 오름차순). undefined = 아직 목록 없음(첫 조회 전·끊김으로 확인 전). */
  readonly entries: readonly ReminderEntry[] | undefined;
  /** 접근 상실 대화 ID — 확인 전·조회 실패에도 보관 목록에서 제거한다. */
  readonly droppedConversations?: ReadonlySet<string>;
  /** `GET /api/reminders` 1회(진행 중 요청 공유) — 화면 열기·「다시 시도」·404·미확인. */
  readonly refresh: () => Promise<ActionResult<null>>;
  readonly onSet: ReminderSet;
  readonly onClear: ReminderClear;
  /** 쓰기 비행 중인 메시지 id(메뉴·화면 공유). */
  readonly inFlight?: ReadonlySet<string>;
  readonly connection: ConnectionState;
  readonly announce: (text: string) => void;
  /** 항목 열기(같은 탭 이동). */
  readonly onOpen: (href: string, messageId: string) => void;
  /** compact 헤더 「뒤로」. 없으면 버튼 없음. */
  readonly onBack?: () => void;
  /** 뒤로 돌아왔을 때 포커스를 돌려줄 항목(방금 연 메시지 id). */
  readonly restoreFocusId?: string | null;
  /** 대화 이름(DM 상대)·나간 대화 판정용 공간 목록. */
  readonly spaces?: readonly Space[];
  /** 삭제 반영용 메시지(있으면). */
  readonly messages?: readonly Message[];
  readonly isBot?: (userId: string) => boolean;
}

type FocusKind = 'link' | 'change' | 'clear';
const FOCUS_SELECTOR: Readonly<Record<FocusKind, string>> = Object.freeze({ link: '.saved-link', change: '.reminder-change', clear: '.reminder-clear' });
interface Groups {
  readonly past: readonly ReminderEntry[];
  readonly upcoming: readonly ReminderEntry[];
}

const kindOf = (el: Element): FocusKind => (el.classList.contains('reminder-change') ? 'change' : el.classList.contains('reminder-clear') ? 'clear' : 'link');

/**
 * CMP-41 「나중에 알림」 화면(U §2-20-5·§2-20-6): 상태는 한 값(loading | list-error | empty | sections) — 빈 상태를 「항목 0」에서
 * 파생하지 않는다(목록이 없으면 빈 문구 대신 로딩·오류). 갱신은 열 때 1회(+ 데이터 소스의 재연결·보일 때), 타이머 폴링 0.
 * 낙관적 제거 없음 — 완료·지우기 2xx 뒤 데이터 소스 목록에서 빠지면 포커스를 다음 → 이전 항목 → 섹션/빈 상태 h2로 옮긴다(§2-16-8).
 */
export function Reminders(props: RemindersProps) {
  const { entries, refresh, onSet, onClear, connection, announce } = props;
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [listNote, setListNote] = useState<string | null>(null);
  const [dialogFor, setDialogFor] = useState<string | null>(null);
  const lastFocus = useRef<{ readonly id: string; readonly kind: FocusKind } | null>(null);
  /** 끊김으로 목록이 「확인 전」이 돼도 화면은 마지막 목록을 보여 준다(버튼은 aria-disabled). */
  const lastEntries = useRef(entries);
  if (entries !== undefined) lastEntries.current = entries;
  if (lastEntries.current !== undefined) lastEntries.current = lastEntries.current.filter((e) => !props.droppedConversations?.has(e.conversationId));
  const list = entries ?? lastEntries.current;
  const offline = connection === 'offline';

  const load = async () => {
    setFailure(null);
    const result = await refresh();
    if (alive.current && !result.ok) setFailure(result);
  };

  // 뒤로 돌아왔을 때 방금 연 항목 링크로(목록이 생긴 뒤 1회). 열 때 제목 포커스는 복원이 아직 안 됐을 때만 — 순서: 복원 → 제목.
  const restored = useRef(false);
  useEffect(() => {
    alive.current = true;
    if (props.restoreFocusId != null) lastFocus.current = { id: props.restoreFocusId, kind: 'link' };
    if (!restored.current) root.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    void load();
    return () => {
      alive.current = false;
    };
    // 마운트 1회(열 때 GET 1회 — REMIND-AC-09).
  }, []);

  const now = new Date();
  const spaceOf = (id: string) => props.spaces?.find((s) => s.id === id);
  const visible = (list ?? []).filter((e) =>
    !props.droppedConversations?.has(e.conversationId) &&
    (props.spaces === undefined || (spaceOf(e.conversationId) !== undefined && spaceOf(e.conversationId)?.left !== true)) &&
    props.messages?.find((m) => m.id === e.messageId)?.deleted !== true,
  );
  const groups: Groups = {
    past: visible.filter((e) => isPastReminder(e, now)),
    upcoming: visible.filter((e) => !isPastReminder(e, now)),
  };
  // 조회 실패는 캐시가 있어도 보인다: 항목이 있으면 목록 위 오류 줄(ErrorState), 없으면 목록 실패 상태(G-174) — 빈 상태로 숨기지 않는다.
  const view = failure !== null && (list === undefined || visible.length === 0) ? 'list-error' : list === undefined ? 'loading' : visible.length === 0 ? 'empty' : 'sections';
  /** 「시간 바꾸기…」 Dialog 대상 — 목록에서 사라지면(404 재조회·다른 기기) Dialog도 닫힌다. */
  const editing = dialogFor === null ? undefined : visible.find((e) => e.messageId === dialogFor);

  useLayoutEffect(() => {
    if (restored.current || props.restoreFocusId == null || view !== 'sections') return;
    const target = root.current?.querySelector<HTMLElement>(`[data-reminder-id="${CSS.escape(props.restoreFocusId)}"] .saved-link`);
    if (target === undefined || target === null) return;
    target.focus();
    restored.current = document.activeElement === target;
  });

  // 포커스가 있던 항목이 사라지면(완료·지우기 2xx·404·다른 기기) 같은 섹션 다음 → 이전 항목 → 남은 섹션 h2 → 빈 상태 h2. body 금지.
  // 「시간 바꾸기…」 Dialog가 닫힐 때 그 항목이 다른 섹션으로 옮겨졌으면(지난 → 예정) 트리거 버튼이 다시 마운트돼 Dialog의 트리거 복귀가
  // 닿지 않는다 — 닫힌 직후 그 항목의 「시간 바꾸기…」로, 항목이 사라졌으면 위 이웃 규칙으로 옮긴다(REVIEW 3.14).
  const prevGroups = useRef<Groups>(groups);
  const prevDialog = useRef<string | null>(null);
  useLayoutEffect(() => {
    const prev = prevGroups.current;
    prevGroups.current = groups;
    const openNow = editing?.messageId ?? null;
    const closedFrom = prevDialog.current !== null && openNow === null ? prevDialog.current : null;
    prevDialog.current = openNow;
    if (closedFrom !== null) lastFocus.current = { id: closedFrom, kind: 'change' };
    const want = lastFocus.current;
    const el = root.current;
    if (want === null || el === null || view === 'loading') return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const remaining = new Set(visible.map((e) => e.messageId));
    if (remaining.has(want.id)) {
      if (closedFrom === null) return;
      lastFocus.current = null;
      el.querySelector<HTMLElement>(`[data-reminder-id="${CSS.escape(want.id)}"] ${FOCUS_SELECTOR.change}`)?.focus();
      return;
    }
    lastFocus.current = null;
    const section = prev.past.some((e) => e.messageId === want.id) ? prev.past : prev.upcoming;
    const at = section.findIndex((e) => e.messageId === want.id);
    const target = section.slice(at + 1).find((e) => remaining.has(e.messageId)) ?? section.slice(0, Math.max(0, at)).reverse().find((e) => remaining.has(e.messageId));
    const node =
      target === undefined
        ? (el.querySelector<HTMLElement>('.reminder-section h2') ?? el.querySelector<HTMLElement>('.saved-empty h2'))
        : el.querySelector<HTMLElement>(`[data-reminder-id="${CSS.escape(target.messageId)}"] ${FOCUS_SELECTOR[want.kind]}`);
    node?.focus();
  });

  const blockedBy = (id: string): boolean => {
    if (offline) {
      setListNote(REMINDER_COPY.offline);
      return true;
    }
    return busy.has(id) || props.inFlight?.has(id) === true;
  };

  const clear = (id: string) => {
    if (blockedBy(id)) return;
    setBusy((b) => new Set(b).add(id));
    setNotes((n) => new Map([...n].filter(([k]) => k !== id)));
    void onClear(id).then((result) => {
      if (!alive.current) return;
      setBusy((b) => new Set([...b].filter((x) => x !== id)));
      if (result.ok) {
        announce(REMINDER_COPY.cleared);
        return;
      }
      if (result.status === 404) setListNote(REMINDER_COPY.notFound);
      else setNotes((n) => new Map(n).set(id, reminderFailureNote(false, result)));
      if (result.status === 404 || (result.status === 'network' && result.timedOut === true)) void refresh();
    });
  };

  const change = (id: string) => {
    if (!blockedBy(id)) setDialogFor(id);
  };

  const nameOf = (e: ReminderEntry) => e.conversation.name ?? spaceOf(e.conversationId)?.name ?? '';

  const renderItem = (e: ReminderEntry, past: boolean) => {
    const href = savedItemHref(e);
    const metaId = `reminder-meta-${e.messageId}`;
    const where = e.conversation.kind === 'dm' ? SAVED_COPY.dm(nameOf(e)) : SAVED_COPY.channel(nameOf(e));
    const inert = offline || busy.has(e.messageId) || props.inFlight?.has(e.messageId) === true;
    const note = notes.get(e.messageId);
    return (
      <li key={e.messageId} className="saved-item reminder-item" data-reminder-id={e.messageId}>
        <a
          className="saved-link"
          href={href}
          onClick={(ev) => {
            if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
            ev.preventDefault();
            props.onOpen(href, e.messageId);
          }}
        >
          <span className="saved-where">
            <span className="saved-where-name" title={where}>
              {where}
            </span>
            {e.rootId !== null && <span>{SAVED_COPY.threadReply}</span>}
          </span>
          <MessageSummary
            metaId={metaId}
            author={e.author}
            bot={e.authorKind === 'bot' || props.isBot?.(e.authorId) === true}
            createdAt={e.createdAt}
            editedAt={e.editedAt}
            body={e.body}
            attachmentCount={e.attachmentCount}
          />
          <span className="reminder-when">{past ? REMINDER_COPY.past : formatReminderAt(e.remindAt, now)}</span>
        </a>
        <div className="saved-actions">
          <button
            type="button"
            className="btn btn-secondary reminder-change"
            aria-haspopup="dialog"
            aria-describedby={metaId}
            {...(inert ? { 'aria-disabled': true } : {})}
            onClick={() => change(e.messageId)}
          >
            {REMINDER_COPY.change}
          </button>
          <button
            type="button"
            className="btn btn-secondary reminder-clear"
            aria-describedby={metaId}
            {...(inert ? { 'aria-disabled': true } : {})}
            {...(busy.has(e.messageId) ? { 'aria-busy': true } : {})}
            onClick={() => clear(e.messageId)}
          >
            {past ? REMINDER_COPY.done : REMINDER_COPY.menuClear}
          </button>
          {note !== undefined && (
            <span className="saved-note" role="status">
              {note}
            </span>
          )}
        </div>
      </li>
    );
  };

  const renderSection = (title: string, items: readonly ReminderEntry[], past: boolean) => {
    if (items.length === 0) return null;
    const id = `${titleId}-${past ? 'past' : 'upcoming'}`;
    return (
      <section className="reminder-section" aria-labelledby={id}>
        <h2 id={id} className="reminder-section-title" tabIndex={-1}>
          {title}
        </h2>
        <ul className="saved-list" role="list">
          {items.map((e) => renderItem(e, past))}
        </ul>
      </section>
    );
  };

  return (
    <div
      ref={root}
      className="saved-screen reminders-screen"
      onFocus={(ev) => {
        const host = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-reminder-id]') : null;
        const id = host?.dataset['reminderId'];
        lastFocus.current = id === undefined || !(ev.target instanceof Element) ? null : { id, kind: kindOf(ev.target) };
      }}
    >
      <header className="conversation-header saved-header">
        {props.onBack !== undefined && (
          <button type="button" className="icon-button conversation-back" aria-label="뒤로" title="뒤로" onClick={props.onBack}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
              <path d="m10 3.5-4.5 4.5 4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        <h1 id={titleId} className="conversation-title saved-title" tabIndex={-1}>
          {REMINDER_COPY.screenTitle}
        </h1>
      </header>
      <div className="saved-body">
        {view === 'loading' && (
          <ul className="saved-list" role="list" aria-labelledby={titleId} aria-busy="true">
            {[0, 1, 2].map((i) => (
              <li key={i} className="skeleton saved-skeleton" aria-hidden="true" />
            ))}
          </ul>
        )}
        {failure !== null && view !== 'loading' && (
          <ErrorState
            message={REMINDER_COPY.loadFailed(loadFailureCause(failure))}
            onRetry={() => {
              root.current?.querySelector<HTMLElement>('h1')?.focus();
              void load();
            }}
          />
        )}
        {view === 'empty' && (
          <div className="saved-empty empty-state">
            <h2 tabIndex={-1}>{REMINDER_COPY.empty}</h2>
          </div>
        )}
        {view === 'sections' && (
          <>
            {renderSection(REMINDER_COPY.sectionPast, groups.past, true)}
            {renderSection(REMINDER_COPY.sectionUpcoming, groups.upcoming, false)}
          </>
        )}
        {listNote !== null && (
          <p className="saved-note saved-list-note" role="status">
            {listNote}
          </p>
        )}
      </div>
      {editing !== undefined && (
        <ReminderDialog
          current={editing.remindAt}
          disabled={offline}
          onSubmit={async (remindAt) => {
            const result = await onSet(editing.messageId, remindAt);
            if (result.ok && alive.current) {
              setDialogFor(null);
              announce(REMINDER_COPY.setDone(formatReminderAt(remindAt, new Date())));
            }
            if (!result.ok && (result.status === 404 || (result.status === 'network' && result.timedOut === true))) void refresh();
            return result;
          }}
          onClose={() => setDialogFor(null)}
        />
      )}
    </div>
  );
}
