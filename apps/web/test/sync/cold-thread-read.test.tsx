/**
 * FR-SYNC-03 「전경에서 실제 열람한 위치만 읽음」 — compact에서 알림으로 스레드를 여는 동안 잠깐 그려지는 대화 화면은
 * 열람이 아니다. 실제 데이터 소스와 셸을 묶어 서버에 도착한 `PUT /api/read-state`로 판정한다.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import type { FetchLike } from '../../src/data/api.js';
import { READ_FLUSH_MS } from '../../src/data/http-source.js';
import { AppShell } from '../../src/features/layout';
import { ANCHOR_GRACE_MS } from '../../src/features/layout/message-anchor.js';
import { writeCheckpoint } from '../../src/features/sync';
import { MESSAGE_ANCHOR_COPY } from '../../src/ui/copy.js';
import { installViewport } from '../helpers/viewport.js';
import { installFocusScroll, installLayout, ITEM, restoreLayout, VIEW } from '../layout/list-layout.js';
import { CONV, ME, U, flush, message, setup, summary, type FakeServer, type Reply } from './fake-server.js';

const OTHER = U(11);
/** 첫 이력 페이지에 있는 원문 / 없는(오래된) 원문. */
const RECENT = U(104);
const OLD = U(101);
/** 긴 이력(`LONG`)의 마지막 원문. */
const LATEST = U(123);
/** 한 화면보다 긴 이력: RECENT가 맨 위, LATEST가 맨 아래. */
const LONG = Array.from({ length: 20 }, (_, i) => message(i + 4));
const REPLY = U(103);
const REPLIES = (root: string) => `/api/messages/${root}/replies`;
const HISTORY = `/api/conversations/${CONV}/messages`;

let frames = new Map<number, FrameRequestCallback>();
let frameSeq = 0;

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
  restoreLayout();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 스레드 자동 열기 전 rAF 2단을 지나게 한다. */
const paint = async () => {
  for (let i = 0; i < 2; i += 1) {
    await act(async () => {
      const due = [...frames.values()];
      frames = new Map();
      due.forEach((cb) => cb(0));
    });
  }
};
const settle = () =>
  act(async () => {
    for (let i = 0; i < 12; i += 1) await flush();
  });

/** 풀 때까지 응답을 미루는 문. */
function gate() {
  let open = () => undefined as void;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open: () => open() };
}

interface ReadBody {
  readonly conversation_id: string;
  readonly thread_root_id: string | null;
  readonly last_read_seq: number;
}

interface WorldOptions {
  readonly width?: number;
  readonly entry: string;
  /** 경로별로 응답을 미룬다. */
  readonly hold?: (path: string) => Promise<void> | undefined;
  readonly replies?: (root: string) => Reply;
  /** 첫 이력을 `LONG`으로 바꾸고 목록 레이아웃·포커스 스크롤을 흉내 낸다. */
  readonly long?: boolean;
}

