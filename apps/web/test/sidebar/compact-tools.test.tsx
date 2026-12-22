/** compact 「공간」 머리의 작업 버튼·이동 줄 구조(UI_STATES §2-16-4·§2-22-2). medium·wide·레일은 기존 자리. 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Account, SidebarFoldersApi, SidebarFoldersSnapshot } from '../../src/data';
import { Sidebar, type SidebarProps } from '../../src/features/sidebar';
import { SIDEBAR_FOLDER_COPY } from '../../src/features/sidebar/copy.js';
import { SIDEBAR_COPY } from '../../src/ui/copy.js';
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
};
const C = ch(1, '기획');
const TOOLS = [SIDEBAR_COPY.browseChannels, SIDEBAR_COPY.startDm, SIDEBAR_COPY.createChannel, SIDEBAR_FOLDER_COPY.create];
const names = (selector: string) => [...document.querySelectorAll(selector)].map((b) => b.getAttribute('aria-label'));
const slots = () => document.querySelectorAll('.sidebar-tools-slot');
const entry = () => screen.queryByRole('button', { name: SIDEBAR_FOLDER_COPY.create });

describe('compact 작업 버튼 자리', () => {
  it('머리 .sidebar-tools 안에 4개, .sidebar-actions 안 버튼 0개, 접근 이름마다 1개·title 같음', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: top });
    expect(names('.sidebar-header > .sidebar-tools > button')).toEqual(TOOLS);
    expect(document.querySelectorAll('.sidebar-actions button')).toHaveLength(0);
    for (const name of TOOLS) {
      const found = screen.getAllByRole('button', { name });
      expect(found).toHaveLength(1);
      expect(found[0]?.title).toBe(name);
    }
  });

  it('Tab(DOM) 순서: 채널 찾기 → DM 시작 → 채널 만들기 → 새 폴더 → 검색 → 저장 → 새 글 → 진행 현황 → 나중에 알림 → 목록', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: top });
    const nav = screen.getByRole('navigation');
    const order = [...nav.querySelectorAll('button, a')].map((el) => el.getAttribute('href') ?? el.getAttribute('aria-label') ?? el.getAttribute('data-space-id'));
    expect(order.slice(0, 10)).toEqual([...TOOLS, '/search', '/saved', '/unreads', '/status', '/reminders', C.id]);
    expect(nav.querySelectorAll('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])')).toHaveLength(0);
  });

  it('비관리자: 채널 만들기 없이 3개', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: { ...top, account: member } });
    expect(names('.sidebar-tools > button')).toEqual([TOOLS[0], TOOLS[1], TOOLS[3]]);
  });

  it('상태판 0개: 이동 링크 4개, 빈 칸 0(.sidebar-actions 자식 = 링크 4개)', async () => {
    await harness({ spaces: [C], folders: [], compact: true, extra: { ...top, statusSummary: null } });
    const row = document.querySelector('.sidebar-actions')!;
    expect([...row.children].map((a) => a.getAttribute('href'))).toEqual(['/search', '/saved', '/unreads', '/reminders']);
  });

  it('「새 폴더…」 Dialog를 열고 Esc로 닫으면 포커스가 머리의 그 버튼으로 돌아온다', async () => {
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
  ] as const)('%s: 버튼은 .sidebar-actions 끝(링크 뒤), .sidebar-tools·자리 0개', async (_, collapsed, expected) => {
    await harness({ spaces: [C], folders: [], collapsed, extra: { ...top, onToggleCollapse: noop } });
    expect(document.querySelectorAll('.sidebar-tools')).toHaveLength(0);
    expect(slots()).toHaveLength(0);
    const row = [...document.querySelector('.sidebar-actions')!.children];
    expect(row.map((el) => el.getAttribute('href') ?? el.getAttribute('aria-label'))).toEqual(['/search', '/saved', '/unreads', '/status', '/reminders', ...expected]);
  });

  it('펼침에서 폴더 조회 중이어도 자리를 두지 않는다', async () => {
    await harness({ spaces: [C], folders: [], firstGet: 'pending', extra: top });
    expect(slots()).toHaveLength(0);
  });
});

describe('compact 「새 폴더…」 자리 예약', () => {
  it('폴더 첫 조회 중: aria-hidden 비대화형 자리 1개가 마지막 → 완료되면 같은 자리에 버튼', async () => {
    const h = await harness({ spaces: [C], folders: [], firstGet: 'pending', compact: true, extra: top });
    const tools = document.querySelector('.sidebar-tools')!;
    expect(entry()).toBeNull();
    expect(slots()).toHaveLength(1);
    const slot = slots()[0]!;
    expect(tools.lastElementChild).toBe(slot);
    expect(slot.getAttribute('aria-hidden')).toBe('true');
    expect(slot.matches('button, a, [tabindex]')).toBe(false);
    const count = tools.children.length;
    await h.releaseGet();
    expect(slots()).toHaveLength(0);
    expect(tools.lastElementChild).toBe(entry());
    expect(tools.children).toHaveLength(count);
  });

  it('폴더 조회 실패: 자리·버튼 없음', async () => {
    await harness({ spaces: [C], folders: [], firstGet: 'fail', compact: true, extra: top });
    expect(slots()).toHaveLength(0);
    expect(entry()).toBeNull();
  });

  const folders = (status: SidebarFoldersSnapshot['status']): SidebarFoldersSnapshot => ({ status, folders: [], retrying: false });
  const at = (extra: Partial<SidebarProps>) => render(<Sidebar spaces={[]} selectedId={null} collapsed={false} compact onSelect={noop} {...top} {...extra} />);
  const folderApi = {} as SidebarFoldersApi;

  it.each([
    ['대화 목록·폴더 모두 첫 조회 중', { listState: 'loading', folders: folders('loading'), folderApi }, 1],
    ['대화 목록만 조회 중(폴더 먼저 도착)', { listState: 'loading', folders: folders('ready'), folderApi }, 1],
    ['대화 0개로 확정(폴더는 아직 조회 중)', { listState: 'ready', folders: folders('loading'), folderApi }, 0],
    ['대화 0개로 확정', { listState: 'ready', folders: folders('ready'), folderApi }, 0],
    ['대화 목록 조회 실패', { listState: 'error', folders: folders('loading'), folderApi }, 0],
    ['폴더 조회 실패, 대화 목록 조회 중', { listState: 'loading', folders: folders('error'), folderApi }, 0],
    ['폴더 기능 없음', { listState: 'loading' }, 0],
  ] satisfies [string, Partial<SidebarProps>, number][])('%s', (_, extra, expected) => {
    at(extra);
    expect(slots()).toHaveLength(expected);
    expect(entry()).toBeNull();
  });
});
