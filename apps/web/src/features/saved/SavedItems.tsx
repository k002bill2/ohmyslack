import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ActionFailure, ActionResult, ConnectionState, ListState, Message, SavedEntry, SavedPage, Space } from '../../data/index.js';
import { ERROR_COPY, SAVED_COPY } from '../../ui/copy.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { saveFailureNote } from '../conversation';
import { SavedItem } from './SavedItem.js';
import './saved.css';

export { savedItemHref } from './SavedItem.js';

export interface SavedItemsProps {
  readonly load: (cursor: string | null) => Promise<ActionResult<SavedPage>>;
  readonly unsave: (messageId: string) => Promise<ActionResult<null>>;
  /** 내 저장 ID 집합 — 바뀌면(다른 기기·메뉴·삭제) 목록을 맞춘다. */
  readonly savedIds?: ReadonlySet<string>;
  readonly connection: ConnectionState;
  readonly announce: (text: string) => void;
  /** 항목 열기(같은 탭 이동). */
  readonly onOpen: (href: string, messageId: string) => void;
  /** 뒤로 돌아왔을 때 포커스를 돌려줄 항목(방금 연 메시지 id, §2-16-9). */
  readonly restoreFocusId?: string | null;
  /** compact 헤더 「뒤로」(사이드바로). 없으면 버튼 없음. */
  readonly onBack?: () => void;
  /** 대화 이름(DM 상대)·탈퇴 판정용 공간 목록과 수정 반영용 메시지(있으면). */
  readonly spaces?: readonly Space[];
  /** 공간 목록 요청 상태. 'ready'면 빈 목록도 확정(접근 가능한 대화 0)으로 본다. 없으면 목록이 비어 있지 않을 때만 확정. */
  readonly listState?: ListState;
  readonly messages?: readonly Message[];
  /** 봇 작성자 판정(없으면 사람). */
  readonly isBot?: (userId: string) => boolean;
}

type Focus = { readonly kind: 'link' | 'unsave'; readonly index: number } | { readonly kind: 'empty' | 'h1' } | { readonly kind: 'id'; readonly id: string };

/** 불러오기 실패 원인 문장(G-102 `{원인}`). 새 글(G-128·G-133 `{원인}`)도 같은 분류를 쓴다. */
export function loadFailureCause(f: ActionFailure): string {
  if (f.status === 'network') return f.timedOut === true ? ERROR_COPY.timeout : ERROR_COPY.network;
  if (f.status === 429) return ERROR_COPY.rateLimited;
  if (f.status >= 500) return ERROR_COPY.server;
  return f.status === 400 ? ERROR_COPY.badRequest : ERROR_COPY.notFound;
}

function focusTarget(el: HTMLElement, want: Focus): HTMLElement | null {
  switch (want.kind) {
    case 'empty':
      return el.querySelector<HTMLElement>('.saved-empty h2');
    case 'h1':
      return el.querySelector<HTMLElement>('h1');
    case 'id':
      return el.querySelector<HTMLElement>(`[data-saved-id="${CSS.escape(want.id)}"] .saved-link`) ?? el.querySelector<HTMLElement>('h1');
    default:
      return el.querySelectorAll<HTMLElement>(want.kind === 'link' ? '.saved-link' : '.saved-unsave')[want.index] ?? null;
  }
}

const without = <T,>(set: ReadonlySet<T>, value: T): ReadonlySet<T> => new Set([...set].filter((v) => v !== value));

