import { useId, useLayoutEffect, useRef } from 'react';
import type { Space, StatusBoardsSnapshot, StatusBoardView } from '../../data';
import { STATUS_BOARD_COPY } from '../../ui/copy.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { RETRY_LABEL } from '../../ui/copy.js';
import { Skeleton } from '../../ui/Skeleton.js';
import { loadFailureCause } from '../saved';
import { TriangleAlertIcon } from './icons.js';
import { StatusBoardRow, isFocusableItem, itemHref, rowFocusTarget } from './StatusBoardRow.js';
import type { StatusDismissHandler } from './StatusRowDismiss.js';
import { useLaneFocus, type StatusFocusLaneHandler } from './StatusRowFocus.js';
import { fullTime, groupItems, sortBoards, staleMinutes, summarize, updatedText } from './summarize.js';
import { useStatusLiveness } from './use-status-liveness.js';
import { StatusStages } from './StatusStages.js';
import { groupStages, stageOrder } from './stages.js';
import './status-board.css';

/** 방금 연(또는 포커스가 있던) 행 = 상태판 + 항목 id(STF2·STF3). */
export interface StatusFocusKey {
  readonly botUserId: string;
  readonly itemId: string;
  /** STF2: 열 때 그 행의 group과 그 group 항목 id 순서 — 돌아오면 화면이 다시 마운트되므로 키에 싣는다(메모리만). */
  readonly group?: string;
  readonly groupItems?: readonly string[];
  /** STF2 칸반 보기: 열 때 그 상태판 전체 항목의 렌더 순서(`stageOrder`, 종결된 요청 합성 키 포함, 메모리만). 있으면 group 대신 이 순서로 다음 → 이전. */
  readonly stageItems?: readonly string[];
}

export interface StatusBoardScreenProps {
  readonly view: StatusBoardsSnapshot;
  /** `GET /api/status-boards` 1회(확인 GET·「다시 시도」). */
  readonly refresh: () => Promise<void>;
  /** 링크 대상 판정(목록에 있고 `left !== true`)·「봇 대화 열기」 DM 찾기. */
  readonly spaces: readonly Space[];
  /** 행·「봇 대화 열기」 이동(같은 탭). key = 연 행(뒤로 돌아오면 그 링크로), DM 링크면 null. */
  readonly onOpen: (href: string, key: StatusFocusKey | null) => void;
  /** compact 머리 「뒤로」. 없으면 버튼 없음. */
  readonly onBack?: () => void;
  /** 뒤로 돌아왔을 때 포커스할 행(STF2). */
  readonly restoreFocus?: StatusFocusKey | null;
  /** 항목 「확인」(dismiss, UI_STATES §2-24-22). 없으면 버튼 없음. 404 뒤 재조회는 `refresh` 1회. */
  readonly onDismiss?: StatusDismissHandler;
  /** 진행 중 레인 「Orca에서 보기」(UI_STATES §2-24-24). compact·터치 우선이면 넘기지 않는다(버튼 없음). 404 뒤 재조회는 `refresh` 1회. */
  readonly onFocusLane?: StatusFocusLaneHandler | undefined;
  /** 보기(UI_STATES §2-24-23 G-282). 없으면 목록. */
  readonly display?: StatusDisplay;
  /** 보기 전환(「목록 | 단계」). 없으면 전환 버튼 0. 상태는 호출부 메모리(저장소·URL 0). */
  readonly onDisplayChange?: (display: StatusDisplay) => void;
}

/** /status 보기: 목록(§2-24-3) | 단계(접수 → 실행 중 → 종결, §2-24-23). */
export type StatusDisplay = 'list' | 'stages';
const DISPLAYS: readonly StatusDisplay[] = ['list', 'stages'];

type ScreenState = 'loading' | 'failed' | 'contract' | 'no_boards' | 'empty' | 'ready';

