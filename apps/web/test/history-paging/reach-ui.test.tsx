/** 오래된 메시지까지 닿기(UI): 링크 대상 이어 받기·구분선 이어 받기·「대화의 시작」(UI_STATES §2-4·§2-10, CMP-06·09). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from '../../src/app/route.js';
import { createMemoryDataSource, HISTORY_REACH_MAX_RESTARTS, type Message, type OlderHistory, type ReachOutcome, type Snapshot } from '../../src/data';
import { firstVisibleItem } from '../../src/features/conversation/index.js';
import { AppShell } from '../../src/features/layout';
import { ANCHOR_GRACE_MS, ANCHOR_NOTICE_MS, ANCHOR_REPLIES_TIMEOUT_MS } from '../../src/features/layout/message-anchor.js';
import { CONVERSATION_DESIGN_COPY, HISTORY_COPY, MESSAGE_ANCHOR_COPY } from '../../src/ui/copy.js';
import { T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const idOf = (seq: number) => `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
const msg = (seq: number, conversationId = C1): Message => ({
  id: idOf(seq),
  conversationId,
  author: '홍길동',
  authorId: 'u2',
  createdAt: T0,
  body: `메시지 ${seq}`,
  replyCount: 0,
  seq,
});
const spacesWith = (unread: number) => [
  { id: C1, kind: 'channel' as const, name: 'general', unreadCount: unread, mentionCount: 0, unreadThreadCount: 0 },
  { id: C2, kind: 'channel' as const, name: 'dev', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
];
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));

/** jsdom 레이아웃 대용: 메시지 항목 100px, 그 밖 0, 보이는 높이 300px, scrollTop은 [0, max]. */
const ITEM = 100;
const VIEW = 300;
const tops = new WeakMap<Element, number>();
const descriptors = ['scrollHeight', 'clientHeight', 'scrollTop', 'getBoundingClientRect'].map((k) => [k, Object.getOwnPropertyDescriptor(Element.prototype, k)] as const);
const isList = (el: Element) => el.classList.contains('message-list');
const own = (el: Element) => (el.matches('li[data-message-id]') ? ITEM : 0);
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
  installViewport(1280);
  const media = window.matchMedia;
  // 뷰포트 목은 모르는 쿼리를 거부한다 — 모션 감소 쿼리만 여기서 답한다.
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : media(query)) as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get(this: Element) { return height(this); } });
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get() { return VIEW; } });
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) { return tops.get(this) ?? 0; },
    set(this: Element, v: number) { tops.set(this, Math.max(0, Math.min(v, height(this) - VIEW))); },
  });
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', { configurable: true, value: layoutRect });
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const [k, d] of descriptors) {
    if (d === undefined) delete (Element.prototype as unknown as Record<string, unknown>)[k];
    else Object.defineProperty(Element.prototype, k, d);
  }
});

type Until = (roots: readonly Message[]) => boolean;

/** 메모리 DataSource + 테스트가 바꾸는 스냅숏 조각(messages·olderHistory) + 결과를 테스트가 정하는 reachOlder. */
function mount(opts: { readonly messages: readonly Message[]; readonly older: OlderHistory['state']; readonly unread?: number; readonly path?: string; readonly reach?: boolean; readonly extra?: Partial<Snapshot> }) {
  const base = createMemoryDataSource({
    spaces: [
      { id: C1, kind: 'channel', name: 'general', unreadCount: opts.unread ?? 0, mentionCount: 0, unreadThreadCount: 0 },
      { id: C2, kind: 'channel', name: 'dev', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
    ],
    messages: [...opts.messages, msg(9000, C2)],
    connection: 'connected',
  });
  const baseGet = base.getSnapshot.bind(base);
  const baseSub = base.subscribe.bind(base);
  let patch: Partial<Snapshot> = { olderHistory: { conversationId: C1, state: opts.older }, ...opts.extra };
  let cache: { readonly from: Snapshot; readonly patch: Partial<Snapshot>; readonly snap: Snapshot } | null = null;
  const listeners = new Set<() => void>();
  const getSnapshot = () => {
    const from = baseGet();
    if (cache === null || cache.from !== from || cache.patch !== patch) cache = { from, patch, snap: Object.freeze({ ...from, ...patch }) };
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
    listeners.forEach((l) => l());
  };
  const pending: ((o: ReachOutcome) => void)[] = [];
  const reach = vi.fn((_id: string, _until: Until) => new Promise<ReachOutcome>((r) => pending.push(r)));
  const ds = Object.assign(base, { getSnapshot, subscribe, loadOlder: vi.fn(), ...(opts.reach === false ? {} : { reachOlder: reach }) });
  const history = createMemoryHistory(opts.path ?? `/c/${C1}`);
  render(<AppShell dataSource={ds} history={history} />);
  /** 진행 중인 reachOlder를 결과로 끝낸다(그 전에 스냅숏 조각을 반영 — 실제 구현은 페이지를 받은 뒤 결과를 돌려준다). */
  const settle = async (outcome: ReachOutcome, p?: Partial<Snapshot>) => {
    await act(async () => {
      if (p !== undefined) set(p);
      pending.shift()?.(outcome);
      await Promise.resolve();
    });
  };
  const untilOf = (i = -1) => reach.mock.calls.at(i)?.[1] as Until;
  return { set, reach, settle, untilOf, history };
}

const notices = (text: string) => Array.from(document.querySelectorAll('.message-anchor-notice')).filter((el) => el.textContent === text).length;
const list = () => document.querySelector<HTMLElement>('.conversation-pane .message-list') as HTMLElement;
const item = (seq: number) => document.querySelector<HTMLElement>(`[data-message-id="${idOf(seq)}"]`);
const flushTimers = async (ms: number) => {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    await Promise.resolve();
  });
};

