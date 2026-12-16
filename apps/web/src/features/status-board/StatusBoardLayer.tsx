import { useEffect, useId, useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import type { Space, StatusBoardsSnapshot, StatusBoardView } from '../../data';
import { COLLAPSED_LABEL_SEPARATOR, STATUS_BOARD_COPY } from '../../ui/copy.js';
import { CirclePlayIcon, CircleXIcon, TriangleAlertIcon } from './icons.js';
import type { StatusFocusKey } from './StatusBoardScreen.js';
import { StatusBoardRow, itemHref } from './StatusBoardRow.js';
import { groupItems, isOpenItem, sortBoards, staleMinutes, summarize, type StatusSummary } from './summarize.js';
import { useStatusLiveness } from './use-status-liveness.js';
import './status-board.css';

export interface StatusBoardLayerProps {
  readonly view: StatusBoardsSnapshot;
  /** `GET /api/status-boards` 1회(생존 확인 GET — 레이어가 보이는 동안만). */
  readonly refresh: () => Promise<void>;
  /** 링크 대상 판정(목록에 있고 `left !== true`)·「봇 대화 열기」 DM 찾기. */
  readonly spaces: readonly Space[];
  readonly expanded: boolean;
  readonly onExpandedChange: (next: boolean) => void;
  /** 「이 세션에서 숨기기」. */
  readonly onHide: () => void;
  /** 「전체 보기」 → `/status`. */
  readonly onViewAll: () => void;
  /** 행·「봇 대화 열기」 이동(같은 탭). */
  readonly onOpen: (href: string, key: StatusFocusKey | null) => void;
}

/** 레이어가 사라질 때 포커스 대상: 사이드바 「진행 현황」 행 → 「새 글」 → 「검색」(AC-24·27, STF5와 같음). */
function sidebarTarget(nav: Element | null | undefined): HTMLElement | null {
  return nav?.querySelector<HTMLElement>('.sidebar-status') ?? nav?.querySelector<HTMLElement>('.sidebar-unreads') ?? nav?.querySelector<HTMLElement>('.sidebar-search-nav') ?? null;
}

const plainClick = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
const linkSelector = (k: StatusFocusKey) => `[data-status-bot="${CSS.escape(k.botUserId)}"][data-status-item="${CSS.escape(k.itemId)}"] .status-row-link`;
const sameKey = (a: StatusFocusKey, b: StatusFocusKey) => a.botUserId === b.botUserId && a.itemId === b.itemId;

/**
 * CMP-45 2단계 「진행 현황」 레이어(UI_STATES §2-24-14–§2-24-16, ★C 사이드바 하단 고정 카드). 미완료 ≥ 1일 때만 보인다.
 * 접힘 「진행 n · 실패 m」 ↔ 펼침(미완료 행만, `StatusBoardRow` 재사용). 패널은 접힘 버튼의 다음 DOM 형제(포털 0), 비모달.
 * 보는 중 `open`이 0이 돼 사라지면 안에 있던 포커스를 사이드바 행으로 옮긴다(AC-27 — body 금지).
 */
export function StatusBoardLayer(props: StatusBoardLayerProps) {
  const boards = props.view.boards;
  const summary = summarize(boards ?? []);
  const shown = boards !== undefined && summary.open > 0;
  const section = useRef<HTMLElement>(null);
  const nav = useRef<Element | null>(null);
  const inside = useRef(false);
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const el = section.current;
      inside.current = el !== null && e.target instanceof Node && el.contains(e.target);
      if (el !== null) nav.current = el.closest('nav');
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);
  useLayoutEffect(() => {
    if (shown || !inside.current) return;
    inside.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) sidebarTarget(nav.current)?.focus({ preventScroll: true });
  }, [shown]);
  if (!shown) return null;
  return <LayerBody {...props} boards={boards} summary={summary} section={section} />;
}

