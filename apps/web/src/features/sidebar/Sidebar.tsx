import { useId, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode, type Ref, type RefObject } from 'react';
import type { Account, ListState, Space } from '../../data';
import { BookmarkIcon } from '../../ui/BookmarkIcon.js';
import { ClockIcon } from '../../ui/icons.js';
import { APP_NAME, COLLAPSED_LABEL_SEPARATOR, ERROR_COPY, REMINDER_COPY, SAVED_COPY, UNREADS_COPY, PREFERENCES_COPY, SIDEBAR_COPY, SIDEBAR_TOGGLE_COPY } from '../../ui/copy.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { SIDEBAR_FOLDER_COPY, SIDEBAR_SHELL_COPY } from './copy.js';
import { AppMark, FolderPlusIcon, HashIcon, MessageSquareIcon, PanelLeftIcon, PlusIcon, SearchIcon, SettingsIcon, UnreadsIcon } from './icons.js';
import { SEARCH_COPY } from '../search';
import { BADGE_CAP } from './UnreadBadge.js';
import { SpaceListItem } from './SpaceListItem.js';
import { pinBotDms } from './folders.js';
import { FolderedSpaceList, type FolderCreateLink } from './SidebarFolders.js';
import type { SidebarFoldersApi, SidebarFoldersSnapshot } from '../../data';
import { Skeleton } from '../../ui/Skeleton.js';
import { RailBundles, type RailFocusWithin } from './RailBundles.js';
import { StatusBoardLink } from '../status-board';

export interface SidebarProps {
  readonly spaces: readonly Space[];
  /** 「저장된 항목」 행(FR-MSG-12, UI_STATES §2-16-4). 없으면 렌더하지 않는다. */
  readonly onOpenSaved?: () => void;
  /** 지금 「저장된 항목」 화면이면 true(`aria-current="page"`). */
  readonly savedCurrent?: boolean;
  /** 「새 글」 행(FR-MSG-14, UI_STATES §2-18-1). 없으면 렌더하지 않는다. */
  readonly onOpenUnreads?: () => void;
  /** 지금 「새 글」 화면이면 true(`aria-current="page"`). */
  readonly unreadsCurrent?: boolean;
  /** 「나중에 알림」 행(FR-MSG-16, U §2-20-5 — 「새 글」 바로 아래, 배지 없음). 없으면 렌더하지 않는다. */
  readonly onOpenReminders?: () => void;
  /** 지금 「나중에 알림」 화면이면 true(`aria-current="page"`). */
  readonly remindersCurrent?: boolean;
  /** 「진행 현황」 행(UI_STATES §2-24-2 — 「새 글」 바로 아래, compact는 하단 바 맨 끝). statusSummary가 null/없음(상태판 0개·첫 응답 전·실패)이면 렌더하지 않는다(compact는 빈 자리). */
  readonly onOpenStatus?: () => void;
  readonly statusCurrent?: boolean;
  readonly statusSummary?: { readonly open: number; readonly alert: number } | null;
  /** 진행 현황 레이어(UI_STATES §2-24-15 ★C): 공간 목록 뒤·계정 카드 앞 고정 슬롯. 펼친 사이드바에서만 렌더. */
  readonly statusLayer?: ReactNode;
  readonly selectedId: string | null;
  /** §5-2 접힘(72px): 이름은 `aria-label`·툴팁으로만. */
  readonly collapsed: boolean;
  /** compact(≤640) 전체 화면 공간 목록(시안 04): 헤더 제목 「공간」 + 톱니, 작업 줄, 카드형 섹션, 하단 바 「이동」. 없으면 false. */
  readonly compact?: boolean;
  readonly onSelect: (id: string) => void;
  /** 내 계정. 있으면 「환경설정」 버튼을 렌더한다(onOpenPreferences와 함께). role = owner면 「채널 만들기」 진입점을 렌더한다. */
  readonly account?: Account;
  /** 목록 요청 상태(로딩 Skeleton·오류 ErrorState). 없으면 ready. */
  readonly listState?: ListState;
  /** 상단 「채널 찾기」(CMP-23). 없으면 버튼을 렌더하지 않는다. */
  readonly onBrowseChannels?: () => void;
  /** 상단 「DM 시작」(CMP-24). */
  readonly onStartDm?: () => void;
  /** owner 전용 「채널 만들기」 Dialog 열기. */
  readonly onCreateChannel?: () => void;
  /** CMP-44 「검색」 내비 링크(UI_STATES §2-23-1, page-spec ★P2): `.sidebar-actions` 첫 행(「저장된 항목」 위). 없으면 렌더하지 않는다. */
  readonly onOpenSearch?: () => void;
  /** 지금 `/search` 화면이면 true(`aria-current="page"`). */
  readonly searchCurrent?: boolean;
  /** R4 사이드바 접기/펼치기(wide, §5-2 자동 접힘 중이 아닐 때만). */
  readonly onToggleCollapse?: () => void;
  /** 오류 상태 「다시 시도」. */
  readonly onRetryList?: () => void;
  /** 「환경설정」 버튼(하단, compact는 머리 오른쪽 톱니) → Dialog(내 계정·알림·로그인한 기기·멤버 관리, 2026-12-13). 없으면 버튼을 렌더하지 않는다. 접힘에서는 아이콘만. */
  readonly onOpenPreferences?: () => void;
  /** 「나간 채널 · 다시 참여」(UI_STATES §2-3) → `POST …/join`. 없으면 버튼을 렌더하지 않는다. */
  readonly onRejoin?: (id: string) => void;
  /** 사이드바 폴더 목록(FR-CONV-07). folderApi와 함께 있을 때만 폴더 UI — 없으면 기존 화면 그대로. */
  readonly folders?: SidebarFoldersSnapshot;
  readonly folderApi?: SidebarFoldersApi;
  /** StatusRegion 낭독(G-215·G-216). */
  readonly announce?: (text: string) => void;
}