const linkSelector = (k: StatusFocusKey) => `[data-status-bot="${CSS.escape(k.botUserId)}"][data-status-item="${CSS.escape(k.itemId)}"] .status-row-link`;
const boardHeading = (bot: string) => `[data-status-board="${CSS.escape(bot)}"] h2`;
const groupLinkSelector = (bot: string, group: string, itemId: string) =>
  `[data-status-board="${CSS.escape(bot)}"] [data-status-group="${CSS.escape(group)}"] ${linkSelector({ botUserId: bot, itemId })}`;

/** 연 행 키에 그 행의 group·group 항목 id 순서(목록 보기) 또는 상태판 렌더 순서(칸반 보기)를 싣는다(STF2). */
function withGroup(key: StatusFocusKey, boards: readonly StatusBoardView[], display: StatusDisplay): StatusFocusKey {
  const items = boards.find((b) => b.botUserId === key.botUserId)?.items ?? [];
  if (display === 'stages') return Object.freeze({ ...key, stageItems: Object.freeze(stageOrder(items)) });
  const group = items.find((i) => i.id === key.itemId)?.group;
  return group === undefined ? key : Object.freeze({ ...key, group, groupItems: Object.freeze(items.filter((i) => i.group === group).map((i) => i.id)) });
}

/**
 * STF2 복귀 대상(현재 DOM): 연 행 링크 → 열 때 같은 group의 다음 링크 행 → 이전 링크 행(지금도 그 group에 있을 때만) → 상태판 h2.
 * 칸반 보기에서 연 키(stageItems)면 group 대신 열 때 렌더 순서(stageOrder)의 다음 → 이전 링크 항목 → 상태판 h2.
 * 없으면 null(호출부가 h1). group이 없는 키면 연 행 링크 → 상태판 h2.
 */
function restoreTarget(el: HTMLElement, key: StatusFocusKey): HTMLElement | null {
  const exact = el.querySelector<HTMLElement>(linkSelector(key));
  if (exact !== null) return exact;
  if (key.stageItems !== undefined) return stageSibling(el, key, key.stageItems) ?? el.querySelector<HTMLElement>(boardHeading(key.botUserId));
  const { group, groupItems: order = [] } = key;
  const at = order.indexOf(key.itemId);
  const candidates = group === undefined || at < 0 ? [] : [...order.slice(at + 1), ...order.slice(0, at).reverse()];
  const sibling = candidates.map((id) => el.querySelector<HTMLElement>(groupLinkSelector(key.botUserId, group ?? '', id))).find((t) => t !== null);
  return sibling ?? el.querySelector<HTMLElement>(boardHeading(key.botUserId));
}

/** 칸반 보기 STF2: 열 때 순서에서 연 항목 다음 → 이전(가까운 순)으로 지금 DOM에 링크가 있는 첫 항목. */
function stageSibling(el: HTMLElement, key: StatusFocusKey, order: readonly string[]): HTMLElement | null {
  const at = order.indexOf(key.itemId);
  if (at < 0) return null;
  const candidates = [...order.slice(at + 1), ...order.slice(0, at).reverse()];
  return candidates.map((id) => el.querySelector<HTMLElement>(linkSelector({ botUserId: key.botUserId, itemId: id }))).find((t) => t !== null) ?? null;
}

/** 상태판별 포커스 가능한 행(링크 또는 번호 칩) id(STF3 대체 대상 판정용). 단계 보기는 종결된 요청 행(합성 키, 링크만)도 포함. */
function focusableOrder(boards: readonly StatusBoardView[], reachable: (id: string) => boolean, display: StatusDisplay): ReadonlyMap<string, readonly string[]> {
  return new Map(
    boards.map((b) => {
      const items = b.items.filter((i) => isFocusableItem(i, reachable)).map((i) => i.id);
      const closed = display === 'stages' ? groupStages(b.items).requests.filter((r) => r.item === null && reachable(r.link.conversationId)).map((r) => r.key) : [];
      return [b.botUserId, [...items, ...closed]];
    }),
  );
}

