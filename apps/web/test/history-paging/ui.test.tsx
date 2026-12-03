/** CMP-06 위로 스크롤 → 이전 페이지: 트리거·위쪽 상태 행·위치 보존(UI_STATES §2-4). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App.js';
import type { OlderHistory, Snapshot } from '../../src/data';
import { contentShift, LOAD_OLDER_AUTO_GAP_MS, LOAD_OLDER_THRESHOLD_PX, usePinBottom, useScrollAnchor } from '../../src/features/conversation/index.js';
import { T0, memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

/**
 * jsdom은 레이아웃이 없다 — 메시지 항목 100px(+늦게 커진 만큼 `grown`), 위쪽 상태 행 40px, 보이는 높이 300px. scrollTop은 [0, max].
 * getBoundingClientRect: 목록 상자 top=0, 직계 자식 top = 앞 형제 높이 합 - 목록 scrollTop.
 */
const ITEM = 100;
const STATUS = 40;
const VIEW = 300;
const tops = new WeakMap<Element, number>();
const grown = new WeakMap<Element, number>();
/** 목록 scrollTop 대입 횟수(이중 보정 검사). */
let sets = 0;
/** true면 목록 scrollTop 대입이 값을 바꿀 때 브라우저처럼 `scroll` 이벤트를 낸다(QA4 D-3 — 앵커 보정도 scroll을 일으킨다). */
let emitScroll = false;
const descriptors = ['scrollHeight', 'clientHeight', 'scrollTop', 'getBoundingClientRect'].map((k) => [k, Object.getOwnPropertyDescriptor(Element.prototype, k)] as const);
const isList = (el: Element) => el.classList.contains('message-list');
const own = (el: Element) => (el.matches('li[data-message-id]') ? ITEM + (grown.get(el) ?? 0) : el.classList.contains('message-history-status') ? STATUS : 0);
const height = (el: Element) => (isList(el) ? Array.from(el.children).reduce((s, c) => s + own(c), 0) : 0);
const rect = (top: number, h: number) => ({ top, bottom: top + h, left: 0, right: 0, width: 0, height: h, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
function layoutRect(this: Element): DOMRect {
  if (isList(this)) return rect(0, VIEW);
  const parent = this.parentElement;
  if (parent === null || !isList(parent)) return rect(0, 0);
  const before = Array.from(parent.children).slice(0, Array.from(parent.children).indexOf(this));
  return rect(before.reduce((s, c) => s + own(c), 0) - (tops.get(parent) ?? 0), own(this));
}

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get(this: Element) { return height(this); } });
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get() { return VIEW; } });
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) { return tops.get(this) ?? 0; },
    set(this: Element, v: number) {
      if (isList(this)) sets += 1;
      const prev = tops.get(this) ?? 0;
      tops.set(this, Math.max(0, Math.min(v, height(this) - VIEW)));
      if (emitScroll && isList(this) && tops.get(this) !== prev) this.dispatchEvent(new Event('scroll'));
    },
  });
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', { configurable: true, value: layoutRect });
});
afterEach(() => {
  cleanup();
  sets = 0;
  emitScroll = false;
  vi.unstubAllGlobals();
  for (const [k, d] of descriptors) {
    if (d === undefined) delete (Element.prototype as unknown as Record<string, unknown>)[k];
    else Object.defineProperty(Element.prototype, k, d);
  }
});

const many = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, conversationId: 'c1', author: '홍길동', createdAt: T0, body: `메시지 ${i}`, replyCount: 0 }));

async function openGeneral(older: OlderHistory | null, extra: { loadedHistory?: string; messages?: typeof many } = {}) {
  installViewport(1280);
  const base = memory({ messages: many, ...(older === null ? {} : { olderHistory: older }), ...extra });
  const loadOlder = vi.fn();
  const ds = Object.assign(base, { loadOlder });
  const user = userEvent.setup();
  render(<App dataSource={ds} />);
  await user.click(screen.getByRole('button', { name: 'general' }));
  const list = document.querySelector<HTMLElement>('.message-list');
  if (list === null) throw new Error('목록 없음');
  return { ds, list, loadOlder, user };
}

const scrollTo = (list: HTMLElement, top: number) => {
  list.scrollTop = top;
  fireEvent.scroll(list);
};

