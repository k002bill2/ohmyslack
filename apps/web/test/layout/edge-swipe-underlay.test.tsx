/** edge-swipe-underlay: 앱 안 스와이프 중 돌아갈 화면을 표시 전용 하층으로 깐다(UI_STATES §3-3 T7). 참고 출처: 일반 관념(iOS 뒤로 스와이프 시차 전환). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, trustedActivation, withColdEntryPolicy } from '../../src/app/route.js';
import { createMemoryDataSource, type DataSource, type Message } from '../../src/data';
import { AppShell } from '../../src/features/layout/index.js';
import { EDGE_BACK_SETTLE_MS } from '../../src/features/layout/edge-swipe-guard.js';
import type { PushEnv } from '../../src/features/pwa/PushSettings.js';
import { HEADER_MENU_COPY, PREFERENCES_COPY } from '../../src/ui/copy.js';
import { T0 } from '../helpers/fixtures.js';
import { installViewport, setStandalone } from '../helpers/viewport.js';
import { installFocusScroll, installLayout, ITEM, restoreLayout, VIEW } from './list-layout.js';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const idOf = (seq: number) => `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
const COUNT = 20;
const ROOT = idOf(6);
const REPLY = idOf(100);
const BODY = `/c/${C1}?cold=1`;
const THREAD = `/c/${C1}?open_thread=${ROOT}&open_message=${REPLY}&cold=1`;
const message = (seq: number, rest: Partial<Message> = {}): Message => ({
  id: idOf(seq), conversationId: C1, author: '홍길동', authorId: 'u2', createdAt: T0, body: `메시지 ${seq}`, replyCount: 0, seq, ...rest,
});

const markRead = vi.fn();
const loadOlder = vi.fn();
const reachOlder = vi.fn(() => Promise.resolve('cancelled' as const));

/** 읽음·이전 페이지 경로가 실제로 살아 있는 데이터: seq 있음, 이전 페이지 남음(idle), 미읽음이 받은 원문보다 많음. */
function source(): DataSource {
  const base = createMemoryDataSource({
    spaces: [
      { id: C1, kind: 'channel', name: 'general', unreadCount: COUNT + 30, mentionCount: 0, unreadThreadCount: 0 },
      { id: C2, kind: 'channel', name: 'random', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
    ],
    messages: [
      ...Array.from({ length: COUNT }, (_, i) => message(i + 1, i + 1 === 6 ? { replyCount: 1 } : {})),
      message(100, { rootId: ROOT }),
    ],
    olderHistory: { conversationId: C1, state: 'idle' },
    connection: 'connected',
  });
  return { ...base, markRead, loadOlder, reachOlder };
}

let frames: FrameRequestCallback[] = [];
let reduced = false;
beforeEach(() => {
  frames = [];
  reduced = false;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void (frames[id - 1] = () => undefined));
  vi.stubGlobal('innerWidth', 390);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  restoreLayout();
});

const settle = async () => {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      const due = frames;
      frames = [];
      due.forEach((cb) => cb(0));
    });
    await act(async () => void vi.advanceTimersByTime(5000));
  }
};
async function mount(entry: string, width = 390, dataSource = source(), pushEnv?: PushEnv) {
  installViewport(width);
  setStandalone(true);
  const media = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: reduced } as MediaQueryList) : media(query)) as typeof window.matchMedia;
  const none = { addEventListener: () => undefined, removeEventListener: () => undefined };
  const history = withColdEntryPolicy(createMemoryHistory(entry, { navigationType: 'navigate' }), { cold: true, activation: trustedActivation(none), startLength: 1 });
  render(<AppShell dataSource={dataSource} history={history} {...(pushEnv === undefined ? {} : { pushEnv })} />);
  await settle();
  vi.clearAllMocks();
  return history;
}

function touch(target: Element, type: string, x: number, t: number, y = 300) {
  const event = new Event(type, { cancelable: true, bubbles: true });
  const at = [{ clientX: x, clientY: y }];
  Object.defineProperty(event, 'touches', { value: type === 'touchstart' || type === 'touchmove' ? at : [] });
  Object.defineProperty(event, 'changedTouches', { value: at });
  Object.defineProperty(event, 'timeStamp', { value: t });
  act(() => void target.dispatchEvent(event));
}
const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const underlay = () => $('.app-shell > .edge-underlay');
const scrim = () => $('.app-shell > .edge-underlay-scrim');
const drag = (target: Element) => {
  touch(target, 'touchstart', 10, 0);
  touch(target, 'touchmove', 20, 16);
  touch(target, 'touchmove', 158, 200);
};
const finish = () => act(async () => void vi.advanceTimersByTime(EDGE_BACK_SETTLE_MS));
const threadText = () => $('.thread-panel .thread-root')!;
const list = () => $('.app-shell > main.conversation-pane .message-list')!;

