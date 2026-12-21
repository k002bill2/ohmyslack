/** edge-swipe-back: 알림 콜드 창(시스템 뒤로 항목 없음)에서 앱이 직접 그리는 왼쪽 가장자리 스와이프 뒤로(UI_STATES §3-3 T7). 참고 출처: 실기기 측정(device-probe, 콜드 창 hl=1·스와이프 무반응) · 사용자 요청(뒤로 버튼만은 불편). */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createMemoryHistory, trustedActivation, withColdEntryPolicy, type ActivationTarget, type MemoryHistory, type RouteHistory } from '../../src/app/route.js';
import { createMemoryDataSource, type DataSource } from '../../src/data';
import { AppShell } from '../../src/features/layout/index.js';
import { EDGE_BACK_SETTLE_MS } from '../../src/features/layout/edge-swipe-guard.js';
import { T0 } from '../helpers/fixtures.js';
import { installViewport, setStandalone } from '../helpers/viewport.js';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const M2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const R1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
/** 콜드 표식 문서 2(해시 없음 — 앵커 처리 replace가 비교에 섞이지 않게). */
const BODY_DOC2 = `/c/${C1}?cold=1`;
const THREAD_DOC2 = `/c/${C1}?open_thread=${M1}&open_message=${R1}&cold=1`;
const WIDTH = 390;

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

/** 신뢰 이벤트를 흘려 볼 수 있는 활성화 대상(jsdom 이벤트는 isTrusted=false). */
function fakeTarget() {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const target: ActivationTarget = {
    addEventListener: (type: string, l: EventListenerOrEventListenerObject | null) => {
      const set = listeners.get(type) ?? new Set();
      set.add(l as (event: Event) => void);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, l: EventListenerOrEventListenerObject | null) => void listeners.get(type)?.delete(l as (event: Event) => void),
  };
  const fire = (type: string) => act(() => [...(listeners.get(type) ?? [])].forEach((l) => l({ type, isTrusted: true } as Event)));
  return { target, fire };
}

let frames = new Map<number, FrameRequestCallback>();
let frameSeq = 0;
const step = () =>
  act(() => {
    const due = [...frames.values()];
    frames = new Map();
    due.forEach((cb) => cb(0));
  });
const settle = async () => {
  for (let i = 0; i < 4; i += 1) {
    await step();
    await act(async () => void vi.advanceTimersByTime(5000));
  }
};

let reduced = false;
beforeEach(() => {
  frames = new Map();
  reduced = false;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameSeq += 1;
    frames.set(frameSeq, cb);
    return frameSeq;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void frames.delete(id));
  vi.stubGlobal('innerWidth', WIDTH);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Setup {
  readonly entry?: string;
  readonly width?: number;
  readonly standalone?: boolean;
  readonly cold?: boolean;
  readonly startLength?: number;
}

/** 콜드 정책 히스토리를 셸에 꽂는다. 스파이는 바탕(base) — 실제로 쌓인 동작을 본다. */
function mount({ entry = BODY_DOC2, width = WIDTH, standalone = true, cold = true, startLength = 1 }: Setup = {}) {
  installViewport(width);
  setStandalone(standalone);
  const baseMatch = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: reduced } as MediaQueryList) : baseMatch(query)) as typeof window.matchMedia;
  const base = createMemoryHistory(entry, { navigationType: 'navigate' });
  /** 정책이 바탕 메서드를 펼쳐 담기 전에 감시한다(펼친 replace도 기록되게). */
  const push = vi.spyOn(base, 'push');
  const replace = vi.spyOn(base, 'replace');
  const activation = fakeTarget();
  const history: RouteHistory = withColdEntryPolicy(base, { cold, activation: trustedActivation(activation.target), startLength });
  const add = vi.spyOn(document, 'addEventListener');
  const remove = vi.spyOn(document, 'removeEventListener');
  render(<AppShell dataSource={source()} history={history} />);
  return { base, history, activation, add, remove, push, replace };
}

/** 등록됐다가 아직 해제되지 않은 문서 touchmove 리스너 수. */
function liveMoves(add: MockInstance, remove: MockInstance): number {
  const added = add.mock.calls.filter(([type]) => type === 'touchmove').map(([, l]) => l);
  const removed = remove.mock.calls.filter(([type]) => type === 'touchmove').map(([, l]) => l);
  return added.filter((l) => !removed.includes(l)).length;
}

