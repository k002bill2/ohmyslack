/** CMP-45 사이드바 「진행 현황」 행(UI_STATES §2-24-2, STBOARD-AC-01·02·04·05). 참고 출처: 일반 관념(사이드바 상태 목록). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sidebar } from '../../src/features/sidebar/index.js';
import { summarize } from '../../src/features/status-board/index.js';
import { toStatusBoardView } from '../../src/data/status-boards.js';
import { COLLAPSED_LABEL_SEPARATOR, REMINDER_COPY, STATUS_BOARD_COPY } from '../../src/ui/copy.js';
import type { StatusBoardItem } from '../../../../packages/shared/src/status-board.js';
import { BOT_B, board } from './fixtures.js';

afterEach(cleanup);

type Props = Parameters<typeof Sidebar>[0];
const base = (extra: Partial<Props> = {}) => (
  <Sidebar
    spaces={[]}
    selectedId={null}
    collapsed={false}
    onSelect={() => undefined}
    onOpenSearch={() => undefined}
    onOpenSaved={() => undefined}
    onOpenUnreads={() => undefined}
    onOpenReminders={() => undefined}
    onOpenStatus={() => undefined}
    {...extra}
  />
);
const items = (n: number, state: StatusBoardItem['state'], prefix: string): StatusBoardItem[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, state, group: '레인', label: `항목 ${i}` }));
const summaryOf = (...lists: StatusBoardItem[][]) => summarize(lists.map((list, i) => toStatusBoardView(board({ items: list, ...(i === 1 ? { bot_user_id: BOT_B } : {}) }))));
const statusLink = () => document.querySelector<HTMLAnchorElement>('a[href="/status"]');

describe('STBOARD-AC-01 진입 링크', () => {
  it('STBOARD-AC-01 상태판 ≥ 1: a[href="/status"] 1개, 이름 「진행 현황」, 현재 화면이면 aria-current=page, 누르면 onOpenStatus', () => {
    const onOpenStatus = vi.fn();
    render(base({ statusSummary: summaryOf(items(1, 'done', 'd')), statusCurrent: true, onOpenStatus }));
    expect(document.querySelectorAll('a[href="/status"]')).toHaveLength(1);
    const link = screen.getByRole('link', { name: STATUS_BOARD_COPY.title });
    expect(link.getAttribute('aria-current')).toBe('page');
    expect(link.querySelector('svg[data-icon="activity"]')).not.toBeNull();
    fireEvent.click(link);
    expect(onOpenStatus).toHaveBeenCalledTimes(1);
  });

  it('STBOARD-AC-01 상태판 0개·첫 응답 전·첫 GET 실패(statusSummary null) → 링크 0개', () => {
    render(base({ statusSummary: null }));
    expect(statusLink()).toBeNull();
    cleanup();
    render(base());
    expect(statusLink()).toBeNull();
  });
});

describe('STBOARD-AC-02 순서', () => {
  it('STBOARD-AC-02 상태판 ≥ 1: 검색 → 저장된 항목 → 새 글 → 진행 현황 → 나중에 알림', () => {
    render(base({ statusSummary: summaryOf(items(1, 'running', 'r')) }));
    const hrefs = [...document.querySelectorAll('.sidebar-actions a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/search', '/saved', '/unreads', '/status', '/reminders']);
  });

  it('STBOARD-AC-02 상태판 0개 → 새 글 → 나중에 알림(REMIND-AC-06 유지)', () => {
    render(base({ statusSummary: null }));
    const hrefs = [...document.querySelectorAll('.sidebar-actions a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/search', '/saved', '/unreads', '/reminders']);
    expect(screen.getByRole('link', { name: REMINDER_COPY.screenTitle })).toBeTruthy();
  });
});

describe('STBOARD-AC-04 배지', () => {
  it('STBOARD-AC-04 미완료 3(실패 0) → 「3」, .is-alert 없음, 꼬리 badgeLabel(3), done 제외', () => {
    render(base({ statusSummary: summaryOf([...items(3, 'running', 'r'), ...items(2, 'done', 'd')]) }));
    const badge = statusLink()!.querySelector('.unread-badge')!;
    expect(badge.textContent).toBe('3');
    expect(badge.classList.contains('is-alert')).toBe(false);
    expect(badge.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('link', { name: `${STATUS_BOARD_COPY.title}${COLLAPSED_LABEL_SEPARATOR}${STATUS_BOARD_COPY.badgeLabel(3)}` })).toBeTruthy();
  });

  it('STBOARD-AC-04 미완료 12(실패 2) → 「!12」 + .is-alert, 꼬리 badgeLabelAlert(12, 2) — 상태판 2개 합', () => {
    render(base({ statusSummary: summaryOf([...items(5, 'running', 'r'), ...items(1, 'failed', 'f')], [...items(5, 'queued', 'q'), ...items(1, 'attention', 'a')]) }));
    const badge = statusLink()!.querySelector('.unread-badge')!;
    expect(badge.textContent).toBe('!12');
    expect(badge.classList.contains('is-alert')).toBe(true);
    expect(screen.getByRole('link', { name: `${STATUS_BOARD_COPY.title}${COLLAPSED_LABEL_SEPARATOR}${STATUS_BOARD_COPY.badgeLabelAlert(12, 2)}` })).toBeTruthy();
  });

  it('STBOARD-AC-04 미완료 0 → 배지 0·꼬리 0, 미완료 120 → 「99+」·꼬리는 실제 수', () => {
    render(base({ statusSummary: summaryOf(items(2, 'done', 'd')) }));
    expect(statusLink()!.querySelector('.unread-badge')).toBeNull();
    expect(screen.getByRole('link', { name: STATUS_BOARD_COPY.title })).toBeTruthy();
    cleanup();
    render(base({ statusSummary: { open: 120, alert: 0 } }));
    expect(statusLink()!.querySelector('.unread-badge')!.textContent).toBe('99+');
    expect(screen.getByRole('link', { name: `${STATUS_BOARD_COPY.title}${COLLAPSED_LABEL_SEPARATOR}${STATUS_BOARD_COPY.badgeLabel(120)}` })).toBeTruthy();
  });
});

describe('STBOARD-AC-05 접힘 레일', () => {
  it('STBOARD-AC-05 텍스트 visually-hidden, title, 숫자 배지 0, alert ≥ 1이면 점 1개 / 0이면 0', () => {
    render(base({ collapsed: true, statusSummary: { open: 4, alert: 1 } }));
    const link = statusLink()!;
    expect(link.getAttribute('title')).toBe(STATUS_BOARD_COPY.title);
    expect(link.querySelector('.visually-hidden')?.textContent).toBe(STATUS_BOARD_COPY.title);
    expect(link.querySelector('.unread-badge')).toBeNull();
    expect(link.querySelectorAll('.sidebar-status-dot')).toHaveLength(1);
    cleanup();
    render(base({ collapsed: true, statusSummary: { open: 4, alert: 0 } }));
    expect(statusLink()!.querySelectorAll('.sidebar-status-dot')).toHaveLength(0);
  });
});

describe('STBOARD STF5 행이 사라질 때 포커스', () => {
  it('STBOARD-AC-01 포커스가 행에 있는데 상태판 0개 → 「새 글」 행으로(body 금지)', () => {
    const view = render(base({ statusSummary: { open: 1, alert: 0 } }));
    statusLink()!.focus();
    view.rerender(base({ statusSummary: null }));
    expect(document.activeElement?.getAttribute('href')).toBe('/unreads');
  });
});