/** olderHistory·messages를 테스트가 바꿀 수 있는 메모리 DataSource(변경은 act 안에서 `set`). */
async function controlled(older: OlderHistory, messages = many) {
  installViewport(1280);
  const base = memory({ messages, olderHistory: older });
  const baseGet = base.getSnapshot.bind(base);
  const baseSub = base.subscribe.bind(base);
  let patch: Partial<Snapshot> = {};
  let cache: { readonly from: Snapshot; readonly snap: Snapshot } | null = null;
  const listeners = new Set<() => void>();
  const getSnapshot = () => {
    const from = baseGet();
    if (cache === null || cache.from !== from) cache = { from, snap: Object.freeze({ ...from, ...patch }) };
    return cache.snap;
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    const off = baseSub(l);
    return () => {
      listeners.delete(l);
      off();
    };
  };
  const set = (p: Partial<Snapshot>) => {
    patch = { ...patch, ...p };
    cache = null;
    listeners.forEach((l) => l());
  };
  const loadOlder = vi.fn();
  const ds = Object.assign(base, { getSnapshot, subscribe, loadOlder });
  const user = userEvent.setup();
  render(<App dataSource={ds} />);
  await user.click(screen.getByRole('button', { name: 'general' }));
  const list = document.querySelector<HTMLElement>('.message-list');
  if (list === null) throw new Error('목록 없음');
  return { list, loadOlder, set, user };
}
const older = (state: OlderHistory['state']): OlderHistory => ({ conversationId: 'c1', state, ...(state === 'error' ? { failure: { status: 'network' as const } } : {}) });

describe('트리거(위로 스크롤)', () => {
  it('임계 이하로 올리면 loadOlder(현재 대화) 1회, 임계 위는 0회', async () => {
    const { list, loadOlder } = await openGeneral({ conversationId: 'c1', state: 'idle' });
    scrollTo(list, LOAD_OLDER_THRESHOLD_PX + 1);
    expect(loadOlder).not.toHaveBeenCalled();
    scrollTo(list, LOAD_OLDER_THRESHOLD_PX);
    expect(loadOlder).toHaveBeenCalledTimes(1);
    expect(loadOlder).toHaveBeenCalledWith('c1');
  });

  it.each(['loading', 'error', 'done'] as const)('%s 상태면 위로 올려도 요청하지 않는다', async (state) => {
    const { list, loadOlder } = await openGeneral({ conversationId: 'c1', state, ...(state === 'error' ? { failure: { status: 'network' as const } } : {}) });
    scrollTo(list, 0);
    expect(loadOlder).not.toHaveBeenCalled();
  });

  it.each(['idle', 'done', 'error', 'loading'] as const)('짧은 목록 %s는 idle에서만 자동 요청 1건', async (state) => {
    const { loadOlder } = await openGeneral({ conversationId: 'c1', state }, { messages: many.slice(0, 2) });
    expect(loadOlder).toHaveBeenCalledTimes(state === 'idle' ? 1 : 0);
  });

  it('첫 이력 조회 전(historyReady=false)이면 요청하지 않는다', async () => {
    const { list, loadOlder } = await openGeneral({ conversationId: 'c1', state: 'idle' }, { loadedHistory: 'zz' });
    scrollTo(list, 0);
    expect(loadOlder).not.toHaveBeenCalled();
  });
});

