import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ActionResult, ConnectionState, ListState, Message, Space } from '../../data/index.js';
import type { UnreadLoader } from './loader.js';
import { ERROR_COPY, UNREADS_COPY } from '../../ui/copy.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { loadFailureCause } from '../saved';
import { Skeleton } from '../../ui/Skeleton.js';
import { UnreadGroup } from './UnreadGroup.js';
import { needsRoots, unreadOf, useUnreadGroups } from './use-unread-groups.js';
import './unreads.css';

export interface UnreadsScreenProps {
  readonly spaces: readonly Space[];
  readonly listState?: ListState;
  /** 스레드 원문 요약용(현재 스냅숏 메시지). */
  readonly messages?: readonly Message[];
  readonly connection: ConnectionState;
  /** 그룹 요청 큐 — 데이터 소스 수명에 하나(AppShell, Codex r1 P2-5). */
  readonly loader: UnreadLoader;
  /** Snapshot.unreadsRevision — 대화별 메시지 변경·늦은 이름 세대(Codex r1 P2-4·P2-6). */
  readonly revision?: ReadonlyMap<string, number>;
  /** Snapshot.unreadsEpoch — snapshot 재초기화(410) 세대. */
  readonly epoch?: number;
  readonly markRead: (conversationId: string, seq: number) => Promise<ActionResult<null>>;
  readonly announce: (text: string) => void;
  /** 항목 열기(같은 탭 이동). */
  readonly onOpen: (href: string, messageId: string) => void;
  /** 항목을 열기 직전, 그 그룹과 현재 그룹 순서를 알린다(뒤로 포커스 폴백용, `restoreGroup`). */
  readonly onOpenGroup?: (group: { readonly id: string; readonly order: readonly string[] }) => void;
  /** 뒤로 돌아왔을 때 포커스를 돌려줄 항목(방금 연 메시지 id). */
  readonly restoreFocusId?: string | null;
  /** 방금 연 항목의 그룹(대화 id)과 그때의 그룹 순서 — 항목·그룹이 사라졌을 때 다음→이전 그룹 h2로 포커스(§2-18-7). */
  readonly restoreGroup?: { readonly id: string; readonly order: readonly string[] } | null;
  /** compact 헤더 「뒤로」(사이드바로). */
  readonly onBack?: () => void;
  readonly isBot?: (userId: string) => boolean;
  /** 대화 목록 다시 읽기(사이드바 「다시 시도」와 같은 경로) — 목록 오류 상태의 「다시 시도」. */
  readonly onRetryList?: () => void;
}

/** 화면 본문 상태 — 서로 배타(UI_STATES §2-18-5). 확정 빈 상태는 목록을 실제로 받았을 때만. */
type UnreadsView = 'loading' | 'list-error' | 'empty' | 'groups';

/** 목록을 아직 못 받았으면(로딩·오류) 그룹 수와 무관하게 그 상태, 받았으면 그룹 유무로 빈/그룹. `listState` 생략은 받은 목록(사이드바와 같은 기본값). */
function viewOf(listState: ListState | undefined, spaces: readonly Space[], groupCount: number): UnreadsView {
  if (spaces.length === 0 && listState === 'loading') return 'loading';
  if (spaces.length === 0 && listState === 'error') return 'list-error';
  return groupCount === 0 ? 'empty' : 'groups';
}

const without = (set: ReadonlySet<string>, v: string): ReadonlySet<string> => new Set([...set].filter((x) => x !== v));

/** 그룹 순서: 처음 받은 시점의 최신 안 읽은 원문 시각 내림차순, 열려 있는 동안 고정 — 새 그룹은 끝에(스크롤 보존, §2-18-2). */
function useStableOrder(paged: readonly Space[], newestOf: (id: string) => string, settled: (space: Space) => boolean): readonly Space[] {
  const order = useRef<readonly string[]>([]);
  const known = paged.filter((s) => order.current.includes(s.id)).sort((a, b) => order.current.indexOf(a.id) - order.current.indexOf(b.id));
  const fresh = paged.filter((s) => !order.current.includes(s.id)).sort((a, b) => newestOf(b.id).localeCompare(newestOf(a.id)));
  const ready = fresh.every(settled);
  useEffect(() => {
    if (ready && fresh.length > 0) order.current = [...order.current, ...fresh.map((s) => s.id)];
  });
  return [...known, ...fresh];
}

