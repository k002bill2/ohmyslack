import { useId, type ReactNode } from 'react';
import type { Account, ListState, Space } from '../../data';
import { BookmarkIcon } from '../../ui/BookmarkIcon.js';
import { BotBadge, withBotLabel } from '../../ui/BotBadge.js';
import { isSplitName, NameParts } from '../../ui/NameParts.js';
import { ClockIcon } from '../../ui/icons.js';
import { APP_NAME, COLLAPSED_LABEL_SEPARATOR, ERROR_COPY, REMINDER_COPY, SAVED_COPY, UNREADS_COPY, LEFT_CHANNEL_COPY, MEMBER_ADMIN_COPY, PREFERENCES_COPY, SESSION_LIST_COPY, SIDEBAR_COPY, SIDEBAR_TOGGLE_COPY } from '../../ui/copy.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { SIDEBAR_SHELL_COPY } from './copy.js';
import { AppMark, HashIcon, LogOutIcon, MessageSquareIcon, PanelLeftIcon, PlusIcon, SearchIcon, SettingsIcon, UnreadsIcon, UsersIcon } from './icons.js';
import { BADGE_CAP, UnreadBadge, mentionLabel, threadDotLabel } from './UnreadBadge.js';
import { SmartphoneIcon } from '../sessions';
import { Skeleton } from '../../ui/Skeleton.js';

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
  /** R4 「이동…」 버튼 → 공간 전환기(D §7-3 Ctrl/⌘+K). 없으면(compact) 렌더하지 않는다. */
  readonly onOpenSwitcher?: () => void;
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
}

/** 접힘 상태 항목 이름: 이름 + 상태(디자인 §7-2 "접힘 상태는 각 항목 aria-label에 이름+상태 포함"). */
function collapsedLabel(space: Space): string {
  const parts = [withBotLabel(space.name, space.bot === true)];
  if (space.mentionCount > 0) parts.push(mentionLabel(space.mentionCount));
  if (space.unreadThreadCount > 0) parts.push(threadDotLabel(space.unreadThreadCount));
  return parts.join(COLLAPSED_LABEL_SEPARATOR);
}

/** CMP-03 SpaceListItem — 굵게(unread)·배지(멘션)·점(새 답글) 세 표시는 독립(UI_STATES §2-3). */
function SpaceListItem({ space, selected, collapsed, onSelect, onRejoin }: {
  readonly space: Space;
  readonly selected: boolean;
  readonly collapsed: boolean;
  /** compact(≤640) 전체 화면 공간 목록(시안 04): 헤더 제목 「공간」 + 카드형 섹션. 없으면 false. */
  readonly compact?: boolean;
  readonly onSelect: (id: string) => void;
  readonly onRejoin?: (id: string) => void;
}) {
  const left = space.left === true;
  // QA D3: 비활성 DM 상대는 이름만 말줄임, 「(비활성)」은 항상 보이고 전체 이름은 title로.
  const split = !collapsed && isSplitName(space.name, space.peerInactiveName);
  const classes = ['space-item', selected ? 'space-selected' : '', space.unreadCount > 0 ? 'space-unread' : '', left ? 'space-left' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <li>
      <button
        type="button"
        className={classes}
        data-space-id={space.id}
        aria-current={selected ? 'page' : undefined}
        aria-label={collapsed ? collapsedLabel(space) : undefined}
        title={collapsed ? space.name : undefined}
        {...(collapsed ? { 'data-initial': Array.from(space.name)[0] ?? '' } : {})}
        onClick={() => onSelect(space.id)}
      >
        <span className="space-status" aria-hidden="true" />
        <span className={collapsed ? 'visually-hidden' : split ? 'space-name name-split' : 'space-name'} title={split ? space.name : undefined}>
          <NameParts label={space.name} inactiveName={space.peerInactiveName} />
        </span>
        {space.bot === true && !collapsed && <BotBadge />}
        {space.unreadThreadCount > 0 && (
          <span className="thread-dot" role="img" aria-label={threadDotLabel(space.unreadThreadCount)}>
            ↳
          </span>
        )}
        <UnreadBadge count={space.mentionCount} />
      </button>
      {left && onRejoin && !collapsed && (
        <button type="button" className="btn btn-secondary space-rejoin" onClick={() => onRejoin(space.id)}>
          {LEFT_CHANNEL_COPY.rejoinRow}
        </button>
      )}
    </li>
  );
}

/** 봇 DM 최상단 고정(UI_STATES §2-3 「Jarvis DM」, W-19b). 봇 DM끼리·나머지끼리는 목록 순서 그대로(안정 분할). */
export function pinBotDms(dms: readonly Space[]): readonly Space[] {
  return [...dms.filter((s) => s.bot === true), ...dms.filter((s) => s.bot !== true)];
}

/** 목록 본문: 로딩·오류·빈(관리자/비관리자)·기본(UI_STATES §2-3). */
function SpaceListBody(props: SidebarProps) {
  const { spaces, listState = 'ready', account } = props;
  // QA14: 실제 목록과 같은 컨테이너·클래스(.space-sections > ul.space-list > .space-item) — 여백·폭·높이(반응형 포함)를 같은 규칙에서.
  if (listState === 'loading' && spaces.length === 0) {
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
function IconAction({ label, onClick, children }: { readonly label: string; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button type="button" className="icon-button sidebar-icon-action" aria-label={label} title={label} onClick={onClick}>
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
 */
export function Sidebar(props: SidebarProps) {
  const { collapsed, account } = props;
  return (
    <nav className="sidebar" aria-label={SIDEBAR_SHELL_COPY.spaces} data-collapsed={collapsed ? 'true' : 'false'}>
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
      {/* R4 시안: 「이동…」(전환기) + 공간 작업은 아이콘 버튼(접근 이름 = 기존 문구, 툴팁 같은 값). */}
      <div className="sidebar-actions">
        {props.onOpenSwitcher && !collapsed && (
          <button
            type="button"
            className="sidebar-jump"
            aria-label={SIDEBAR_SHELL_COPY.jumpLabel}
            aria-keyshortcuts="Control+K Meta+K"
            onClick={props.onOpenSwitcher}
          >
            <SearchIcon />
            <span className="sidebar-jump-text">{SIDEBAR_SHELL_COPY.jump}</span>
            <kbd className="sidebar-jump-keys" aria-hidden="true">
              {SIDEBAR_SHELL_COPY.jumpKeys}
            </kbd>
          </button>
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
      </div>
      <SpaceListBody {...props} />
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
