/** push-open-root: 알림으로 연 종료 앱 — 목록(`/?open=`)을 바닥에 두고 대상 대화를 push(UI_STATES §3-3 T7). 참고 출처: 일반 관념(모바일 딥링크 백스택 합성). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import { createMemoryDataSource, type DataSource, type Snapshot } from '../../src/data';
import { createHttpDataSource } from '../../src/data/http-source.js';
import { LiveApp } from '../../src/LiveApp.js';
import { AppShell } from '../../src/features/layout/index.js';
import { T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';
import { FakeServer, MemoryStorage, flush } from '../sync/fake-server.js';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const M2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const R1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const open = (path: string) => `/?open=${encodeURIComponent(path)}`;
const BODY = open(`/c/${C1}#message-${M2}`);
const THREAD = open(`/c/${C1}?thread=${M1}#message-${R1}`);

const snapshot = (): Snapshot =>
  createMemoryDataSource({
    spaces: [
      { id: C1, kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
      { id: C2, kind: 'channel', name: 'random', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
    ],
    messages: [
      { id: M1, conversationId: C1, author: '홍길동', createdAt: T0, body: '안녕하세요', replyCount: 1 },
      { id: M2, conversationId: C1, author: '김철수', createdAt: T0, body: '반갑습니다', replyCount: 0 },
      { id: R1, conversationId: C1, rootId: M1, author: '김철수', createdAt: T0, body: '답장', replyCount: 0 },
    ],
    connection: 'connected',
  }).getSnapshot();

/** 목록 로드 중(listState: 'loading')으로 시작해 settle()로 확정하는 소스. */
function controlled(initial: Snapshot) {
  let snap = initial;
  const listeners = new Set<() => void>();
  const source: DataSource = {
    getSnapshot: () => snap,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    send: () => undefined,
  };
  const settle = (patch: Partial<Snapshot>) =>
    act(() => {
      snap = { ...snap, ...patch };
      listeners.forEach((l) => l());
    });
  return { source, settle };
}

let frames = new Map<number, FrameRequestCallback>();
let frameSeq = 0;
/** 대기 중인 rAF를 한 단계 실행(콜백 안에서 새로 건 rAF는 다음 단계). */
const step = () =>
  act(() => {
    const due = [...frames.values()];
    frames = new Map();
    due.forEach((cb) => cb(0));
  });
const paint = async () => {
  await step();
  await step();
};
const scrollIntoView = vi.fn();

beforeEach(() => {
  frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameSeq += 1;
    frames.set(frameSeq, cb);
    return frameSeq;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void frames.delete(id));
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(width: number, h: MemoryHistory, source: DataSource = controlled(snapshot()).source, strict = false) {
  installViewport(width);
  const base = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : base(query)) as typeof window.matchMedia;
  const replace = vi.spyOn(h, 'replace');
  const push = vi.spyOn(h, 'push');
  const navigate = vi.spyOn(h, 'navigate');
  const shell = <AppShell dataSource={source} history={h} />;
  const view = render(strict ? <StrictMode>{shell}</StrictMode> : shell);
  return { view, replace, push, navigate };
}
const spaces = () => screen.queryByRole('navigation', { name: '공간' });
const pane = () => document.querySelector('.conversation-pane');
const threadPanel = () => document.querySelector('.thread-panel');
const back = (h: MemoryHistory) => act(async () => h.back());