/** CMP-37 「저장된 항목」 화면(UI_STATES §2-16-5·6·8). 낙관적 제거 없음 — 서버 2xx 뒤 항목을 뺀다. */
export function SavedItems(props: SavedItemsProps) {
  const { load, unsave, savedIds, connection, announce } = props;
  const titleId = useId();
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [items, setItems] = useState<readonly SavedEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState<'idle' | 'loading'>('idle');
  const [moreNote, setMoreNote] = useState<string | null>(null);
  const [listNote, setListNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(() => new Map());
  const root = useRef<HTMLElement>(null);
  const focus = useRef<Focus | null>(null);
  const requestSeq = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  /** 이 화면이 열린 뒤 삭제·탈퇴·접근 상실로 사라진 대화. 늦게 온 목록 응답도 이 대화 항목은 받지 않는다(SEC-r1 P1). */
  const goneConversations = useRef<ReadonlySet<string>>(new Set());
  /** 이 화면이 저장 ID 변화로 「제거됐다」고 본 메시지. 늦게 온 응답도 이 메시지는 받지 않는다(SEC-r2 P3).
   * 「현재 ids에 없음」이 아니라 「제거 전이를 본 id」 기준이라, ids가 아직 안 왔거나 갱신이 실패해도 목록을 숨기지 않는다. */
  const removedIds = useRef<ReadonlySet<string>>(new Set());
  const keepAccessible = (list: readonly SavedEntry[]) =>
    list.filter((e) => !goneConversations.current.has(e.conversationId) && !removedIds.current.has(e.messageId));
  const offline = connection === 'offline';

  const fetchFirst = useCallback(
    async (quiet: boolean) => {
      requestSeq.current += 1;
      const mine = requestSeq.current;
      if (!quiet) setPhase('loading');
      const result = await load(null);
      if (mine !== requestSeq.current) return;
      if (result.ok) {
        setItems(keepAccessible(result.value.items));
        setCursor(result.value.nextCursor);
        setPhase('ready');
        setMoreNote(null);
      } else if (!quiet) {
        setError(SAVED_COPY.loadFailed(loadFailureCause(result)));
        setPhase('error');
      }
    },
    [load],
  );

  // 진입: 헤더 h1에 포커스(화면 전환 규칙 §4-2), 뒤로 돌아왔으면 로드 뒤 방금 연 항목 링크로.
  useEffect(() => {
    focus.current = props.restoreFocusId == null ? null : { kind: 'id', id: props.restoreFocusId };
    root.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    void fetchFirst(false);
    // 마운트 1회(복원 대상은 진입 시점 값).
  }, []);

  // 저장 ID 변화(다른 기기 saved.changed·메시지 메뉴·삭제 프레임): 빠진 ID는 항목 제거, 새 ID는 첫 페이지 조용히 재조회. 낭독 없음.
  const prevIds = useRef(savedIds);
  useEffect(() => {
    const prev = prevIds.current;
    prevIds.current = savedIds;
    if (prev === undefined || savedIds === undefined || prev === savedIds) return;
    const gone = new Set([...prev].filter((id) => !savedIds.has(id)));
    // 다시 저장돼 ids에 나타난 id는 제거 기억에서 뺀다.
    removedIds.current = new Set([...removedIds.current, ...gone].filter((id) => !savedIds.has(id)));
    if (gone.size > 0) removeItems(gone);
    if ([...savedIds].some((id) => !prev.has(id) && !itemsRef.current.some((e) => e.messageId === id))) void fetchFirst(true);
    // removeItems는 렌더마다 새 함수지만 ref·setState만 쓴다.
  }, [savedIds, fetchFirst]);

  // 대화 삭제·탈퇴·접근 상실(공간 목록에서 빠지거나 left): 그 대화 항목을 로컬 목록에서 지운다(본문 잔존 0, TM-HTTP-24).
  // 다시 나타나면(재참여) 기억을 지우고 첫 페이지를 조용히 다시 받는다.
  const prevSpaces = useRef(props.spaces);
  useEffect(() => {
    const prev = prevSpaces.current;
    prevSpaces.current = props.spaces;
    if (props.spaces === undefined || prev === props.spaces) return;
    const live = new Set(props.spaces.filter((s) => s.left !== true).map((s) => s.id));
    const lost = (prev ?? []).filter((s) => s.left !== true && !live.has(s.id)).map((s) => s.id);
    const back = [...goneConversations.current].filter((id) => live.has(id));
    if (lost.length === 0 && back.length === 0) return;
    goneConversations.current = new Set([...[...goneConversations.current].filter((id) => !live.has(id)), ...lost]);
    if (lost.length > 0) setItems((current) => keepAccessible(current));
    if (back.length > 0) void fetchFirst(true);
    // keepAccessible은 ref만 읽는다.
  }, [props.spaces, fetchFirst]);

  // 연결 복귀(끊김 뒤 연결됨): 첫 페이지 재조회(B4).
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (offline) wasOffline.current = true;
    else if (connection === 'connected' && wasOffline.current) {
      wasOffline.current = false;
      setListNote(null);
      void fetchFirst(true);
    }
  }, [offline, connection, fetchFirst]);

  /** 항목 제거 + 포커스 이동(§2-16-8). 포커스가 사라지는 항목 밖이면 옮기지 않는다. */
  const removeItems = (ids: ReadonlySet<string>) => {
    removedIds.current = new Set([...removedIds.current, ...ids]);
    const current = itemsRef.current;
    if (!current.some((e) => ids.has(e.messageId))) return;
    const active = document.activeElement;
    const host = active instanceof HTMLElement ? active.closest<HTMLElement>('.saved-item') : null;
    const fromId = host?.dataset['savedId'];
    const next = current.filter((e) => !ids.has(e.messageId));
    if (fromId !== undefined && ids.has(fromId) && root.current?.contains(host ?? null) === true) {
      const kind = active instanceof HTMLElement && active.classList.contains('saved-unsave') ? 'unsave' : 'link';
      const at = current.findIndex((e) => e.messageId === fromId);
      const after = current.slice(at + 1).find((e) => !ids.has(e.messageId));
      const before = [...current.slice(0, at)].reverse().find((e) => !ids.has(e.messageId));
      const target = after ?? before;
      if (target !== undefined) focus.current = { kind, index: next.indexOf(target) };
      else if (cursor !== null) focus.current = { kind: 'h1' };
      else focus.current = { kind: 'empty' };
    }
    setItems(next);
    // 보이는 항목이 0이어도 서버에 더 있을 수 있다 — 빈 상태로 단정하지 않고 첫 페이지를 다시 받는다.
    if (next.length === 0 && cursor !== null) void fetchFirst(true);
  };

  useLayoutEffect(() => {
    const want = focus.current;
    if (want === null || phase === 'loading') return;
    const el = root.current;
    if (el === null) return;
    const target = focusTarget(el, want);
    if (want.kind === 'empty' && target === null && items.length > 0) return;
    focus.current = null;
    target?.focus();
  });

  const onUnsave = (messageId: string) => {
    if (offline) {
      setListNote(SAVED_COPY.offlineList);
      return;
    }
    if (busy.has(messageId)) return;
    setBusy((b) => new Set(b).add(messageId));
    setNotes((n) => new Map([...n].filter(([k]) => k !== messageId)));
    void unsave(messageId).then((result) => {
      setBusy((b) => without(b, messageId));
      if (result.ok) {
        announce(SAVED_COPY.unsaved);
        removeItems(new Set([messageId]));
      } else if (result.status === 404) {
        setListNote(SAVED_COPY.notFound);
        removeItems(new Set([messageId]));
      } else setNotes((n) => new Map(n).set(messageId, saveFailureNote(false, result)));
    });
  };

  const onMore = () => {
    if (offline) {
      setListNote(SAVED_COPY.offlineList);
      return;
    }
    if (more === 'loading' || cursor === null) return;
    setMore('loading');
    setMoreNote(null);
    const seq = requestSeq.current;
    void load(cursor).then((result) => {
      setMore('idle');
      if (seq !== requestSeq.current) return;
      if (!result.ok) {
        setMoreNote(SAVED_COPY.moreFailed(loadFailureCause(result)));
        return;
      }
      const known = new Set(itemsRef.current.map((e) => e.messageId));
      const added = keepAccessible(result.value.items).filter((e) => !known.has(e.messageId));
      if (added.length > 0) focus.current = { kind: 'link', index: itemsRef.current.length };
      setItems([...itemsRef.current, ...added]);
      setCursor(result.value.nextCursor);
    });
  };

  const retry = () => {
    root.current?.querySelector<HTMLElement>('h1')?.focus();
    void fetchFirst(false);
  };

  const spaceOf = (id: string) => props.spaces?.find((s) => s.id === id);
  // 나간 대화·목록에 없는 대화의 항목은 숨긴다(서버도 목록에서 뺀다). 미확정(로딩·오류)의 빈 공간 목록만 거르지 않는다 —
  // 확정된 빈 목록(마지막 대화 삭제)은 「접근 가능한 대화 0」이라 전부 숨긴다(SEC-r1 P1).
  const spacesSettled = props.listState === undefined ? (props.spaces?.length ?? 0) > 0 : props.listState === 'ready';
  const visible = items.filter((e) => {
    if (goneConversations.current.has(e.conversationId)) return false;
    const space = spaceOf(e.conversationId);
    if (space?.left === true) return false;
    if (space !== undefined) return true;
    return props.spaces === undefined || (!spacesSettled && props.spaces.length === 0);
  });
  const shown = visible.map((e) => {
    const m = props.messages?.find((x) => x.id === e.messageId);
    if (m?.deleted === true) return null;
    return m !== undefined && m.editedAt !== undefined && m.editedAt !== e.editedAt ? { ...e, body: m.body, editedAt: m.editedAt } : e;
  }).filter((e): e is SavedEntry => e !== null);
  const nameOf = (e: SavedEntry) => e.conversation.name ?? spaceOf(e.conversationId)?.name ?? '';

  return (
    <section ref={root} className="saved-screen" aria-labelledby={titleId}>
      <header className="conversation-header saved-header">
        {props.onBack !== undefined && (
          <button type="button" className="icon-button conversation-back" aria-label="뒤로" title="뒤로" onClick={props.onBack}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
              <path d="m10 3.5-4.5 4.5 4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        <h1 id={titleId} className="conversation-title saved-title" tabIndex={-1}>
          {SAVED_COPY.title}
        </h1>
      </header>
      <div className="saved-body">
        {phase === 'error' ? (
          <ErrorState message={error} onRetry={retry} />
        ) : phase === 'ready' && shown.length === 0 && cursor === null ? (
          <div className="saved-empty empty-state">
            <h2 tabIndex={-1}>{SAVED_COPY.emptyTitle}</h2>
            <p>{SAVED_COPY.emptyHint}</p>
          </div>
        ) : (
          <ul className="saved-list" role="list" aria-labelledby={titleId} aria-busy={phase === 'loading' || more === 'loading'}>
            {phase === 'loading'
              ? [0, 1, 2].map((i) => <li key={i} className="skeleton saved-skeleton" aria-hidden="true" />)
              : shown.map((e) => (
                  <SavedItem
                    key={e.messageId}
                    entry={e}
                    conversationName={nameOf(e)}
                    bot={e.authorKind === 'bot' || props.isBot?.(e.authorId) === true}
                    busy={busy.has(e.messageId)}
                    inert={offline || busy.has(e.messageId)}
                    note={notes.get(e.messageId) ?? null}
                    onOpen={props.onOpen}
                    onUnsave={onUnsave}
                  />
                ))}
          </ul>
        )}
        {listNote !== null && (
          <p className="saved-note saved-list-note" role="status">
            {listNote}
          </p>
        )}
        {phase === 'ready' && cursor !== null && (
          <div className="saved-more">
            {moreNote !== null && (
              <p className="saved-note" role="status">
                {moreNote}
              </p>
            )}
            <button
              type="button"
              className="btn btn-secondary saved-more-button"
              {...(offline || more === 'loading' ? { 'aria-disabled': true } : {})}
              {...(more === 'loading' ? { 'aria-busy': true } : {})}
              onClick={onMore}
            >
              {SAVED_COPY.more}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
