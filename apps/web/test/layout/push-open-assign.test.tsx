/** push-open-assign: 알림으로 연 종료 앱 — 목록 문서(`/?open=`)에서 대상 대화로 실제 문서 이동(UI_STATES §3-3 T7). 참고 출처: 일반 관념(모바일 딥링크 백스택 합성). */
import { act, cleanup, render, screen } from '@testing-library/react';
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
const N = 'ab12cd34';
const open = (path: string, n: string | null = N) => `/?open=${encodeURIComponent(path)}${n === null ? '' : `&n=${n}`}`;
const BODY = open(`/c/${C1}#message-${M2}`);
const THREAD = open(`/c/${C1}?thread=${M1}#message-${R1}`);
const PENDING = 'oms.pushOpen.pending';
const DONE = 'oms.pushOpen.done';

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

beforeEach(() => {
  frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameSeq += 1;
    frames.set(frameSeq, cb);
    return frameSeq;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void frames.delete(id));
  Element.prototype.scrollIntoView = vi.fn();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
});

function mount(width: number, h: MemoryHistory, source: DataSource = controlled(snapshot()).source, strict = false) {
  installViewport(width);
  const base = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : base(query)) as typeof window.matchMedia;
  const replace = vi.spyOn(h, 'replace');
  const push = vi.spyOn(h, 'push');
  const navigate = vi.spyOn(h, 'navigate');
  const assign = vi.spyOn(h, 'assign');
  const shell = <AppShell dataSource={source} history={h} />;
  const view = render(strict ? <StrictMode>{shell}</StrictMode> : shell);
  return { view, replace, push, navigate, assign };
}
const spaces = () => screen.queryByRole('navigation', { name: '공간' });
const pending = () => sessionStorage.getItem(PENDING);