describe('링크 대상이 받은 목록보다 오래됨(UI_STATES §2-10)', () => {
  const path = `/c/${C1}#message-${idOf(30)}`;

  it('seq 30(첫 페이지 밖) → reachOlder 연쇄 → 강조, 「찾을 수 없음」 0회', async () => {
    const h = mount({ messages: range(151, 160), older: 'idle', path });
    await flushTimers(0);
    expect(h.reach).toHaveBeenCalledTimes(1);
    expect(h.reach.mock.calls[0]?.[0]).toBe(C1);
    expect(notices(MESSAGE_ANCHOR_COPY.reaching)).toBe(1);
    // 조건: 대상이 받은 원문에 있으면 참.
    expect(h.untilOf()(range(151, 160))).toBe(false);
    expect(h.untilOf()(range(1, 160))).toBe(true);
    // 연쇄 중에는 유예·상한이 「찾을 수 없음」을 띄우지 않는다.
    await flushTimers(ANCHOR_REPLIES_TIMEOUT_MS + ANCHOR_GRACE_MS);
    expect(notices(MESSAGE_ANCHOR_COPY.notFound)).toBe(0);
    await h.settle('reached', { messages: [...range(1, 160), msg(9000, C2)] });
    await flushTimers(0);
    expect(item(30)?.getAttribute('data-highlighted')).toBe('true');
    expect(notices(MESSAGE_ANCHOR_COPY.reaching)).toBe(0);
    expect(notices(MESSAGE_ANCHOR_COPY.notFound)).toBe(0);
    await flushTimers(ANCHOR_REPLIES_TIMEOUT_MS);
    expect(notices(MESSAGE_ANCHOR_COPY.notFound)).toBe(0);
    expect(h.history.hash?.()).toBe('');
  });

  it('대상 없음 + 끝까지 받음(done) → 「찾을 수 없음」 1회', async () => {
    const h = mount({ messages: range(151, 160), older: 'idle', path });
    await flushTimers(0);
    await h.settle('done', { olderHistory: { conversationId: C1, state: 'done' } });
    expect(notices(MESSAGE_ANCHOR_COPY.notFound)).toBe(1);
    expect(notices(MESSAGE_ANCHOR_COPY.reaching)).toBe(0);
    expect(h.reach).toHaveBeenCalledTimes(1);
  });

  it('상한(limit) → 「오래된 메시지라…」 5초, 「찾을 수 없음」 없음', async () => {
    const h = mount({ messages: range(151, 160), older: 'idle', path });
    await flushTimers(0);
    await h.settle('limit');
    expect(notices(MESSAGE_ANCHOR_COPY.tooOld)).toBe(1);
    expect(notices(MESSAGE_ANCHOR_COPY.notFound)).toBe(0);
    await flushTimers(ANCHOR_NOTICE_MS);
    expect(notices(MESSAGE_ANCHOR_COPY.tooOld)).toBe(0);
    expect(h.reach).toHaveBeenCalledTimes(1);
  });

  it('오류(error) → 안내 없음(목록 오류 행이 원인 설명)', async () => {
    const h = mount({ messages: range(151, 160), older: 'idle', path });
    await flushTimers(0);
    await h.settle('error', { olderHistory: { conversationId: C1, state: 'error', failure: { status: 'network' } } });
    await flushTimers(ANCHOR_REPLIES_TIMEOUT_MS);
    expect(document.querySelectorAll('.message-anchor-notice')).toHaveLength(0);
    expect(document.querySelector('.message-history-status')).not.toBeNull();
  });

  it('연쇄 중 다른 대화로 이동 → 안내 제거, until이 참(다음 페이지 요청 중단), 다시 시작하지 않음', async () => {
    const h = mount({ messages: range(151, 160), older: 'idle', path });
    await flushTimers(0);
    expect(notices(MESSAGE_ANCHOR_COPY.reaching)).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'dev' }));
    await flushTimers(0);
    expect(notices(MESSAGE_ANCHOR_COPY.reaching)).toBe(0);
    expect(h.untilOf()(range(151, 160))).toBe(true);
    await h.settle('cancelled');
    await flushTimers(ANCHOR_REPLIES_TIMEOUT_MS);
    expect(h.reach).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.message-anchor-notice')).toHaveLength(0);
  });

  it('같은 대화에서 취소(snapshot 재구성) → 대상이 그대로면 처음부터 다시 이어 받는다', async () => {
    const h = mount({ messages: range(151, 160), older: 'idle', path });
    await flushTimers(0);
    await h.settle('cancelled');
    await flushTimers(0);
    expect(h.reach).toHaveBeenCalledTimes(2);
    expect(notices(MESSAGE_ANCHOR_COPY.reaching)).toBe(1);
    await flushTimers(ANCHOR_REPLIES_TIMEOUT_MS);
    expect(notices(MESSAGE_ANCHOR_COPY.notFound)).toBe(0);
  });

  it('스레드 대상: 답글 조회 전에는 이어 받지 않고, 조회 뒤에도 원문이 없을 때만 원문까지 이어 받는다', async () => {
    const reply = `00000000-0000-4000-8000-${String(5000).padStart(12, '0')}`;
    const h = mount({ messages: range(151, 160), older: 'idle', path: `/c/${C1}?thread=${idOf(30)}#message-${reply}`, extra: { loadedReplies: [] } });
    await flushTimers(0);
    expect(h.reach).not.toHaveBeenCalled();
    expect(notices(MESSAGE_ANCHOR_COPY.reaching)).toBe(0);
    await act(async () => h.set({ loadedReplies: [idOf(30)] }));
    await flushTimers(0);
    expect(h.reach).toHaveBeenCalledTimes(1);
    expect(h.untilOf()(range(1, 160))).toBe(true);
  });

  it('F1: 연쇄 중 나가기(현재 대화 해제) → 취소 뒤 다시 이어 받지 않는다', async () => {
    const h = mount({ messages: range(151, 160), older: 'idle', path });
    await flushTimers(0);
    await act(async () => h.set({ olderHistory: null }));
    await h.settle('cancelled');
    await flushTimers(ANCHOR_REPLIES_TIMEOUT_MS + ANCHOR_GRACE_MS);
    expect(h.reach).toHaveBeenCalledTimes(1);
    expect(notices(MESSAGE_ANCHOR_COPY.reaching)).toBe(0);
  });

  it('F1: 같은 대화 취소 뒤 재시작은 앵커당 HISTORY_REACH_MAX_RESTARTS회까지', async () => {
    const h = mount({ messages: range(151, 160), older: 'idle', path });
    await flushTimers(0);
    for (let i = 0; i < HISTORY_REACH_MAX_RESTARTS + 2; i += 1) {
      await h.settle('cancelled');
      await flushTimers(0);
    }
    expect(h.reach).toHaveBeenCalledTimes(1 + HISTORY_REACH_MAX_RESTARTS);
    await flushTimers(ANCHOR_REPLIES_TIMEOUT_MS + ANCHOR_GRACE_MS);
    expect(h.reach).toHaveBeenCalledTimes(1 + HISTORY_REACH_MAX_RESTARTS);
  });

  it('이미 끝까지 받은 대화(done)면 이어 받지 않고 유예 뒤 「찾을 수 없음」(기존 동작)', async () => {
    const h = mount({ messages: range(151, 160), older: 'done', path });
    await flushTimers(ANCHOR_GRACE_MS);
    expect(h.reach).not.toHaveBeenCalled();
    expect(notices(MESSAGE_ANCHOR_COPY.notFound)).toBe(1);
  });
});