/** 히스토리 호출 순서 기록(바탕 push·replace, 호출 순). */
function historyLog(push: MockInstance, replace: MockInstance): string[] {
  const rows = [
    ...push.mock.calls.map((args, i) => ({ order: push.mock.invocationCallOrder[i] ?? 0, row: `push ${String(args[0])}` })),
    ...replace.mock.calls.map((args, i) => ({ order: replace.mock.invocationCallOrder[i] ?? 0, row: `replace ${String(args[0])}` })),
  ];
  return rows.sort((a, b) => a.order - b.order).map((r) => r.row);
}

type Point = readonly [x: number, y: number, t: number];

function touchEvent(type: string, [x, y, t]: Point): Event {
  const event = new Event(type, { cancelable: true, bubbles: true });
  const list = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  Object.defineProperty(event, 'touches', { value: list });
  Object.defineProperty(event, 'changedTouches', { value: [{ clientX: x, clientY: y }] });
  Object.defineProperty(event, 'timeStamp', { value: t });
  return event;
}

/** 대상에서 첫 점 touchstart → 나머지 점 touchmove → 마지막 점 touchend. 각 이벤트를 돌려준다. */
function swipe(target: Element, points: readonly Point[]) {
  const [first, ...rest] = points;
  const start = touchEvent('touchstart', first!);
  act(() => void target.dispatchEvent(start));
  const moves = rest.map((p) => {
    const move = touchEvent('touchmove', p);
    act(() => void target.dispatchEvent(move));
    return move;
  });
  const end = touchEvent('touchend', points[points.length - 1]!);
  act(() => void target.dispatchEvent(end));
  return { start, moves, end };
}

/** 임계(폭×0.33) 넘는 수평 드래그. */
const FAR: readonly Point[] = [[10, 300, 0], [20, 302, 16], [150, 305, 200], [200, 306, 400]];
const threadPanel = () => document.querySelector<HTMLElement>('.thread-panel');
const pane = () => document.querySelector<HTMLElement>('main.conversation-pane');
const listShown = () => screen.queryByRole('navigation', { name: '공간' }) !== null;
const finish = () => act(async () => void vi.advanceTimersByTime(EDGE_BACK_SETTLE_MS));

