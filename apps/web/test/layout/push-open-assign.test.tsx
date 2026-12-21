/** push-open-assign: 알림으로 연 종료 앱 — 목록 문서(`/?open=`)에서 대상 대화로 실제 문서 이동(UI_STATES §3-3 T7). 참고 출처: 일반 관념(모바일 딥링크 백스택 합성). */
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, parseRoute, parseThreadParam, type MemoryHistory } from '../../src/app/route.js';
import { createMemoryDataSource, type DataSource, type Snapshot } from '../../src/data';
import { createHttpDataSource } from '../../src/data/http-source.js';
import { LiveApp } from '../../src/LiveApp.js';
import { AppShell } from '../../src/features/layout/index.js';
import { ANCHOR_GRACE_MS } from '../../src/features/layout/message-anchor.js';
import { T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';
import { FakeServer, MemoryStorage, flush } from '../sync/fake-server.js';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const C3 = '33333333-3333-4333-8333-333333333333';
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const M2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const R1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const N = 'ab12cd34';
const open = (path: string, n: string | null = N) => `/?open=${encodeURIComponent(path)}${n === null ? '' : `&n=${n}`}`;
const BODY = open(`/c/${C1}#message-${M2}`);
const THREAD = open(`/c/${C1}?thread=${M1}#message-${R1}`);
/** 스레드 대상 문서 2 첫 항목 — 답글 id는 쿼리로(해시 없음: 본문 앵커로 오인되지 않게). */
const DOC2 = `/c/${C1}?open_thread=${M1}&open_message=${R1}`;
/** 새 이동으로 로드된 문서(PerformanceNavigationTiming.type). 기본 navigate. */
const fresh = (entry: string, navigationType = 'navigate') => createMemoryHistory(entry, { navigationType });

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
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount(width: number, h: MemoryHistory, source: DataSource = controlled(snapshot()).source, strict = false) {
  installViewport(width);
  const base = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : base(query)) as typeof window.matchMedia;
  const replace = vi.spyOn(h, 'replace');
  const push = vi.spyOn(h, 'push');
  const navigate = vi.spyOn(h, 'navigate');
  const assign = vi.spyOn(h, 'replaceDocument');
  const shell = <AppShell dataSource={source} history={h} />;
  const view = render(strict ? <StrictMode>{shell}</StrictMode> : shell);
  return { view, replace, push, navigate, assign };
}
const spaces = () => screen.queryByRole('navigation', { name: '공간' });