describe('「여기부터 새 메시지」가 첫 페이지 밖(CMP-09)', () => {
  const divider = () => document.querySelector('.new-messages-divider');
  const dividerBefore = () => divider()?.nextElementSibling?.getAttribute('data-message-id');

  it('미읽음 150, 받은 원문 100(151..250) → 연쇄 뒤 구분선 seq = 101(정답)', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150 });
    await flushTimers(0);
    expect(h.reach).toHaveBeenCalledTimes(1);
    expect(divider()).toBeNull();
    // 셈: 받은 서버 원문 수 ≥ 150이면 참.
    expect(h.untilOf()(range(151, 250))).toBe(false);
    expect(h.untilOf()(range(51, 250))).toBe(true);
    await h.settle('reached', { messages: [...range(51, 250), msg(9000, C2)] });
    expect(dividerBefore()).toBe(idOf(101));
    expect(divider()?.textContent).toBe(CONVERSATION_DESIGN_COPY.newMessages);
  });

  it('미읽음 1,200(상한 < 필요) → limit: 가장 오래된 받은 원문 앞 + 상한 문구', async () => {
    // 셈: 받은 원문 20 < 미읽음 1,200 — 상한 결과의 위치·문구만 본다. 받은 원문 수만큼 렌더하므로 건수는 최소로.
    const h = mount({ messages: range(1191, 1200), older: 'idle', unread: 1200 });
    await flushTimers(0);
    await h.settle('limit', { messages: [...range(1181, 1200), msg(9000, C2)] });
    expect(dividerBefore()).toBe(idOf(1181));
    expect(divider()?.textContent).toBe(CONVERSATION_DESIGN_COPY.newMessagesMore);
    expect(divider()?.getAttribute('aria-label')).toBe(CONVERSATION_DESIGN_COPY.newMessagesMore);
  });

  it('같은 공간에서 취소(snapshot 재구성) → 다시 이어 받아 구분선을 정한다', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150 });
    await flushTimers(0);
    await h.settle('cancelled');
    await flushTimers(0);
    expect(h.reach).toHaveBeenCalledTimes(2);
    await h.settle('reached', { messages: [...range(51, 250), msg(9000, C2)] });
    expect(dividerBefore()).toBe(idOf(101));
  });

  it('F1: 연쇄 중 나가기(현재 대화 해제) → 취소 뒤 다시 이어 받지 않는다, 구분선 없음', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150 });
    await flushTimers(0);
    expect(h.reach).toHaveBeenCalledTimes(1);
    await act(async () => h.set({ olderHistory: null }));
    await h.settle('cancelled');
    await flushTimers(10_000);
    expect(h.reach).toHaveBeenCalledTimes(1);
    expect(divider()).toBeNull();
  });

  it('F1: 같은 공간 취소 뒤 재시작은 진입당 HISTORY_REACH_MAX_RESTARTS회까지, 넘으면 구분선 없이 끝', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150 });
    await flushTimers(0);
    for (let i = 0; i < HISTORY_REACH_MAX_RESTARTS + 2; i += 1) {
      await h.settle('cancelled');
      await flushTimers(0);
    }
    expect(h.reach).toHaveBeenCalledTimes(1 + HISTORY_REACH_MAX_RESTARTS);
    await flushTimers(10_000);
    expect(h.reach).toHaveBeenCalledTimes(1 + HISTORY_REACH_MAX_RESTARTS);
    expect(divider()).toBeNull();
  });

  it('F2: catch-up 중 진입 → 재구성 취소 → 재시작 → 읽음 저장으로 unreadCount 0 → 완료: 구분선은 진입 기준(seq 101)', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150, extra: { connection: 'catching-up' } });
    await flushTimers(0);
    expect(h.reach).not.toHaveBeenCalled();
    await act(async () => h.set({ connection: 'connected' }));
    await flushTimers(0);
    expect(h.reach).toHaveBeenCalledTimes(1);
    await h.settle('cancelled');
    // 이 대화를 열어 생긴 읽음 전진(read-state PUT·바닥 읽음) — 진입 기준을 바꾸면 안 된다.
    await act(async () => h.set({ spaces: spacesWith(0) }));
    await flushTimers(0);
    expect(h.reach).toHaveBeenCalledTimes(2);
    expect(h.untilOf()(range(151, 250))).toBe(false);
    await h.settle('reached', { messages: [...range(51, 250), msg(9000, C2)] });
    expect(dividerBefore()).toBe(idOf(101));
  });

  it('F2: 이어 받는 중 읽음 저장으로 unreadCount 0이 돼도 완료 계산은 진입 기준(seq 101)', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150 });
    await flushTimers(0);
    await act(async () => h.set({ spaces: spacesWith(0) }));
    await h.settle('reached', { messages: [...range(51, 250), msg(9000, C2)] });
    expect(dividerBefore()).toBe(idOf(101));
  });

  it('error → 구분선 없음', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150 });
    await flushTimers(0);
    await h.settle('error');
    expect(divider()).toBeNull();
  });

  it('진입 착지 위치 불변: 이어 받는 동안과 뒤에도 바닥', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150 });
    await flushTimers(0);
    const atBottom = () => list().scrollTop === list().scrollHeight - list().clientHeight;
    expect(atBottom()).toBe(true);
    await h.settle('reached', { messages: [...range(51, 250), msg(9000, C2)] });
    await flushTimers(0);
    expect(atBottom()).toBe(true);
  });

  it('이어 받는 동안 도착한 실시간 원문은 셈에서 뺀다', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150 });
    await flushTimers(0);
    expect(h.untilOf()([...range(102, 250), ...range(251, 260)])).toBe(false);
  });
});

