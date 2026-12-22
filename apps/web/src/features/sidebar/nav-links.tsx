import type { ReactNode } from 'react';
import type { Space } from '../../data';
import { BookmarkIcon } from '../../ui/BookmarkIcon.js';
import { ClockIcon } from '../../ui/icons.js';
import { COLLAPSED_LABEL_SEPARATOR, REMINDER_COPY, SAVED_COPY, UNREADS_COPY } from '../../ui/copy.js';
import { SEARCH_COPY } from '../search';
import { StatusBoardLink } from '../status-board';
import { SearchIcon, UnreadsIcon } from './icons.js';
import { BADGE_CAP } from './UnreadBadge.js';

/** 이동 링크 다섯 칸의 동작·현재 표시·배지 데이터. 사이드바(medium·wide·레일)와 compact 하단 바가 같은 값을 받는다. */
export interface NavLinksProps {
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
  /** 「진행 현황」 행(UI_STATES §2-24-2 — 「새 글」 바로 아래, compact는 하단 바 맨 끝). statusSummary가 null/없음(상태판 0개·첫 응답 전·실패)이면 렌더하지 않는다. */
  readonly onOpenStatus?: () => void;
  readonly statusCurrent?: boolean;
  readonly statusSummary?: { readonly open: number; readonly alert: number } | null;
  /** CMP-44 「검색」 내비 링크(UI_STATES §2-23-1, page-spec ★P2): `.sidebar-actions` 첫 행(「저장된 항목」 위). 없으면 렌더하지 않는다. */
  readonly onOpenSearch?: () => void;
  /** 지금 `/search` 화면이면 true(`aria-current="page"`). */
  readonly searchCurrent?: boolean;
}

export interface NavLinks {
  /** 검색 · 저장된 항목 · 새 글. */
  readonly main: ReactNode;
  readonly status: ReactNode;
  readonly reminders: ReactNode;
}

/** 「새 글」 행: 「저장된 항목」 바로 아래, 오른쪽 총 안 읽은 메시지 수 배지(0이면 숨김, 접힘이면 글리프만). */
function UnreadsLink({ spaces, collapsed, unreadsCurrent, onOpenUnreads }: NavLinksProps & { readonly collapsed: boolean }) {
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

/** 이동 링크의 유일한 정의. 「진행 현황」의 자리만 다르다 — 사이드바는 「새 글」 아래, 하단 바는 맨 끝(UI_STATES §2-24-2). */
export function navLinks(props: NavLinksProps, collapsed: boolean): NavLinks {
  const main = (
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
      {props.onOpenUnreads && <UnreadsLink {...props} collapsed={collapsed} />}
    </>
  );
  const status = props.onOpenStatus && props.statusSummary != null && (
    <StatusBoardLink summary={props.statusSummary} collapsed={collapsed} current={props.statusCurrent === true} onOpen={props.onOpenStatus} cap={BADGE_CAP} />
  );
  const reminders = props.onOpenReminders && (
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
  return { main, status, reminders };
}