describe('재평가(맨 위 근처·짧은 목록)·강조 중 보류', () => {
  it('이미 가진 구간 재조회(맨 위에 붙는 것 없음) 뒤 맨 위 근처면 다음 요청 자동 1건', async () => {
    const { list, loadOlder, set } = await controlled(older('idle'));
    scrollTo(list, 0);
    expect(loadOlder).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    try {
      act(() => set({ olderHistory: older('loading') }));
      act(() => set({ olderHistory: older('idle') }));
      expect(list.scrollTop).toBeLessThanOrEqual(LOAD_OLDER_THRESHOLD_PX);
      // 자동 연속 조회는 직전 응답 뒤 LOAD_OLDER_AUTO_GAP_MS 뒤에(Codex r3 P2).
      expect(loadOlder).toHaveBeenCalledTimes(1);
      act(() => vi.advanceTimersByTime(LOAD_OLDER_AUTO_GAP_MS));
      expect(loadOlder).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('대조: 정상 prepend 뒤(앵커 보정으로 scrollTop이 커짐) 자동 요청 0건', async () => {
    const { list, loadOlder, set } = await controlled(older('idle'));
    scrollTo(list, 0);
    act(() => set({ olderHistory: older('loading') }));
    const prepended = Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, conversationId: 'c1', author: '홍길동', createdAt: T0, body: `이전 ${i}`, replyCount: 0 }));
    act(() => set({ olderHistory: older('idle'), messages: [...prepended, ...many] }));
    expect(list.scrollTop).toBe(500);
    expect(loadOlder).toHaveBeenCalledTimes(1);
  });

  it('강조(data-highlighted) 중 맨 위 scroll → 0회, 강조 해제 → 재평가 1회', async () => {
    const { list, loadOlder } = await controlled(older('idle'));
    const target = list.querySelector('li[data-message-id="p5"]') as HTMLElement;
    await act(async () => target.setAttribute('data-highlighted', 'true'));
    scrollTo(list, 0);
    expect(loadOlder).not.toHaveBeenCalled();
    await act(async () => target.removeAttribute('data-highlighted'));
    expect(loadOlder).toHaveBeenCalledTimes(1);
  });
});

describe('자동 연속 조회 간격(LOAD_OLDER_AUTO_GAP_MS, Codex r3 P2)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  /** 맨 위에서 1건 요청 → 응답(이미 가진 구간, 붙는 것 없음)까지 만든 뒤 fake timers로 바꾼다. */
  async function overlapping() {
    const c = await controlled(older('idle'));
    c.loadOlder.mockImplementation(() => c.set({ olderHistory: older('loading') }));
    scrollTo(c.list, 0);
    expect(c.loadOlder).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    const respond = () => act(() => c.set({ olderHistory: older('idle') }));
    return { ...c, respond };
  }

  it('겹치는 페이지가 연속으로 와도 자동 요청 간격 ≥ 300ms', async () => {
    const { loadOlder, respond, set } = await overlapping();
    const at: number[] = [Date.now()];
    loadOlder.mockImplementation(() => {
      at.push(Date.now());
      set({ olderHistory: older('loading') });
    });
    for (let i = 0; i < 3; i += 1) {
      respond();
      expect(loadOlder).toHaveBeenCalledTimes(1 + i);
      act(() => vi.advanceTimersByTime(LOAD_OLDER_AUTO_GAP_MS - 1));
      expect(loadOlder).toHaveBeenCalledTimes(1 + i);
      act(() => vi.advanceTimersByTime(1));
      expect(loadOlder).toHaveBeenCalledTimes(2 + i);
    }
    expect(at).toHaveLength(4);
    for (let i = 1; i < at.length; i += 1) expect((at[i] as number) - (at[i - 1] as number)).toBeGreaterThanOrEqual(LOAD_OLDER_AUTO_GAP_MS);
  });

  it('대조: 예약 중 조건 유지 → 300ms 뒤 1건', async () => {
    const { loadOlder, respond } = await overlapping();
    respond();
    act(() => vi.advanceTimersByTime(LOAD_OLDER_AUTO_GAP_MS));
    expect(loadOlder).toHaveBeenCalledTimes(2);
  });

  it('예약 중 대화 전환 → 요청 0', async () => {
    const { loadOlder, respond } = await overlapping();
    respond();
    fireEvent.click(screen.getByRole('button', { name: '홍길동' }));
    act(() => vi.advanceTimersByTime(LOAD_OLDER_AUTO_GAP_MS * 2));
    // 전환한 대화(c2)의 자체 첫 평가는 별개 — 예약됐던 c1 요청만 센다.
    expect(loadOlder.mock.calls.filter(([id]) => id === 'c1')).toHaveLength(1);
  });

  it('예약 중 강조 시작 → 요청 0', async () => {
    const { list, loadOlder, respond } = await overlapping();
    respond();
    act(() => (list.querySelector('li[data-message-id="p1"]') as HTMLElement).setAttribute('data-highlighted', 'true'));
    act(() => vi.advanceTimersByTime(LOAD_OLDER_AUTO_GAP_MS * 2));
    expect(loadOlder).toHaveBeenCalledTimes(1);
  });

  it('예약 중 사용자가 맨 위 근처를 벗어나면(렌더 없음) 실행 시 재검사 → 요청 0', async () => {
    const { list, loadOlder, respond } = await overlapping();
    respond();
    list.scrollTop = LOAD_OLDER_THRESHOLD_PX + 300;
    act(() => vi.advanceTimersByTime(LOAD_OLDER_AUTO_GAP_MS * 2));
    expect(loadOlder).toHaveBeenCalledTimes(1);
  });
});