describe('하층 = 돌아갈 화면, 표시 전용(ESU-AC5·7)', () => {
  it('스레드: 터치 전 0 → 터치 시작에 그 대화 pane(inert·aria-hidden)과 막, 끌리는 패널 DOM은 그대로', async () => {
    await mount(THREAD);
    const panel = $('.thread-panel');
    expect(underlay()).toBeNull();
    expect(document.querySelector('main.conversation-pane')).toBeNull();
    touch(threadText(), 'touchstart', 10, 0);
    expect(underlay()?.querySelector('main.conversation-pane .conversation-title')?.textContent).toBe('general');
    expect(underlay()?.hasAttribute('inert')).toBe(true);
    expect(underlay()?.getAttribute('aria-hidden')).toBe('true');
    expect(scrim()?.getAttribute('aria-hidden')).toBe('true');
    expect($('.thread-panel')).toBe(panel);
    expect(underlay()?.querySelector('[data-active="true"], [aria-current]')).toBeNull();
  });

  it('대화: 하층은 공간 목록, 선택 표시 없음(착지 목록과 같게)', async () => {
    await mount(BODY);
    touch(list(), 'touchstart', 10, 0);
    expect(underlay()?.querySelector(`[data-space-id="${C1}"]`)).not.toBeNull();
    expect(underlay()?.querySelector('[aria-current]')).toBeNull();
    expect(underlay()?.querySelector('main')).toBeNull();
    expect(underlay()?.hasAttribute('inert')).toBe(true);
  });

  it.each([['대화', BODY], ['스레드', THREAD]])('%s를 끄는 동안 하단 바는 셸에 1개, 하층 안에는 이동 링크 0', async (_name, entry) => {
    await mount(entry);
    const bar = $('.app-shell > nav.tab-bar');
    expect(bar).not.toBeNull();
    drag($('.app-shell > .thread-panel, .app-shell > main.conversation-pane')!);
    expect(underlay()).not.toBeNull();
    expect(document.querySelectorAll('nav[aria-label="이동"]')).toHaveLength(1);
    expect($('.app-shell > nav.tab-bar')).toBe(bar);
    expect(underlay()!.querySelectorAll('.sidebar-bar, a[href="/saved"]')).toHaveLength(0);
  });

  it('끄는 동안 하층·막 스타일이 진행률을 따르고 포커스는 끌리는 화면에 남음', async () => {
    await mount(THREAD);
    const focused = document.activeElement;
    drag(threadText());
    expect(underlay()!.style.transform).toMatch(/^translateX\(-72\.6/);
    expect(Number(scrim()!.style.opacity)).toBeCloseTo(0.062, 3);
    expect(document.activeElement).toBe(focused);
    expect(focused).not.toBe(document.body);
  });

  it.each([
    ['세로 판정', (el: Element) => touch(el, 'touchmove', 12, 16, 360)],
    ['이동 없는 탭', (el: Element) => touch(el, 'touchend', 10, 30)],
  ])('%s → 하층·막 해제', async (_name, action) => {
    await mount(THREAD);
    touch(threadText(), 'touchstart', 10, 0);
    expect(underlay()).not.toBeNull();
    action(threadText());
    expect(underlay()).toBeNull();
    expect(scrim()).toBeNull();
  });

  it('끌다가 touchcancel → 되돌아온 뒤 해제, 스레드 그대로', async () => {
    await mount(THREAD);
    drag(threadText());
    touch(threadText(), 'touchcancel', 158, 220);
    expect(underlay()).not.toBeNull();
    await finish();
    expect(underlay()).toBeNull();
    expect($('.thread-panel')).not.toBeNull();
  });

  it('settle 중 버튼으로 스레드가 닫히면 하층이 남지 않음', async () => {
    await mount(THREAD);
    drag(threadText());
    touch(threadText(), 'touchend', 158, 220);
    await act(async () => $('.thread-close')!.click());
    expect(underlay()).toBeNull();
    await finish();
    expect(underlay()).toBeNull();
    expect(list()).not.toBeNull();
  });

  it.each([
    ['목록', '/?cold=1', 390],
    ['설정', '/saved', 390],
    ['채널 찾기 패널', '/discover', 390],
    ['데스크톱 스레드', THREAD, 1280],
  ])('%s 화면 → 하층 0', async (_name, entry, width) => {
    await mount(entry, width);
    touch($('.app-shell')!.lastElementChild!, 'touchstart', 10, 0);
    touch($('.app-shell nav, .app-shell main') ?? $('.app-shell')!, 'touchstart', 10, 10);
    expect(underlay()).toBeNull();
  });

  it('모션 축소 → 하층·막 0', async () => {
    reduced = true;
    await mount(THREAD);
    drag(threadText());
    expect(underlay()).toBeNull();
    expect(scrim()).toBeNull();
  });
});

describe('하층 부작용 0(ESU-AC8)', () => {
  it('스레드를 끄는 동안 대화 읽음 보고 0회·이전 페이지 요청 0회, 착지 뒤에는 정상 보고', async () => {
    await mount(THREAD);
    drag(threadText());
    act(() => void underlay()!.querySelector('.message-list')!.dispatchEvent(new Event('scroll')));
    touch(threadText(), 'touchend', 200, 220);
    await act(async () => void vi.advanceTimersByTime(EDGE_BACK_SETTLE_MS - 1));
    expect(underlay()).not.toBeNull();
    expect(markRead.mock.calls.filter(([, root]) => root === null)).toEqual([]);
    expect(loadOlder).not.toHaveBeenCalled();
    expect(reachOlder).not.toHaveBeenCalled();
    await finish();
    expect(underlay()).toBeNull();
    expect(markRead).toHaveBeenCalledWith(C1, null, COUNT);
    expect(loadOlder).toHaveBeenCalled();
  });
});

describe('확정 뒤 착지(ESU-AC4·7)', () => {
  it('스레드 → 대화: 하층 0, 포커스는 원문의 msg-sheet-trigger', async () => {
    await mount(THREAD);
    drag(threadText());
    touch(threadText(), 'touchend', 200, 220);
    await finish();
    expect($('.thread-panel')).toBeNull();
    expect(underlay()).toBeNull();
    expect(document.activeElement?.className).toBe('msg-sheet-trigger');
    expect(document.activeElement?.closest('[data-message-id]')?.getAttribute('data-message-id')).toBe(ROOT);
  });

  it('대화 → 목록: 하층 0, 포커스는 방금 연 대화의 space-item', async () => {
    await mount(BODY);
    drag(list());
    touch(list(), 'touchend', 200, 220);
    await finish();
    expect(underlay()).toBeNull();
    expect(document.activeElement?.classList.contains('space-item')).toBe(true);
    expect(document.activeElement?.closest('[inert]')).toBeNull();
  });

  it('화면 밖 원문: 하층이 원문을 가운데에 두고, 착지 목록도 같은 위치', async () => {
    installLayout();
    await mount(THREAD);
    drag(threadText());
    const before = underlay()!.querySelector('.message-list')!.scrollTop;
    expect(before).toBe(5 * ITEM - VIEW / 2);
    touch(threadText(), 'touchend', 200, 220);
    await finish();
    expect(list().scrollTop).toBe(before);
  });

  it.each([
    ['「뒤로」 버튼', false, () => act(async () => $('.thread-close')!.click())],
    ['모션 축소 스와이프(하층 없음)', true, async () => {
      drag(threadText());
      touch(threadText(), 'touchend', 200, 220);
      await finish();
    }],
  ])('%s 닫기: 화면 밖 원문이면 스와이프와 같은 위치이고, 보지 않은 맨 아래는 읽음으로 보고하지 않음', async (_name, reduce, close) => {
    reduced = reduce;
    installLayout();
    installFocusScroll();
    await mount(THREAD);
    await close();
    expect(list().scrollTop).toBe(5 * ITEM - VIEW / 2);
    expect(markRead.mock.calls.filter(([, root]) => root === null)).toEqual([]);
  });
});

describe('스와이프로 닫은 스레드의 착지 포커스는 「메시지 작업」을 펼치지 않는다(fix1 P3-1)', () => {
  const trigger = () => $('.msg-sheet-trigger[data-reply-for="' + ROOT + '"]')!;
  const swipeBack = async () => {
    await mount(THREAD);
    drag(threadText());
    touch(threadText(), 'touchend', 200, 220);
    await finish();
    expect(document.activeElement).toBe(trigger());
  };

  it.each([['모션', false], ['모션 축소', true]])('%s: 스와이프 착지 → 포커스는 그대로, 숨김 표식', async (_name, reduce) => {
    reduced = reduce;
    await swipeBack();
    expect(trigger().dataset.swipeFocus).toBe('');
  });

  it('「뒤로」 버튼으로 닫으면 표식 없음(키보드 포커스 표시 그대로)', async () => {
    await mount(THREAD);
    await act(async () => $('.thread-close')!.click());
    expect(document.activeElement).toBe(trigger());
    expect(trigger().dataset.swipeFocus).toBeUndefined();
  });

  it('착지 뒤 키를 누르면 표식 해제 → 키보드 사용자에게 보임', async () => {
    await swipeBack();
    expect(trigger().dataset.swipeFocus).toBe('');
    act(() => void trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true })));
    expect(trigger().dataset.swipeFocus).toBeUndefined();
  });

  it('포커스가 떠나면 표식 해제, 앱 전환(창 blur — activeElement 유지)에는 유지', async () => {
    await swipeBack();
    act(() => void trigger().dispatchEvent(new FocusEvent('blur')));
    expect(trigger().dataset.swipeFocus).toBe('');
    act(() => trigger().blur());
    expect(trigger().dataset.swipeFocus).toBeUndefined();
  });

  it('CSS: 터치 숨김 규칙이 표식 붙은 버튼을 :focus-visible이어도 덮는다', () => {
    const css = readFileSync(join(process.cwd(), 'src/features/conversation/conversation.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const hide = css.slice(css.indexOf('@media (hover: none) and (pointer: coarse)')).split('}')[0]!;
    expect(hide).toContain('.msg-item:focus-within .msg-sheet-trigger[data-swipe-focus]');
    expect(hide).toContain('min-height: 0');
  });
});

