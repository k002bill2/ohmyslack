/** compact 하단 바 「이동」(UI_STATES §2-16-4): 셸에 1개, 이동·기록 규칙, 패널 닫기, 회전 포커스, 높이 측정. 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIDEBAR_FOLDER_COPY } from '../../src/features/sidebar/copy.js';
import { DIALOG_CLOSE_LABEL, HEADER_MENU_COPY, PREFERENCES_COPY, SIDEBAR_COPY } from '../../src/ui/copy.js';
import { resizeTo } from '../helpers/viewport.js';
import { $, $$, active, bar, boot, HREFS, settle, tab } from './tab-bar-harness.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const press = async (href: string, init: MouseEventInit = {}) => {
  fireEvent.click(tab(href), init);
  await settle();
};
const back = async () => {
  fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
  await settle();
};
const click = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
};
const hrefs = () => [...bar()!.querySelectorAll('a')].map((a) => a.getAttribute('href'));
/** 자신이나 조상이 inert인가(jsdom은 속성으로 반영하지 않는다). */
const blocked = (el: HTMLElement | null): boolean => el !== null && (el.inert || blocked(el.parentElement));
const current = () => $$('nav.tab-bar [aria-current]').map((a) => a.getAttribute('href'));

describe('화면마다 바 1개', () => {
  it.each([
    ['공간', '/', []],
    ['검색', '/search', ['/search']],
    ['저장된 항목', '/saved', ['/saved']],
    ['새 글', '/unreads', ['/unreads']],
    ['나중에 알림', '/reminders', ['/reminders']],
    ['진행 현황', '/status', ['/status']],
    ['채널 찾기', '/discover', []],
    ['DM 시작', '/dm/new', []],
    ['멤버 관리', '/settings/members', []],
    ['로그인한 기기', '/settings/sessions', []],
    ['없는 대화', '/c/none', []],
    ['대화', '/c/c1', []],
    ['스레드', '/c/c1?thread=m1', []],
    ['DM', '/c/d1', []],
  ])('%s: 링크 5개, 현재 칸, 셸의 aria-live 바로 앞', async (_name, path, now) => {
    await boot({ path });
    expect($$('nav[aria-label="이동"]')).toEqual([bar()]);
    expect(hrefs()).toEqual(HREFS);
    // 대화 머리의 진행 현황 칩(링크)은 바와 따로 있다.
    for (const href of HREFS) expect($$(`a[href="${href}"]:not(.conversation-status-chip)`)).toHaveLength(1);
    expect(current()).toEqual(now);
    expect(bar()!.nextElementSibling?.getAttribute('aria-live')).toBe('polite');
    expect($$('.sidebar .sidebar-bar, .sidebar .sidebar-actions')).toHaveLength(0);
  });

  it.each([['로딩', 'loading'], ['오류', 'error'], ['대화 0개', 'ready']] as const)('공간 목록 %s에도 바 1개·링크 5개', async (_name, listState) => {
    await boot({ snapshot: { listState, spaces: [] } });
    expect($('.sidebar')).not.toBeNull();
    expect(hrefs()).toEqual(HREFS);
  });

  it('화면이 바뀌어도 바는 같은 요소다: 공간 → 대화 → 스레드 → 새 글 → 공간', async () => {
    const h = await boot();
    const node = bar();
    expect(node).not.toBeNull();
    fireEvent.click($('[data-space-id="c1"]')!);
    await settle();
    expect(h.path()).toBe('/c/c1');
    expect(bar()).toBe(node);
    fireEvent.click($('.thread-summary')!);
    await settle();
    expect($('.thread-panel')).not.toBeNull();
    expect(bar()).toBe(node);
    await press('/unreads');
    await back();
    expect(bar()).toBe(node);
  });

  it('탭·설정 화면이 대화를 덮으면 그 대화를 배경 구독으로 돌린다(그 대화 새 글도 배지에 반영)', async () => {
    const open = vi.fn();
    const h = await boot({ path: '/c/c1', source: { open } });
    expect(open.mock.calls.at(-1)).toEqual(['c1']);
    fireEvent.click($('.conversation-status-chip')!);
    await settle();
    expect(h.path()).toBe('/status');
    expect(open.mock.calls.at(-1)).toEqual([null]);
    await back();
    expect(h.path()).toBe('/c/c1');
    expect(open.mock.calls.at(-1)).toEqual(['c1']);
  });

  it('medium에서는 목록 화면을 열어도 대화 구독을 유지한다', async () => {
    const open = vi.fn();
    await boot({ path: '/c/c1', width: 768, source: { open } });
    fireEvent.click($('.sidebar a[href="/saved"]')!);
    await settle();
    expect(open.mock.calls.at(-1)).toEqual(['c1']);
  });

  it('채널 만들기 화면에도 바 1개, 현재 칸 없음', async () => {
    await boot();
    await click(SIDEBAR_COPY.createChannel);
    expect($('.space-screen')).not.toBeNull();
    expect(hrefs()).toEqual(HREFS);
    expect(current()).toEqual([]);
  });

  it('접근 이름·단축키 표시·배지는 사이드바 링크와 같다', async () => {
    const read = (root: string) => HREFS.map((href) => $(`${root} a[href="${href}"]`)!).map((a) => [a.textContent, a.getAttribute('aria-keyshortcuts'), a.className, a.querySelectorAll('.unread-badge').length]);
    await boot();
    const compact = read('nav.tab-bar');
    cleanup();
    await boot({ width: 768 });
    expect(bar()).toBeNull();
    expect(read('.sidebar')).toEqual(compact);
    expect(compact[2]![0]).toContain('2');
  });

  it('Tab 순서: 화면 내용 뒤, 마지막 다섯 칸', async () => {
    await boot({ path: '/saved' });
    const stops = $$('.app-shell a[href], .app-shell button').map((el) => el.getAttribute('href') ?? el.getAttribute('aria-label'));
    expect(stops.slice(-5)).toEqual(HREFS);
    expect(stops.length).toBeGreaterThan(5);
    expect($$('nav.tab-bar [tabindex]')).toHaveLength(0);
  });

  it('상태판이 늦게 도착해도 앞 네 칸은 같은 노드, 없을 때 빈 자리 요소 0', async () => {
    const h = await boot({ boards: false });
    const before = [...bar()!.querySelectorAll('a')];
    expect(hrefs()).toEqual(HREFS.slice(0, 4));
    expect(before[0]!.parentElement!.children).toHaveLength(4);
    const { toStatusBoardView } = await import('../../src/data/status-boards.js');
    const { board } = await import('../status-board/fixtures.js');
    await h.patch({ statusBoards: { boards: [toStatusBoardView(board())], error: null } });
    expect([...bar()!.querySelectorAll('a')].slice(0, 4)).toEqual(before);
    expect(hrefs()).toEqual(HREFS);
  });

  it('저장 화면에서도 안 읽은 수가 바뀌면 바로 반영', async () => {
    const h = await boot({ path: '/saved' });
    expect(tab('/unreads').querySelector('.unread-badge')?.textContent).toBe('2');
    await h.patch({ spaces: [{ id: 'c2', kind: 'channel', name: 'dev', unreadCount: 7, mentionCount: 0, unreadThreadCount: 0 }] });
    expect(tab('/unreads').querySelector('.unread-badge')?.textContent).toBe('7');
  });
});