export { pinBotDms };

/** 목록 본문: 로딩·오류·빈(관리자/비관리자)·기본(UI_STATES §2-3). */
function SpaceListBody(props: SidebarProps & { readonly folderCreate: FolderCreateLink; readonly railFocus: RailFocusWithin }) {
  const { spaces, listState = 'ready', account } = props;
  // QA14: 실제 목록과 같은 컨테이너·클래스(.space-sections > ul.space-list > .space-item) — 여백·폭·높이(반응형 포함)를 같은 규칙에서.
  // §2-22-3 로딩: 대화 목록과 폴더 첫 조회가 둘 다 끝날 때까지 Skeleton(평면 → 재묶음 이동 0, FOLDER-AC-08).
  const foldersLoading = props.folderApi !== undefined && props.folders?.status === 'loading' && listState !== 'error';
  const loading = (listState === 'loading' && spaces.length === 0) || (foldersLoading && spaces.length > 0);
  // RAIL-FLY(§2-3-1): wide 접힌 레일은 공간 행 대신 묶음 + 플라이아웃. compact·펼침은 아래 기존 목록 그대로.
  if (props.collapsed && props.compact !== true) {
    if (loading) {
      return (
        <div className="rail-bundles">
          <Skeleton variant="rows" as="ul" className="space-list" itemClassName="rail-bundle-skeleton" />
        </div>
      );
    }
    return <RailBundles sidebar={props} error={listState === 'error' && spaces.length === 0} focusWithin={props.railFocus} />;
  }
  if (loading) {
    return (
      <div className="space-sections">
        <Skeleton variant="rows" as="ul" className="space-list" itemClassName="space-item" />
      </div>
    );
  }
  if (listState === 'error' && spaces.length === 0) {
    return <ErrorState message={ERROR_COPY.network} {...(props.onRetryList ? { onRetry: props.onRetryList } : {})} />;
  }
  if (spaces.length === 0) {
    return <p className="empty-state">{account?.role === 'owner' ? SIDEBAR_COPY.emptyOwner : SIDEBAR_COPY.emptyMember}</p>;
  }
  if (props.folders !== undefined && props.folderApi !== undefined) {
    return <FolderedSpaceList {...props} folders={props.folders} folderApi={props.folderApi} />;
  }
  return (
    <div className="space-sections">
      <SpaceSection {...props} title={SIDEBAR_SHELL_COPY.sectionChannels} spaces={spaces.filter((s) => s.kind === 'channel')} />
      <SpaceSection {...props} title={SIDEBAR_SHELL_COPY.sectionDms} spaces={pinBotDms(spaces.filter((s) => s.kind !== 'channel'))} />
    </div>
  );
}

