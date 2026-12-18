/** push-back-stack: compact 알림·딥링크 첫 진입(히스토리 1칸)에 뒤로 갈 목록 항목을 깐다(UI_STATES §3-3 T7). 참고 출처: 일반 관념(모바일 딥링크 백스택 합성). */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import { createMemoryDataSource, type DataSource, type Snapshot } from '../../src/data';
import { createHttpDataSource } from '../../src/data/http-source.js';
import { LiveApp } from '../../src/LiveApp.js';
import { AppShell } from '../../src/features/layout/index.js';
import { memory, seed, T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';
import { FakeServer, MemoryStorage, flush } from '../sync/fake-server.js';

afterEach(cleanup);

function mount(width: number, history: MemoryHistory) {
  installViewport(width);
  render(<AppShell dataSource={memory()} history={history} />);
  return history;
}
const spaces = () => screen.queryByRole('navigation', { name: '공간' });
const pane = () => document.querySelector('.conversation-pane');
const threadPanel = () => document.querySelector('.thread-panel');
const back = (h: MemoryHistory) => act(async () => h.back());

describe('알림 진입 히스토리 바닥(push-back-stack)', () => {
  it('PBS-AC1 compact 대화 딥링크(길이 1) → [/, /c/c1#message-m2], 뒤로 = 공간 목록', async () => {
    const h = mount(390, createMemoryHistory('/c/c1#message-m2'));
    expect(h.entries()).toEqual(['/', '/c/c1#message-m2']);
    expect(h.hash?.()).toBe('#message-m2');
    expect(pane()).not.toBeNull();
    expect(spaces()).toBeNull();
    await back(h);
    expect(h.pathname()).toBe('/');
    expect(pane()).toBeNull();
    expect(spaces()).not.toBeNull();
  });

  it('PBS-AC2 compact 스레드 딥링크 → [/, /c/c1, /c/c1?thread=m1#message-r1], 뒤로 = 스레드 닫힘 → 목록', async () => {
    const h = mount(390, createMemoryHistory('/c/c1?thread=m1#message-r1'));
    expect(h.entries()).toEqual(['/', '/c/c1', '/c/c1?thread=m1#message-r1']);
    expect(threadPanel()).not.toBeNull();
    await back(h);
    expect(h.pathname()).toBe('/c/c1');
    expect(h.search?.()).toBe('');
    expect(threadPanel()).toBeNull();
    expect(pane()).not.toBeNull();
    await back(h);
    expect(h.pathname()).toBe('/');
    expect(spaces()).not.toBeNull();
  });

  it('PBS-AC3 길이 > 1이면 깔지 않는다', () => {
    const h = createMemoryHistory('/');
    h.push('/c/c1#message-m2');
    mount(390, h);
    expect(h.entries()).toEqual(['/', '/c/c1#message-m2']);
  });

  it('PBS-AC3 / 진입은 깔지 않는다', () => {
    const h = mount(390, createMemoryHistory('/'));
    expect(h.entries()).toEqual(['/']);
  });

  it.each([800, 1280])('PBS-AC3 medium·wide(%ipx)는 깔지 않는다', (width) => {
    const h = mount(width, createMemoryHistory('/c/c1#message-m2'));
    expect(h.entries()).toEqual(['/c/c1#message-m2']);
  });

  it('PBS-AC3 앱 안 이동 뒤 다시 그려도 한 번만 깐다', async () => {
    const h = mount(390, createMemoryHistory('/c/c1'));
    expect(h.entries()).toEqual(['/', '/c/c1']);
    cleanup();
    mount(390, h);
    expect(h.entries()).toEqual(['/', '/c/c1']);
  });
});

describe('알림 앵커 유지(push-back-stack)', () => {
  const C1 = '11111111-1111-4111-8111-111111111111';
  const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const M2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const R1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const scrollIntoView = vi.fn();
  const ds = () =>
    createMemoryDataSource({
      spaces: [{ id: C1, kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 }],
      messages: [
        { id: M1, conversationId: C1, author: '홍길동', createdAt: T0, body: '안녕하세요', replyCount: 1 },
        { id: M2, conversationId: C1, author: '김철수', createdAt: T0, body: '반갑습니다', replyCount: 0 },
        { id: R1, conversationId: C1, rootId: M1, author: '김철수', createdAt: T0, body: '답장', replyCount: 0 },
      ],
      connection: 'connected',
    });

  beforeEach(() => {
    installViewport(390);
    const base = window.matchMedia;
    // 뷰포트 목은 모르는 쿼리를 거부한다 — 모션 감소 쿼리만 여기서 답한다(message-anchor.test.tsx와 같은 방식).
    window.matchMedia = ((query: string) =>
      query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : base(query)) as typeof window.matchMedia;
    scrollIntoView.mockReset();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  /** 운영 HTTP 소스처럼 처음엔 이력·답글이 아직 안 온 상태로 시작해, 깔기가 앵커 처리보다 먼저 돌게 한다. */
  const pending = (initial: Snapshot) => {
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
    const load = (patch: Partial<Snapshot>) => act(() => {
      snap = { ...snap, ...patch };
      listeners.forEach((l) => l());
    });
    return { source, load };
  };

  it('PBS-AC4 compact 본문 앵커: 깐 맨 위 항목이 해시를 보존 → 로드 후 대상 스크롤·강조·해시 제거, 뒤로 = 목록', async () => {
    const { source, load } = pending({ ...ds().getSnapshot(), loadedHistory: null });
    const h = createMemoryHistory(`/c/${C1}#message-${M2}`);
    const view = render(<AppShell dataSource={source} history={h} />);
    expect(h.entries()).toEqual(['/', `/c/${C1}#message-${M2}`]);
    expect(scrollIntoView).not.toHaveBeenCalled();
    load({ loadedHistory: C1 });
    const target = view.container.querySelector<HTMLElement>(`.conversation-pane [data-message-id="${M2}"]`)!;
    expect(scrollIntoView.mock.contexts[0]).toBe(target);
    expect(target.getAttribute('data-highlighted')).toBe('true');
    expect(h.entries()).toEqual(['/', `/c/${C1}`]);
    await back(h);
    expect(h.pathname()).toBe('/');
    expect(spaces()).not.toBeNull();
  });

  it('PBS-AC4 compact 스레드 답글 앵커: 깐 맨 위 항목이 해시를 보존 → 답글 로드 후 강조, 뒤로 = 스레드 닫힘', async () => {
    const { source, load } = pending({ ...ds().getSnapshot(), loadedHistory: null, loadedReplies: [] });
    const h = createMemoryHistory(`/c/${C1}?thread=${M1}#message-${R1}`);
    const view = render(<AppShell dataSource={source} history={h} />);
    expect(h.entries()).toEqual(['/', `/c/${C1}`, `/c/${C1}?thread=${M1}#message-${R1}`]);
    expect(scrollIntoView).not.toHaveBeenCalled();
    load({ loadedHistory: C1, loadedReplies: [M1] });
    const target = view.container.querySelector<HTMLElement>(`.thread-panel [data-message-id="${R1}"]`)!;
    expect(scrollIntoView.mock.contexts[0]).toBe(target);
    expect(target.getAttribute('data-highlighted')).toBe('true');
    expect(h.entries()).toEqual(['/', `/c/${C1}`, `/c/${C1}?thread=${M1}`]);
    await back(h);
    expect(h.pathname()).toBe(`/c/${C1}`);
    expect(threadPanel()).toBeNull();
  });
});

describe('깔기 시점·경로(push-back-stack fix1)', () => {
  it('PBS-F1 LiveApp 첫 진입 401(compact 스레드 딥링크) → 이전 대화 경로를 남기지 않고 [/login]', async () => {
    installViewport(390);
    const server = new FakeServer();
    server.on('GET /api/me', () => ({ status: 401 }));
    const h = createMemoryHistory('/c/c1?thread=m1#message-r1');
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
    for (let i = 0; i < 6; i += 1) await act(flush);
    expect(screen.getByRole('button', { name: '로그인' })).toBeTruthy();
    expect(h.entries()).toEqual(['/login']);
  });

  it('PBS-F2 끝 슬래시 경로 → 정규 경로로 깔고 쿼리·해시 보존, 뒤로 2회 = 목록', async () => {
    const h = mount(390, createMemoryHistory('/c/c1/?thread=m1#message-r1'));
    expect(h.entries()).toEqual(['/', '/c/c1', '/c/c1?thread=m1#message-r1']);
    await back(h);
    expect(h.pathname()).toBe('/c/c1');
    await back(h);
    expect(h.pathname()).toBe('/');
    expect(spaces()).not.toBeNull();
  });
  it('PBS-F4 목록에 없는 대화의 스레드 딥링크 → 중간 /c/:id 없이 [/, 현재], 첫 뒤로 = 목록', async () => {
    const h = mount(390, createMemoryHistory('/c/zz?thread=m1'));
    expect(h.entries()).toEqual(['/', '/c/zz?thread=m1']);
    await back(h);
    expect(h.pathname()).toBe('/');
    expect(spaces()).not.toBeNull();
  });
});

/** 운영 HttpDataSource 콜드스타트처럼 목록 로드 중(listState: 'loading', 계정 없음)으로 시작해 load()로 확정한다. */
function coldStart() {
  const ready = seed();
  let snap: Snapshot = { ...ready, spaces: [], listState: 'loading', connection: 'catching-up' };
  const listeners = new Set<() => void>();
  const source: DataSource = {
    getSnapshot: () => snap,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    send: () => undefined,
  };
  // 운영 첫 emit처럼 목록은 확정(ready)이지만 연결은 아직 catching-up.
  const settle = () => act(() => {
    snap = { ...snap, spaces: ready.spaces, listState: 'ready' };
    listeners.forEach((l) => l());
  });
  return { source, settle };
}

describe('지연 깔기(push-back-stack fix2)', () => {
  it('PBS-G1 목록 로드 중 비정규 스레드 경로 → 첫 정규화가 쿼리·해시 보존, 확정 뒤 [/, /c/c1, 현재]', async () => {
    installViewport(390);
    const { source, settle } = coldStart();
    const h = createMemoryHistory('/c/c1/?thread=m1#message-r1');
    render(<AppShell dataSource={source} history={h} />);
    expect(h.entries()).toEqual(['/c/c1?thread=m1#message-r1']);
    settle();
    expect(h.entries()).toEqual(['/', '/c/c1', '/c/c1?thread=m1#message-r1']);
    await back(h);
    expect(h.pathname()).toBe('/c/c1');
    await back(h);
    expect(h.pathname()).toBe('/');
  });

  it('PBS-G1 LiveApp 비정규 스레드 경로 401 → [/login]만 남는다', async () => {
    installViewport(390);
    const server = new FakeServer();
    server.on('GET /api/me', () => ({ status: 401 }));
    const h = createMemoryHistory('/c/c1/?thread=m1#message-r1');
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
    for (let i = 0; i < 6; i += 1) await act(flush);
    expect(screen.getByRole('button', { name: '로그인' })).toBeTruthy();
    expect(h.entries()).toEqual(['/login']);
  });

  it('PBS-G2 목록 로드 중 없는 대화 스레드 딥링크 → 확정(연결은 catching-up) 뒤 중간 없이 [/, 현재]', () => {
    installViewport(390);
    const { source, settle } = coldStart();
    const h = createMemoryHistory('/c/zz?thread=m1');
    render(<AppShell dataSource={source} history={h} />);
    expect(h.entries()).toEqual(['/c/zz?thread=m1']);
    settle();
    expect(h.entries()).toEqual(['/', '/c/zz?thread=m1']);
  });

  it('PBS-G3 목록 로드 중 다른 대화로 이동한 뒤 확정되면 깔지 않는다', () => {
    installViewport(390);
    const { source, settle } = coldStart();
    const h = createMemoryHistory('/c/c1');
    render(<AppShell dataSource={source} history={h} />);
    act(() => h.push('/c/c2'));
    const before = h.entries();
    settle();
    expect(h.entries()).toEqual(before);
    expect(h.entries()[0]).not.toBe('/');
  });
});