describe('기록 규칙', () => {
  it('공간 → 탭 = push 1회', async () => {
    const h = await boot();
    await press('/saved');
    expect(h.calls).toEqual(['push /saved']);
  });

  it.each(HREFS.flatMap((from) => HREFS.filter((to) => to !== from).map((to) => [from, to])))('%s → %s = replace 1회, push 0회', async (from, to) => {
    const h = await boot({ path: from });
    await press(to!);
    expect(h.calls).toEqual([`replace ${to}`]);
    expect(current()).toEqual([to]);
  });

  it('공간 → 저장 → 새 글 뒤 기기 뒤로 1회 = 공간', async () => {
    const h = await boot();
    await press('/saved');
    await press('/unreads');
    expect(h.entries()).toEqual(['/', '/unreads']);
    await h.systemBack();
    expect(h.path()).toBe('/');
    expect($('.sidebar')).not.toBeNull();
  });

  it('저장 → 검색 → 「뒤로」 = 저장(replace)', async () => {
    const h = await boot({ path: '/saved' });
    await press('/search');
    await back();
    expect(h.calls).toEqual(['replace /search', 'replace /saved']);
    expect($('h1.saved-title')).toBe(document.activeElement);
  });

  it('대화 머리 칩 → 진행 현황 → (바) 검색 → 「뒤로」 = 진행 현황, 다시 「뒤로」 = 공간(바로 떠나면 칩 출처를 잊는다)', async () => {
    const h = await boot({ path: '/c/c1' });
    fireEvent.click($('.conversation-status-chip')!);
    await settle();
    await press('/search');
    await back();
    expect(h.path()).toBe('/status');
    await back();
    expect(h.path()).toBe('/');
  });

  it('설정 화면 → 탭 = push 1회', async () => {
    const h = await boot({ path: '/settings/members' });
    await press('/reminders');
    expect(h.calls).toEqual(['push /reminders']);
  });

  it.each(HREFS)('현재 칸 %s 다시 누르기: 기록 0회, 스크롤 상자 맨 위', async (href) => {
    const h = await boot({ path: href });
    const box = $('.saved-body, .search-page-body')!;
    const scrollTo = vi.fn();
    box.scrollTo = scrollTo as typeof box.scrollTo;
    await press(href);
    expect(h.calls).toEqual([]);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo.mock.calls[0]![0]).toMatchObject({ top: 0 });
    if (href === '/search') expect(document.activeElement?.classList.contains('search-input')).toBe(true);
  });

  it.each(['/c/c1', '/c/c1?thread=m1'])('%s → 탭 = push 1회, 기기 뒤로 1회 = 그 화면', async (path) => {
    const h = await boot({ path });
    await press('/unreads');
    expect(h.calls).toEqual(['push /unreads']);
    await press('/saved');
    await h.systemBack();
    expect(h.path()).toBe('/c/c1');
    expect($('.thread-panel') !== null).toBe(path.includes('thread'));
  });

  it('대화 → 검색 → 「뒤로」 = 그 대화(replace)', async () => {
    const h = await boot({ path: '/c/c1' });
    await press('/search');
    await back();
    expect(h.calls).toEqual(['push /search', 'replace /c/c1']);
    expect($('.conversation-title')).not.toBeNull();
  });

  it('대화 머리 칩 → 진행 현황 → 「뒤로」 = 그 대화. 하단 바로 다른 탭을 거치면 그 출처를 잊는다', async () => {
    const h = await boot({ path: '/c/c1' });
    fireEvent.click($('.conversation-status-chip')!);
    await settle();
    await back();
    expect(h.calls).toEqual(['push /status', 'replace /c/c1']);
    fireEvent.click($('.conversation-status-chip')!);
    await settle();
    await press('/saved');
    await press('/status');
    await back();
    expect(h.path()).toBe('/');
  });

  it('대화에서 하단 바 「진행 현황」 → 「뒤로」 = 공간(칩 출처 아님)', async () => {
    const h = await boot({ path: '/c/c1' });
    await press('/status');
    await back();
    expect(h.path()).toBe('/');
    expect(active()).toBe('/status');
  });

  it('수정 키 클릭은 가로채지 않는다(새 탭)', async () => {
    const h = await boot();
    for (const href of HREFS) {
      const e = new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
      // jsdom은 링크 이동을 구현하지 않는다 — 앱이 막지 않았는지만 본다.
      let prevented = true;
      const check = (ev: Event) => {
        prevented = ev.defaultPrevented;
        ev.preventDefault();
      };
      window.addEventListener('click', check, { once: true });
      act(() => void tab(href).dispatchEvent(e));
      expect(prevented).toBe(false);
    }
    expect(h.calls).toEqual([]);
  });

  it.each([1280, 768])('%i 사이드바의 탭→탭은 지금처럼 push', async (width) => {
    const h = await boot({ path: '/saved', width });
    fireEvent.click($('.sidebar a[href="/unreads"]')!);
    await settle();
    expect(h.calls).toEqual(['push /unreads']);
  });
});