interface LayerBodyProps extends StatusBoardLayerProps {
  readonly boards: readonly StatusBoardView[];
  readonly summary: StatusSummary;
  readonly section: RefObject<HTMLElement | null>;
}

function LayerBody(props: LayerBodyProps) {
  const { summary, section, expanded, onExpandedChange, spaces } = props;
  const panelId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const { now, stale } = useStatusLiveness(props.boards, props.refresh);
  const reachable = (id: string) => spaces.some((s) => s.id === id && s.left !== true);
  const botDm = (bot: string) => spaces.find((s) => s.kind === 'dm' && s.botUserId === bot && s.left !== true);
  const openBoards = sortBoards(props.boards)
    .map((board) => ({ board, items: board.items.filter(isOpenItem) }))
    .filter((b) => b.items.length > 0);
  const links: readonly StatusFocusKey[] = openBoards.flatMap(({ board, items }) =>
    items.filter((i) => itemHref(i, reachable) !== null).map((i) => ({ botUserId: board.botUserId, itemId: i.id })),
  );
  const anyStale = props.boards.some((b) => stale.has(b.botUserId));

  // 끊김 줄 분 수는 진입 때 값으로 고정(§2-24-7 반복 낭독 방지).
  const staleSince = useRef<ReadonlyMap<string, number>>(new Map());
  staleSince.current = new Map(props.boards.filter((b) => stale.has(b.botUserId)).map((b) => [b.botUserId, staleSince.current.get(b.botUserId) ?? staleMinutes(b, now)]));

  // 펼침 → 포커스 = 「전체 보기」(접힘 버튼으로 펼쳤을 때만).
  const focusOnExpand = useRef(false);
  useLayoutEffect(() => {
    if (!expanded || !focusOnExpand.current) return;
    focusOnExpand.current = false;
    section.current?.querySelector<HTMLElement>('.status-layer-viewall')?.focus({ preventScroll: true });
  }, [expanded, section]);

  // 바깥 pointerdown → 접힘(포커스 이동 0).
  useEffect(() => {
    if (!expanded) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || section.current?.contains(e.target) !== true) onExpandedChange(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [expanded, onExpandedChange, section]);

  // STF3(패널): 포커스 행이 빠진 프레임 → 다음 링크 행 → 이전 → 「전체 보기」.
  const lastFocus = useRef<StatusFocusKey | null>(null);
  const prevLinks = useRef<readonly StatusFocusKey[]>([]);
  useLayoutEffect(() => {
    const el = section.current;
    const want = lastFocus.current;
    const active = document.activeElement;
    if (el !== null && expanded && want !== null && (active === null || active === document.body)) {
      const at = prevLinks.current.findIndex((k) => sameKey(k, want));
      const after = at < 0 ? [] : prevLinks.current.slice(at + 1);
      const before = at < 0 ? [] : prevLinks.current.slice(0, at).reverse();
      const next = [want, ...after, ...before].find((k) => links.some((l) => sameKey(l, k)));
      const target = (next === undefined ? null : el.querySelector<HTMLElement>(linkSelector(next))) ?? el.querySelector<HTMLElement>('.status-layer-viewall');
      target?.focus({ preventScroll: true });
      lastFocus.current = next ?? null;
    }
    prevLinks.current = links;
  });

  const collapse = () => {
    toggle.current?.focus({ preventScroll: true });
    onExpandedChange(false);
  };
  const open = (href: string, key: StatusFocusKey | null) => {
    toggle.current?.focus({ preventScroll: true });
    onExpandedChange(false);
    props.onOpen(href, key);
  };

  const renderBoard = ({ board, items }: (typeof openBoards)[number]) => {
    const dm = botDm(board.botUserId);
    const minutes = staleSince.current.get(board.botUserId);
    const dmHref = dm === undefined ? null : `/c/${encodeURIComponent(dm.id)}`;
    return (
      <div key={board.botUserId} className="status-layer-board" data-status-board={board.botUserId}>
        {openBoards.length >= 2 && (
          <h3 className="status-layer-board-title" title={board.title}>
            {board.title}
          </h3>
        )}
        {minutes !== undefined && (
          <div className="status-stale" role="status">
            <span className="status-stale-glyph">
              <TriangleAlertIcon />
            </span>
            <span className="status-stale-text">
              <strong>{STATUS_BOARD_COPY.staleTitle}</strong> {STATUS_BOARD_COPY.staleBody(minutes)}
            </span>
            {dmHref !== null && (
              <a
                className="status-stale-link"
                href={dmHref}
                onClick={(e) => {
                  if (!plainClick(e)) return;
                  e.preventDefault();
                  open(dmHref, null);
                }}
              >
                {STATUS_BOARD_COPY.openBotDm}
              </a>
            )}
          </div>
        )}
        {groupItems(items).map((g) => (
          <div key={g.group} className="status-group">
            <h4 className="status-group-title" title={g.group}>
              {g.group}
            </h4>
            <ul className="status-list" role="list">
              {g.items.map((item) => (
                <StatusBoardRow key={item.id} botUserId={board.botUserId} item={item} now={now} href={itemHref(item, reachable)} onOpen={open} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    );
  };

  return (
    <section
      ref={section}
      className="status-layer"
      aria-label={STATUS_BOARD_COPY.regionLabel}
      data-state={expanded ? 'expanded' : 'collapsed'}
      {...(anyStale ? { 'data-stale': 'true' } : {})}
      onFocus={(ev) => {
        const t = ev.target instanceof HTMLElement ? ev.target : null;
        const host = t?.matches('.status-row-link, .status-row-copy') === true ? t.closest<HTMLElement>('[data-status-item]') : null;
        lastFocus.current = host === null || host === undefined ? null : { botUserId: host.dataset['statusBot'] ?? '', itemId: host.dataset['statusItem'] ?? '' };
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !expanded) return;
        e.preventDefault();
        e.stopPropagation();
        collapse();
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="status-layer-toggle"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => {
          focusOnExpand.current = !expanded;
          onExpandedChange(!expanded);
        }}
      >
        <span className="status-layer-glyph is-running">
          <CirclePlayIcon />
        </span>
        <span>{STATUS_BOARD_COPY.pill(summary.open)}</span>
        {summary.alert > 0 && (
          <>
            <span>{STATUS_BOARD_COPY.pillSeparator}</span>
            <span className="status-layer-glyph is-failed">
              <CircleXIcon />
            </span>
            <span>{STATUS_BOARD_COPY.pillAlertPart(summary.alert)}</span>
          </>
        )}
        {anyStale && (
          <span className="status-layer-stale">
            <TriangleAlertIcon size={12} />
            <span className="visually-hidden">{`${COLLAPSED_LABEL_SEPARATOR}${STATUS_BOARD_COPY.staleTitle}`}</span>
          </span>
        )}
      </button>
      {expanded && (
        <div id={panelId} className="status-layer-panel">
          <div className="status-layer-head">
            <a
              href="/status"
              className="status-layer-viewall"
              onClick={(e) => {
                if (!plainClick(e)) return;
                e.preventDefault();
                onExpandedChange(false);
                props.onViewAll();
              }}
            >
              {STATUS_BOARD_COPY.viewAll}
            </a>
            <button type="button" className="status-layer-action" onClick={collapse}>
              {STATUS_BOARD_COPY.collapse}
            </button>
            <button
              type="button"
              className="status-layer-action"
              onClick={() => {
                sidebarTarget(section.current?.closest('nav'))?.focus({ preventScroll: true });
                props.onHide();
              }}
            >
              {STATUS_BOARD_COPY.hideSession}
            </button>
          </div>
          <div className="status-layer-body">{openBoards.map(renderBoard)}</div>
        </div>
      )}
    </section>
  );
}