describe('알림으로 연 종료 앱: 목록 문서 → 실제 문서 이동(push-open-assign)', () => {
  it.each([390, 800, 1280])('POA-AC2 본문(%ipx): 목록 ready·rAF 2단 뒤 assign 1회(재구성 URL), history push/replace 0', async (width) => {
    const h = createMemoryHistory(BODY);
    const { assign, push, replace, navigate } = mount(width, h);
    expect(spaces()).not.toBeNull();
    expect(assign).not.toHaveBeenCalled();
    await step();
    expect(assign).not.toHaveBeenCalled();
    await step();
    expect(assign.mock.calls).toEqual([[`/c/${C1}#message-${M2}`]]);
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(DONE)).toBe(N);
    expect(pending()).toBeNull();
    await paint();
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('POA-AC2 StrictMode 마운트에서도 assign 1회', async () => {
    const h = createMemoryHistory(BODY);
    const { assign } = mount(390, h, controlled(snapshot()).source, true);
    await paint();
    await paint();
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('POA-AC3 스레드 문서1: assign /c/a#message-r(스레드 원문) + pending 기록', async () => {
    const now = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const h = createMemoryHistory(THREAD);
    const { assign, push, replace } = mount(390, h);
    await paint();
    expect(assign.mock.calls).toEqual([[`/c/${C1}#message-${M1}`]]);
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(JSON.parse(pending() ?? 'null')).toEqual({ conv: C1, thread: M1, message: R1, n: N, at: now });
  });

  it('POA-AC3 스레드 문서2: pending 있음 → 대화가 그려진 뒤 navigate 1회, pending 삭제, 뒤로 = 스레드 닫힘', async () => {
    sessionStorage.setItem(PENDING, JSON.stringify({ conv: C1, thread: M1, message: R1, n: N, at: Date.now() }));
    const h = createMemoryHistory(`/c/${C1}#message-${M1}`);
    const { navigate, assign } = mount(390, h);
    expect(pending()).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    await step();
    expect(navigate).not.toHaveBeenCalled();
    await step();
    expect(navigate.mock.calls).toEqual([[`/c/${C1}?thread=${M1}#message-${R1}`]]);
    expect(assign).not.toHaveBeenCalled();
    expect(document.querySelector('.thread-panel')).not.toBeNull();
    await act(async () => h.back());
    expect(h.pathname()).toBe(`/c/${C1}`);
    expect(document.querySelector('.thread-panel')).toBeNull();
    await paint();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['61초 경과', { conv: C1, thread: M1, message: R1, n: N, at: Date.now() - 61_000 }],
    ['대화 불일치', { conv: C2, thread: M1, message: R1, n: N, at: Date.now() }],
  ])('POA-AC3 문서2 pending %s → navigate 0, 삭제', async (_name, value) => {
    sessionStorage.setItem(PENDING, JSON.stringify(value));
    const h = createMemoryHistory(`/c/${C1}#message-${M1}`);
    const { navigate } = mount(390, h);
    await paint();
    await paint();
    expect(navigate).not.toHaveBeenCalled();
    expect(pending()).toBeNull();
  });

  it('POA-AC4 done=n 상태로 문서1 재부팅 → assign 0, 목록', async () => {
    sessionStorage.setItem(DONE, N);
    const h = createMemoryHistory(BODY);
    const { assign } = mount(390, h);
    await paint();
    expect(assign).not.toHaveBeenCalled();
    expect(spaces()).not.toBeNull();
  });

  it('POA-AC4 assign 뒤 pageshow(persisted)로 다시 보여도 assign 0 추가', async () => {
    const h = createMemoryHistory(BODY);
    const { assign } = mount(390, h);
    await paint();
    expect(assign).toHaveBeenCalledTimes(1);
    const shown = new Event('pageshow') as Event & { persisted: boolean };
    Object.defineProperty(shown, 'persisted', { value: true });
    await act(async () => void window.dispatchEvent(shown));
    await paint();
    expect(assign).toHaveBeenCalledTimes(1);
    expect(spaces()).not.toBeNull();
  });

  it('POA-AC4 nonce 없는 /?open= → assign 0', async () => {
    const h = createMemoryHistory(open(`/c/${C1}#message-${M2}`, null));
    const { assign } = mount(390, h);
    await paint();
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ['다른 출처', open('https://evil.test/c/x')],
    ['프로토콜 상대', open('//evil.test/c/x')],
    ['스킴', open('javascript:alert(1)')],
    ['대화 아닌 경로', open('/settings/sessions')],
    ['형식 깨진 메시지 id', open(`/c/${C1}#message-nope`)],
    ['형식 깨진 스레드 id', open(`/c/${C1}?thread=nope#message-${R1}`)],
    ['인코딩 오류', `/?open=%E0%A4%A&n=${N}`],
    ['nonce 형식 이상', open(`/c/${C1}`, 'AB12CD34')],
  ])('POA-AC5 나쁜 값(%s) → assign 0, 목록만', async (_name, entry) => {
    const h = createMemoryHistory(entry);
    const { assign, push, replace, navigate } = mount(390, h);
    await paint();
    expect(assign).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(spaces()).not.toBeNull();
  });

  it('POA-AC6 목록 error → assign 0, 재시도 ready → 1회', async () => {
    const { source, settle } = controlled({ ...snapshot(), listState: 'error' });
    const h = createMemoryHistory(BODY);
    const { assign } = mount(390, h, source);
    await paint();
    expect(assign).not.toHaveBeenCalled();
    await settle({ listState: 'loading' });
    await paint();
    expect(assign).not.toHaveBeenCalled();
    await settle({ listState: 'ready' });
    await paint();
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('POA-AC6 401 → 로그인 화면, assign 0', async () => {
    installViewport(390);
    const server = new FakeServer();
    server.on('GET /api/me', () => ({ status: 401 }));
    const h = createMemoryHistory(THREAD);
    const assign = vi.spyOn(h, 'assign');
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
    expect(assign).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(DONE)).toBeNull();
  });
});
