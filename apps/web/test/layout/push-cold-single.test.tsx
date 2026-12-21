/** push-cold-single: 알림으로 연 종료 앱 창의 기록을 첫 사용자 조작 전까지 1칸으로 유지(UI_STATES §3-3 T7). 참고 출처: WebKit WebBackForwardList.cpp(itemSkippingBackForwardItemsAddedByJSWithoutUserGesture). */
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryHistory,
  trustedActivation,
  withColdEntryPolicy,
  type ActivationTarget,
  type MemoryHistory,
  type RouteHistory,
} from '../../src/app/route.js';
import { createMemoryDataSource, type DataSource } from '../../src/data';
import { AppShell, isColdEntry } from '../../src/features/layout/index.js';
import { PUSH_OPEN_MESSAGE_TYPE, usePushOpenMessage, type SwMessageSource } from '../../src/features/layout/push-open-message.js';
import { T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const M2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const R1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const N = 'ab12cd34';
const BODY_DOC1 = `/?open=${encodeURIComponent(`/c/${C1}#message-${M2}`)}&n=${N}`;
const THREAD_DOC2 = `/c/${C1}?open_thread=${M1}&open_message=${R1}&cold=1`;
const BODY_DOC2 = `/c/${C1}?cold=1#message-${M2}`;

const source = (): DataSource =>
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
  });

type Options = boolean | AddEventListenerOptions | EventListenerOptions | undefined;
const captureOf = (options: Options): boolean => (typeof options === 'boolean' ? options : options?.capture === true);

/**
 * 가짜 이벤트 대상 — 실제 브라우저처럼 isTrusted를 가진 이벤트를 흘려 본다(jsdom 이벤트는 항상 isTrusted=false).
 * 브라우저처럼 (type, listener, capture)가 같아야 해제되고, 등록·해제 옵션의 capture를 기록한다.
 */
function fakeTarget() {
  const listeners = new Map<string, Map<(event: Event) => void, boolean>>();
  const added: boolean[] = [];
  const removed: boolean[] = [];
  const target: ActivationTarget = {
    addEventListener: (type: string, l: EventListenerOrEventListenerObject | null, options?: Options) => {
      const capture = captureOf(options);
      added.push(capture);
      const map = listeners.get(type) ?? new Map();
      map.set(l as (event: Event) => void, capture);
      listeners.set(type, map);
    },
    removeEventListener: (type: string, l: EventListenerOrEventListenerObject | null, options?: Options) => {
      const capture = captureOf(options);
      removed.push(capture);
      const map = listeners.get(type);
      if (map?.get(l as (event: Event) => void) === capture) map.delete(l as (event: Event) => void);
    },
  };
  const fire = (type: string, isTrusted: boolean) => act(() => [...(listeners.get(type)?.keys() ?? [])].forEach((l) => l({ type, isTrusted } as Event)));
  const count = () => [...listeners.values()].reduce((n, m) => n + m.size, 0);
  return { target, fire, count, added, removed };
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
  vi.restoreAllMocks();
});

/** 메모리 히스토리를 콜드 정책으로 감싸 셸에 꽂는다. 스파이는 바탕(base) 히스토리에 — 실제로 쌓인 동작을 본다. */
function mount(width: number, base: MemoryHistory, history: RouteHistory) {
  installViewport(width);
  const baseMatch = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : baseMatch(query)) as typeof window.matchMedia;
  const push = vi.spyOn(base, 'push');
  const replace = vi.spyOn(base, 'replace');
  const navigate = vi.spyOn(base, 'navigate');
  const replaceDocument = vi.spyOn(base, 'replaceDocument');
  render(<AppShell dataSource={source()} history={history} />);
  return { push, replace, navigate, replaceDocument };
}
const cold = (entry: string) => {
  const base = createMemoryHistory(entry, { navigationType: 'navigate' });
  const act$ = fakeTarget();
  return { base, act: act$, history: withColdEntryPolicy(base, { cold: true, activation: trustedActivation(act$.target) }) };
};
const threadPanel = () => document.querySelector('.thread-panel');
/** 사이드바 공간 버튼 클릭(사용자 선택 → 주소 push 경로). */
const pickSpace = (id: string) => act(async () => document.querySelector<HTMLElement>(`button[data-space-id="${id}"]`)!.click());