/** CMP-39 「새 글」 화면(UI_STATES §2-18). 여는 것만으로는 읽음 처리 0 — 「읽음으로 표시」만 보낸다. */
export function UnreadsScreen(props: UnreadsScreenProps) {
  const { spaces, connection, announce } = props;
  const titleId = useId();
  const root = useRef<HTMLElement>(null);
  const groups = useUnreadGroups(spaces, connection, props.loader, { revision: props.revision, epoch: props.epoch });
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [offlineNote, setOfflineNote] = useState(false);
  /** 「읽음으로 표시」는 연결됨일 때만(§2-18-3) — 따라잡기·재연결 중 읽음 쓰기는 데이터 계층도 보류한다(flushReads). */
  const canWrite = connection === 'connected';
  /** 그룹이 자리 잡았는가 — 새 답글만 그룹은 원글 요청이 없어 바로 자리 잡는다. */
  const settledGroup = (s: Space) => !needsRoots(s) || groups.cache.has(s.id) || groups.status.get(s.id)?.kind === 'error';
  const ordered = useStableOrder(groups.paged, (id) => groups.cache.get(id)?.messages.at(-1)?.createdAt ?? '', settledGroup);
  const focusWant = useRef<string | null>(props.restoreFocusId ?? null);
  const groupWant = useRef(props.restoreGroup ?? null);
  const lastGroups = useRef<readonly string[]>([]);
  const focusedGroup = useRef<string | null>(null);
  /** 「대화 n개 더」 뒤 포커스할 그룹 위치(새로 붙은 첫 그룹 h2, §2-18-2). */
  const focusMoreAt = useRef<number | null>(null);
  /** 「읽음으로 표시」를 누른 그룹 — 원글이 0이 되어 버튼이 사라지고 그룹(스레드 행)이 남으면 그 h2로 포커스(§2-18-3). */
  const markedGroup = useRef<string | null>(null);

  // 진입: 헤더 h1에 먼저 포커스(§4-2). 뒤로 돌아왔으면 방금 연 항목이 그려질 때 그 링크로 옮긴다 — 그새 읽혀 사라졌으면 h1에 남는다(body 금지).
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    // 마운트 1회.
  }, []);
  useEffect(() => {
    if (canWrite) setOfflineNote(false);
  }, [canWrite]);

  // 포커스 복원(뒤로) · 사라진 그룹 안 포커스는 다음 → 이전 그룹 제목 → 빈 상태 제목(body 금지, §2-18-3).
  useLayoutEffect(() => {
    const el = root.current;
    if (el === null) return;
    const ids = ordered.map((s) => s.id);
    if (focusWant.current !== null) {
      const link = el.querySelector<HTMLElement>(`[data-unread-id="${CSS.escape(focusWant.current)}"] a`);
      if (link !== null) {
        focusWant.current = null;
        link.focus();
      }
    }
    // 열었던 항목이 사라졌다 — 모든 그룹이 자리 잡은 뒤 그 그룹 h2 → 다음 → 이전 그룹 h2(둘 다 없으면 h1 유지, §2-18-7).
    const want = groupWant.current;
    if (focusWant.current !== null && want !== null && ids.length > 0 && ordered.every(settledGroup)) {
      focusWant.current = null;
      groupWant.current = null;
      const at = want.order.indexOf(want.id);
      const around = at < 0 ? [] : [...want.order.slice(at + 1), ...want.order.slice(0, at).reverse()];
      const target = [want.id, ...around].find((id) => ids.includes(id));
      if (target !== undefined) el.querySelector<HTMLElement>(`[data-group-id="${CSS.escape(target)}"] h2`)?.focus();
    }
    const moreAt = focusMoreAt.current;
    if (moreAt !== null && ordered[moreAt] !== undefined) {
      focusMoreAt.current = null;
      el.querySelector<HTMLElement>(`[data-group-id="${CSS.escape(ordered[moreAt].id)}"] h2`)?.focus();
    }
    const gone = focusedGroup.current;
    if (gone !== null && !ids.includes(gone) && !el.contains(document.activeElement)) {
      const at = lastGroups.current.indexOf(gone);
      const target = [...lastGroups.current.slice(at + 1), ...lastGroups.current.slice(0, at).reverse()].find((id) => ids.includes(id));
      focusedGroup.current = null;
      const next = target === undefined ? null : el.querySelector<HTMLElement>(`[data-group-id="${CSS.escape(target)}"] h2`);
      (next ?? el.querySelector<HTMLElement>('.unreads-empty h2') ?? el.querySelector<HTMLElement>('h1'))?.focus();
    }
    const marked = markedGroup.current;
    if (marked !== null && (!ids.includes(marked) || el.querySelector(`[data-group-id="${CSS.escape(marked)}"] .unreads-mark-read`) === null)) {
      markedGroup.current = null;
      if (ids.includes(marked) && document.activeElement === document.body) el.querySelector<HTMLElement>(`[data-group-id="${CSS.escape(marked)}"] h2`)?.focus();
    }
    lastGroups.current = ids;
  });

  const onMarkRead = (space: Space, seq: number) => {
    if (!canWrite) {
      setOfflineNote(true);
      return;
    }
    if (busy.has(space.id)) return;
    setBusy((b) => new Set(b).add(space.id));
    markedGroup.current = space.id;
    setNotes((n) => new Map([...n].filter(([k]) => k !== space.id)));
    void props.markRead(space.id, seq).then((result) => {
      setBusy((b) => without(b, space.id));
      if (result.ok) announce(UNREADS_COPY.markedRead);
      // 결과 미확인(timedOut)은 실패를 단정하지 않는다 — 데이터 계층이 목록을 다시 읽어 맞춘다(§2-18-3, G-119).
      else if (result.status === 'network' && result.timedOut === true) setNotes((n) => new Map(n).set(space.id, UNREADS_COPY.markReadUnconfirmed));
      else setNotes((n) => new Map(n).set(space.id, UNREADS_COPY.markReadFailed(loadFailureCause(result))));
    });
  };

  /** 끊김·따라잡기 중 그룹 다시 시도·「대화 n개 더」는 요청 0 + G-134(§2-18-5, UNREAD-AC-08). */
  const onRetry = (id: string) => {
    if (!canWrite) {
      setOfflineNote(true);
      return;
    }
    groups.retry(id);
  };
  const onMore = () => {
    if (!canWrite) {
      setOfflineNote(true);
      return;
    }
    focusMoreAt.current = ordered.length;
    groups.more();
  };

  const findMessage = (id: string) => props.messages?.find((m) => m.id === id) ?? [...groups.cache.values()].flatMap((c) => c.messages).find((m) => m.id === id);
  const view = viewOf(props.listState, spaces, ordered.length);

  return (
    <section
      ref={root}
      className="saved-screen unreads-screen"
      aria-labelledby={titleId}
      onFocus={(e) => {
        const group = (e.target as HTMLElement).closest<HTMLElement>('[data-group-id]');
        focusedGroup.current = group?.dataset['groupId'] ?? null;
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
          {UNREADS_COPY.title}
        </h1>
      </header>
      <div className="saved-body" {...(view === 'loading' ? { 'aria-busy': true } : {})}>
        {offlineNote && (
          <p className="saved-note saved-list-note" role="status">
            {UNREADS_COPY.offline}
          </p>
        )}
        {view === 'loading' ? (
          <Skeleton variant="rows" count={2} heading busy={false} itemClassName="saved-skeleton" className="unreads-skeleton" />
        ) : view === 'list-error' ? (
          <ErrorState message={ERROR_COPY.network} {...(props.onRetryList === undefined ? {} : { onRetry: props.onRetryList })} />
        ) : view === 'empty' ? (
          <div className="saved-empty unreads-empty empty-state">
            <h2 tabIndex={-1}>{UNREADS_COPY.emptyTitle}</h2>
            <p>{UNREADS_COPY.emptyHint}</p>
          </div>
        ) : (
          ordered.map((space) => (
            <UnreadGroup
              key={space.id}
              space={space}
              unread={unreadOf(groups.cache.get(space.id), space)}
              status={groups.status.get(space.id)}
              findMessage={findMessage}
              offline={!canWrite}
              busy={busy.has(space.id)}
              note={notes.get(space.id) ?? null}
              {...(props.isBot === undefined ? {} : { isBot: props.isBot })}
              onOpen={(href, messageId) => {
                props.onOpenGroup?.({ id: space.id, order: ordered.map((s) => s.id) });
                props.onOpen(href, messageId);
              }}
              onMarkRead={onMarkRead}
              onRetry={onRetry}
            />
          ))
        )}
        {view === 'groups' && groups.remaining > 0 && (
          <div className="saved-more">
            <button type="button" className="btn btn-secondary saved-more-button" {...(canWrite ? {} : { 'aria-disabled': true })} onClick={onMore}>
              {UNREADS_COPY.moreConversations(groups.remaining)}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