describe('알림으로 연 종료 앱: 목록 문서 → 실제 문서 이동(push-open-assign)', () => {
  it.each([390, 800, 1280])('POA-AC2 본문(%ipx): 목록 ready·rAF 2단 뒤 assign 1회(재구성 URL), history push/replace 0', async (width) => {
    const h = fresh(BODY);
    const { assign, push, replace, navigate } = mount(width, h);
    expect(spaces()).not.toBeNull();
    expect(assign).not.toHaveBeenCalled();
    await step();
    expect(assign).not.toHaveBeenCalled();
    await step();
    expect(assign.mock.calls).toEqual([[`/c/${C1}?cold=1#message-${M2}`]]);
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    await paint();
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('POA-AC2 StrictMode 마운트에서도 assign 1회', async () => {
    const h = fresh(BODY);
    const { assign } = mount(390, h, controlled(snapshot()).source, true);
    await paint();
    await paint();
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('POA-AC3 스레드 문서1: assign /c/a?open_thread=<root>&open_message=<m>(id 재구성·해시 없음), history push/replace 0', async () => {
    const h = fresh(THREAD);
    const { assign, push, replace } = mount(390, h);
    await paint();
    expect(assign.mock.calls).toEqual([[`${DOC2}&cold=1`]]);
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('POA-AC3 스레드 문서1: 답글 id 없는 스레드 → open_message 생략', async () => {
    const h = fresh(open(`/c/${C1}?thread=${M1}`));
    const { assign } = mount(390, h);
    await paint();
    expect(assign.mock.calls).toEqual([[`/c/${C1}?open_thread=${M1}&cold=1`]]);
  });

  it('POA-AC3 스레드 문서2: open_thread·navigate → 대화가 그려진 뒤 navigate 1회, 첫 항목 URL 유지, 뒤로 = 스레드 닫힘·재열기 0', async () => {
    const first = DOC2;
    const h = fresh(first);
    const { navigate, assign, replace, push } = mount(390, h);
    expect(document.querySelector('.thread-panel')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    await step();
    expect(navigate).not.toHaveBeenCalled();
    await step();
    expect(navigate.mock.calls).toEqual([[`/c/${C1}?thread=${M1}#message-${R1}`]]);
    expect(assign).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    // 첫 항목은 그대로(replace는 navigate로 쌓인 스레드 항목의 앵커 소비만).
    expect(h.entries()[0]).toBe(first);
    expect(replace.mock.calls).toEqual([[`/c/${C1}?thread=${M1}`]]);
    expect(document.querySelector('.thread-panel')).not.toBeNull();
    await act(async () => h.back());
    expect(h.pathname()).toBe(`/c/${C1}`);
    expect(h.search?.()).toBe(`?open_thread=${M1}&open_message=${R1}`);
    expect(document.querySelector('.thread-panel')).toBeNull();
    await paint();
    await paint();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.thread-panel')).toBeNull();
  });

  it.each([
    ['새로고침', 'reload'],
    ['뒤로 재로드', 'back_forward'],
  ])('POA-AC3 문서2 %s(open_thread 남음) → 스레드로 오인·navigate·replace 0', async (_name, type) => {
    const h = fresh(DOC2, type);
    const { navigate, replace, push } = mount(390, h);
    await paint();
    await paint();
    expect(navigate).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(document.querySelector('.thread-panel')).toBeNull();
  });

  it('POA-AC3 문서2 navigation API 없음 → navigate 0(안전 기본값)', async () => {
    const h = createMemoryHistory(`/c/${C1}?open_thread=${M1}`);
    const { navigate } = mount(390, h);
    await paint();
    await paint();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('POA-AC3 문서2 open_thread id 형식 이상 → navigate 0', async () => {
    const h = fresh(`/c/${C1}?open_thread=nope`);
    const { navigate } = mount(390, h);
    await paint();
    await paint();
    expect(navigate).not.toHaveBeenCalled();
  });

  /** 이전 이력이 남은 대화(olderHistory idle) + reachOlder 스파이 — 본문 앵커 오인이면 연쇄 조회·안내·첫 항목 replace가 생긴다. */
  function anchored() {
    const reachOlder = vi.fn(() => new Promise<never>(() => undefined));
    const base = controlled({ ...snapshot(), olderHistory: { conversationId: C1, state: 'idle' } });
    return { source: Object.assign(base.source, { reachOlder }), reachOlder };
  }
  const settleAnchor = async () => {
    await act(async () => void vi.advanceTimersByTime(ANCHOR_GRACE_MS * 2));
    await paint();
    await act(async () => void vi.advanceTimersByTime(ANCHOR_GRACE_MS * 2));
  };

  it('POA-AC3 문서2 스레드 뒤로 → 첫 항목 replace 0·reachOlder 0·「찾을 수 없음」 0(ANCHOR_GRACE_MS 경과)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { source, reachOlder } = anchored();
    const h = fresh(DOC2);
    const { replace, navigate } = mount(390, h, source);
    await paint();
    expect(navigate).toHaveBeenCalledTimes(1);
    await settleAnchor();
    const before = replace.mock.calls.length;
    await act(async () => h.back());
    await settleAnchor();
    expect(h.entries()[0]).toBe(DOC2);
    expect(h.pathname() + (h.search?.() ?? '')).toBe(DOC2);
    expect(replace.mock.calls.slice(before)).toEqual([]);
    expect(replace.mock.calls.every(([url]) => url.includes('thread='))).toBe(true);
    expect(reachOlder).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('메시지를 찾을 수 없습니다');
  });

  it.each([
    ['새로고침', 'reload'],
    ['뒤로 재로드', 'back_forward'],
  ])('POA-AC3 문서2 %s → replace 0·reachOlder 0·「찾을 수 없음」 0(ANCHOR_GRACE_MS 경과)', async (_name, type) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { source, reachOlder } = anchored();
    const h = fresh(DOC2, type);
    const { replace } = mount(390, h, source);
    await paint();
    await settleAnchor();
    expect(replace).not.toHaveBeenCalled();
    expect(h.entries()[0]).toBe(DOC2);
    expect(reachOlder).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('메시지를 찾을 수 없습니다');
  });

  it.each([
    ['삭제된(목록에 없는) 대화', C3, false],
    ['나간 채널', C1, true],
  ])('POA-AC3 문서2 %s → 스레드 navigate 0(유령 이력 없음)', async (_name, conv, left) => {
    const snap = snapshot();
    const spaces = left ? snap.spaces.map((s) => (s.id === conv ? { ...s, left: true } : s)) : snap.spaces;
    const h = fresh(`/c/${conv}?open_thread=${M1}&open_message=${R1}`);
    const { navigate, push } = mount(390, h, controlled({ ...snap, spaces }).source);
    await paint();
    await paint();
    expect(navigate).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(h.entries()).toHaveLength(1);
  });

  it('POA-AC3 open_thread는 라우트 스레드 쿼리로 해석되지 않는다', () => {
    expect(parseThreadParam(`?open_thread=${M1}`)).toBeNull();
    expect(parseRoute(`/c/${C1}`)).toEqual({ kind: 'conversation', conversationId: C1 });
  });

  it.each([
    ['새로고침', 'reload'],
    ['뒤로 재로드', 'back_forward'],
  ])('POA-AC4 문서1 %s → assign 0, 목록', async (_name, type) => {
    const h = fresh(BODY, type);
    const { assign } = mount(390, h);
    await paint();
    expect(assign).not.toHaveBeenCalled();
    expect(spaces()).not.toBeNull();
  });

  it('POA-AC4 문서1 navigation API 없음(구형) → assign 0', async () => {
    const h = createMemoryHistory(BODY);
    const { assign } = mount(390, h);
    await paint();
    expect(assign).not.toHaveBeenCalled();
    expect(spaces()).not.toBeNull();
  });

  it('POA-AC4 assign 뒤 pageshow(persisted)로 다시 보여도 assign 0 추가', async () => {
    const h = fresh(BODY);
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

  it('POA-STORE 문서1·문서2 전 과정에서 웹 저장소 API 호출 0', async () => {
    const calls = (['getItem', 'setItem', 'removeItem', 'clear', 'key'] as const).map((m) => vi.spyOn(Storage.prototype, m));
    const doc1 = fresh(THREAD);
    const one = mount(390, doc1);
    await paint();
    expect(one.assign).toHaveBeenCalledTimes(1);
    cleanup();
    const doc2 = fresh(DOC2);
    const two = mount(390, doc2);
    await paint();
    expect(two.navigate).toHaveBeenCalledTimes(1);
    // 기존 B7 예외(split-prefs 분할 폭 `oms.split.v1`) 읽기만 제외하고 0.
    const ours = calls.flatMap((spy) => spy.mock.calls).filter((args) => args[0] !== 'oms.split.v1');
    expect(ours).toEqual([]);
    expect(calls[1]?.mock.calls ?? []).toEqual([]);
  });

  it('POA-AC4 nonce 없는 /?open= → assign 0', async () => {
    const h = fresh(open(`/c/${C1}#message-${M2}`, null));
    const { assign } = mount(390, h);
    await paint();
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ['다른 출처', open('https://evil.test/c/x')],
    ['프로토콜 상대', open('//evil.test/c/x')],
    ['스킴', open('javascript:alert(1)')],
    ['대화 아닌 경로', open('/settings/sessions')],
    ['형식 깨진 대화 id', open(`/c/not-a-uuid#message-${M2}`)],
    ['형식 깨진 대화 id(스레드)', open(`/c/not-a-uuid?thread=${M1}`)],
    ['형식 깨진 메시지 id', open(`/c/${C1}#message-nope`)],
    ['형식 깨진 스레드 id', open(`/c/${C1}?thread=nope#message-${R1}`)],
    ['인코딩 오류', `/?open=%E0%A4%A&n=${N}`],
    ['nonce 형식 이상', open(`/c/${C1}`, 'AB12CD34')],
  ])('POA-AC5 나쁜 값(%s) → assign 0, 목록만', async (_name, entry) => {
    const h = fresh(entry);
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
    const h = fresh(BODY);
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
    const h = fresh(THREAD);
    const assign = vi.spyOn(h, 'replaceDocument');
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
  });
});