describe('QA4 D-3: 앵커 보정이 낸 scroll 이벤트도 간격을 지킨다(단일 진입점 requestOlder)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  /** scrollTop 대입이 scroll을 내는 하네스에서 맨 위 1건 요청(로딩 행 삽입 → 보정)까지 만든 뒤 fake timers로 바꾼다. */
  async function emitting() {
    emitScroll = true;
    const c = await controlled(older('idle'));
    c.loadOlder.mockImplementation(() => c.set({ olderHistory: older('loading') }));
    let scrolls = 0;
    c.list.addEventListener('scroll', () => {
      scrolls += 1;
    });
    act(() => {
      c.list.scrollTop = 0;
    });
    expect(c.loadOlder).toHaveBeenCalledTimes(1);
    // 로딩 행(40px)이 맨 위에 붙어 앵커 보정이 scrollTop을 옮겼다(그 scroll은 loading이라 무시).
    expect(c.list.scrollTop).toBe(STATUS);
    vi.useFakeTimers();
    const respond = () => {
      const before = scrolls;
      act(() => c.set({ olderHistory: older('idle') }));
      return scrolls - before;
    };
    return { ...c, respond };
  }

  it('겹치는 응답 뒤 로딩 행 제거 → 보정 scroll: 300ms 전 0건, 300ms 뒤 1건(중복 예약 없음)', async () => {
    const { list, loadOlder, respond } = await emitting();
    // 보정이 실제로 scroll 이벤트를 냈다(하네스가 경로를 탄다).
    expect(respond()).toBeGreaterThan(0);
    expect(loadOlder).toHaveBeenCalledTimes(1);
    expect(list.scrollTop).toBe(0);
    // 예약 중 사용자가 맨 위 근처에서 더 움직여도 예약은 하나.
    act(() => {
      list.scrollTop = 100;
    });
    act(() => {
      list.scrollTop = 50;
    });
    act(() => vi.advanceTimersByTime(LOAD_OLDER_AUTO_GAP_MS - 1));
    expect(loadOlder).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(1));
    expect(loadOlder).toHaveBeenCalledTimes(2);
  });

  it('대조: 응답 300ms 뒤 사용자 스크롤로 맨 위 → 즉시 1건', async () => {
    const { list, loadOlder, respond } = await emitting();
    respond();
    // 예약 실행 전에 맨 위 근처를 벗어나 예약은 재검사로 버려진다.
    act(() => {
      list.scrollTop = 500;
    });
    act(() => vi.advanceTimersByTime(LOAD_OLDER_AUTO_GAP_MS + 100));
    expect(loadOlder).toHaveBeenCalledTimes(1);
    act(() => {
      list.scrollTop = 0;
    });
    expect(loadOlder).toHaveBeenCalledTimes(2);
  });
});

describe('QA5: 다른 대화로 전환한 첫 렌더의 idle은 응답이 아니다(간격은 같은 대화 응답만)', () => {
  const dev = Array.from({ length: 10 }, (_, i) => ({ id: `v${i}`, conversationId: 'c2', author: '홍길동', createdAt: T0, body: `개발 ${i}`, replyCount: 0 }));
  afterEach(() => {
    vi.useRealTimers();
  });
  it('A 이전 페이지 loading 중 B로 전환 → B 첫 이력 뒤 맨 위 스크롤은 지연 없이 즉시 1건(시계 정지 0ms)', async () => {
    const { loadOlder, set } = await controlled(older('loading'), [...many, ...dev]);
    // 시계를 멈춘다: 전환~스크롤 사이 실시간 지연이 있어도 300ms 간격 판정이 흔들리지 않는다(Date.now 고정).
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: /^dev/ }));
    const list = document.querySelector<HTMLElement>('.message-list') as HTMLElement;
    act(() => set({ olderHistory: { conversationId: 'c2', state: 'idle' } }));
    scrollTo(list, 0);
    expect(loadOlder).toHaveBeenCalledTimes(1);
    expect(loadOlder).toHaveBeenCalledWith('c2');
  });
});