async function world({ width = 390, entry, hold, replies, long = false }: WorldOptions) {
  if (long) {
    installLayout();
    installFocusScroll();
  }
  installViewport(width);
  const baseMatch = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : baseMatch(query)) as typeof window.matchMedia;
  const queue: { fn: () => void; ms: number }[] = [];
  const late: { server?: FakeServer } = {};
  const fetch: FetchLike = (input, init) => {
    const wait = hold?.(input);
    const go = () => late.server!.fetch(input, init);
    return wait === undefined ? go() : wait.then(go);
  };
  const ctx = setup({
    fetch,
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms };
      queue.push(t);
      return t;
    },
    clearTimer: (h: unknown) => {
      const i = queue.indexOf(h as { fn: () => void; ms: number });
      if (i >= 0) queue.splice(i, 1);
    },
  });
  late.server = ctx.server;
  const puts: ReadBody[] = [];
  const unreadThread = (root: string) => ({ root_message_id: root, last_read_seq: 0, last_reply_seq: 3, unread_reply_count: 1 });
  ctx.server.on('GET /api/conversations', () => ({
    status: 200,
    body: {
      conversations: [
        summary({ last_seq: long ? 23 : 5, unread_count: 2, unread_thread_count: 2, unread_threads: [unreadThread(OLD), unreadThread(RECENT)] }),
        summary({ id: OTHER, name: 'random' }),
      ],
      next_cursor: null,
    },
  }));
  ctx.server.on(`GET ${HISTORY}`, () => ({ status: 200, body: long ? { messages: LONG, has_more: false } : { messages: [message(4), message(5)], has_more: true } }));
  ctx.server.on(`GET /api/conversations/${OTHER}/messages`, () => ({ status: 200, body: { messages: [], has_more: false } }));
  for (const [root, n] of [[OLD, 1], [RECENT, 4], [LATEST, 23]] as const) {
    ctx.server.on(`GET ${REPLIES(root)}`, () =>
      replies?.(root) ?? {
        status: 200,
        body: { root: message(n, { root_reply_count: 1 }), replies: [message(3, { thread_root_id: root })], has_more: false },
      },
    );
  }
  ctx.server.on('PUT /api/read-state', (_url, init) => {
    const body = JSON.parse(String(init?.body)) as ReadBody;
    puts.push(body);
    return { status: 200, body: { ...body, updated_at: '2026-11-08T00:00:00Z' } };
  });
  writeCheckpoint(ME, 3, ctx.storage);
  const history: MemoryHistory = createMemoryHistory(entry, { navigationType: 'navigate' });
  render(<AppShell dataSource={ctx.ds} history={history} />);
  await act(async () => void (await ctx.ds.resume()));
  await settle();
  /** 대기 중 읽음 묶음을 보낸 뒤 지금까지 도착한 읽음 요청. */
  const reads = async () => {
    await settle();
    await act(async () => {
      const due = queue.filter((t) => t.ms === READ_FLUSH_MS);
      due.forEach((t) => queue.splice(queue.indexOf(t), 1));
      due.forEach((t) => t.fn());
    });
    await settle();
    return { conversation: puts.filter((p) => p.thread_root_id === null), thread: puts.filter((p) => p.thread_root_id !== null) };
  };
  return { ...ctx, history, reads };
}

const threadPanel = () => document.querySelector('.thread-panel');
const pane = () => document.querySelector('main.conversation-pane');
const closeThread = () => act(async () => document.querySelector<HTMLElement>('.thread-close')!.click());
const CONVERSATION_READ = { conversation_id: CONV, thread_root_id: null, last_read_seq: 5 };
const cold = (root: string, reply?: string) => `/c/${CONV}?open_thread=${root}${reply === undefined ? '' : `&open_message=${reply}`}&cold=1`;

