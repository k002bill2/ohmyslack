import { useId, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode, type Ref, type RefObject } from 'react';
import type { Account, ListState, Space } from '../../data';
import { BookmarkIcon } from '../../ui/BookmarkIcon.js';
import { ClockIcon } from '../../ui/icons.js';
import { APP_NAME, COLLAPSED_LABEL_SEPARATOR, ERROR_COPY, REMINDER_COPY, SAVED_COPY, UNREADS_COPY, MEMBER_ADMIN_COPY, PREFERENCES_COPY, SESSION_LIST_COPY, SIDEBAR_COPY, SIDEBAR_TOGGLE_COPY } from '../../ui/copy.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { SIDEBAR_FOLDER_COPY, SIDEBAR_SHELL_COPY } from './copy.js';
import { AppMark, FolderPlusIcon, HashIcon, LogOutIcon, MessageSquareIcon, PanelLeftIcon, PlusIcon, SearchIcon, SettingsIcon, UnreadsIcon, UsersIcon } from './icons.js';
import { SEARCH_COPY } from '../search';
import { BADGE_CAP } from './UnreadBadge.js';
import { SpaceListItem } from './SpaceListItem.js';
import { pinBotDms } from './folders.js';
import { FolderedSpaceList, type FolderCreateLink } from './SidebarFolders.js';
import type { SidebarFoldersApi, SidebarFoldersSnapshot } from '../../data';
import { SmartphoneIcon } from '../sessions';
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
  /** 「진행 현황」 행(UI_STATES §2-24-2 — 「새 글」 바로 아래). statusSummary가 null/없음(상태판 0개·첫 응답 전·실패)이면 렌더하지 않는다. */
  readonly onOpenStatus?: () => void;
  readonly statusCurrent?: boolean;
  readonly statusSummary?: { readonly open: number; readonly alert: number } | null;
  /** 진행 현황 레이어(UI_STATES §2-24-15 ★C): 공간 목록 뒤·계정 카드 앞 고정 슬롯. 펼친 사이드바에서만 렌더. */
  readonly statusLayer?: ReactNode;
  readonly selectedId: string | null;
  /** §5-2 접힘(72px): 이름은 `aria-label`·툴팁으로만. */
  readonly collapsed: boolean;
  /** compact(≤640) 전체 화면 공간 목록(시안 04): 헤더 제목 「공간」 + 카드형 섹션. 없으면 false. */
  readonly compact?: boolean;
  readonly onSelect: (id: string) => void;
  /** 내 계정(하단 표시 이름 + 「로그아웃」). role = owner면 「채널 만들기」 진입점을 렌더한다. */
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
  /** owner 전용 하단 「멤버 관리」(`/settings/members`). role이 owner가 아니면 렌더하지 않는다. */
  readonly onManageMembers?: () => void;
  /** 모든 역할 하단 「로그인한 기기」(`/settings/sessions`, G-63·UI-D10). 「로그아웃」 옆. */
  readonly onManageSessions?: () => void;
  /** 하단 「로그아웃」. */
  readonly onLogout?: () => void;
  /** 계정 영역 설정 아이콘 → 「환경설정」 Dialog(알림 등, 2026-11-23). 없으면(섹션 0개) 아이콘을 렌더하지 않는다. 접힘에서도 보인다. */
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

/** 하단 계정 카드(시안 01): 이니셜 원형 + 표시 이름 + 역할. */
function AccountCard({ account, children }: { readonly account: Account; readonly children?: ReactNode }) {
  return (
    <div className="account-card">
      {/* 이니셜은 CSS `attr()`로 그린다 — 장식이라 텍스트 노드로 두면 표시 이름 텍스트 질의가 중복된다. */}
      <span className="account-avatar" aria-hidden="true" data-initial={Array.from(account.displayName)[0] ?? ''} />
      <span className="account-meta">
        <span className="account-name" title={account.displayName}>
          {account.displayName}
        </span>
        <span className="account-role">{MEMBER_ADMIN_COPY.roles[account.role]}</span>
      </span>
      {children}
    </div>
  );
}