/** 상태판별 전체 항목 id의 렌더 순서(group 섹션 순, 칸반 보기는 요청 → 레인 → 완료 → 실패 순) — 포커스 대상이 없던 행(「확인」만 있는 행)도 위치를 찾는다(STF3). */
function renderOrder(boards: readonly StatusBoardView[], display: StatusDisplay): ReadonlyMap<string, readonly string[]> {
  return new Map(boards.map((b) => [b.botUserId, display === 'stages' ? stageOrder(b.items) : groupItems(b.items).flatMap((g) => g.items.map((i) => i.id))]));
}

/**
 * CMP-45 「진행 현황」 화면(UI_STATES §2-24-3·§2-24-5): 상태판 → group 섹션 → 행. 갱신은 데이터 소스(WS 프레임·재연결 GET) +
 * 생존 확인 GET(use-status-liveness)뿐 — 새 폴링 0. 포커스 규칙 §2-24-6(body 금지), 낭독 §2-24-7(단일 낭독기).
 */
export function StatusBoardScreen(props: StatusBoardScreenProps) {
  const { view, refresh, spaces } = props;
  const display = props.display ?? 'list';
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  const boards = view.boards === undefined ? undefined : sortBoards(view.boards);
  const summary = summarize(boards ?? []);
  const { now, stale } = useStatusLiveness(view.boards, refresh);
  const laneFocus = useLaneFocus(props.onFocusLane, view.boards, () => void refresh());
  const reachable = (id: string) => spaces.some((s) => s.id === id && s.left !== true);
  const botDm = (bot: string) => spaces.find((s) => s.kind === 'dm' && s.botUserId === bot && s.left !== true);

  const state: ScreenState =
    boards === undefined
      ? view.error === null
        ? 'loading'
        : view.error.kind === 'contract'
          ? 'contract'
          : 'failed'
      : boards.length === 0
        ? 'no_boards'
        : summary.open === 0
          ? 'empty'
          : 'ready';

  // 끊김 줄 분 수는 진입 때 값으로 고정(§2-24-7 반복 낭독 방지). 끊김이 풀리면 잊는다.
  const staleSince = useRef<ReadonlyMap<string, number>>(new Map());
  staleSince.current = new Map(
    (boards ?? []).filter((b) => stale.has(b.botUserId)).map((b) => [b.botUserId, staleSince.current.get(b.botUserId) ?? staleMinutes(b, now)]),
  );

  // STF1·STF2: 열 때 h1, 뒤로 돌아온 행이 있으면 그 링크(목록이 생긴 뒤 1회).
  const restorePending = useRef(props.restoreFocus ?? null);
  const mounted = useRef(false);
  /** 포커스가 있던 행(링크 또는 번호 칩, STF3). */
  const lastFocus = useRef<StatusFocusKey | null>(null);
  const prevItems = useRef<ReadonlyMap<string, readonly string[]>>(new Map());
  const prevBoards = useRef<readonly string[]>([]);
  useLayoutEffect(() => {
    const el = root.current;
    if (el === null) return;
    const links = focusableOrder(boards ?? [], reachable, display);
    const order = (boards ?? []).map((b) => b.botUserId);
    const pending = restorePending.current;
    if (pending !== null && boards !== undefined) {
      restorePending.current = null;
      const target = restoreTarget(el, pending);
      if (target !== null) {
        target.focus({ preventScroll: true });
        mounted.current = true;
      }
    }
    if (!mounted.current) {
      mounted.current = true;
      el.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    }
    const want = lastFocus.current;
    const active = document.activeElement;
    if (want !== null && (active === null || active === document.body)) {
      const same = rowFocusTarget(el, want);
      let target: HTMLElement | null = same;
      if (target === null) {
        const before = prevItems.current.get(want.botUserId) ?? [];
        const now = links.get(want.botUserId) ?? [];
        const at = before.indexOf(want.itemId);
        const after = at < 0 ? [] : before.slice(at + 1);
        const prior = at < 0 ? [] : before.slice(0, at).reverse();
        const nextId = [...after, ...prior].find((id) => now.includes(id));
        if (nextId !== undefined) target = rowFocusTarget(el, { botUserId: want.botUserId, itemId: nextId });
        target ??= el.querySelector<HTMLElement>(boardHeading(want.botUserId));
        if (target === null) {
          const pos = prevBoards.current.indexOf(want.botUserId);
          const nextBoard = [...prevBoards.current.slice(pos + 1), ...prevBoards.current.slice(0, Math.max(0, pos)).reverse()].find((b) => order.includes(b));
          target = nextBoard === undefined ? null : el.querySelector<HTMLElement>(boardHeading(nextBoard));
          target ??= order.length === 0 ? el.querySelector<HTMLElement>('.status-empty h2') : null;
          target ??= el.querySelector<HTMLElement>('h1');
        }
      }
      target?.focus({ preventScroll: true });
      const host = target?.closest<HTMLElement>('[data-status-item]');
      lastFocus.current =
        host !== null && host !== undefined && target?.matches('.status-row-link, .status-row-copy') === true
          ? { botUserId: host.dataset['statusBot'] ?? '', itemId: host.dataset['statusItem'] ?? '' }
          : null;
    }
    prevItems.current = renderOrder(boards ?? [], display);
    prevBoards.current = order;
  });

  const retry = () => {
    root.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    void refresh();
  };

  const open = (href: string, key: StatusFocusKey | null) => props.onOpen(href, key === null ? null : withGroup(key, boards ?? [], display));

  const renderBoard = (board: StatusBoardView) => {
    const headingId = `${titleId}-${board.botUserId}`;
    const dm = botDm(board.botUserId);
    const minutes = staleSince.current.get(board.botUserId);
    return (
      <section key={board.botUserId} className="status-board-card" aria-labelledby={headingId} data-status-board={board.botUserId}>
        <div className="status-board-head">
          <h2 id={headingId} className="status-board-title" tabIndex={-1} title={board.title}>
            {board.title}
          </h2>
          <time className="status-board-updated" dateTime={board.updatedAt} title={fullTime(board.updatedAt)}>
            {updatedText(board.updatedAt, now)}
          </time>
        </div>
        {minutes !== undefined && (
          <div className="status-stale" role="status">
            <span className="status-stale-glyph">
              <TriangleAlertIcon />
            </span>
            <span className="status-stale-text">
              <strong>{STATUS_BOARD_COPY.staleTitle}</strong> {STATUS_BOARD_COPY.staleBody(minutes)}
            </span>
            {dm !== undefined && (
              <a
                className="status-stale-link"
                href={`/c/${encodeURIComponent(dm.id)}`}
                onClick={(e) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  open(`/c/${encodeURIComponent(dm.id)}`, null);
                }}
              >
                {STATUS_BOARD_COPY.openBotDm}
              </a>
            )}
          </div>
        )}
        {display === 'stages' ? (
          <StatusStages
            board={board}
            clock={minutes === undefined ? now : Math.min(now, Date.parse(board.updatedAt))}
            reachable={reachable}
            onOpen={open}
            {...(props.onDismiss === undefined ? {} : { onDismiss: props.onDismiss, onDismissGone: () => void refresh() })}
            {...(laneFocus === undefined ? {} : { laneFocus })}
          />
        ) : (
          groupItems(board.items).map((g) => (
          <div key={g.group} className="status-group" data-status-group={g.group}>
            <h3 className="status-group-title" title={g.group}>
              {g.group}
            </h3>
            <ul className="status-list" role="list">
              {g.items.map((item) => (
                <StatusBoardRow
                  key={item.id}
                  botUserId={board.botUserId}
                  item={item}
                  now={now}
                  href={itemHref(item, reachable)}
                  onOpen={open}
                  {...(props.onDismiss === undefined ? {} : { onDismiss: props.onDismiss, onDismissGone: () => void refresh() })}
                  {...(laneFocus === undefined ? {} : { laneFocus })}
                />
              ))}
            </ul>
          </div>
          ))
        )}
      </section>
    );
  };

  const failureMessage =
    view.error === null ? null : view.error.kind === 'contract' ? STATUS_BOARD_COPY.contract : STATUS_BOARD_COPY.loadFailed(loadFailureCause(view.error.failure));
  const refreshMessage =
    view.error === null ? null : STATUS_BOARD_COPY.refreshFailed(view.error.kind === 'contract' ? STATUS_BOARD_COPY.contract : loadFailureCause(view.error.failure));

  const summaryLine = (state === 'ready' || (boards !== undefined && summary.open > 0)) && (
    <p className="status-summary">{summary.alert > 0 ? STATUS_BOARD_COPY.summaryAlert(summary.open, summary.alert) : STATUS_BOARD_COPY.summary(summary.open)}</p>
  );
  const onDisplayChange = props.onDisplayChange;
  // 전환은 바꿀 내용이 있을 때만(ready·empty). 두 보기에서 같은 자리라 누른 뒤 포커스가 그 버튼에 남는다(aria-pressed만 바뀜).
  const toggle =
    onDisplayChange === undefined || (state !== 'ready' && state !== 'empty') ? null : (
      <div className="status-view-toggle" role="group" aria-label={STATUS_BOARD_COPY.viewGroup}>
        {DISPLAYS.map((d) => (
          <button key={d} type="button" aria-pressed={display === d} onClick={() => onDisplayChange(d)}>
            {d === 'list' ? STATUS_BOARD_COPY.viewList : STATUS_BOARD_COPY.viewStages}
          </button>
        ))}
      </div>
    );

  return (
    <div
      ref={root}
      className="saved-screen status-board"
      data-state={state}
      {...(onDisplayChange === undefined ? {} : { 'data-view': display })}
      onFocus={(ev) => {
        const t = ev.target instanceof HTMLElement ? ev.target : null;
        // 「확인」 버튼도 추적한다 — 204로 행이 사라지면 STF3 대체 순서(다음 행 링크 → 칩, 다음 행 「확인」 아님)로 옮긴다.
        // 「Orca에서 보기」는 레인이 끝나 버튼만 사라지면 같은 항목 링크로.
        const host = t?.matches('.status-row-link, .status-row-copy, .status-row-focus, .status-row-dismiss') === true ? t.closest<HTMLElement>('[data-status-item]') : null;
        lastFocus.current = host === null || host === undefined ? null : { botUserId: host.dataset['statusBot'] ?? '', itemId: host.dataset['statusItem'] ?? '' };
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
          {STATUS_BOARD_COPY.title}
        </h1>
      </header>
      {toggle === null ? (
        summaryLine
      ) : (
        <div className="status-view-bar">
          {summaryLine}
          {toggle}
        </div>
      )}
      {boards !== undefined && refreshMessage !== null && (
        <p className="status-refresh-note" role="status">
          <span>{refreshMessage}</span>
          <button type="button" className="btn btn-secondary" onClick={retry}>
            {RETRY_LABEL}
          </button>
        </p>
      )}
      <div className="saved-body status-board-body" {...(state === 'loading' ? { 'aria-busy': true } : {})}>
        {state === 'loading' && <Skeleton variant="rows" heading count={3} busy={false} className="status-skeleton" itemClassName="status-skeleton-row" />}
        {(state === 'failed' || state === 'contract') && failureMessage !== null && <ErrorState message={failureMessage} onRetry={retry} />}
        {state === 'no_boards' && (
          <div className="saved-empty empty-state status-empty">
            <h2 tabIndex={-1}>{STATUS_BOARD_COPY.noBoardsTitle}</h2>
            <p>{STATUS_BOARD_COPY.noBoardsBody}</p>
          </div>
        )}
        {state === 'empty' && (
          <div className="saved-empty empty-state status-empty">
            <h2 tabIndex={-1}>{STATUS_BOARD_COPY.emptyTitle}</h2>
            <p>{STATUS_BOARD_COPY.emptyBody}</p>
          </div>
        )}
        {(state === 'ready' || state === 'empty') && boards !== undefined && <div className="status-boards">{boards.map(renderBoard)}</div>}
      </div>
    </div>
  );
}