describe('콜드 창 앱 안 가장자리 스와이프 뒤로(edge-swipe-back)', () => {
  it('ESB-AC1 standalone·compact·push 0 → touchmove 리스너 1, 활성화 뒤 push 1회 → 해제', async () => {
    const { history, activation, add, remove } = mount();
    await settle();
    expect(liveMoves(add, remove)).toBe(1);
    expect(history.canSystemBack?.()).toBe(false);
    activation.fire('pointerup');
    await act(async () => history.push(`/c/${C1}?x=1`));
    expect(history.canSystemBack?.()).toBe(true);
    expect(liveMoves(add, remove)).toBe(0);
  });

  it('ESB-AC1 활성화 전 push는 replace(기록 1칸) → 리스너 유지', async () => {
    const { history, add, remove, base } = mount();
    await settle();
    await act(async () => history.push(`/c/${C1}?x=1`));
    expect(base.entries()).toHaveLength(1);
    expect(history.canSystemBack?.()).toBe(false);
    expect(liveMoves(add, remove)).toBe(1);
  });

  it.each([
    ['웹 브라우저(standalone 아님)', { standalone: false }],
    ['데스크톱 폭 1280', { width: 1280 }],
    ['중간 폭 800', { width: 800 }],
    ['기록 2칸으로 시작', { startLength: 2 }],
    ['콜드 아님(정책 = 바탕 히스토리)', { cold: false }],
  ] as const)('ESB-AC1 %s → touchmove 리스너 0', async (_name, setup: Setup) => {
    const { add, remove } = mount(setup);
    await settle();
    expect(add.mock.calls.filter(([type]) => type === 'touchmove')).toHaveLength(0);
    expect(liveMoves(add, remove)).toBe(0);
  });

  it('ESB-AC1 목록 화면·설정 화면 → 리스너 0', async () => {
    const { add, remove, history } = mount({ entry: `/?cold=1` });
    await settle();
    expect(listShown()).toBe(true);
    expect(liveMoves(add, remove)).toBe(0);
    cleanup();
    const second = mount({ entry: '/saved' });
    await settle();
    expect(liveMoves(second.add, second.remove)).toBe(0);
    expect(history).toBeDefined();
  });

  it('ESB-AC2 스레드 열림: 임계 통과 → 스레드 「뒤로」 버튼과 같은 처리(히스토리 호출 순서 동일)', async () => {
    const byButton = mount({ entry: THREAD_DOC2 });
    await settle();
    expect(threadPanel()).not.toBeNull();
    byButton.push.mockClear();
    byButton.replace.mockClear();
    await act(async () => document.querySelector<HTMLElement>('.thread-close')!.click());
    await settle();
    const expected = historyLog(byButton.push, byButton.replace);
    expect(threadPanel()).toBeNull();
    expect(expected.length).toBeGreaterThan(0);
    cleanup();

    const bySwipe = mount({ entry: THREAD_DOC2 });
    await settle();
    expect(threadPanel()).not.toBeNull();
    bySwipe.push.mockClear();
    bySwipe.replace.mockClear();
    const { moves, end } = swipe(threadPanel()!.querySelector('.thread-root') ?? threadPanel()!, FAR);
    expect(moves.slice(1).every((m) => m.defaultPrevented)).toBe(true);
    expect(end.defaultPrevented).toBe(true);
    expect(threadPanel()).not.toBeNull();
    await finish();
    await settle();
    expect(threadPanel()).toBeNull();
    expect(pane()).not.toBeNull();
    expect(historyLog(bySwipe.push, bySwipe.replace)).toEqual(expected);
  });

  it('ESB-AC2 대화 화면: 임계 통과 → 대화 ‹ 버튼과 같은 목록 이동(히스토리 호출 순서 동일)', async () => {
    const byButton = mount();
    await settle();
    byButton.push.mockClear();
    byButton.replace.mockClear();
    await act(async () => document.querySelector<HTMLElement>('main.conversation-pane .conversation-back')!.click());
    await settle();
    const expected = historyLog(byButton.push, byButton.replace);
    expect(listShown()).toBe(true);
    expect(expected).toEqual(['replace /']);
    cleanup();

    const bySwipe = mount();
    await settle();
    bySwipe.push.mockClear();
    bySwipe.replace.mockClear();
    swipe(document.querySelector('.message-list')!, FAR);
    await finish();
    await settle();
    expect(listShown()).toBe(true);
    expect(historyLog(bySwipe.push, bySwipe.replace)).toEqual(expected);
  });

  it('ESB-AC2 끌기 중 화면이 손가락을 따라 translateX, 놓으면 끝까지 밀려남', async () => {
    mount();
    await settle();
    const list = document.querySelector('.message-list')!;
    const start = touchEvent('touchstart', [10, 300, 0]);
    act(() => void list.dispatchEvent(start));
    act(() => void list.dispatchEvent(touchEvent('touchmove', [20, 300, 16])));
    act(() => void list.dispatchEvent(touchEvent('touchmove', [110, 300, 100])));
    expect(pane()!.style.transform).toBe('translateX(100px)');
    act(() => void list.dispatchEvent(touchEvent('touchend', [200, 300, 300])));
    expect(pane()!.style.transform).toBe(`translateX(${WIDTH}px)`);
    await finish();
    expect(listShown()).toBe(true);
  });

  it('ESB-AC2 짧아도 빠르면(속도 > 0.5px/ms, dx > 40) 통과', async () => {
    mount();
    await settle();
    swipe(document.querySelector('.message-list')!, [[10, 300, 0], [20, 300, 10], [60, 300, 40]]);
    await finish();
    await settle();
    expect(listShown()).toBe(true);
  });

  it('ESB-AC3 임계 미달(느리고 짧음) → 처리기 0, 원위치', async () => {
    const { push, replace } = mount({ entry: THREAD_DOC2 });
    await settle();
    push.mockClear();
    replace.mockClear();
    swipe(threadPanel()!, [[10, 300, 0], [20, 300, 100], [60, 300, 600], [70, 300, 900]]);
    await finish();
    await settle();
    expect(threadPanel()).not.toBeNull();
    expect(threadPanel()!.style.transform).toBe('');
    expect(historyLog(push, replace)).toEqual([]);
  });

  it('ESB-AC3 세로 드래그 → 처리기 0, touchstart·touchmove preventDefault 0', async () => {
    mount({ entry: THREAD_DOC2 });
    await settle();
    const { start, moves, end } = swipe(threadPanel()!, [[10, 300, 0], [14, 340, 16], [200, 500, 200]]);
    expect(start.defaultPrevented).toBe(false);
    expect(moves.some((m) => m.defaultPrevented)).toBe(false);
    expect(end.defaultPrevented).toBe(false);
    await finish();
    expect(threadPanel()).not.toBeNull();
  });

  it('ESB-AC3 대화 화면(가드 켜짐) 세로 드래그 → touchmove preventDefault 0, 처리기 0', async () => {
    mount();
    await settle();
    const { moves } = swipe(document.querySelector('.message-list')!, [[10, 300, 0], [12, 340, 16], [100, 500, 200]]);
    expect(moves.some((m) => m.defaultPrevented)).toBe(false);
    await finish();
    expect(listShown()).toBe(false);
  });

  it('ESB-AC3 가장자리 밖(x=30) 시작 → 처리기 0', async () => {
    mount({ entry: THREAD_DOC2 });
    await settle();
    const { moves } = swipe(threadPanel()!, [[30, 300, 0], [45, 300, 16], [250, 300, 100], [300, 300, 150]]);
    expect(moves.some((m) => m.defaultPrevented)).toBe(false);
    await finish();
    expect(threadPanel()).not.toBeNull();
  });

  it('ESB-AC4 버튼(‹) 위 시작·이동 없이 끝난 탭 → 막지 않음, click 살아 있음', async () => {
    mount();
    await settle();
    const back = document.querySelector<HTMLElement>('main.conversation-pane .conversation-back')!;
    const { start, end } = swipe(back, [[10, 30, 0]]);
    expect(start.defaultPrevented).toBe(false);
    expect(end.defaultPrevented).toBe(false);
    await act(async () => back.click());
    await settle();
    expect(listShown()).toBe(true);
  });

  it('ESB-AC4 버튼 위 시작해도 수평 드래그면 제스처', async () => {
    mount();
    await settle();
    swipe(document.querySelector('main.conversation-pane .conversation-back')!, FAR);
    await finish();
    await settle();
    expect(listShown()).toBe(true);
  });

  it('ESB-AC5 reduced-motion: transform 0, 임계 통과 즉시 처리기 1회', async () => {
    reduced = true;
    const { push, replace } = mount();
    await settle();
    push.mockClear();
    replace.mockClear();
    const list = document.querySelector('.message-list')!;
    const surface = pane()!;
    const seen: string[] = [];
    act(() => void list.dispatchEvent(touchEvent('touchstart', FAR[0]!)));
    FAR.slice(1).forEach((p) => {
      act(() => void list.dispatchEvent(touchEvent('touchmove', p)));
      seen.push(surface.style.transform);
    });
    act(() => void list.dispatchEvent(touchEvent('touchend', FAR[FAR.length - 1]!)));
    expect(seen.every((s) => s === '')).toBe(true);
    expect(surface.style.transform).toBe('');
    expect(listShown()).toBe(true);
    await settle();
    expect(historyLog(push, replace)).toEqual(['replace /']);
  });
});