describe('FR-SYNC-03 compact 알림 스레드 진입 중 대화 본문은 읽음이 아님', () => {
  it('콜드: 이력이 먼저 그려지고 스레드 자동 열기가 아직이면 대화 읽음 0, 열린 뒤에도 0 · 스레드 자신의 읽음은 보고', async () => {
    const w = await world({ entry: cold(RECENT) });
    expect(pane()).not.toBeNull();
    expect(threadPanel()).toBeNull();
    expect((await w.reads()).conversation).toEqual([]);
    await paint();
    expect(threadPanel()).not.toBeNull();
    const after = await w.reads();
    expect(after.conversation).toEqual([]);
    expect(after.thread).toEqual([{ conversation_id: CONV, thread_root_id: RECENT, last_read_seq: 3 }]);
  });

  it('콜드: 이력이 늦게 와도(스레드 자동 열기 뒤) 대화 읽음 0', async () => {
    const history = gate();
    const w = await world({ entry: cold(RECENT), hold: (p) => (p.startsWith(HISTORY) ? history.wait : undefined) });
    await paint();
    history.open();
    expect((await w.reads()).conversation).toEqual([]);
    expect(threadPanel()).not.toBeNull();
  });

  it.each([
    ['자동 열기 주소', cold(OLD)],
    ['자동 열기 주소 + 대상 답글', cold(OLD, REPLY)],
    ['스레드 주소 직접 진입', `/c/${CONV}?thread=${OLD}`],
  ])('콜드(%s): 원문이 첫 이력에 없으면 답글 조회가 끝날 때까지 대화 읽음 0', async (_name, entry) => {
    const replies = gate();
    const w = await world({ entry, hold: (p) => (p.startsWith(REPLIES(OLD)) ? replies.wait : undefined) });
    await paint();
    expect(pane()).not.toBeNull();
    expect((await w.reads()).conversation).toEqual([]);
    replies.open();
    await settle();
    expect(threadPanel()).not.toBeNull();
    expect((await w.reads()).conversation).toEqual([]);
  });

  it('스레드를 닫아 대화 화면이 보이면 그때 맨 아래 위치를 보고한다', async () => {
    const w = await world({ entry: cold(RECENT) });
    await paint();
    expect((await w.reads()).conversation).toEqual([]);
    await closeThread();
    expect(pane()).not.toBeNull();
    expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
  });

  it.each<[string, Reply]>([
    ['404', { status: 404, body: { error: { code: 'not_found' } } }],
    ['네트워크 오류', 'network'],
  ])('답글 조회 실패(%s)로 스레드가 열리지 않으면 보이는 대화의 읽음 보고가 재개된다', async (_name, reply) => {
    const replies = gate();
    const w = await world({ entry: cold(OLD), hold: (p) => (p.startsWith(REPLIES(OLD)) ? replies.wait : undefined), replies: () => reply });
    await paint();
    expect((await w.reads()).conversation).toEqual([]);
    replies.open();
    await settle();
    expect(threadPanel()).toBeNull();
    expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
  });

  it.each([
    ['찾으면 스레드가 열리고 대화 읽음은 계속 0', true],
    ['끝까지 없으면 대화의 읽음 보고가 재개된다', false],
  ])('답글 조회 실패 뒤 대상 답글 앵커가 이전 이력에서 원문을 찾는 동안 대화 읽음 0 — %s', async (_name, found) => {
    const older = gate();
    const w = await world({ entry: cold(OLD, REPLY), hold: (p) => (p.includes('before_seq') ? older.wait : undefined), replies: () => ({ status: 404 }) });
    w.server.on(`GET ${HISTORY}`, () => ({ status: 200, body: { messages: found ? [message(1, { root_reply_count: 1 })] : [], has_more: false } }));
    await paint();
    expect(document.querySelector('.message-anchor-notice')?.textContent).toBe(MESSAGE_ANCHOR_COPY.reaching);
    expect((await w.reads()).conversation).toEqual([]);
    older.open();
    await settle();
    expect(threadPanel() !== null).toBe(found);
    // 못 찾으면 앵커가 유예(ANCHOR_GRACE_MS) 뒤 포기한다 — 그때까지도 진입 중이다.
    if (!found) await waitFor(() => expect(document.querySelector('.message-anchor-notice')?.textContent).toBe(MESSAGE_ANCHOR_COPY.notFound), { timeout: ANCHOR_GRACE_MS * 2 });
    expect((await w.reads()).conversation).toEqual(found ? [] : [CONVERSATION_READ]);
  });

  it('스레드를 보는 중 410 재구성으로 원문이 잠시 비어도 대화 읽음 0', async () => {
    const again: { gate?: ReturnType<typeof gate> } = {};
    const w = await world({ entry: cold(OLD), hold: (p) => (p.startsWith(REPLIES(OLD)) ? again.gate?.wait : undefined) });
    await paint();
    await settle();
    expect(threadPanel()).not.toBeNull();
    again.gate = gate();
    w.server.on('GET /api/sync', (url) =>
      url.searchParams.get('after') === '0'
        ? { status: 200, body: { changes: [], through_cursor: 0, scanned_through: 0, has_more: false, next_cursor: 0 } }
        : { status: 410 },
    );
    await act(async () => void (await w.ds.resume()));
    await settle();
    expect(threadPanel()).toBeNull();
    expect((await w.reads()).conversation).toEqual([]);
    again.gate.open();
    await settle();
    expect(threadPanel()).not.toBeNull();
    expect((await w.reads()).conversation).toEqual([]);
  });

  it.each([
    ['다른 대화에서', `/c/${OTHER}`],
    ['공간 목록에서', '/'],
  ])('웜(%s 앱 안 이동): 원문이 올 때까지 대화 읽음 0', async (_name, entry) => {
    const replies = gate();
    const w = await world({ entry, hold: (p) => (p.startsWith(REPLIES(OLD)) ? replies.wait : undefined) });
    await act(async () => w.history.navigate?.(`/c/${CONV}?thread=${OLD}`));
    expect((await w.reads()).conversation).toEqual([]);
    replies.open();
    await settle();
    expect(threadPanel()).not.toBeNull();
    expect((await w.reads()).conversation).toEqual([]);
  });
});