describe('「대화의 시작」(CMP-06)', () => {
  const start = () => document.querySelector<HTMLElement>('.message-history-start');

  it('done 뒤 맨 위에 비대화형 행: 「대화의 시작」 + 「#general」', async () => {
    mount({ messages: range(1, 10), older: 'done' });
    await flushTimers(0);
    const row = start();
    expect(row).not.toBeNull();
    expect(list().firstElementChild).toBe(row);
    expect(row?.getAttribute('role')).toBe('listitem');
    expect(row?.textContent).toContain(HISTORY_COPY.start);
    expect(row?.textContent).toContain('#general');
    expect(row?.hasAttribute('data-message-id')).toBe(false);
    expect(row?.hasAttribute('tabindex')).toBe(false);
    expect(row?.querySelector('button, a, [tabindex]')).toBeNull();
  });

  it.each(['idle', 'loading', 'error'] as const)('%s에서는 없다', async (state) => {
    const h = mount({ messages: range(1, 10), older: state });
    if (state === 'error') h.set({ olderHistory: { conversationId: C1, state, failure: { status: 'network' } } });
    await flushTimers(0);
    expect(start()).toBeNull();
  });

  it('roving 포커스(Home)가 이 행을 건너뛰고 첫 메시지로', async () => {
    mount({ messages: range(1, 10), older: 'done' });
    await flushTimers(0);
    const last = item(10) as HTMLElement;
    last.focus();
    fireEvent.keyDown(last, { key: 'Home' });
    expect(document.activeElement).toBe(item(1));
    fireEvent.keyDown(item(1) as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item(1));
  });

  it('firstVisibleItem 이분 탐색이 이 행을 메시지로 보지 않는다', async () => {
    mount({ messages: range(1, 10), older: 'done' });
    await flushTimers(0);
    list().scrollTop = 0;
    expect(firstVisibleItem(list())).toBe(item(1));
  });
});