describe('패널', () => {
  it.each(HREFS)('채널 찾기에서 %s → 패널이 닫히고 그 화면', async (href) => {
    const h = await boot();
    await click(SIDEBAR_COPY.browseChannels);
    expect(h.path()).toBe('/discover');
    h.calls.length = 0;
    await press(href);
    expect($('.space-screen')).toBeNull();
    expect(h.path()).toBe(href);
    expect(h.calls).toEqual(['replace /', `push ${href}`]);
  });

  it('경로 없는 채널 만들기에서도 화면이 바뀐다', async () => {
    const h = await boot();
    await click(SIDEBAR_COPY.createChannel);
    await press('/saved');
    expect($('.space-screen')).toBeNull();
    expect(h.calls).toEqual(['push /saved']);
  });

  it('없는 대화에서 누르면 그 화면', async () => {
    const h = await boot({ path: '/c/none' });
    await press('/reminders');
    expect($('.left-channel-notice')).toBeNull();
    expect(h.calls).toEqual(['push /reminders']);
  });
});

describe('폭이 바뀔 때 포커스', () => {
  it.each(HREFS.flatMap((href) => [[href, 768], [href, 1280]] as const))('바의 %s → %i 사이드바 같은 링크 → 다시 바', async (href, width) => {
    await boot({ path: '/status' });
    tab(href).focus();
    act(() => resizeTo(width));
    await settle();
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe($(`.sidebar a[href="${href}"]`));
    act(() => resizeTo(390));
    await settle();
    expect(document.activeElement).toBe(tab(href));
  });

  it('대화에서도: 바 → 사이드바 → 바', async () => {
    await boot({ path: '/c/c1' });
    tab('/reminders').focus();
    act(() => resizeTo(1280));
    await settle();
    expect(document.activeElement).toBe($('.sidebar a[href="/reminders"]'));
    act(() => resizeTo(390));
    await settle();
    expect(document.activeElement).toBe(tab('/reminders'));
  });

  it('바·사이드바 링크가 아닌 포커스는 건드리지 않는다', async () => {
    await boot({ path: '/saved' });
    act(() => resizeTo(768));
    await settle();
    expect(document.activeElement).toBe($('h1.saved-title'));
  });
});