describe('알림으로 연 종료 앱: 목록 바닥 + 대상 push(push-open-root)', () => {
  it.each([390, 800, 1280])('POR-AC2 본문(%ipx): 목록이 그려진 뒤 대상 push, entry 0 불변, 강조, 뒤로 = 목록, 재push 없음', async (width) => {
    const h = createMemoryHistory(BODY);
    const { view, navigate } = mount(width, h);
    expect(h.entries()).toEqual([BODY]);
    expect(spaces()).not.toBeNull();
    await paint();
    expect(navigate.mock.calls).toEqual([[`/c/${C1}#message-${M2}`]]);
    expect(h.entries()[0]).toBe(BODY);
    expect(h.entries()).toHaveLength(2);
    expect(h.pathname()).toBe(`/c/${C1}`);
    const target = view.container.querySelector<HTMLElement>(`.conversation-pane [data-message-id="${M2}"]`)!;
    expect(target.getAttribute('data-highlighted')).toBe('true');
    expect(scrollIntoView.mock.contexts[0]).toBe(target);
    await back(h);
    expect(h.pathname()).toBe('/');
    expect(pane()?.querySelector(`[data-message-id="${M2}"]`) ?? null).toBeNull();
    expect(spaces()).not.toBeNull();
    await paint();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(h.entries()).toHaveLength(2);
  });

  it('POR-AC3 스레드: [/?open=…, /c/:id, /c/:id?thread=…#message-…], 뒤로 2회 = 스레드 닫힘 → 목록', async () => {
    const h = createMemoryHistory(THREAD);
    const { view, push, navigate } = mount(390, h);
    await paint();
    expect(push.mock.calls).toEqual([[`/c/${C1}`]]);
    expect(navigate.mock.calls).toEqual([[`/c/${C1}?thread=${M1}#message-${R1}`]]);
    expect(h.entries().slice(0, 2)).toEqual([THREAD, `/c/${C1}`]);
    expect(h.entries()).toHaveLength(3);
    expect(threadPanel()).not.toBeNull();
    expect(view.container.querySelector(`.thread-panel [data-message-id="${R1}"]`)?.getAttribute('data-highlighted')).toBe('true');
    await back(h);
    expect(h.pathname()).toBe(`/c/${C1}`);
    expect(threadPanel()).toBeNull();
    expect(pane()).not.toBeNull();
    await back(h);
    expect(h.pathname()).toBe('/');
    expect(spaces()).not.toBeNull();
    expect(pane()).toBeNull();
  });

  it.each([
    ['다른 출처', open('https://evil.test/c/x')],
    ['프로토콜 상대', open('//evil.test/c/x')],
    ['스킴', open('javascript:alert(1)')],
    ['대화 아닌 경로', open('/settings/sessions')],
    ['형식 깨진 메시지 id', open(`/c/${C1}#message-nope`)],
    ['인코딩 오류', '/?open=%E0%A4%A'],
    ['빈 값', '/?open='],
  ])('POR-AC4 나쁜 값(%s) → 목록만, push 0', async (_name, entry) => {
    const h = createMemoryHistory(entry);
    const { push, navigate, replace } = mount(390, h);
    await paint();
    expect(push).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(h.entries()).toEqual([entry]);
    expect(spaces()).not.toBeNull();
  });

  it('POR-AC5 목록 loading 중엔 push 0, ready 뒤 1회', async () => {
    const { source, settle } = controlled({ ...snapshot(), listState: 'loading', connection: 'catching-up' });
    const h = createMemoryHistory(BODY);
    const { navigate } = mount(390, h, source);
    await paint();
    expect(navigate).not.toHaveBeenCalled();
    await settle({ listState: 'ready' });
    expect(navigate).not.toHaveBeenCalled();
    await paint();
    expect(navigate).toHaveBeenCalledTimes(1);
    await settle({ connection: 'connected' });
    await paint();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('POR-AC5 로딩 중 사용자가 다른 대화로 이동 → push 0', async () => {
    const { source, settle } = controlled({ ...snapshot(), listState: 'loading' });
    const h = createMemoryHistory(BODY);
    mount(390, h, source);
    act(() => h.navigate?.(`/c/${C2}`));
    const before = h.entries();
    await settle({ listState: 'ready' });
    await paint();
    expect(h.entries()).toEqual(before);
    expect(h.pathname()).toBe(`/c/${C2}`);
  });

  it('POR-AC5 목록이 그려진 뒤 rAF 사이에 이동하면 쌓지 않는다', async () => {
    const h = createMemoryHistory(BODY);
    mount(390, h);
    await step();
    act(() => h.navigate?.(`/c/${C2}`));
    await step();
    expect(h.entries()).toEqual([BODY, `/c/${C2}`]);
  });

  it('POR-AC5 LiveApp 첫 진입 401 → 로그인 화면, push 0', async () => {
    installViewport(390);
    const server = new FakeServer();
    server.on('GET /api/me', () => ({ status: 401 }));
    const h = createMemoryHistory(THREAD);
    const push = vi.spyOn(h, 'push');
    const navigate = vi.spyOn(h, 'navigate');
    render(
      <LiveApp
        fetch={server.fetch}
        history={h}
        replacePath={(path) => h.replace(path)}
        createSource={(deps) =>
          createHttpDataSource({
            ...deps,
            wsUrl: 'wss://oms.test/api/ws',
            createSocket: server.createSocket,
            storage: new MemoryStorage(),
            isOnline: () => true,
            setTimer: () => 0,
            clearTimer: () => undefined,
          })
        }
      />,
    );
    for (let i = 0; i < 6; i += 1) {
      await act(flush);
      await step();
    }
    expect(screen.getByRole('button', { name: '로그인' })).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(h.entries()).toEqual(['/login']);
  });

  it('POR-AC6 entry 0 replace 0, rAF 2단 전에는 push 0', async () => {
    const h = createMemoryHistory(THREAD);
    const { replace, push, navigate } = mount(390, h);
    expect(push).not.toHaveBeenCalled();
    await step();
    expect(push).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    await step();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls.every(([path]) => path !== '/' && !path.startsWith('/?'))).toBe(true);
    expect(h.entries()[0]).toBe(THREAD);
  });

  it('POR-AC6 히스토리가 이미 여러 칸이면(새로고침으로 entry 0 재부팅) 다시 쌓지 않는다', async () => {
    const h = createMemoryHistory(BODY);
    h.push(`/c/${C1}`);
    h.back();
    const { navigate, push } = mount(390, h);
    await paint();
    expect(navigate).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('POR-FIX1 P2-1 목록 오류(listState: error)면 push 0, 「다시 시도」로 ready가 되면 1회·앵커 보존', async () => {
    const { source, settle } = controlled({ ...snapshot(), listState: 'error' });
    const h = createMemoryHistory(BODY);
    const { navigate, push } = mount(390, h, source);
    await paint();
    expect(navigate).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(h.entries()).toEqual([BODY]);
    await settle({ listState: 'ready' });
    await paint();
    expect(navigate.mock.calls).toEqual([[`/c/${C1}#message-${M2}`]]);
    expect(h.entries()).toHaveLength(2);
    expect(document.querySelector(`.conversation-pane [data-message-id="${M2}"]`)?.getAttribute('data-highlighted')).toBe('true');
  });

  it('POR-FIX1 P3-1 로딩 중 이동했다가 뒤로 entry 0에 돌아오면 쌓지 않는다', async () => {
    const { source, settle } = controlled({ ...snapshot(), listState: 'loading' });
    const h = createMemoryHistory(BODY);
    mount(390, h, source);
    act(() => h.navigate?.(`/c/${C2}`));
    await back(h);
    expect(h.pathname()).toBe('/');
    await settle({ listState: 'ready' });
    await paint();
    expect(h.entries()).toEqual([BODY, `/c/${C2}`]);
    expect(h.pathname()).toBe('/');
  });

  it('POR-FIX1 P3-3 StrictMode 마운트에서도 대상은 1회만 쌓인다', async () => {
    const h = createMemoryHistory(THREAD);
    const { push, navigate } = mount(390, h, controlled(snapshot()).source, true);
    await paint();
    await paint();
    expect(push.mock.calls).toEqual([[`/c/${C1}`]]);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(h.entries().slice(0, 2)).toEqual([THREAD, `/c/${C1}`]);
    expect(h.entries()).toHaveLength(3);
  });

  it('POR-FIX1 P3-3 401 → 로그인 화면 → 재로그인 뒤에도 대상 push 0, 목록 착지', async () => {
    installViewport(390);
    const server = new FakeServer();
    let authed = false;
    const me = { status: 200, body: { user: { id: 'x', email: 'a@x', display_name: 'A', role: 'member' }, csrf_token: 'csrf-1' } };
    server.on('GET /api/me', () => (authed ? me : { status: 401 }));
    server.on('POST /api/auth/login', () => {
      authed = true;
      return { status: 204 };
    });
    const h = createMemoryHistory(THREAD);
    const push = vi.spyOn(h, 'push');
    const navigate = vi.spyOn(h, 'navigate');
    render(
      <LiveApp
        fetch={server.fetch}
        history={h}
        replacePath={(path) => h.replace(path)}
        createSource={(deps) =>
          createHttpDataSource({
            ...deps,
            wsUrl: 'wss://oms.test/api/ws',
            createSocket: server.createSocket,
            storage: new MemoryStorage(),
            isOnline: () => true,
            setTimer: () => 0,
            clearTimer: () => undefined,
          })
        }
      />,
    );
    const settleAll = async () => {
      for (let i = 0; i < 8; i += 1) {
        await act(flush);
        await step();
      }
    };
    await settleAll();
    expect(h.entries()).toEqual(['/login']);
    fireEvent.change(screen.getByLabelText('이메일'), { target: { value: 'a@x' } });
    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: 'pw-12345678' } });
    fireEvent.submit(screen.getByRole('button', { name: '로그인' }).closest('form') as HTMLFormElement);
    await settleAll();
    expect(spaces()).not.toBeNull();
    expect(push.mock.calls.filter(([p]) => p.startsWith('/c/'))).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
  });
});