describe('fix2 G3: 링크 강조 중 구분선 연쇄도 이전 페이지 보류(UI_STATES §2-10)', () => {
  it('링크 대상 seq 30 + 미읽음 150: 구분선 연쇄에만 hold — 강조 중 참, 강조가 끝나면 거짓. 링크 연쇄는 hold 없음', async () => {
    const h = mount({ messages: range(151, 250), older: 'idle', unread: 150, path: `/c/${C1}#message-${idOf(30)}` });
    await flushTimers(0);
    expect(h.reach).toHaveBeenCalledTimes(2);
    const calls = h.reach.mock.calls as unknown as unknown[][];
    const dividerIdx = calls.findIndex((c) => typeof c[3] === 'function');
    expect(dividerIdx).toBeGreaterThanOrEqual(0);
    expect(calls.filter((c) => typeof c[3] === 'function')).toHaveLength(1);
    const hold = calls[dividerIdx]?.[3] as () => boolean;
    expect(hold()).toBe(false);
    const all = { messages: [...range(1, 250), msg(9000, C2)] };
    // 결과는 호출 순서대로 끝난다 — 링크 연쇄가 reached여야 강조한다.
    if (dividerIdx === 0) {
      await h.settle('reached', all);
      await h.settle('reached', all);
    } else {
      await h.settle('reached', all);
      await flushTimers(0);
      // 강조가 걸린 뒤에야 구분선 연쇄가 다음 페이지를 보려 한다 — 그때 보류.
      expect(hold()).toBe(true);
      await h.settle('limit', all);
    }
    await flushTimers(0);
    expect(item(30)?.getAttribute('data-highlighted')).toBe('true');
    expect(hold()).toBe(true);
    await flushTimers(3000);
    expect(item(30)?.getAttribute('data-highlighted')).toBeNull();
    expect(hold()).toBe(false);
  });
});