describe('덮는 화면', () => {
  it('환경설정 Dialog: 바 inert, Esc 뒤 해제 + 톱니 포커스', async () => {
    const h = await boot({ source: { logout: () => Promise.resolve() } as never });
    const gear = screen.getByRole('button', { name: PREFERENCES_COPY.open });
    gear.focus();
    fireEvent.click(gear);
    await settle();
    expect(bar()!.inert).toBe(true);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await settle();
    expect(bar()!.inert).toBe(false);
    expect(document.activeElement).toBe(gear);
    expect(h.calls).toEqual([]);
  });

  it('대화 머리 「폴더로 이동…」의 「새 폴더…」 Dialog도 바를 막는다', async () => {
    const api = { holdUpdates: vi.fn(() => []), create: vi.fn(), rename: vi.fn(), remove: vi.fn(), move: vi.fn(), place: vi.fn(), unplace: vi.fn(), setCollapsed: vi.fn(), refresh: vi.fn() };
    await boot({ path: '/c/c1', snapshot: { sidebarFolders: { status: 'ready', folders: [] } as never }, source: { sidebarFolders: api as never } });
    await click(HEADER_MENU_COPY.more);
    fireEvent.click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.moveToMenu }));
    await settle();
    fireEvent.click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.create }));
    await settle();
    const dialog = screen.getByRole('dialog');
    expect(blocked(bar()!)).toBe(true);
    expect(blocked(dialog)).toBe(false);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await settle();
    expect(blocked(bar()!)).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('사이드바의 「새 폴더…」 Dialog도 바를 막고, Esc 뒤 연 버튼으로', async () => {
    const api = { holdUpdates: vi.fn(() => []), create: vi.fn(), rename: vi.fn(), remove: vi.fn(), move: vi.fn(), place: vi.fn(), unplace: vi.fn(), setCollapsed: vi.fn(), refresh: vi.fn() };
    await boot({ snapshot: { sidebarFolders: { status: 'ready', folders: [] } as never }, source: { sidebarFolders: api as never } });
    const open = screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.create });
    open.focus();
    fireEvent.click(open);
    await settle();
    const dialog = screen.getByRole('dialog');
    expect(blocked(bar()!)).toBe(true);
    expect(blocked(dialog)).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: DIALOG_CLOSE_LABEL }));
    await settle();
    expect(blocked(bar()!)).toBe(false);
    expect(document.activeElement).toBe(open);
  });
});

describe('--bar-h', () => {
  it('바 높이를 셸에 쓰고, 바가 없는 폭에서는 값과 관찰을 정리한다', async () => {
    const seen: { cb: () => void; targets: Element[]; off: number }[] = [];
    vi.stubGlobal('ResizeObserver', class {
      readonly me: (typeof seen)[number];
      constructor(cb: () => void) {
        this.me = { cb, targets: [], off: 0 };
        seen.push(this.me);
      }
      observe(el: Element) { this.me.targets.push(el); }
      unobserve() { /* 쓰지 않음 */ }
      disconnect() { this.me.off += 1; }
    });
    await boot({ path: '/saved' });
    const mine = seen.filter((o) => o.targets.includes(bar()!));
    expect(mine).toHaveLength(1);
    bar()!.getBoundingClientRect = () => ({ height: 73.25 }) as DOMRect;
    act(() => mine[0]!.cb());
    const shell = $('.app-shell')!;
    expect(shell.style.getPropertyValue('--bar-h')).toBe('73.25px');
    act(() => resizeTo(768));
    await settle();
    expect(shell.style.getPropertyValue('--bar-h')).toBe('');
    expect(mine[0]!.off).toBe(1);
  });

  it('ResizeObserver가 없으면 인라인 값 없이 초기값(CSS)을 쓴다', async () => {
    vi.stubGlobal('ResizeObserver', undefined);
    await boot({ path: '/saved' });
    expect($('.app-shell')!.style.getPropertyValue('--bar-h')).toBe('');
    expect(bar()).not.toBeNull();
    expect(active()).toBe('H1');
  });
});