describe('위쪽 상태 행', () => {
  it('다시 시도: 로딩 행이 직전 오류 행 높이를 min-height로 유지, idle 뒤 로딩은 유지 안 함', async () => {
    const { list, loadOlder, set, user } = await controlled(older('error'));
    loadOlder.mockImplementation(() => set({ olderHistory: older('loading') }));
    const h = (list.querySelector('.message-history-status') as HTMLElement).getBoundingClientRect().height;
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    const row = list.querySelector<HTMLElement>('.message-history-status');
    expect(row?.textContent).toBe('이전 메시지를 불러오는 중…');
    expect(row?.style.minHeight).toBe(`${h}px`);
    act(() => set({ olderHistory: older('idle') }));
    act(() => set({ olderHistory: older('loading') }));
    expect(list.querySelector<HTMLElement>('.message-history-status')?.style.minHeight).toBe('');
  });

  it('빈 대화 첫 페이지 실패: 빈 상태 문구 대신 오류 행 + 다시 시도, 포커스는 목록(BODY 아님)', async () => {
    const { loadOlder, set, user } = await controlled(older('error'), []);
    loadOlder.mockImplementation(() => set({ olderHistory: older('loading') }));
    expect(screen.getByRole('alert').textContent).toContain('이전 메시지를 불러오지 못했습니다.');
    expect(screen.queryByText('첫 메시지를 남겨 보세요')).toBeNull();
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(loadOlder).toHaveBeenCalledWith('c1');
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.queryByText('첫 메시지를 남겨 보세요')).toBeNull();
  });

  it('빈 대화 다시 시도 → loading → done(원문 0): 포커스는 빈 상태 안내(BODY 아님, Codex r3 P3)', async () => {
    const { loadOlder, set, user } = await controlled(older('error'), []);
    loadOlder.mockImplementation(() => set({ olderHistory: older('loading') }));
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(screen.getByRole('status').textContent).toBe('이전 메시지를 불러오는 중…');
    act(() => set({ olderHistory: older('done') }));
    const empty = screen.getByText('첫 메시지를 남겨 보세요');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(empty);
    expect(empty.tabIndex).toBe(-1);
  });

  it('다시 시도 뒤 포커스는 맨 위에 보이는 메시지(BODY 아님)', async () => {
    const { list, loadOlder, set, user } = await controlled(older('error'));
    loadOlder.mockImplementation(() => set({ olderHistory: older('loading') }));
    const topVisible = Array.from(list.querySelectorAll<HTMLElement>('li[data-message-id]')).find((li) => li.getBoundingClientRect().bottom > 0);
    expect(topVisible?.dataset.messageId).toMatch(/^p[1-9]$/);
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(topVisible);
    expect(list.contains(document.activeElement)).toBe(true);
  });

  it('loading: 첫 자식 li에 role=status 「이전 메시지를 불러오는 중…」', async () => {
    const { list } = await openGeneral({ conversationId: 'c1', state: 'loading' });
    const first = list.firstElementChild;
    expect(first?.classList.contains('message-history-status')).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('이전 메시지를 불러오는 중…');
  });

  it('error: ErrorState 문구 + 「다시 시도」 → loadOlder 재호출', async () => {
    const { loadOlder, user } = await openGeneral({ conversationId: 'c1', state: 'error', failure: { status: 'network' } });
    expect(screen.getByRole('alert').textContent).toContain('이전 메시지를 불러오지 못했습니다. 서버에 연결하지 못했습니다.');
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(loadOlder).toHaveBeenCalledWith('c1');
  });

  it('시간 초과는 실패 접두 없이 미확인 문장만', async () => {
    await openGeneral({ conversationId: 'c1', state: 'error', failure: { status: 'network', timedOut: true } });
    expect(screen.getByRole('alert').textContent).toContain('처리 결과를 확인하지 못했습니다.');
    expect(screen.getByRole('alert').textContent).not.toContain('이전 메시지를 불러오지 못했습니다.');
  });

  it('error + 끊김: 다시 시도는 요청 대신 「연결되면 다시 시도할 수 있습니다」', async () => {
    const { ds, loadOlder, user } = await openGeneral({ conversationId: 'c1', state: 'error', failure: { status: 500 } });
    act(() => ds.setConnection('offline'));
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(loadOlder).not.toHaveBeenCalled();
    expect(screen.getByText('연결되면 다시 시도할 수 있습니다').getAttribute('role')).toBe('status');
  });

  it('idle·done은 행을 그리지 않는다', async () => {
    const { list } = await openGeneral({ conversationId: 'c1', state: 'done' });
    expect(list.querySelector('.message-history-status')).toBeNull();
  });

  it('메시지 roving(Home/↑)은 상태 행을 건너뛴다', async () => {
    const { list } = await openGeneral({ conversationId: 'c1', state: 'error', failure: { status: 'network' } });
    const item = (id: string) => list.querySelector<HTMLElement>(`li[data-message-id="${id}"]`);
    act(() => item('p5')?.focus());
    fireEvent.keyDown(item('p5') as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(item('p0'));
    fireEvent.keyDown(item('p0') as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item('p0'));
  });
});