describe('하층 경계 — 열리는 Dialog·목록 출처 대화(fix1)', () => {
  const pushEnv: PushEnv = {
    userAgent: 'test', standalone: () => true, supported: true, permission: () => 'default', requestPermission: async () => 'default',
    pushManager: async () => ({ getSubscription: async () => null, subscribe: vi.fn() }),
  };
  /** 머리 「알림 설정…」이 있는 봇 대화 + 「환경설정」이 있는 목록. */
  const withDialogs = (): DataSource => {
    const base = source();
    const snap = base.getSnapshot();
    const account = { id: 'u1', displayName: '나', role: 'member' as const };
    const bot = { ...snap, account, spaces: snap.spaces.map((s) => (s.id === C1 ? { ...s, bot: true } : s)) };
    return { ...base, getSnapshot: () => bot, push: { vapidPublicKey: async () => 'k', register: async () => 'id', unregister: async () => undefined } };
  };
  const press = (el: HTMLElement) => act(async () => el.click());
  const button = (scope: ParentNode, name: string) =>
    [...scope.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => (b.getAttribute('aria-label') ?? b.textContent)?.includes(name) === true)!;
  const openNotifications = () => press(button(document, HEADER_MENU_COPY.notifications));
  const openPreferences = () => press(button(underlay()!, PREFERENCES_COPY.title));

  it.each([
    ['알림', '후보', openNotifications],
    ['알림', '끄는 중', openNotifications],
    ['환경설정', '후보', openPreferences],
    ['환경설정', '끄는 중', openPreferences],
  ])('%s Dialog가 %s에 열림 → 하층·막 즉시 해제, 화면 원위치, 이어 놓아도 대화 그대로', async (_dialog, phase, open) => {
    await mount(BODY, 390, withDialogs(), pushEnv);
    await press(button($('main.conversation-pane')!, HEADER_MENU_COPY.more));
    if (phase === '후보') touch(list(), 'touchstart', 10, 0);
    else drag(list());
    expect(underlay()).not.toBeNull();
    await open();
    expect($('[role="dialog"][aria-modal="true"]')).not.toBeNull();
    expect(underlay()).toBeNull();
    expect(scrim()).toBeNull();
    const pane = $('.app-shell > main.conversation-pane')!;
    expect(pane.style.transform).toBe('');
    expect(pane.dataset.edgeSwipe).toBeUndefined();
    touch(list(), 'touchmove', 200, 210);
    touch(list(), 'touchend', 200, 220);
    await finish();
    expect($('.app-shell > main.conversation-pane')).toBe(pane);
  });

  it('저장 목록에서 연 대화 → 스와이프는 되지만 하층·막 0, 착지는 저장 목록', async () => {
    const base = source();
    await base.save!(ROOT);
    const history = await mount('/saved', 390, base);
    await press($(`a[href*="${C1}"]`)!);
    await settle();
    expect(history.pathname()).toBe(`/c/${C1}`);
    drag(list());
    expect($('.app-shell > main.conversation-pane')!.style.transform).toBe('translateX(148px)');
    expect(underlay()).toBeNull();
    expect(scrim()).toBeNull();
    touch(list(), 'touchend', 200, 220);
    await finish();
    expect(history.pathname()).toBe('/saved');
  });
});

