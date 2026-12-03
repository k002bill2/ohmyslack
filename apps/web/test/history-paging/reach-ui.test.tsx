/** 오래된 메시지까지 닿기(UI): 링크 대상 이어 받기·구분선 이어 받기·「대화의 시작」(UI_STATES §2-4·§2-10, CMP-06·09). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from '../../src/app/route.js';
import { createMemoryDataSource, type Message, type OlderHistory, type ReachOutcome, type Snapshot } from '../../src/data';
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
function mount(opts: { readonly messages: readonly Message[]; readonly older: OlderHistory['state']; readonly unread?: number; readonly path?: string; readonly reach?: boolean }) {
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
  let patch: Partial<Snapshot> = { olderHistory: { conversationId: C1, state: opts.older } };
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

  it('이미 끝까지 받은 대화(done)면 이어 받지 않고 유예 뒤 「찾을 수 없음」(기존 동작)', async () => {
    const h = mount({ messages: range(151, 160), older: 'done', path });
    await flushTimers(ANCHOR_GRACE_MS);
    expect(h.reach).not.toHaveBeenCalled();
    expect(notices(MESSAGE_ANCHOR_COPY.notFound)).toBe(1);
  });
});