/**
 * CMP-02 Sidebar · CMP-03 SpaceList — `nav aria-label="공간"`(디자인 §7-2).
 * 상단 「채널 찾기」·「DM 시작」(+ owner 「채널 만들기」), 하단 내 계정(표시 이름 + 「로그아웃」).
 * 하단 `.sidebar-account`에 owner 전용 「멤버 관리」 진입점(W-10h).
 * W-11a(시안 01·04·09): 앱 심볼 헤더(compact는 「공간」 제목), 섹션 「채널」·「대화」, 계정 카드.
 * 「새 폴더…」(UI_STATES §2-22-2 ★1): 상단 동작 줄 맨 오른쪽. 열림 상태는 여기, 만들기 Dialog는 FolderedSpaceList가 렌더한다.
 */
export function Sidebar(props: SidebarProps) {
  const { collapsed, account } = props;
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const createFolderButton = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  const railFocus = useRailFocusHandoff(nav, collapsed && props.compact !== true);
  // 폴더 목록이 그려질 때만(조회 성공·펼친 사이드바·대화 1개 이상) — 로딩·조회 실패·레일이면 0(UI_STATES 1601).
  const folderCreateShown = !collapsed && props.folderApi !== undefined && props.folders?.status === 'ready' && props.spaces.length > 0;
  const folderCreate: FolderCreateLink = { open: createFolderOpen, onClosed: () => setCreateFolderOpen(false), button: createFolderButton };
  return (
    <nav ref={nav} className="sidebar" aria-label={SIDEBAR_SHELL_COPY.spaces} data-collapsed={collapsed ? 'true' : 'false'}>
      <header className="sidebar-header">
        <span className="app-mark">
          <AppMark />
        </span>
        {props.compact === true ? (
          <h1 className="sidebar-title">{SIDEBAR_SHELL_COPY.spaces}</h1>
        ) : (
          <span className={collapsed ? 'visually-hidden' : 'sidebar-app-name'}>{APP_NAME}</span>
        )}
        {props.onToggleCollapse && !collapsed && (
          <IconAction label={SIDEBAR_TOGGLE_COPY.collapse} onClick={props.onToggleCollapse}>
            <PanelLeftIcon />
          </IconAction>
        )}
      </header>
      {/* 「검색」 내비(CMP-44, 옛 「이동…」 자리) + 공간 작업은 아이콘 버튼(접근 이름 = 기존 문구, 툴팁 같은 값). */}
      <div className="sidebar-actions">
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
        {props.onOpenStatus && props.statusSummary != null && (
          <StatusBoardLink summary={props.statusSummary} collapsed={collapsed} current={props.statusCurrent === true} onOpen={props.onOpenStatus} cap={BADGE_CAP} />
        )}
        {props.onOpenReminders && (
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
        )}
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
      </div>
      <SpaceListBody {...props} folderCreate={folderCreate} railFocus={railFocus} />
      {!collapsed && props.statusLayer}
      {props.onToggleCollapse && collapsed && (
        <div className="sidebar-expand">
          <IconAction label={SIDEBAR_TOGGLE_COPY.expand} onClick={props.onToggleCollapse}>
            <PanelLeftIcon />
          </IconAction>
        </div>
      )}
      {account !== undefined && (
        <div className="sidebar-account">
          <AccountCard account={account}>
            {account.role === 'owner' && props.onManageMembers && (
              <IconAction label={MEMBER_ADMIN_COPY.title} onClick={props.onManageMembers}>
                <UsersIcon />
              </IconAction>
            )}
            {props.onManageSessions && (
              <IconAction label={SESSION_LIST_COPY.title} onClick={props.onManageSessions}>
                <SmartphoneIcon />
              </IconAction>
            )}
            {props.onOpenPreferences && (
              <IconAction label={PREFERENCES_COPY.open} onClick={props.onOpenPreferences}>
                <SettingsIcon />
              </IconAction>
            )}
            {props.onLogout && (
              <IconAction label={SIDEBAR_COPY.logout} onClick={props.onLogout}>
                <LogOutIcon />
              </IconAction>
            )}
          </AccountCard>
        </div>
      )}
    </nav>
  );
}
