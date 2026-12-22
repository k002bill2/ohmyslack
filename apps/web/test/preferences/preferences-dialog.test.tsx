import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App.js';
import { AccountPanel, PreferencesDialog, type PreferencesSection } from '../../src/features/preferences';
import { resetPushMemory, type PushEnv } from '../../src/features/pwa';
import { PushSettings } from '../../src/features/pwa';
import { Sidebar } from '../../src/features/sidebar';
import { DIALOG_CLOSE_LABEL, MEMBER_ADMIN_COPY, PREFERENCES_COPY as P, PUSH_SETTINGS_COPY, SESSION_LIST_COPY, SIDEBAR_COPY } from '../../src/ui/copy.js';
import { breakpoints } from '../../src/ui/tokens.js';
import { memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

afterEach(() => {
  cleanup();
  resetPushMemory();
});

const env: PushEnv = {
  userAgent: 'Mozilla/5.0 (Macintosh) Chrome/140',
  standalone: () => false,
  supported: true,
  permission: () => 'default',
  requestPermission: async () => 'default',
  pushManager: async () => ({ getSubscription: async () => null, subscribe: vi.fn() }),
};
const server = { vapidPublicKey: async () => 'BEl62iUY', register: async () => 'id', unregister: async () => undefined };
const account = { id: 'u1', displayName: '강영환', role: 'owner' as const };

const notifications: PreferencesSection = {
  id: 'notifications',
  label: P.sections.notifications,
  description: P.notificationsDescription,
  content: <PushSettings env={env} server={server} />,
};
/** 가짜 섹션 — 배열 항목 하나 추가로 목록·전환·tabpanel 연결이 늘어나는지 증명. */
const fake: PreferencesSection = { id: 'fake', label: '가짜 섹션', content: <p>가짜 내용</p> };

/** 설정 아이콘(트리거) → Dialog. 닫으면 언마운트(포커스 복귀 확인용). */
function Harness({ sections }: { readonly sections: readonly PreferencesSection[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Sidebar spaces={[]} selectedId={null} collapsed={false} onSelect={() => {}} account={account} onOpenPreferences={() => setOpen(true)} />
      {open && <PreferencesDialog sections={sections} onClose={() => setOpen(false)} />}
    </>
  );
}

describe('PreferencesDialog hideTitle', () => {
  it('hideTitle 섹션은 패널 h3 없이 내용 h1만 제목으로 남고, 일반 섹션은 h3를 유지한다', () => {
    const own: PreferencesSection = { id: 'own', label: '로그인한 기기', hideTitle: true, description: '숨김 설명', content: <h1>로그인한 기기</h1> };
    const plain: PreferencesSection = { id: 'plain', label: '내 계정', content: <p>내용</p> };
    render(<PreferencesDialog sections={[own, plain]} onClose={() => {}} />);
    const panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(screen.getByRole('tab', { name: '로그인한 기기' }).id);
    expect(within(panel).queryByRole('heading', { level: 3 })).toBeNull();
    expect(within(panel).queryByText('숨김 설명')).toBeNull();
    expect(screen.getAllByRole('heading', { name: '로그인한 기기' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('tab', { name: '내 계정' }));
    expect(within(screen.getByRole('tabpanel')).getByRole('heading', { level: 3, name: '내 계정' })).toBeTruthy();
  });
});

describe('PreferencesDialog(환경설정 — 섹션 배열 구조)', () => {
  it('섹션 1개여도 세로 tablist를 보이고 「알림」 패널에 PushSettings가 그대로 렌더된다', async () => {
    render(<PreferencesDialog sections={[notifications]} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: P.title });
    const list = within(dialog).getByRole('tablist', { name: P.sectionsLabel });
    expect(list.getAttribute('aria-orientation')).toBe('vertical');
    const tab = within(list).getByRole('tab', { name: P.sections.notifications });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    const panel = within(dialog).getByRole('tabpanel', { name: P.sections.notifications });
    expect(tab.getAttribute('aria-controls')).toBe(panel.id);
    expect(within(panel).getByRole('heading', { level: 3, name: P.sections.notifications })).toBeTruthy();
    expect(within(panel).getByText(P.notificationsDescription)).toBeTruthy();
    expect(await within(panel).findByRole('button', { name: PUSH_SETTINGS_COPY.enable })).toBeTruthy();
  });

  it('가짜 섹션을 하나 더 넣으면 목록 2개, 클릭·화살표로 전환되고 tabpanel이 선택 탭과 연결된다', () => {
    render(<PreferencesDialog sections={[notifications, fake]} onClose={() => {}} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([P.sections.notifications, '가짜 섹션']);
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1]);

    fireEvent.click(tabs[1] as HTMLElement);
    let panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[1]?.id);
    expect(within(panel).getByText('가짜 내용')).toBeTruthy();

    fireEvent.keyDown(tabs[1] as HTMLElement, { key: 'ArrowDown' }); // 끝에서 처음으로 순환
    expect(document.activeElement).toBe(tabs[0]);
    panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0]?.id);
    fireEvent.keyDown(tabs[0] as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs[1] as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(tabs[0]);
    fireEvent.keyDown(tabs[0] as HTMLElement, { key: 'End' });
    expect(document.activeElement).toBe(tabs[1]);
  });

  it('키보드: 설정 아이콘 Enter로 열리고, 화살표로 섹션 이동, Esc로 닫혀 설정 아이콘으로 포커스가 돌아간다', async () => {
    const user = userEvent.setup();
    render(<Harness sections={[notifications, fake]} />);
    const trigger = screen.getByRole('button', { name: P.open });
    expect(trigger.getAttribute('title')).toBe(P.open);
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog', { name: P.title })).toBeTruthy();
    const first = screen.getByRole('tab', { name: P.sections.notifications });
    first.focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '가짜 섹션' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('닫기 버튼으로도 닫힌다', () => {
    const onClose = vi.fn();
    render(<PreferencesDialog sections={[fake]} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: DIALOG_CLOSE_LABEL }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('포커스 트랩 × roving tabindex(Codex P1-2)', () => {
  const textOnly = (id: string, label: string): PreferencesSection => ({ id, label, content: <p>{label} 내용</p> });

  it.each([0, 1])('섹션 2개(포커스 가능한 내용 없음, %i번 선택) — Tab/Shift+Tab이 닫기·선택 탭·패널만 돌고 비선택 탭으로 가지 않는다', async (selected) => {
    const user = userEvent.setup();
    const sections = [textOnly('a', '섹션 가'), textOnly('b', '섹션 나')];
    render(<PreferencesDialog sections={sections} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: P.title });
    const close = within(dialog).getByRole('button', { name: DIALOG_CLOSE_LABEL });
    const tabs = within(dialog).getAllByRole('tab');
    if (selected === 1) fireEvent.click(tabs[1]!);
    const active = tabs[selected]!;
    const inactive = tabs[1 - selected]!;
    const panel = within(dialog).getByRole('tabpanel');
    expect(panel.tabIndex).toBe(0);

    close.focus();
    const forward: Element[] = [];
    for (let i = 0; i < 4; i += 1) {
      await user.tab();
      forward.push(document.activeElement!);
    }
    expect(forward).toEqual([active, panel, close, active]);

    close.focus();
    const backward: Element[] = [];
    for (let i = 0; i < 4; i += 1) {
      await user.tab({ shift: true });
      backward.push(document.activeElement!);
    }
    expect(backward).toEqual([panel, active, close, panel]);
    expect([...forward, ...backward]).not.toContain(inactive);
  });
});

describe('사이드바 하단 「환경설정」 버튼(2026-12-13)', () => {
  it.each([
    ['펼침', false],
    ['접힘', true],
  ])('AC1 %s: 하단은 「환경설정」 버튼 1개 — 계정 카드·멤버 관리·로그인한 기기·로그아웃 0', (_name, collapsed) => {
    const { container } = render(
      <Sidebar spaces={[]} selectedId={null} collapsed={collapsed} onSelect={() => {}} account={account} onOpenPreferences={() => {}} />,
    );
    const bottom = container.querySelector('.sidebar-account') as HTMLElement;
    expect(within(bottom).getAllByRole('button').map((b) => b.textContent)).toEqual([P.open]);
    expect(container.querySelector('.account-card')).toBeNull();
    for (const name of [MEMBER_ADMIN_COPY.title, SESSION_LIST_COPY.title, SIDEBAR_COPY.logout]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    const trigger = screen.getByRole('button', { name: P.open });
    expect(trigger.getAttribute('title')).toBe(P.open);
    expect(trigger.getAttribute('aria-label')).toBe(collapsed ? P.open : null);
  });

  it('AC1 compact: 머리 오른쪽 톱니 1개(이름·툴팁 「환경설정」, 글자 없음), 하단 줄 0 — 계정 카드·멤버 관리·로그인한 기기·로그아웃 0', () => {
    const onOpenPreferences = vi.fn();
    const { container } = render(<Sidebar spaces={[]} selectedId={null} collapsed={false} compact onSelect={() => {}} account={account} onOpenPreferences={onOpenPreferences} />);
    expect(container.querySelector('.sidebar-account')).toBeNull();
    expect(container.querySelector('.account-card')).toBeNull();
    for (const name of [MEMBER_ADMIN_COPY.title, SESSION_LIST_COPY.title, SIDEBAR_COPY.logout]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    const end = container.querySelector('.sidebar-header > .sidebar-header-end') as HTMLElement;
    const trigger = screen.getByRole('button', { name: P.open });
    expect(within(end).getAllByRole('button')).toEqual([trigger]);
    expect(trigger.textContent).toBe('');
    expect(trigger.getAttribute('title')).toBe(P.open);
    expect(trigger.getAttribute('aria-label')).toBe(P.open);
    fireEvent.click(trigger);
    expect(onOpenPreferences).toHaveBeenCalledOnce();
  });

  it('AC1 account·onOpenPreferences 중 하나라도 없으면 버튼을 렌더하지 않는다', () => {
    const { rerender } = render(<Sidebar spaces={[]} selectedId={null} collapsed onSelect={() => {}} account={account} onOpenPreferences={() => {}} />);
    expect(screen.getByRole('button', { name: P.open })).toBeTruthy();
    rerender(<Sidebar spaces={[]} selectedId={null} collapsed onSelect={() => {}} account={account} />);
    expect(screen.queryByRole('button', { name: P.open })).toBeNull();
    rerender(<Sidebar spaces={[]} selectedId={null} collapsed onSelect={() => {}} onOpenPreferences={() => {}} />);
    expect(screen.queryByRole('button', { name: P.open })).toBeNull();
  });
});

describe('「내 계정」 패널(AccountPanel)', () => {
  it('AC2 계정 카드: 표시 이름 + 역할(관리자), 이니셜은 장식(aria-hidden, 텍스트 노드 없음), 「로그아웃」은 onLogout이 있을 때만', () => {
    const { container, rerender } = render(<AccountPanel account={account} />);
    expect(screen.getByText('강영환')).toBeTruthy();
    expect(screen.getByText(MEMBER_ADMIN_COPY.roles.owner)).toBeTruthy();
    const avatar = container.querySelector('.account-avatar');
    expect(avatar?.getAttribute('aria-hidden')).toBe('true');
    expect(avatar?.getAttribute('data-initial')).toBe('강');
    expect(avatar?.textContent).toBe('');
    expect(screen.queryByRole('button', { name: SIDEBAR_COPY.logout })).toBeNull();
    const onLogout = vi.fn();
    rerender(<AccountPanel account={{ ...account, role: 'member' }} onLogout={onLogout} />);
    expect(screen.getByText(MEMBER_ADMIN_COPY.roles.member)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: SIDEBAR_COPY.logout }));
    expect(onLogout).toHaveBeenCalledOnce();
  });
});

/** 세션·멤버·로그아웃 API를 모두 갖춘 메모리 데이터 소스. */
function fullSource(role: 'owner' | 'member', withPush = true) {
  const me = { ...account, role };
  return Object.assign(memory({ account: me }), {
    ...(withPush ? { push: server } : {}),
    logout: vi.fn(async () => undefined),
    listSessions: vi.fn(async () => ({
      ok: true as const,
      value: [
        { id: 's1', deviceLabel: 'Mac · Chrome', createdAt: '2026-11-01T00:00:00.000Z', lastSeenAt: '2026-12-13T00:00:00.000Z', current: true },
        { id: 's2', deviceLabel: 'iPhone · Safari', createdAt: '2026-11-01T00:00:00.000Z', lastSeenAt: '2026-12-10T00:00:00.000Z', current: false },
      ],
    })),
    revokeSession: vi.fn(async () => ({ ok: true as const, value: null })),
    listMembers: vi.fn(async () => ({
      ok: true as const,
      value: [
        { id: 'u1', displayName: '강영환', role: 'owner' as const },
        { id: 'u2', displayName: 'B', role: 'member' as const },
      ],
    })),
    createInvite: vi.fn(async () => ({ ok: false as const, status: 403 as const })),
    deactivateMember: vi.fn(async () => ({ ok: true as const, value: null })),
  });
}

async function openPreferences(user: ReturnType<typeof userEvent.setup>) {
  const trigger = await screen.findByRole('button', { name: P.open });
  await act(async () => {
    await user.click(trigger);
  });
  return { trigger, dialog: screen.getByRole('dialog', { name: P.title }) };
}

describe('AppShell 환경설정 배선', () => {
  it('AC4 push가 없어도 「환경설정」 버튼이 보이고 「내 계정」 섹션 하나로 열린다', async () => {
    installViewport(1280);
    const user = userEvent.setup();
    render(<App dataSource={memory({ account })} />);
    await screen.findByRole('navigation', { name: '공간' });
    const { dialog } = await openPreferences(user);
    expect(within(dialog).getAllByRole('tab').map((t) => t.textContent)).toEqual([P.sections.account]);
    const panel = within(dialog).getByRole('tabpanel', { name: P.sections.account });
    expect(within(panel).getByText(account.displayName)).toBeTruthy();
    expect(within(panel).getByText(MEMBER_ADMIN_COPY.roles.owner)).toBeTruthy();
  });

  it('AC2 owner: 섹션 순서 내 계정 → 알림 → 로그인한 기기 → 멤버 관리, 처음엔 「내 계정」 선택', async () => {
    installViewport(1280);
    const user = userEvent.setup();
    render(<App dataSource={fullSource('owner')} />);
    const { dialog } = await openPreferences(user);
    const tabs = within(dialog).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([P.sections.account, P.sections.notifications, SESSION_LIST_COPY.title, MEMBER_ADMIN_COPY.title]);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
  });

  it('owner 4탭 모두 장식 아이콘 svg 정확히 1개(user·bell·smartphone·users)', async () => {
    installViewport(1280);
    const user = userEvent.setup();
    render(<App dataSource={fullSource('owner')} />);
    const { dialog } = await openPreferences(user);
    const tabs = within(dialog).getAllByRole('tab');
    expect(tabs).toHaveLength(4);
    for (const tab of tabs) expect(tab.querySelectorAll('svg'), tab.textContent ?? '').toHaveLength(1);
    expect(tabs.map((t) => t.querySelector('svg')?.getAttribute('aria-hidden'))).toEqual(['true', 'true', 'true', 'true']);
    expect(tabs[0]?.querySelector('svg')?.getAttribute('data-icon')).toBe('user');
    expect(tabs[1]?.querySelector('svg')?.getAttribute('data-icon')).toBe('bell');
  });

  it('AC2 member: 「멤버 관리」 탭 0, 내 계정 역할은 「멤버」', async () => {
    installViewport(1280);
    const user = userEvent.setup();
    render(<App dataSource={fullSource('member', false)} />);
    const { dialog } = await openPreferences(user);
    expect(within(dialog).getAllByRole('tab').map((t) => t.textContent)).toEqual([P.sections.account, SESSION_LIST_COPY.title]);
    expect(within(dialog).queryByRole('tab', { name: MEMBER_ADMIN_COPY.title })).toBeNull();
    expect(within(dialog).getByText(MEMBER_ADMIN_COPY.roles.member)).toBeTruthy();
  });

  it('AC3 「내 계정」 「로그아웃」 → 기존 logout 1회(확인 없음)', async () => {
    installViewport(1280);
    const user = userEvent.setup();
    const ds = fullSource('owner');
    render(<App dataSource={ds} />);
    const { dialog } = await openPreferences(user);
    await act(async () => {
      await user.click(within(dialog).getByRole('button', { name: SIDEBAR_COPY.logout }));
    });
    expect(ds.logout).toHaveBeenCalledTimes(1);
  });

  it('AC3 「멤버 관리」 패널: 목록 + 비활성화 확인 Dialog, Esc는 위 Dialog만 닫고 환경설정은 남는다', async () => {
    installViewport(1280);
    const user = userEvent.setup();
    render(<App dataSource={fullSource('owner')} />);
    const { dialog } = await openPreferences(user);
    await act(async () => {
      await user.click(within(dialog).getByRole('tab', { name: MEMBER_ADMIN_COPY.title }));
    });
    const panel = within(dialog).getByRole('tabpanel', { name: MEMBER_ADMIN_COPY.title });
    await act(async () => {
      await user.click(await within(panel).findByRole('button', { name: 'B 비활성화' }));
    });
    expect(screen.getAllByRole('dialog')).toHaveLength(2);
    await user.keyboard('{Escape}');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: P.title })).toBeTruthy();
  });

  it('AC3 「로그인한 기기」 패널: 목록 + 기기 로그아웃 확인 Dialog, Esc는 위 Dialog만 닫고 환경설정은 남는다', async () => {
    installViewport(1280);
    const user = userEvent.setup();
    const ds = fullSource('member', false);
    render(<App dataSource={ds} />);
    const { dialog } = await openPreferences(user);
    await act(async () => {
      await user.click(within(dialog).getByRole('tab', { name: SESSION_LIST_COPY.title }));
    });
    expect(ds.listSessions).toHaveBeenCalled();
    // 탭 전환 뒤 포커스는 탭에 남는다(SessionList 마운트 때 제목 포커스보다 나중).
    expect(document.activeElement).toBe(within(dialog).getByRole('tab', { name: SESSION_LIST_COPY.title }));
    const panel = within(dialog).getByRole('tabpanel', { name: SESSION_LIST_COPY.title });
    await act(async () => {
      await user.click(await within(panel).findByRole('button', { name: /^iPhone · Safari 로그아웃/ }));
    });
    expect(screen.getAllByRole('dialog')).toHaveLength(2);
    await user.keyboard('{Escape}');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: P.title })).toBeTruthy();
    expect(ds.revokeSession).not.toHaveBeenCalled();
  });

  it.each([
    ['wide', 1280],
    ['compact', breakpoints.compactMax],
  ])('AC5 %s: 화살표로 「알림」 섹션 이동, Esc로 닫으면 포커스가 하단 「환경설정」 버튼으로 돌아간다', async (_name, width) => {
    installViewport(width);
    const user = userEvent.setup();
    render(<App dataSource={Object.assign(memory({ account }), { push: server })} />);
    const { dialog, trigger } = await openPreferences(user);
    within(dialog).getByRole('tab', { name: P.sections.account }).focus();
    await user.keyboard('{ArrowDown}');
    const tab = within(dialog).getByRole('tab', { name: P.sections.notifications });
    expect(document.activeElement).toBe(tab);
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(within(dialog).getByRole('tabpanel', { name: P.sections.notifications })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('preferences.css', () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/features/preferences/preferences.css'), 'utf8');
  it('Dialog(elevated 면) 위 탭 hover는 --bg-hover-strong, 탭 44px, compact는 2열 격자(가로 스크롤·줄바꿈 금지 없음)', () => {
    expect(css).toMatch(/\.preferences-tab:hover \{\s*background: var\(--bg-hover-strong\)/);
    expect(css).toContain('min-block-size: 44px');
    const compact = css.slice(css.indexOf('@media (width <= 640px)'));
    expect(compact).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(compact).not.toContain('overflow-x');
    expect(compact).toContain('white-space: normal');
    expect(css).toContain('white-space: nowrap');
  });
});
