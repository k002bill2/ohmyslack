/** compact 「공간」 화면 구조(UI_STATES §2-16-4·§2-22-2): 머리(톱니) → 작업 줄 → 목록 → 하단 바 「이동」. medium·wide·레일은 기존 자리. 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Account } from '../../src/data';
import { Sidebar, type SidebarProps } from '../../src/features/sidebar';
import { PreferencesDialog } from '../../src/features/preferences';
import { SIDEBAR_FOLDER_COPY, SIDEBAR_SHELL_COPY } from '../../src/features/sidebar/copy.js';
import { PREFERENCES_COPY, SIDEBAR_COPY, STATUS_BOARD_COPY } from '../../src/ui/copy.js';
import { ch, flush, harness } from './folders-harness.js';

afterEach(cleanup);

const noop = () => undefined;
const owner = { id: 'u1', displayName: '오너', role: 'owner' } as Account;
const member = { id: 'u2', displayName: '멤버', role: 'member' } as Account;
const top: Partial<SidebarProps> = {
  account: owner,
  onBrowseChannels: noop,
  onStartDm: noop,
  onCreateChannel: noop,
  onOpenSearch: noop,
  onOpenSaved: noop,
  onOpenUnreads: noop,
  onOpenReminders: noop,
  onOpenStatus: noop,
  statusSummary: { open: 2, alert: 0 },
  onOpenPreferences: noop,
};
const HREFS = ['/search', '/saved', '/unreads', '/reminders', '/status'];
const C = ch(1, '기획');
const TOOLS = [SIDEBAR_COPY.browseChannels, SIDEBAR_COPY.startDm, SIDEBAR_COPY.createChannel, SIDEBAR_FOLDER_COPY.create];
const names = (selector: string) => [...document.querySelectorAll(selector)].map((b) => b.getAttribute('aria-label'));
const nav = () => screen.getByRole('navigation', { name: SIDEBAR_SHELL_COPY.spaces });
const bar = () => within(nav()).getByRole('navigation', { name: SIDEBAR_SHELL_COPY.go });
const gear = () => screen.getByRole('button', { name: PREFERENCES_COPY.open });
const hrefs = (root: Element) => [...root.children].map((a) => a.getAttribute('href'));
const entry = () => screen.queryByRole('button', { name: SIDEBAR_FOLDER_COPY.create });

describe('compact 구조', () => {
  it('머리(톱니) → .sidebar-tools → 목록 → 하단 바 순서, 하단 계정 줄 0', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: top });
    expect([...nav().children].map((el) => el.classList[0])).toEqual(['sidebar-header', 'sidebar-tools', 'space-sections', 'sidebar-actions']);
    expect(nav().lastElementChild).toBe(bar());
    expect(bar().className).toBe('sidebar-actions sidebar-bar');
    expect(document.querySelectorAll('.sidebar-account')).toHaveLength(0);
  });

  it('작업 버튼 4개·톱니·이동 링크 5개는 접근 이름마다 1개, 버튼은 title 같음', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: top });
    expect(names('.sidebar > .sidebar-tools > button')).toEqual(TOOLS);
    expect(document.querySelectorAll('.sidebar-actions button')).toHaveLength(0);
    for (const name of [...TOOLS, PREFERENCES_COPY.open]) {
      const found = screen.getAllByRole('button', { name });
      expect(found).toHaveLength(1);
      expect(found[0]?.title).toBe(name);
    }
    expect(hrefs(bar())).toEqual(HREFS);
    for (const href of HREFS) expect(document.querySelectorAll(`a[href="${href}"]`)).toHaveLength(1);
  });

  it('톱니는 .sidebar-header-end 안(머리 직계 버튼 0 — 복귀 포커스 대상이 되지 않는다)', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: top });
    expect(gear().parentElement?.className).toBe('sidebar-header-end');
    expect(document.querySelectorAll('.sidebar-header > button')).toHaveLength(0);
  });

  it.each([
    ['account 없음', { account: undefined }],
    ['onOpenPreferences 없음', { onOpenPreferences: undefined }],
  ])('%s: 톱니 0', (_, extra) => {
    const { account, onOpenPreferences, ...rest } = { ...top, ...extra };
    render(<Sidebar spaces={[]} selectedId={null} collapsed={false} compact onSelect={noop} {...rest} {...(account ? { account } : {})} {...(onOpenPreferences ? { onOpenPreferences } : {})} />);
    expect(screen.queryByRole('button', { name: PREFERENCES_COPY.open })).toBeNull();
  });

  it('Tab(DOM) 순서: 환경설정 → 작업 4개 → 목록 → 검색 → 저장 → 새 글 → 나중에 알림 → 진행 현황', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: top });
    const stops = [...nav().querySelectorAll('button, a')];
    const order = stops.map((el) => el.getAttribute('href') ?? el.getAttribute('data-space-id') ?? el.getAttribute('aria-label'));
    expect(order.slice(0, 6)).toEqual([PREFERENCES_COPY.open, ...TOOLS, C.id]);
    expect(order.slice(-5)).toEqual(HREFS);
    // 작업 버튼과 바 사이는 모두 목록 안이다.
    expect(stops.slice(5, -5).every((el) => el.closest('.space-sections') !== null)).toBe(true);
    expect(nav().querySelectorAll('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])')).toHaveLength(0);
  });

  it('비관리자: 채널 만들기 없이 3개', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: { ...top, account: member } });
    expect(names('.sidebar-tools > button')).toEqual([TOOLS[0], TOOLS[1], TOOLS[3]]);
  });

  it.each([
    ['로딩', { listState: 'loading' }],
    ['오류', { listState: 'error' }],
    ['대화 0개', { listState: 'ready' }],
  ] satisfies [string, Partial<SidebarProps>][])('목록 %s: 바가 마지막 자식이고 링크 5개, 「새 폴더…」 없이 3개', (_, extra) => {
    render(<Sidebar spaces={[]} selectedId={null} collapsed={false} compact onSelect={noop} {...top} {...extra} />);
    expect(nav().lastElementChild).toBe(bar());
    expect(hrefs(bar())).toEqual(HREFS);
    expect(names('.sidebar-tools > button')).toEqual(TOOLS.slice(0, 3));
  });

  it('폴더 조회 실패: 「새 폴더…」 없이 3개', async () => {
    await harness({ spaces: [C], folders: [], firstGet: 'fail', compact: true, extra: top });
    expect(names('.sidebar-tools > *')).toEqual(TOOLS.slice(0, 3));
  });

  it('폴더 첫 조회가 늦게 끝나면 「새 폴더…」가 마지막에 붙고 앞 버튼은 같은 노드', async () => {
    const h = await harness({ spaces: [C], folders: [], firstGet: 'pending', compact: true, extra: top });
    const tools = document.querySelector('.sidebar-tools')!;
    const before = [...tools.children];
    expect(before).toHaveLength(3);
    await h.releaseGet();
    expect([...tools.children].slice(0, 3)).toEqual(before);
    expect(tools.children).toHaveLength(4);
    expect(tools.lastElementChild).toBe(entry());
  });

  it('톱니 → 환경설정 Dialog → Esc → 포커스가 톱니로 돌아온다', async () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Sidebar spaces={[C]} selectedId={null} collapsed={false} compact onSelect={noop} {...top} onOpenPreferences={() => setOpen(true)} />
          {open && <PreferencesDialog sections={[{ id: 'a', label: '섹션', content: <p>내용</p> }]} onClose={() => setOpen(false)} />}
        </>
      );
    }
    render(<Host />);
    const btn = gear();
    btn.focus();
    fireEvent.click(btn);
    await flush();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it('「새 폴더…」 Dialog를 열고 Esc로 닫으면 포커스가 그 버튼으로 돌아온다', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: top });
    const btn = entry()!;
    expect(btn.closest('.sidebar-tools')).not.toBeNull();
    btn.focus();
    await act(async () => void fireEvent.click(btn));
    await flush();
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel)).toBeTruthy();
    await act(async () => void fireEvent.keyDown(dialog, { key: 'Escape' }));
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(btn);
  });
});

describe('medium·wide·레일은 기존 자리', () => {
  it.each([
    ['펼침', false, TOOLS],
    ['레일', true, TOOLS.slice(0, 3)],
  ] as const)('%s: 버튼은 .sidebar-actions 끝(링크 뒤), compact 전용 묶음 0개, 하단 「환경설정」 그대로', async (_, collapsed, expected) => {
    await harness({ spaces: [C], folders: [], collapsed, extra: { ...top, onToggleCollapse: noop } });
    expect(document.querySelectorAll('.sidebar-tools, .sidebar-bar, .sidebar-header-end')).toHaveLength(0);
    expect(screen.getAllByRole('navigation')).toHaveLength(1);
    expect(gear().parentElement?.className).toBe('sidebar-account');
    expect(gear().className).toBe('sidebar-saved sidebar-preferences');
    expect(nav().lastElementChild).toBe(gear().parentElement);
    const row = [...document.querySelector('.sidebar-actions')!.children];
    expect(row.map((el) => el.getAttribute('href') ?? el.getAttribute('aria-label'))).toEqual(['/search', '/saved', '/unreads', '/status', '/reminders', ...expected]);
  });

  it('펼침, 상태판 0개: 빈 자리를 두지 않는다', async () => {
    await harness({ spaces: [C], folders: [], extra: { ...top, statusSummary: null } });
    expect(hrefs(document.querySelector('.sidebar-actions')!).slice(0, 4)).toEqual(['/search', '/saved', '/unreads', '/reminders']);
    expect(document.querySelectorAll('.sidebar-actions > [aria-hidden]')).toHaveLength(0);
  });
});

describe('compact 「진행 현황」 자리', () => {
  const at = (extra: Partial<SidebarProps>) => <Sidebar spaces={[C]} selectedId={null} collapsed={false} compact onSelect={noop} {...top} {...extra} />;

  it('상태판 없음 → 도착: 앞 네 링크는 같은 노드, 자식 5개 유지, 빈 자리는 aria-hidden 비대화형', () => {
    const { rerender } = render(at({ statusSummary: null }));
    const before = [...bar().children];
    expect(hrefs(bar())).toEqual([...HREFS.slice(0, 4), null]);
    const slot = before[4]!;
    expect(slot.getAttribute('aria-hidden')).toBe('true');
    expect(slot.matches('button, a, [tabindex]')).toBe(false);
    expect(slot.childNodes).toHaveLength(0);
    rerender(at({}));
    expect(bar().children).toHaveLength(5);
    before.slice(0, 4).forEach((el, i) => expect(bar().children[i]).toBe(el));
    expect(hrefs(bar())).toEqual(HREFS);
  });

  it('진행 현황 기능 자체가 없으면(onOpenStatus 없음) 자리도 없다', () => {
    render(<Sidebar spaces={[C]} selectedId={null} collapsed={false} compact onSelect={noop} account={owner} onOpenSearch={noop} onOpenSaved={noop} onOpenUnreads={noop} onOpenReminders={noop} statusSummary={null} />);
    expect(hrefs(bar())).toEqual(HREFS.slice(0, 4));
  });

  it('포커스된 「진행 현황」이 사라지면 「새 글」로(STF5)', () => {
    const { rerender } = render(at({}));
    within(bar()).getByRole('link', { name: new RegExp(STATUS_BOARD_COPY.title, 'u') }).focus();
    rerender(at({ statusSummary: null }));
    expect(document.activeElement?.getAttribute('href')).toBe('/unreads');
  });
});