describe('알림 콜드 창 기록 1칸(push-cold-single)', () => {
  it.each([390, 1280])('PCS-AC1 문서 1(%ipx): 목록 ready·rAF 2단 뒤 replaceDocument 1회, push·navigate 0, 기록 1칸', async (width) => {
    const base = createMemoryHistory(BODY_DOC1, { navigationType: 'navigate' });
    const { replaceDocument, push, navigate } = mount(width, base, base);
    await paint();
    expect(replaceDocument.mock.calls).toEqual([[BODY_DOC2]]);
    expect(push).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(base.entries()).toEqual([BODY_DOC2]);
    expect('assign' in base).toBe(false);
  });

  it('PCS-AC1 비정상 대상(형식 깨진 대화 id) → 문서 이동 0', async () => {
    const base = createMemoryHistory(`/?open=${encodeURIComponent('/c/not-a-uuid')}&n=${N}`, { navigationType: 'navigate' });
    const { replaceDocument, push } = mount(390, base, base);
    await paint();
    expect(replaceDocument).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it.each([390, 1280])('PCS-AC2 콜드 문서 2 스레드(%ipx), 활성화 전: 스레드 자동 열기 push·navigate 0, replace만 — 기록 1칸, 스레드 열림', async (width) => {
    const { base, history } = cold(THREAD_DOC2);
    const { push, navigate, replace } = mount(width, base, history);
    await paint();
    expect(threadPanel()).not.toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalled();
    expect(base.entries()).toHaveLength(1);
    expect(base.search?.()).toBe(`?thread=${M1}`);
  });

  it('PCS-AC2 콜드 문서 2, 활성화 전: 합성(isTrusted=false) 클릭 뒤 다른 대화 열기도 push 0, 기록 1칸', async () => {
    const { base, history, act: a } = cold(BODY_DOC2);
    const { push } = mount(1280, base, history);
    await paint();
    a.fire('pointerup', false);
    a.fire('click', false);
    a.fire('keydown', false);
    await pickSpace(C2);
    expect(base.pathname()).toBe(`/c/${C2}`);
    expect(push).not.toHaveBeenCalled();
    expect(base.entries()).toHaveLength(1);
  });

  it.each(['pointerup', 'click', 'keydown'])('PCS-AC3 신뢰 %s 1회 뒤: 다른 대화 열기 push 1회, 스레드 열기 push 1회', async (type) => {
    const { base, history, act: a } = cold(BODY_DOC2);
    const { push } = mount(1280, base, history);
    await paint();
    a.fire(type, true);
    expect(a.count()).toBe(0);
    await pickSpace(C2);
    expect(push.mock.calls).toEqual([[`/c/${C2}`]]);
    await pickSpace(C1);
    expect(push).toHaveBeenCalledTimes(2);
    await act(async () => history.navigate?.(`/c/${C1}?thread=${M1}`));
    expect(threadPanel()).not.toBeNull();
    expect(base.entries()).toHaveLength(4);
  });

  it('PCS-AC3 trustedActivation: 신뢰 이벤트만 활성화로 치고, 활성화 후 리스너 0', () => {
    const t = fakeTarget();
    const on = vi.fn();
    trustedActivation(t.target)(on);
    expect(t.count()).toBe(3);
    expect(t.added).toEqual([true, true, true]);
    t.fire('click', false);
    expect(on).not.toHaveBeenCalled();
    t.fire('keydown', true);
    expect(on).toHaveBeenCalledTimes(1);
    expect(t.count()).toBe(0);
    expect(t.removed).toEqual([true, true, true]);
  });

  it('PCS-AC3 trustedActivation: 해제 함수도 capture로 떼어 리스너 0', () => {
    const t = fakeTarget();
    const off = trustedActivation(t.target)(vi.fn());
    off();
    expect(t.removed).toEqual([true, true, true]);
    expect(t.count()).toBe(0);
  });

  it('PCS-AC4 콜드 표식 없는 문서: 정책이 바탕 히스토리를 그대로 돌려주고 리스너 0 — push 그대로', async () => {
    const base = createMemoryHistory(`/c/${C1}`, { navigationType: 'navigate' });
    const t = fakeTarget();
    const history = withColdEntryPolicy(base, { cold: false, activation: trustedActivation(t.target) });
    expect(history).toBe(base);
    expect(t.count()).toBe(0);
    const { push } = mount(1280, base, history);
    await pickSpace(C2);
    expect(push.mock.calls).toEqual([[`/c/${C2}`]]);
  });

  it('PCS-AC4 웜 #223(표식 없음) navigate: push + popstate 경로 그대로', async () => {
    const base = createMemoryHistory(`/c/${C2}`, { navigationType: 'navigate' });
    const history = withColdEntryPolicy(base, { cold: false, activation: trustedActivation(fakeTarget().target) });
    mount(1280, base, history);
    await act(async () => history.navigate?.(`/c/${C1}#message-${M2}`));
    expect(base.entries()).toEqual([`/c/${C2}`, `/c/${C1}`]);
  });

  it('PCS-AC5 콜드 활성화 전: 스레드 닫기·compact ‹(목록) 버튼 동작, 기록 1칸', async () => {
    const { base, history } = cold(THREAD_DOC2);
    mount(390, base, history);
    await paint();
    expect(threadPanel()).not.toBeNull();
    await act(async () => document.querySelector<HTMLElement>('.thread-close')!.click());
    expect(threadPanel()).toBeNull();
    expect(base.pathname()).toBe(`/c/${C1}`);
    await act(async () => document.querySelector<HTMLElement>('main.conversation-pane .conversation-back')!.click());
    expect(screen.queryByRole('navigation', { name: '공간' })).not.toBeNull();
    expect(base.entries()).toHaveLength(1);
    expect(base.pathname()).toBe('/');
  });
});


/** SW 메시지 가짜 수신원 — 응답 포트 포함. */
function fakeSw() {
  const listeners = new Set<(event: { readonly data: unknown; readonly ports: readonly { postMessage(message: unknown): void }[] }) => void>();
  const source: SwMessageSource = {
    addEventListener: (_type, l) => void listeners.add(l),
    removeEventListener: (_type, l) => void listeners.delete(l),
  };
  const send = (path: string) => {
    const replies: unknown[] = [];
    act(() => listeners.forEach((l) => l({ data: { type: PUSH_OPEN_MESSAGE_TYPE, path }, ports: [{ postMessage: (m: unknown) => void replies.push(m) }] })));
    return replies;
  };
  return { source, send };
}

/** LiveApp과 같은 판정: 최초 주소로 콜드 여부를 정해 정책을 고정한다. */
const fromEntry = (entry: string) => {
  const base = createMemoryHistory(entry, { navigationType: 'navigate' });
  const a = fakeTarget();
  const cold = isColdEntry(base.pathname(), base.search?.() ?? '');
  return { base, cold, act: a, history: withColdEntryPolicy(base, { cold, activation: trustedActivation(a.target) }) };
};

describe('문서 1도 콜드 창(push-cold-single-fix1)', () => {
  it.each([
    ['문서 1', BODY_DOC1, true],
    ['문서 2(cold=1)', BODY_DOC2, true],
    ['일반 /', '/', false],
    ['/ + 다른 쿼리', '/?n=ab12cd34', false],
    ['대화 경로 + open', `/c/${C1}?open=x`, false],
    ['웜 #223 대화', `/c/${C1}`, false],
  ])('PCS-AC6 isColdEntry %s → %s', (_name, entry, expected) => {
    expect(fromEntry(entry).cold).toBe(expected);
  });

  it('PCS-AC6 문서 1, 활성화 전 oms:open 수신 → push·navigate 0, replace만 — 기록 1칸', () => {
    const { base, history, cold } = fromEntry(BODY_DOC1);
    expect(cold).toBe(true);
    const push = vi.spyOn(base, 'push');
    const navigate = vi.spyOn(base, 'navigate');
    const replace = vi.spyOn(base, 'replace');
    const sw = fakeSw();
    renderHook(() => usePushOpenMessage({ history, signedIn: true, source: sw.source }));
    expect(sw.send(`/c/${C2}`)).toEqual([{ ok: true }]);
    expect(push).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(replace.mock.calls).toEqual([[`/c/${C2}`]]);
    expect(base.entries()).toEqual([`/c/${C2}`]);
  });

  it('PCS-AC6 문서 1을 콜드 정책으로 감싸도 목록 ready·rAF 2단 뒤 replaceDocument 1회(기존 T7 그대로)', async () => {
    const { base, history } = fromEntry(BODY_DOC1);
    const replaceDocument = vi.fn(history.replaceDocument);
    const { push } = mount(390, base, { ...history, replaceDocument });
    await paint();
    expect(replaceDocument.mock.calls).toEqual([[BODY_DOC2]]);
    expect(push).not.toHaveBeenCalled();
    expect(base.entries()).toEqual([BODY_DOC2]);
  });

  it('PCS-AC6 일반 / (open 없음): 정책 없음 — oms:open은 navigate(push) 그대로, 리스너 0', () => {
    const { base, history, cold, act: a } = fromEntry('/');
    expect(cold).toBe(false);
    expect(history).toBe(base);
    expect(a.count()).toBe(0);
    const navigate = vi.spyOn(base, 'navigate');
    const sw = fakeSw();
    renderHook(() => usePushOpenMessage({ history, signedIn: true, source: sw.source }));
    sw.send(`/c/${C2}`);
    expect(navigate.mock.calls).toEqual([[`/c/${C2}`]]);
    expect(base.entries()).toEqual(['/', `/c/${C2}`]);
  });
});
