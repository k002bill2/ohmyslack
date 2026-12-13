import { useLayoutEffect, useRef } from 'react';
import { COLLAPSED_LABEL_SEPARATOR, STATUS_BOARD_COPY } from '../../ui/copy.js';
import { ActivityIcon } from './icons.js';
import type { StatusSummary } from './summarize.js';
import './status-board.css';

export interface StatusBoardLinkProps {
  readonly summary: Pick<StatusSummary, 'open' | 'alert'>;
  readonly collapsed: boolean;
  readonly current: boolean;
  readonly onOpen: () => void;
  /** 배지 상한(사이드바 `BADGE_CAP` — 넘으면 「{cap}+」). 사이드바가 넘긴다(기능 폴더 순환 import 0). */
  readonly cap: number;
}

/**
 * 사이드바 「진행 현황」 행(UI_STATES §2-24-2): `.sidebar-saved` 행 그대로 + 미완료 배지(`alert ≥ 1`이면 `.is-alert` + 「!」 접두).
 * 접힘 레일은 글리프만 + (alert) 점. 배지는 `aria-hidden`, 수는 접근 이름 꼬리로만(낭독 0).
 * 상태판이 0개가 돼 행이 사라질 때 포커스가 이 행에 있었으면 「새 글」 행(없으면 「검색」 내비)으로 옮긴다(STF5 — body 금지).
 */
export function StatusBoardLink({ summary, collapsed, current, onOpen, cap }: StatusBoardLinkProps) {
  const { open, alert } = summary;
  const self = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    const el = self.current;
    return () => {
      if (el === null || document.activeElement !== el) return;
      const nav = el.closest('nav');
      (nav?.querySelector<HTMLElement>('.sidebar-unreads') ?? nav?.querySelector<HTMLElement>('.sidebar-search-nav'))?.focus({ preventScroll: true });
    };
  }, []);
  const tail = open === 0 ? null : alert > 0 ? STATUS_BOARD_COPY.badgeLabelAlert(open, alert) : STATUS_BOARD_COPY.badgeLabel(open);
  return (
    <a
      ref={self}
      href="/status"
      className="sidebar-saved sidebar-status"
      {...(current ? { 'aria-current': 'page' as const } : {})}
      {...(collapsed ? { title: STATUS_BOARD_COPY.title } : {})}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <span className="sidebar-status-glyph">
        <ActivityIcon />
        {collapsed && alert > 0 && <span className="sidebar-status-dot" aria-hidden="true" />}
      </span>
      <span className={collapsed ? 'visually-hidden' : 'sidebar-saved-text'}>{STATUS_BOARD_COPY.title}</span>
      {open > 0 && !collapsed && (
        <span className={alert > 0 ? 'unread-badge is-alert' : 'unread-badge'} aria-hidden="true">
          {alert > 0 ? STATUS_BOARD_COPY.alertMark : ''}
          {open > cap ? `${cap}+` : open}
        </span>
      )}
      {tail !== null && <span className="visually-hidden">{`${COLLAPSED_LABEL_SEPARATOR}${tail}`}</span>}
    </a>
  );
}