function Harness({ conv, ids, top, highlighted }: { conv: string; ids: readonly string[]; top: '' | 'loading'; highlighted?: string }) {
  const ref = useRef<HTMLUListElement>(null);
  const onPinScroll = usePinBottom(ref, conv);
  const recordAnchor = useScrollAnchor(ref, conv);
  const onScroll = () => {
    onPinScroll();
    recordAnchor();
  };
  return (
    <ul ref={ref} className="message-list" onScroll={onScroll}>
      {top !== '' && <li className="message-history-status">…</li>}
      {ids.map((id) => <li key={id} data-message-id={id} {...(id === highlighted ? { 'data-highlighted': 'true' } : {})} />)}
    </ul>
  );
}
const ids = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `m${from + i}`);
const mount = (props: Parameters<typeof Harness>[0]) => {
  const view = render(<Harness {...props} />);
  return { ...view, list: view.container.querySelector('ul') as HTMLElement };
};
const item = (list: HTMLElement, id: string) => list.querySelector(`li[data-message-id="${id}"]`) as Element;

describe('위치 보존(useScrollAnchor) — 앵커 = 위쪽에 보이는 첫 메시지', () => {
  it('contentShift = nowContentTop - prevContentTop(0이면 손대지 않음)', () => {
    expect(contentShift(-50, 550)).toBe(600);
    expect(contentShift(-50, -50)).toBe(0);
  });

  it.each([0, 320])('scroll 이벤트 전 사용자 이동 + 내용 %ipx 변경: 커밋에서 이동 보존', (growth) => {
    const { rerender, list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
    scrollTo(list, 450);
    list.scrollTop = 400;
    grown.set(item(list, 'm11'), growth);
    sets = 0;
    rerender(<Harness conv="a" ids={ids(10, 20)} top="" />);
    expect(list.scrollTop).toBe(400 + growth);
    expect(sets).toBe(growth === 0 ? 0 : 1);
  });

  it('앞에 원문이 붙으면 앵커 offset 유지(하단 고정이 덮지 않음)', () => {
    const { rerender, list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
    expect(list.scrollTop).toBe(1000 - VIEW);
    scrollTo(list, 150);
    rerender(<Harness conv="a" ids={ids(4, 20)} top="" />);
    expect(list.scrollTop).toBe(150 + 600);
    expect(item(list, 'm11').getBoundingClientRect().top).toBe(-50);
  });

  it('상태 행이 생기고 사라져도 보던 위치 유지', () => {
    const { rerender, list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
    scrollTo(list, 100);
    rerender(<Harness conv="a" ids={ids(10, 20)} top="loading" />);
    expect(list.scrollTop).toBe(100 + STATUS);
    rerender(<Harness conv="a" ids={ids(5, 20)} top="" />);
    expect(list.scrollTop).toBe(100 + STATUS + 500 - STATUS);
  });

  it('대조: 대화 전환 렌더는 보정 없이 맨 아래, 맨 아래 고정 중 뒤에 붙는 새 메시지는 하단 고정 그대로', () => {
    const { rerender, list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
    scrollTo(list, 150);
    rerender(<Harness conv="b" ids={ids(0, 16)} top="" />);
    expect(list.scrollTop).toBe(1600 - VIEW);
    rerender(<Harness conv="b" ids={ids(0, 17)} top="" />);
    expect(list.scrollTop).toBe(1700 - VIEW);
  });

  it('대조: 알림 대상 강조(data-highlighted) 중에는 보정하지 않는다', () => {
    const { rerender, list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
    scrollTo(list, 150);
    rerender(<Harness conv="a" ids={ids(4, 20)} top="" highlighted="m15" />);
    expect(list.scrollTop).toBe(150);
  });

  it('앵커 메시지가 사라지면(삭제) 보정 없이 다시 기록만', () => {
    const { rerender, list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
    scrollTo(list, 150);
    rerender(<Harness conv="a" ids={ids(10, 20).filter((id) => id !== 'm11')} top="" />);
    expect(list.scrollTop).toBe(150);
  });

  describe('커밋 없이 위쪽 내용만 커짐(늦은 이미지, ResizeObserver)', () => {
    const observers: { cb: () => void; targets: Set<Element> }[] = [];
    beforeEach(() => {
      observers.length = 0;
      vi.stubGlobal(
        'ResizeObserver',
        class {
          readonly targets = new Set<Element>();
          constructor(readonly cb: () => void) {
            observers.push(this);
          }
          observe(el: Element) { this.targets.add(el); }
          unobserve(el: Element) { this.targets.delete(el); }
          disconnect() { this.targets.clear(); }
        },
      );
    });
    /** 그 target을 관찰하는 observer만 알린다. */
    const resized = (el: Element) => act(() => {
      for (const o of [...observers]) if (o.targets.has(el)) o.cb();
    });

    it('위로 읽는 중 앵커 위 메시지가 320px 커지면 앵커 offset 유지', () => {
      const { list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
      scrollTo(list, 450);
      const before = item(list, 'm14').getBoundingClientRect().top;
      grown.set(item(list, 'm11'), 320);
      resized(item(list, 'm11'));
      expect(list.scrollTop).toBe(450 + 320);
      expect(item(list, 'm14').getBoundingClientRect().top).toBe(before);
    });

    it('대조: 하단 고정 상태면 앵커 보정 없이 pin이 맨 아래로', () => {
      const { list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
      expect(list.scrollTop).toBe(1000 - VIEW);
      // 마지막 메시지가 커지면 pin은 맨 아래(1020), 앵커(m17)를 지키는 보정이라면 700으로 되돌린다 — 둘이 갈린다.
      grown.set(item(list, 'm19'), 320);
      resized(item(list, 'm19'));
      expect(list.scrollTop).toBe(1320 - VIEW);
    });

    it('#110 placed(고정이지만 늦은 레이아웃으로 바닥과 어긋남)에서 앵커 위 높이가 줄어도 바닥에 남는다', () => {
      const { list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
      expect(list.scrollTop).toBe(1000 - VIEW);
      // 코드가 맞춘 위치 그대로 마지막 항목이 커진 뒤 scroll 이벤트 — 고정 유지(placed), 앵커 기록은 「맨 아래 아님」.
      grown.set(item(list, 'm19'), 320);
      fireEvent.scroll(list);
      grown.set(item(list, 'm12'), -50);
      resized(item(list, 'm12'));
      expect(list.scrollTop).toBe(list.scrollHeight - VIEW);
    });

    it('대조: 위로 읽는 중(고정 해제)이면 앵커 위 높이 감소만큼 보정', () => {
      const { list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
      scrollTo(list, 450);
      grown.set(item(list, 'm11'), -50);
      resized(item(list, 'm11'));
      expect(list.scrollTop).toBe(400);
    });

    it.each([0, 320])('scroll 이벤트 전 사용자 이동 + 내용 %ipx 변경: RO에서 이동 보존', (growth) => {
      const { list } = mount({ conv: 'a', ids: ids(10, 20), top: '' });
      scrollTo(list, 450);
      list.scrollTop = 400;
      grown.set(item(list, 'm11'), growth);
      sets = 0;
      resized(item(list, 'm11'));
      expect(list.scrollTop).toBe(400 + growth);
      expect(sets).toBe(growth === 0 ? 0 : 1);
      resized(item(list, 'm11'));
      expect(sets).toBe(growth === 0 ? 0 : 1);
    });
  });
});