describe('settle 중 대상 화면이 바뀌면 옛 화면의 하층·settle을 버린다(fix1)', () => {
  const click = (el: HTMLElement) => act(async () => el.click());

  it('취소 settle 중 스레드가 버튼으로 닫힘 → 이어 끈 대화의 하층은 공간 목록, 대화 재진입은 맨 아래', async () => {
    installLayout();
    await mount(THREAD);
    drag(threadText());
    touch(threadText(), 'touchcancel', 158, 220);
    await click($('.thread-close')!);
    drag(list());
    expect(underlay()!.querySelector(`[data-space-id="${C1}"]`)).not.toBeNull();
    expect(underlay()!.style.transform).toMatch(/^translateX\(-72\.6/);
    touch(list(), 'touchend', 200, 220);
    await finish();
    expect($('.app-shell > main.conversation-pane')).toBeNull();
    await click($(`.space-item[data-space-id="${C1}"]`)!);
    expect(list().scrollTop).toBe(COUNT * ITEM - VIEW);
  });

  it('취소 settle 중 대화가 C1 → C2로 바뀜 → C2는 원위치에서 시작하고 하층은 공간 목록', async () => {
    const history = await mount(BODY);
    drag(list());
    touch(list(), 'touchcancel', 158, 220);
    await act(async () => history.navigate!(`/c/${C2}`));
    const pane = $('.app-shell > main.conversation-pane')!;
    expect(pane.querySelector('.conversation-title')?.textContent).toBe('random');
    expect(pane.style.transform).toBe('');
    expect(underlay()).toBeNull();
    drag(pane);
    expect(underlay()!.querySelector(`[data-space-id="${C2}"]`)).not.toBeNull();
  });

  it('확정 settle 중 스레드가 버튼으로 닫힘 → 대화의 첫 스와이프가 바로 동작', async () => {
    await mount(THREAD);
    drag(threadText());
    touch(threadText(), 'touchend', 200, 220);
    await click($('.thread-close')!);
    drag(list());
    expect($('.app-shell > main.conversation-pane')!.style.transform).toBe('translateX(148px)');
    touch(list(), 'touchend', 200, 220);
    await finish();
    expect($('.app-shell > main.conversation-pane')).toBeNull();
    expect(document.activeElement?.classList.contains('space-item')).toBe(true);
  });
});

describe('하층 CSS(ESU-AC1·2·6)', () => {
  const css = readFileSync(join(process.cwd(), 'src/features/layout/refresh.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (selector: string) => css.split('}').find((r) => r.split('{')[0]!.split(',').some((s) => s.trim() === selector))?.split('{')[1] ?? '';
  it('끌리는 화면 = 왼쪽 1px 경계 + 기존 그림자, 하층 위', () => {
    const swipe = rule(".app-shell[data-layout='compact'] > [data-edge-swipe]");
    expect(swipe).toContain('border-inline-start: 1px solid var(--border-subtle)');
    expect(swipe).toContain('box-shadow: var(--shadow-overlay)');
    expect(swipe).toContain('z-index: 1');
  });
  it('하층·막은 끌기 전 숨김·터치 통과, settle은 끌리는 화면과 같은 시간', () => {
    expect(rule('.edge-underlay')).toContain('visibility: hidden');
    expect(rule('.edge-underlay')).toContain('pointer-events: none');
    expect(rule(".edge-underlay[data-edge-layer='settle']")).toContain('var(--motion-base) ease-out');
  });
});