describe('withColdEntryPolicy 시스템 뒤로 판정(edge-swipe-back)', () => {
  const cold = (startLength?: number) => {
    const base: MemoryHistory = createMemoryHistory(BODY_DOC2);
    const a = fakeTarget();
    const history = withColdEntryPolicy(base, { cold: true, activation: trustedActivation(a.target), ...(startLength === undefined ? {} : { startLength }) });
    return { base, a, history };
  };

  it('ESB-AC1 시작 1칸·push 0 → false, 활성화 전 push·navigate(replace) → false, 활성화 뒤 navigate → true + 구독자 1회', () => {
    const { a, history } = cold(1);
    const onChange = vi.fn();
    history.subscribeSystemBack?.(onChange);
    expect(history.canSystemBack?.()).toBe(false);
    history.push('/a');
    history.navigate?.('/b');
    expect(history.canSystemBack?.()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    a.fire('click');
    history.navigate?.('/c');
    expect(history.canSystemBack?.()).toBe(true);
    history.push('/d');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('ESB-AC1 시작 길이 모름 → true(제스처 off 쪽), 2칸 → true', () => {
    expect(cold().history.canSystemBack?.()).toBe(true);
    expect(cold(2).history.canSystemBack?.()).toBe(true);
  });
});

type Finger = readonly [x: number, y: number];

/** 손가락 목록을 직접 지정한 터치 이벤트(두 번째 손가락·늦은 touchend 재현용). */
function fingers(type: string, list: readonly Finger[], t: number, changed: readonly Finger[] = list): Event {
  const event = new Event(type, { cancelable: true, bubbles: true });
  Object.defineProperty(event, 'touches', { value: list.map(([x, y]) => ({ clientX: x, clientY: y })) });
  Object.defineProperty(event, 'changedTouches', { value: changed.map(([x, y]) => ({ clientX: x, clientY: y })) });
  Object.defineProperty(event, 'timeStamp', { value: t });
  return event;
}
const fire = (target: Element, event: Event) => {
  act(() => void target.dispatchEvent(event));
  return event;
};
/** 가장자리에서 수평 드래그를 시작해 x=110까지 끈다(아직 놓지 않음). */
function dragTo110(target: Element) {
  fire(target, fingers('touchstart', [[10, 300]], 0));
  fire(target, fingers('touchmove', [[20, 300]], 16));
  fire(target, fingers('touchmove', [[110, 300]], 100));
}

describe('리뷰 반영(edge-swipe-back-fix1)', () => {
  it('ESB-AC6 드래그 중 두 번째 손가락 touchstart → 끌던 화면 즉시 원위치, 놓아도 처리기 0', async () => {
    const { push, replace } = mount();
    await settle();
    push.mockClear();
    replace.mockClear();
    const list = document.querySelector('.message-list')!;
    dragTo110(list);
    expect(pane()!.style.transform).toBe('translateX(100px)');
    fire(list, fingers('touchstart', [[110, 300], [200, 400]], 120, [[200, 400]]));
    expect(pane()!.style.transform).toBe('');
    expect(pane()!.dataset.edgeSwipe).toBeUndefined();
    fire(list, fingers('touchend', [], 200, [[110, 300]]));
    await finish();
    await settle();
    expect(pane()!.style.transform).toBe('');
    expect(listShown()).toBe(false);
    expect(historyLog(push, replace)).toEqual([]);
  });

  it('ESB-AC6 드래그 중 가장자리 밖 새 touchstart → 끌던 화면 즉시 원위치', async () => {
    mount();
    await settle();
    const list = document.querySelector('.message-list')!;
    dragTo110(list);
    fire(list, fingers('touchstart', [[200, 300]], 120));
    expect(pane()!.style.transform).toBe('');
    expect(pane()!.dataset.edgeSwipe).toBeUndefined();
  });

  it('ESB-AC6 드래그 중 touchcancel → 처리기 0, 원위치', async () => {
    const { push, replace } = mount();
    await settle();
    push.mockClear();
    replace.mockClear();
    const list = document.querySelector('.message-list')!;
    dragTo110(list);
    fire(list, fingers('touchcancel', [], 120, [[110, 300]]));
    await finish();
    await settle();
    expect(pane()!.style.transform).toBe('');
    expect(pane()!.dataset.edgeSwipe).toBeUndefined();
    expect(historyLog(push, replace)).toEqual([]);
  });

  it.each([
    ['모달 Dialog 안에서 시작', 'dialog', true],
    ['dialog-backdrop 위에서 시작', 'backdrop', true],
    ['모달이 열린 채 대화 본문에서 시작', 'dialog', false],
  ] as const)('ESB-AC7 끌리는 화면 안 %s → 제스처 없음(preventDefault 0, 처리기 0)', async (_name, kind, fromLayer) => {
    const { push, replace } = mount();
    await settle();
    push.mockClear();
    replace.mockClear();
    const layer = document.createElement('div');
    if (kind === 'dialog') {
      layer.setAttribute('role', 'dialog');
      layer.setAttribute('aria-modal', 'true');
    } else layer.className = 'dialog-backdrop';
    layer.append(document.createElement('p'));
    pane()!.append(layer);
    const from = fromLayer ? layer.firstElementChild! : document.querySelector('.message-list')!;
    const { moves } = swipe(from, FAR);
    expect(moves.some((m) => m.defaultPrevented)).toBe(false);
    expect(pane()!.style.transform).toBe('');
    await finish();
    await settle();
    expect(historyLog(push, replace)).toEqual([]);
  });

  it('ESB-AC7 터치 대기 중 배경이 inert가 되면(포털 시트 열림) 끌기로 넘어가지 않음', async () => {
    const { push, replace } = mount({ entry: THREAD_DOC2 });
    await settle();
    push.mockClear();
    replace.mockClear();
    const panel = threadPanel()!;
    fire(panel, fingers('touchstart', [[10, 300]], 0));
    panel.parentElement!.setAttribute('inert', '');
    const move = fire(panel, fingers('touchmove', [[40, 300]], 16));
    fire(panel, fingers('touchmove', [[200, 300]], 100));
    fire(panel, fingers('touchend', [], 120, [[200, 300]]));
    expect(move.defaultPrevented).toBe(false);
    expect(panel.style.transform).toBe('');
    await finish();
    await settle();
    expect(historyLog(push, replace)).toEqual([]);
  });

  it('ESB-AC7 끄는 중 모달이 열리면 제스처 중단·원위치, 놓아도 처리기 0', async () => {
    const { push, replace } = mount();
    await settle();
    push.mockClear();
    replace.mockClear();
    const list = document.querySelector('.message-list')!;
    dragTo110(list);
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    pane()!.append(dialog);
    const move = fire(list, fingers('touchmove', [[200, 300]], 150));
    expect(move.defaultPrevented).toBe(false);
    expect(pane()!.style.transform).toBe('');
    fire(list, fingers('touchend', [], 200, [[200, 300]]));
    await finish();
    await settle();
    expect(historyLog(push, replace)).toEqual([]);
  });

  it('ESB-AC8 빠른 플릭 뒤 touchend가 마지막 이동과 같은 x로 +8ms 늦게 와도 통과', async () => {
    mount();
    await settle();
    const list = document.querySelector('.message-list')!;
    fire(list, fingers('touchstart', [[10, 300]], 0));
    fire(list, fingers('touchmove', [[20, 300]], 10));
    fire(list, fingers('touchmove', [[60, 300]], 40));
    fire(list, fingers('touchend', [], 48, [[60, 300]]));
    await finish();
    await settle();
    expect(listShown()).toBe(true);
  });

  it('ESB-AC8 빠르게 끈 뒤 100ms 넘게 멈췄다 놓으면 속도 0 → 원위치', async () => {
    mount();
    await settle();
    const list = document.querySelector('.message-list')!;
    fire(list, fingers('touchstart', [[10, 300]], 0));
    fire(list, fingers('touchmove', [[20, 300]], 10));
    fire(list, fingers('touchmove', [[60, 300]], 40));
    fire(list, fingers('touchend', [], 160, [[60, 300]]));
    await finish();
    await settle();
    expect(listShown()).toBe(false);
    expect(pane()!.style.transform).toBe('');
  });

  it('ESB-AC9 뒤로 확정 settle 중 새 스와이프는 무시 → 처리기 1회', async () => {
    const { push, replace } = mount();
    await settle();
    push.mockClear();
    replace.mockClear();
    const list = document.querySelector('.message-list')!;
    swipe(list, FAR);
    expect(pane()!.style.transform).toBe(`translateX(${WIDTH}px)`);
    const again = swipe(list, FAR);
    expect(again.moves.some((m) => m.defaultPrevented)).toBe(false);
    await finish();
    await settle();
    expect(listShown()).toBe(true);
    expect(historyLog(push, replace)).toEqual(['replace /']);
  });

  it('ESB-AC9 되돌아오기 settle 중 새 드래그 → 이전 타이머가 끌던 화면을 원위치로 튕기지 않음', async () => {
    mount();
    await settle();
    const list = document.querySelector('.message-list')!;
    swipe(list, [[10, 300, 0], [20, 300, 100], [60, 300, 600], [70, 300, 900]]);
    dragTo110(list);
    expect(pane()!.style.transform).toBe('translateX(100px)');
    await finish();
    expect(pane()!.style.transform).toBe('translateX(100px)');
    expect(pane()!.dataset.edgeSwipe).toBe('drag');
  });

  it('ESB-AC9 뒤로 settle 중 대상 화면이 바뀌면(버튼으로 스레드 닫힘) 지연 처리기 0', async () => {
    const byButton = mount({ entry: THREAD_DOC2 });
    await settle();
    byButton.push.mockClear();
    byButton.replace.mockClear();
    await act(async () => document.querySelector<HTMLElement>('.thread-close')!.click());
    await settle();
    const expected = historyLog(byButton.push, byButton.replace);
    cleanup();

    const { push, replace } = mount({ entry: THREAD_DOC2 });
    await settle();
    push.mockClear();
    replace.mockClear();
    swipe(threadPanel()!, FAR);
    await act(async () => document.querySelector<HTMLElement>('.thread-close')!.click());
    await finish();
    await settle();
    expect(threadPanel()).toBeNull();
    expect(historyLog(push, replace)).toEqual(expected);
  });

  it('ESB-AC9 뒤로 settle 중 언마운트 → 타이머 해제, 처리기 0', async () => {
    const { push, replace } = mount();
    await settle();
    push.mockClear();
    replace.mockClear();
    swipe(document.querySelector('.message-list')!, FAR);
    cleanup();
    await act(async () => void vi.advanceTimersByTime(EDGE_BACK_SETTLE_MS * 2));
    expect(historyLog(push, replace)).toEqual([]);
  });
});
