/**
 * W-11a 디자인 셸(시안 01·04·07): 사이드바 헤더·섹션 「채널」/「대화」·계정 카드, 연결 배너 장식 아이콘.
 * 모양은 Jarvis 시각 확인이 판정하고, 여기서는 구조·접근 이름·문구 불변만 고정한다.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Space } from '../../src/data';
import { Sidebar, TabBar } from '../../src/features/sidebar';
import { CONNECTION_TEXT, ConnectionBanner } from '../../src/features/sync';
import { APP_NAME, SIDEBAR_TOGGLE_COPY } from '../../src/ui/copy.js';

afterEach(cleanup);

const space = (id: string, kind: Space['kind'], extra: Partial<Space> = {}): Space => ({
  id, kind, name: id, unreadCount: 0, mentionCount: 0, unreadThreadCount: 0, ...extra,
});
const spaces = [space('dev', 'channel', { unreadCount: 2, mentionCount: 2 }), space('kim', 'dm'), space('ideas', 'channel', { unreadThreadCount: 1 })];
const account = { id: 'u1', displayName: '강영환', role: 'owner' as const };

describe('사이드바 셸(시안 01·04)', () => {
  it('앱 이름 헤더 + 섹션 「채널」·「대화」로 나누고 종류 안 순서는 유지', () => {
    render(<Sidebar spaces={spaces} selectedId="dev" collapsed={false} onSelect={() => {}} account={account} />);
    const nav = screen.getByRole('navigation', { name: '공간' });
    expect(within(nav).getByText(APP_NAME)).toBeTruthy();
    const channels = within(nav).getByRole('region', { name: '채널' });
    const dms = within(nav).getByRole('region', { name: '대화' });
    expect(within(channels).getAllByRole('button').map((b) => b.dataset['spaceId'])).toEqual(['dev', 'ideas']);
    expect(within(dms).getAllByRole('button').map((b) => b.dataset['spaceId'])).toEqual(['kim']);
    // 선택 항목 aria-current, 새 답글 표시는 접근 이름 유지.
    expect(within(channels).getByRole('button', { current: 'page' }).dataset['spaceId']).toBe('dev');
    expect(within(channels).getByRole('img', { name: '새 답글 있는 스레드 1개' })).toBeTruthy();
  });

  it('접기/펼치기 토글의 접근 이름은 정본 「사이드바 접기」/「사이드바 펼치기」(G-31)', () => {
    const { rerender } = render(<Sidebar spaces={spaces} selectedId={null} collapsed={false} onSelect={() => {}} onToggleCollapse={() => {}} />);
    expect(screen.getByRole('button', { name: SIDEBAR_TOGGLE_COPY.collapse })).toBeTruthy();
    expect(SIDEBAR_TOGGLE_COPY.collapse).toBe('사이드바 접기');
    rerender(<Sidebar spaces={spaces} selectedId={null} collapsed onSelect={() => {}} onToggleCollapse={() => {}} />);
    expect(screen.getByRole('button', { name: SIDEBAR_TOGGLE_COPY.expand })).toBeTruthy();
    expect(SIDEBAR_TOGGLE_COPY.expand).toBe('사이드바 펼치기');
  });

  // 2026-12-13: 계정 카드는 환경설정 「내 계정」 패널로 이동(test/preferences/preferences-dialog.test.tsx AccountPanel).
  it('AC1 계정 카드 없음: 표시 이름·역할은 사이드바에 렌더하지 않는다', () => {
    const { container } = render(<Sidebar spaces={spaces} selectedId={null} collapsed={false} onSelect={() => {}} account={account} />);
    expect(screen.queryByText('강영환')).toBeNull();
    expect(screen.queryByText('관리자')).toBeNull();
    expect(container.querySelector('.account-avatar')).toBeNull();
  });

  it('앱 심볼(ADR-009): .app-mark 안 <picture> — 다크 source symbol-dark, img symbol-light 높이 20, 장식', () => {
    const { container } = render(<Sidebar spaces={spaces} selectedId={null} collapsed={false} onSelect={() => {}} />);
    const picture = container.querySelector('.sidebar-header .app-mark > picture');
    expect(picture?.querySelector('source')?.getAttribute('media')).toBe('(prefers-color-scheme: dark)');
    expect(picture?.querySelector('source')?.getAttribute('srcset')).toBe('/icons/symbol-dark.svg');
    const img = picture?.querySelector('img');
    expect(img?.getAttribute('src')).toBe('/icons/symbol-light.svg');
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('height')).toBe('20');
  });

  it('compact는 헤더 제목 「공간」(시안 04)', () => {
    render(<Sidebar spaces={spaces} selectedId={null} collapsed={false} compact onSelect={() => {}} />);
    expect(screen.getByRole('heading', { level: 1, name: '공간' })).toBeTruthy();
  });

  it('「검색」 내비 링크(UI_STATES §2-23-1 page-spec): .sidebar-actions 첫 행(저장된 항목 위)·단축키·aria-current, compact 머리 검색 버튼 0 — 없으면 렌더하지 않는다', () => {
    const open = vi.fn();
    const { container, rerender } = render(
      <Sidebar spaces={spaces} selectedId={null} collapsed={false} onSelect={() => {}} onOpenSearch={open} onOpenSaved={() => {}} />,
    );
    const link = screen.getByRole('link', { name: '검색' });
    expect(container.querySelector('.sidebar-actions')?.firstElementChild).toBe(link);
    expect(link.getAttribute('href')).toBe('/search');
    expect(link.getAttribute('aria-keyshortcuts')).toBe('Control+K Meta+K');
    expect(link.hasAttribute('aria-current')).toBe(false);
    expect(link.nextElementSibling?.getAttribute('href')).toBe('/saved');
    expect(container.querySelector('.sidebar-jump')).toBeNull();
    link.click();
    expect(open).toHaveBeenCalledTimes(1);
    rerender(<Sidebar spaces={spaces} selectedId={null} collapsed={false} compact onSelect={() => {}} onOpenSearch={open} searchCurrent />);
    expect(screen.queryByRole('link', { name: '검색' })).toBeNull();
    expect(within(container.querySelector('.sidebar-header') as HTMLElement).queryByRole('button', { name: '검색' })).toBeNull();
    rerender(<TabBar spaces={spaces} onOpenSearch={open} searchCurrent />);
    expect(screen.getByRole('link', { name: '검색' }).getAttribute('aria-current')).toBe('page');
    rerender(<Sidebar spaces={spaces} selectedId={null} collapsed={false} onSelect={() => {}} />);
    expect(screen.queryByRole('link', { name: '검색' })).toBeNull();
  });


  it('빈 섹션은 렌더하지 않는다', () => {
    render(<Sidebar spaces={[space('dev', 'channel')]} selectedId={null} collapsed={false} onSelect={() => {}} />);
    expect(screen.queryByRole('region', { name: '대화' })).toBeNull();
  });
});

describe('연결 배너(시안 02·07)', () => {
  it('아이콘은 장식이고 문구는 정본 그대로', () => {
    const { container, rerender } = render(<ConnectionBanner state="offline" />);
    const banner = screen.getByRole('status');
    expect(banner.textContent).toBe(CONNECTION_TEXT.offline);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    rerender(<ConnectionBanner state="connected" />);
    expect(container.querySelector('svg')).toBeNull();
  });
});