describe('FR-SYNC-03 스레드 진입 보류가 바꾸지 않는 것', () => {
  it.each([
    ['바로', false],
    ['나가 있는 동안 410 재구성 뒤', true],
  ])('스레드를 연 채 채널을 나갔다가 %s 다시 참여하면 대화 읽음을 보고한다', async (_name, rebuilt) => {
    const w = await world({ entry: cold(OLD) });
    await paint();
    await settle();
    expect(threadPanel()).not.toBeNull();
    const listed = w.server.routes.get('GET /api/conversations')!;
    w.server.on(`DELETE /api/conversations/${CONV}/membership`, () => ({ status: 204 }));
    w.server.on(`POST /api/conversations/${CONV}/join`, () => ({ status: 200, body: { id: CONV } }));
    w.server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: [summary({ id: OTHER, name: 'random' })], next_cursor: null } }));
    await act(async () => void (await w.ds.leaveChannel?.(CONV)));
    if (rebuilt) {
      w.server.on('GET /api/sync', (url) =>
        url.searchParams.get('after') === '0'
          ? { status: 200, body: { changes: [], through_cursor: 0, scanned_through: 0, has_more: false, next_cursor: 0 } }
          : { status: 410 },
      );
      await act(async () => void (await w.ds.resume()));
    }
    await settle();
    expect(threadPanel()).toBeNull();
    expect((await w.reads()).conversation).toEqual([]);
    w.server.on('GET /api/conversations', listed);
    const rejoin = [...pane()!.querySelectorAll('button')].find((b) => b.textContent?.includes('다시 참여'));
    await act(async () => rejoin!.click());
    await settle();
    expect(threadPanel()).toBeNull();
    expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
  });

  it('compact 일반 대화 진입은 그대로 보고한다', async () => {
    const w = await world({ entry: `/c/${CONV}` });
    expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
  });

  it('wide는 대화가 함께 보이므로 스레드 자동 열기 전에도 보고한다', async () => {
    const w = await world({ width: 1280, entry: cold(RECENT) });
    expect(threadPanel()).toBeNull();
    expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
  });

  it('wide는 답글 조회가 끝나기 전에도 대화 읽음을 보고한다', async () => {
    const replies = gate();
    const w = await world({ width: 1280, entry: `/c/${CONV}?thread=${OLD}`, hold: (p) => (p.startsWith(REPLIES(OLD)) ? replies.wait : undefined) });
    expect(threadPanel()).toBeNull();
    expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
  });
});