/** 섹션 「채널」·「대화」(시안 01·04·09). 같은 종류 안의 순서는 목록 순서 그대로. 빈 섹션은 렌더하지 않는다. */
function SpaceSection(props: SidebarProps & { readonly title: string }) {
  const titleId = useId();
  if (props.spaces.length === 0) return null;
  return (
    <section className="space-section" aria-labelledby={titleId}>
      <h2 id={titleId} className={props.collapsed ? 'visually-hidden' : 'space-section-title'}>
        {props.title}
      </h2>
      <ul className="space-list">
        {props.spaces.map((space) => (
          <SpaceListItem
            key={space.id}
            space={space}
            selected={space.id === props.selectedId}
            collapsed={props.collapsed}
            onSelect={props.onSelect}
            {...(props.onRejoin ? { onRejoin: props.onRejoin } : {})}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * 레일 → 펼친 목록 전환(스레드가 닫혀 자동 접힘 해제 등)은 RailBundles 언마운트라, 그 안(트리거·패널)에 있던 포커스가 body로 떨어진다.
 * 그때 펼친 목록의 현재 대화 행(없으면 첫 행)으로 옮긴다(REVIEW 3.14). 포커스가 이미 다른 살아 있는 요소에 있으면 건드리지 않는다.
 */
function useRailFocusHandoff(nav: RefObject<HTMLElement | null>, rail: boolean): RailFocusWithin {
  const inside = useRef(false);
  const wasRail = useRef(rail);
  useLayoutEffect(() => {
    const was = wasRail.current;
    wasRail.current = rail;
    if (!was || rail || !inside.current) return;
    inside.current = false;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    const root = nav.current;
    (root?.querySelector<HTMLElement>('.space-item[aria-current="page"]') ?? root?.querySelector<HTMLElement>('.space-item[data-space-id]') ?? root?.querySelector<HTMLElement>('button, a'))?.focus();
  }, [nav, rail]);
  return {
    onFocus: () => {
      inside.current = true;
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      const to = e.relatedTarget as Node | null;
      if (to !== null && !e.currentTarget.contains(to)) inside.current = false;
    },
  };
}

/** 「새 글」 행: 「저장된 항목」 바로 아래, 오른쪽 총 안 읽은 메시지 수 배지(0이면 숨김, 접힘이면 글리프만). */
function UnreadsLink({ spaces, collapsed, unreadsCurrent, onOpenUnreads }: SidebarProps) {
  const total = spaces.filter((s) => s.left !== true).reduce((sum, s) => sum + Math.max(0, s.unreadCount), 0);
  return (
    <a
      href="/unreads"
      className="sidebar-saved sidebar-unreads"
      {...(unreadsCurrent === true ? { 'aria-current': 'page' as const } : {})}
      {...(collapsed ? { title: UNREADS_COPY.title } : {})}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onOpenUnreads?.();
      }}
    >
      <UnreadsIcon />
      <span className={collapsed ? 'visually-hidden' : 'sidebar-saved-text'}>{UNREADS_COPY.title}</span>
      {total > 0 && (
        <>
          {!collapsed && (
            <span className="unread-badge" aria-hidden="true">
              {total > BADGE_CAP ? `${BADGE_CAP}+` : total}
            </span>
          )}
          <span className="visually-hidden">{`${COLLAPSED_LABEL_SEPARATOR}${UNREADS_COPY.count(total)}`}</span>
        </>
      )}
    </a>
  );
}

/** 아이콘 단독 버튼: 접근 이름·툴팁 = 기존 문구(§3-4 「아이콘 단독 버튼이면 aria-label」). */
function IconAction({ label, onClick, children, ref }: { readonly label: string; readonly onClick: () => void; readonly children: ReactNode; readonly ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} type="button" className="icon-button sidebar-icon-action" aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

/**
 * CMP-02 Sidebar · CMP-03 SpaceList — `nav aria-label="공간"`(디자인 §7-2).
 * 상단 「채널 찾기」·「DM 시작」(+ owner 「채널 만들기」), 하단 「환경설정」 버튼 하나(2026-12-13 — 계정 카드·멤버 관리·로그인한 기기·로그아웃은 환경설정 Dialog 섹션).
 * compact(UI_STATES §2-16-4): 머리(「환경설정」 톱니) → 작업 버튼 줄 → 목록 → 하단 바 「이동」. DOM 순서 = 보이는 순서 = Tab 순서.
 * W-11a(시안 01·04·09): 앱 심볼 헤더(compact는 「공간」 제목), 섹션 「채널」·「대화」.
 * 「새 폴더…」(UI_STATES §2-22-2 ★1): 작업 버튼 묶음 맨 오른쪽. 열림 상태는 여기, 만들기 Dialog는 FolderedSpaceList가 렌더한다.
 */
export function Sidebar(props: SidebarProps) {
  const { collapsed, account } = props;
  const compact = props.compact === true;
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const createFolderButton = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  const railFocus = useRailFocusHandoff(nav, collapsed && !compact);
  // 폴더 목록이 그려질 때만(조회 성공·펼친 사이드바·대화 1개 이상) — 로딩·조회 실패·레일이면 0(UI_STATES 1601).
  const folderCreateShown = !collapsed && props.folderApi !== undefined && props.folders?.status === 'ready' && props.spaces.length > 0;
  const folderCreate: FolderCreateLink = { open: createFolderOpen, onClosed: () => setCreateFolderOpen(false), button: createFolderButton };
  // 작업 버튼과 이동 링크는 한 번만 정의해 폭에 따라 한 곳에만 그린다.
  // 작업 버튼: compact = 머리 바로 아래 줄, 그 밖 = 상단 동작 줄 끝(UI_STATES §2-22-2).
  const spaceTools = (
    <>
      {props.onBrowseChannels && (
        <IconAction label={SIDEBAR_COPY.browseChannels} onClick={props.onBrowseChannels}>
          <HashIcon />
        </IconAction>
      )}
      {props.onStartDm && (
        <IconAction label={SIDEBAR_COPY.startDm} onClick={props.onStartDm}>
          <MessageSquareIcon />
        </IconAction>
      )}
      {account?.role === 'owner' && props.onCreateChannel && (
        <IconAction label={SIDEBAR_COPY.createChannel} onClick={props.onCreateChannel}>
          <PlusIcon />
        </IconAction>
      )}
      {folderCreateShown && (
        <IconAction ref={createFolderButton} label={SIDEBAR_FOLDER_COPY.create} onClick={() => setCreateFolderOpen(true)}>
          <FolderPlusIcon />
        </IconAction>
      )}
    </>
  );
  const mainLinks = (
    <>
      {props.onOpenSearch && (
        <a
          href="/search"
          className="sidebar-saved sidebar-search-nav"
          aria-keyshortcuts="Control+K Meta+K"
          {...(props.searchCurrent === true ? { 'aria-current': 'page' as const } : {})}
          {...(collapsed ? { title: SEARCH_COPY.openButton } : {})}
          onClick={(e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            props.onOpenSearch?.();
          }}
        >
          <span className="sidebar-search-glyph" aria-hidden="true">
            <SearchIcon />
          </span>
          <span className={collapsed ? 'visually-hidden' : 'sidebar-saved-text'}>{SEARCH_COPY.openButton}</span>
        </a>
      )}
      {props.onOpenSaved && (
        <a
          href="/saved"
          className="sidebar-saved"
          {...(props.savedCurrent === true ? { 'aria-current': 'page' as const } : {})}
          {...(collapsed ? { title: SAVED_COPY.title } : {})}
          onClick={(e) => {
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            props.onOpenSaved?.();
          }}
        >
          <BookmarkIcon />
          <span className={collapsed ? 'visually-hidden' : 'sidebar-saved-text'}>{SAVED_COPY.title}</span>
        </a>
      )}
      {props.onOpenUnreads && <UnreadsLink {...props} />}
    </>
  );
  const statusLink = props.onOpenStatus && props.statusSummary != null && (
    <StatusBoardLink summary={props.statusSummary} collapsed={collapsed} current={props.statusCurrent === true} onOpen={props.onOpenStatus} cap={BADGE_CAP} />
  );
  const remindersLink = props.onOpenReminders && (
    <a
      href="/reminders"
      className="sidebar-saved sidebar-reminders"
      {...(props.remindersCurrent === true ? { 'aria-current': 'page' as const } : {})}
      {...(collapsed ? { title: REMINDER_COPY.screenTitle } : {})}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        props.onOpenReminders?.();
      }}
    >
      <ClockIcon />
      <span className={collapsed ? 'visually-hidden' : 'sidebar-saved-text'}>{REMINDER_COPY.screenTitle}</span>
    </a>
  );
  return (
    <nav ref={nav} className="sidebar" aria-label={SIDEBAR_SHELL_COPY.spaces} data-collapsed={collapsed ? 'true' : 'false'}>
      <header className="sidebar-header">
        <span className="app-mark">
          <AppMark />
        </span>
        {compact ? (
          <h1 className="sidebar-title">{SIDEBAR_SHELL_COPY.spaces}</h1>
        ) : (
          <span className={collapsed ? 'visually-hidden' : 'sidebar-app-name'}>{APP_NAME}</span>
        )}
        {props.onToggleCollapse && !collapsed && (
          <IconAction label={SIDEBAR_TOGGLE_COPY.collapse} onClick={props.onToggleCollapse}>
            <PanelLeftIcon />
          </IconAction>
        )}
        {/* 직계 자식 버튼으로 두지 않는다 — AppShell 복귀 포커스가 머리의 직계 버튼(「사이드바 접기」)을 먼저 찾는다. */}
        {compact && (
          <div className="sidebar-header-end">
            {account !== undefined && props.onOpenPreferences && (
              <IconAction label={PREFERENCES_COPY.open} onClick={props.onOpenPreferences}>
                <SettingsIcon />
              </IconAction>
            )}
          </div>
        )}
      </header>
      {/* 「검색」 내비(CMP-44, 옛 「이동…」 자리) + 공간 작업은 아이콘 버튼(접근 이름 = 기존 문구, 툴팁 같은 값). */}
      {compact ? (
        <div className="sidebar-tools">{spaceTools}</div>
      ) : (
        <div className="sidebar-actions">
          {mainLinks}
          {statusLink}
          {remindersLink}
          {spaceTools}
        </div>
      )}
      <SpaceListBody {...props} folderCreate={folderCreate} railFocus={railFocus} />
      {!collapsed && props.statusLayer}
      {props.onToggleCollapse && collapsed && (
        <div className="sidebar-expand">
          <IconAction label={SIDEBAR_TOGGLE_COPY.expand} onClick={props.onToggleCollapse}>
            <PanelLeftIcon />
          </IconAction>
        </div>
      )}
      {compact ? (
        <nav className="sidebar-actions sidebar-bar" aria-label={SIDEBAR_SHELL_COPY.go}>
          {mainLinks}
          {remindersLink}
          {/* 「진행 현황」은 늦게 도착하거나 사라질 수 있다 — 맨 끝에 두고 없을 때는 빈 자리로 앞 네 칸의 위치를 지킨다(§2-24-2). */}
          {statusLink || (props.onOpenStatus && <span aria-hidden="true" />)}
        </nav>
      ) : (
        account !== undefined && props.onOpenPreferences && (
          <div className="sidebar-account">
            <button
              type="button"
              className="sidebar-saved sidebar-preferences"
              {...(collapsed ? { 'aria-label': PREFERENCES_COPY.open } : {})}
              title={PREFERENCES_COPY.open}
              onClick={props.onOpenPreferences}
            >
              <SettingsIcon />
              <span className={collapsed ? 'visually-hidden' : 'sidebar-saved-text'}>{PREFERENCES_COPY.open}</span>
            </button>
          </div>
        )
      )}
    </nav>
  );
}