describe('FR-SYNC-03 스레드를 닫고 착지한 대화는 실제로 보이는 위치만 읽음', () => {
  const list = () => document.querySelector<HTMLElement>('main.conversation-pane .message-list')!;
  const BOTTOM = LONG.length * ITEM - VIEW;
  const READ_ALL = { conversation_id: CONV, thread_root_id: null, last_read_seq: 23 };
  /** 가운데 근처 원문 — 맨 아래에서도 맨 위에서도 화면 밖. */
  const MIDDLE = U(114);
  const MIDDLE_TOP = 10 * ITEM - VIEW / 2;
  type World = Awaited<ReturnType<typeof world>>;
  const press = (key: string) => act(async () => void document.querySelector('.thread-panel')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  /** 콜드로 스레드를 열어 대화 읽음 0인 상태(대화는 아직 한 번도 보이지 않음). */
  const coldThread = async (root: string) => {
    const w = await world({ entry: cold(root), long: true });
    await paint();
    await settle();
    expect(threadPanel()).not.toBeNull();
    expect((await w.reads()).conversation).toEqual([]);
    return w;
  };

  it.each<[string, (w: World) => Promise<void>]>([
    ['「뒤로」 버튼', closeThread],
    ['Esc', () => press('Escape')],
    ['시스템 뒤로(popstate)', (w) => act(async () => w.history.back())],
  ])('%s 닫기: 화면 밖 원문이면 대화 읽음 0, 맨 아래로 내리면 1회', async (_name, close) => {
    const w = await coldThread(RECENT);
    await close(w);
    expect(threadPanel()).toBeNull();
    expect(document.activeElement?.closest('[data-message-id]')?.getAttribute('data-message-id')).toBe(RECENT);
    expect(document.activeElement?.className).toBe('msg-sheet-trigger');
    expect(list().scrollTop).toBe(0);
    expect((await w.reads()).conversation).toEqual([]);
    await act(async () => {
      list().scrollTop = BOTTOM;
      list().dispatchEvent(new Event('scroll'));
    });
    expect((await w.reads()).conversation).toEqual([READ_ALL]);
  });

  it('원문이 맨 아래 화면에 있으면 맨 아래로 착지하고 읽음을 보고한다', async () => {
    const w = await coldThread(LATEST);
    await closeThread();
    expect(list().scrollTop).toBe(BOTTOM);
    expect((await w.reads()).conversation).toEqual([READ_ALL]);
  });

  it('스레드를 닫은 뒤 다른 대화에 다녀오면 맨 아래에서 시작한다', async () => {
    const w = await coldThread(RECENT);
    await closeThread();
    expect(list().scrollTop).toBe(0);
    await act(async () => w.history.navigate?.(`/c/${OTHER}`));
    await settle();
    await act(async () => w.history.navigate?.(`/c/${CONV}`));
    await settle();
    expect(list().scrollTop).toBe(BOTTOM);
    expect((await w.reads()).conversation).toEqual([READ_ALL]);
  });

  it('wide: 스레드를 열고 닫아도 목록은 같은 요소이고, 닫기 포커스가 원문을 가운데로 옮기는 지금 동작 그대로', async () => {
    const w = await world({ width: 1280, entry: `/c/${CONV}`, long: true });
    w.server.on(`GET ${REPLIES(MIDDLE)}`, () => ({
      status: 200,
      body: { root: message(14, { root_reply_count: 1 }), replies: [message(3, { thread_root_id: MIDDLE })], has_more: false },
    }));
    const before = list();
    expect(before.scrollTop).toBe(BOTTOM);
    await act(async () => w.history.navigate?.(`/c/${CONV}?thread=${MIDDLE}`));
    await settle();
    expect(threadPanel()).not.toBeNull();
    expect(list().scrollTop).toBe(BOTTOM);
    await closeThread();
    expect(list()).toBe(before);
    expect(list().scrollTop).toBe(MIDDLE_TOP);
    expect((await w.reads()).conversation).toEqual([READ_ALL]);
  });
});
