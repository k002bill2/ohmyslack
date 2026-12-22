/**
 * FR-SYNC-03 「전경에서 실제 열람한 위치만 읽음」 — compact에서 알림으로 스레드를 여는 동안 잠깐 그려지는 대화 화면은
 * 열람이 아니다. 실제 데이터 소스와 셸을 묶어 서버에 도착한 `PUT /api/read-state`로 판정한다.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { flushSync } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import type { FetchLike } from '../../src/data/api.js';
import { READ_FLUSH_MS } from '../../src/data/http-source.js';
import { AppShell } from '../../src/features/layout';
import { ANCHOR_GRACE_MS, ANCHOR_HIGHLIGHT_MS } from '../../src/features/layout/message-anchor.js';
import { PUSH_OPEN_MESSAGE_TYPE } from '../../src/features/layout/push-open-message.js';
import { writeCheckpoint } from '../../src/features/sync';
import { MESSAGE_ANCHOR_COPY } from '../../src/ui/copy.js';
import { installViewport, resizeTo } from '../helpers/viewport.js';
import { installFocusScroll, installInertFocus, installLayout, ITEM, restoreLayout, VIEW } from '../layout/list-layout.js';
import { board } from '../status-board/fixtures.js';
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
type SwListener = (event: { readonly data: unknown; readonly ports: readonly { postMessage(message: unknown): void }[] }) => void;
let swListeners = new Set<SwListener>();

beforeEach(() => {
  swListeners = new Set();
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { addEventListener: (_type: string, l: SwListener) => void swListeners.add(l), removeEventListener: (_type: string, l: SwListener) => void swListeners.delete(l) },
  });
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
  Reflect.deleteProperty(navigator, 'serviceWorker');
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
  /** `long`에서 포커스가 스크롤을 옮기지 않는다(1280 실측: 목록은 맨 아래에 남는다). */
  readonly stillFocus?: boolean;
  /** 첫 이력 뒤에 이전 페이지가 더 있다고 답한다. */
  readonly more?: boolean;
  /** 브라우저가 직접 낸 popstate처럼 구독자 하나가 끝날 때마다 렌더를 확정한다. */
  readonly flushEachPop?: boolean;
  /** 진행 현황이 있어 대화 머리에 `/status` 칩이 보인다. */
  readonly boards?: boolean;
}

async function world({ width = 390, entry, hold, replies, long = false, stillFocus = false, more = !long, flushEachPop = false, boards = false }: WorldOptions) {
  if (long) {
    installLayout();
    if (!stillFocus) installFocusScroll();
    installInertFocus();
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
  ctx.server.on(`GET ${HISTORY}`, () => ({ status: 200, body: { messages: long ? LONG : [message(4), message(5)], has_more: more } }));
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
  if (boards) ctx.server.on('GET /api/status-boards', () => ({ status: 200, body: { boards: [board()] } }));
  writeCheckpoint(ME, 3, ctx.storage);
  const memory = createMemoryHistory(entry, { navigationType: 'navigate' });
  const history: MemoryHistory = flushEachPop ? { ...memory, listen: (onPop) => memory.listen(() => flushSync(onPop)) } : memory;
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
  /** 다른 사람의 새 원문 도착. */
  const arrive = async (n: number) => {
    await act(async () => ctx.server.socket.push({ type: 'message.created', change_id: n, conversation_id: CONV, message: message(n) }));
    await settle();
  };
  const go = async (href: string) => {
    await act(async () => history.navigate?.(href));
    await settle();
  };
  /** 떠 있는 앱에서 알림을 탭한 것(`oms:open`) — 같은 주소면 앱은 `navigate`를 부르지 않는다. */
  const tapPush = async (path: string) => {
    const replies: unknown[] = [];
    await act(async () => swListeners.forEach((l) => l({ data: { type: PUSH_OPEN_MESSAGE_TYPE, path }, ports: [{ postMessage: (m) => void replies.push(m) }] })));
    await settle();
    expect(replies).toEqual([{ ok: true }]);
  };
  /** 지금까지 보낸 그 스레드의 답글 요청 수. */
  const replyRequests = (root: string) => ctx.server.log.filter((l) => l.includes(REPLIES(root))).length;
  /** 지금까지 보낸 이전 이력 요청 수. */
  const olderRequests = () => ctx.server.log.filter((l) => l.includes('before_seq')).length;
  return { ...ctx, history, reads, arrive, go, tapPush, replyRequests, olderRequests };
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

  it.each<[string, Reply]>([
    ['404', { status: 404 }],
    ['네트워크 오류', 'network'],
  ])('답글 조회 실패(%s)는 앵커에게 완료가 아니다: 이전 이력을 이어 받지 않고, 대화 읽음은 바로 재개', async (_name, reply) => {
    // 긴 목록 — 짧은 목록이 스스로 부르는 이전 페이지와 섞이지 않게.
    const w = await world({ entry: cold(OLD, REPLY), replies: () => reply, long: true, more: true });
    await paint();
    await settle();
    expect(w.olderRequests()).toBe(0);
    expect(w.ds.getSnapshot().loadedReplies).toEqual([]);
    expect((await w.reads()).conversation).toEqual([{ ...CONVERSATION_READ, last_read_seq: 23 }]);
  });

  it('원문이 다른 대화의 메시지면(잘못된 주소) 실패로 끝난 뒤 대화 읽음을 재개한다', async () => {
    const foreign = U(150);
    const w = await world({ entry: '/' });
    w.server.on(`GET /api/conversations/${OTHER}/messages`, () => ({ status: 200, body: { messages: [message(50, { conversation_id: OTHER })], has_more: false } }));
    await w.go(`/c/${OTHER}`);
    expect(w.ds.getSnapshot().messages.some((m) => m.id === foreign)).toBe(true);
    await w.go(`/c/${CONV}?thread=${foreign}`);
    expect(threadPanel()).toBeNull();
    expect((await w.reads()).conversation.filter((r) => r.conversation_id === CONV)).toEqual([CONVERSATION_READ]);
  });

  it.each<[string, (w: Awaited<ReturnType<typeof world>>, fail: () => void) => Promise<void>]>([
    ['다른 스레드로 옮겼다가', async (w, fail) => {
      fail();
      await settle();
      await w.go(`/c/${CONV}?thread=${RECENT}`);
    }],
    ['닫고 다른 스레드를 열었다가', async (w, fail) => {
      fail();
      await settle();
      await w.go(`/c/${CONV}`);
      await w.go(`/c/${CONV}?thread=${RECENT}`);
    }],
    ['실패가 오기 전에 다른 스레드로 옮겼다가', async (w, fail) => {
      await w.go(`/c/${CONV}?thread=${RECENT}`);
      fail();
      await settle();
    }],
  ])('답글 조회가 실패한 스레드를 %s 다시 열면 재시도가 끝날 때까지 대화 읽음 0', async (_name, leave) => {
    const first = gate();
    const again = gate();
    let tries = 0;
    const w = await world({
      entry: `/c/${CONV}?thread=${OLD}`,
      hold: (p) => (p.startsWith(REPLIES(OLD)) ? (tries += 1) === 1 ? first.wait : again.wait : undefined),
    });
    const ok = w.server.routes.get(`GET ${REPLIES(OLD)}`)!;
    w.server.on(`GET ${REPLIES(OLD)}`, () => ({ status: 500 }));
    await leave(w, first.open);
    expect(threadPanel()).not.toBeNull();
    w.server.on(`GET ${REPLIES(OLD)}`, ok);
    await w.arrive(6);
    const before = (await w.reads()).conversation;
    await w.go(`/c/${CONV}?thread=${OLD}`);
    expect(pane()).not.toBeNull();
    expect((await w.reads()).conversation).toEqual(before);
    again.open();
    await settle();
    expect(threadPanel()).not.toBeNull();
    expect((await w.reads()).conversation).toEqual(before);
  });

  describe('답글 조회가 실패한 스레드를 같은 주소로 다시 열기', () => {
    const PATH = `/c/${CONV}?thread=${OLD}`;
    type World = Awaited<ReturnType<typeof world>>;
    /** 첫 답글 조회가 실패해 대화 화면이 보이고 읽음까지 보고된 상태. 다음 조회는 `again`을 풀 때까지 기다린다. */
    const fail = async (entry: string, options: Partial<WorldOptions> = {}) => {
      const first = gate();
      const again = gate();
      const reply: { now: Reply | undefined } = { now: { status: 404 } };
      let tries = 0;
      const w = await world({ entry, hold: (p) => (p.startsWith(REPLIES(OLD)) ? ((tries += 1) === 1 ? first.wait : again.wait) : undefined), ...options });
      const ok = w.server.routes.get(`GET ${REPLIES(OLD)}`)!;
      w.server.on(`GET ${REPLIES(OLD)}`, (url, init) => reply.now ?? ok(url, init));
      first.open();
      await settle();
      expect(threadPanel()).toBeNull();
      expect(w.ds.getSnapshot().failedReplies).toEqual([OLD]);
      expect(w.replyRequests(OLD)).toBe(1);
      const read = (await w.reads()).conversation;
      expect(read).toEqual([CONVERSATION_READ]);
      return { w, again, reply, read };
    };
    /** 재조회가 도는 동안 온 새 글도 읽음이 아니고, 끝나면 스레드가 열린다. */
    const reopens = async (w: World, again: ReturnType<typeof gate>, read: readonly ReadBody[]) => {
      await w.arrive(6);
      expect((await w.reads()).conversation).toEqual(read);
      // 붙잡아 둔 요청은 풀려야 서버에 도착한다 — 두 번 불렸으면 여기서 3회가 된다.
      again.open();
      await settle();
      expect(threadPanel()).not.toBeNull();
      expect(w.replyRequests(OLD)).toBe(2);
      expect((await w.reads()).conversation).toEqual(read);
    };

    it.each<[string, string, (w: World) => Promise<void>]>([
      ['알림 탭(oms:open)', PATH, (w) => w.tapPush(PATH)],
      ['대상 답글이 있는 알림 탭', `${PATH}#message-${REPLY}`, (w) => w.tapPush(`${PATH}#message-${REPLY}`)],
      ['대상 답글만 다른 알림 탭', PATH, (w) => w.tapPush(`${PATH}#message-${REPLY}`)],
      ['앱 안 이동(navigate)', PATH, (w) => w.go(PATH)],
    ])('%s: 답글 요청 1회로 스레드가 열리고, 여는 동안 대화 읽음 0', async (_name, entry, reopen) => {
      const { w, again, reply, read } = await fail(entry);
      reply.now = undefined;
      await reopen(w);
      await reopens(w, again, read);
    });

    it('다시 실패하면 요청을 반복하지 않고 대화 읽음 보류가 풀린다', async () => {
      const { w, again, read } = await fail(PATH);
      await w.tapPush(PATH);
      await w.arrive(6);
      expect((await w.reads()).conversation).toEqual(read);
      again.open();
      await settle();
      // 새 글이 렌더를 일으키기 전에, 이미 도착한 글까지 바로 재개된다.
      expect((await w.reads()).conversation.at(-1)).toEqual({ ...CONVERSATION_READ, last_read_seq: 6 });
      await w.arrive(7);
      expect(threadPanel()).toBeNull();
      expect(w.replyRequests(OLD)).toBe(2);
      expect((await w.reads()).conversation.at(-1)).toEqual({ ...CONVERSATION_READ, last_read_seq: 7 });
    });

    it('실패한 스레드에서 다른 스레드 알림을 탭하면 실패한 스레드는 다시 요청하지 않는다', async () => {
      const { w, again } = await fail(PATH);
      await w.tapPush(`/c/${CONV}?thread=${RECENT}`);
      again.open();
      await settle();
      expect(threadPanel()).not.toBeNull();
      expect(w.replyRequests(OLD)).toBe(1);
      expect(w.replyRequests(RECENT)).toBe(1);
    });

    it('실패한 스레드에서 다른 대화의 같은 스레드 주소로 옮기면 답글 요청은 한 번만 더 나간다', async () => {
      const { w, again } = await fail(PATH);
      await w.go(`/c/${OTHER}?thread=${OLD}`);
      again.open();
      await settle();
      expect(w.replyRequests(OLD)).toBe(2);
    });

    it('실패가 없는 스레드의 같은 주소 알림은 추가 요청 0', async () => {
      const w = await world({ entry: PATH });
      expect(threadPanel()).not.toBeNull();
      await w.tapPush(PATH);
      await w.go(PATH);
      expect(w.replyRequests(OLD)).toBe(1);
    });

    it.each<[string, (w: World) => Promise<void>]>([
      ['알림 탭', (w) => w.tapPush(PATH)],
      ['시스템 뒤로', (w) => act(async () => w.history.back())],
    ])('머리 칩으로 /status에 갔다가 돌아와도(%s) 스레드가 열린다', async (_name, back) => {
      const { w, again, reply, read } = await fail(PATH, { boards: true });
      reply.now = undefined;
      await act(async () => document.querySelector<HTMLElement>('.conversation-status-chip')!.click());
      await settle();
      expect(w.history.pathname()).toBe('/status');
      expect(w.replyRequests(OLD)).toBe(1);
      await back(w);
      await settle();
      await reopens(w, again, read);
    });
  });

  describe('답글 조회가 첫 이력보다 먼저 실패', () => {
    /** 첫 이력을 붙잡은 채 답글 조회가 실패하고, 그사이 온 새 글이 맨 아래에 그려진 상태. */
    const failedFirst = async (root: string) => {
      const history = gate();
      let tries = 0;
      const w = await world({
        entry: `/c/${CONV}?thread=${root}`,
        replies: () => 'network',
        hold: (p) => (p.startsWith(HISTORY) && (tries += 1) === 1 ? history.wait : undefined),
      });
      expect(w.ds.getSnapshot().failedReplies).toEqual([root]);
      await w.arrive(6);
      expect(pane()?.querySelector('[data-message-id]')).not.toBeNull();
      expect((await w.reads()).conversation).toEqual([]);
      return { w, history };
    };

    it('이력에 원문이 있으면 스레드가 덮고 대화 읽음은 끝까지 0', async () => {
      const { w, history } = await failedFirst(RECENT);
      history.open();
      await settle();
      expect(threadPanel()).not.toBeNull();
      expect((await w.reads()).conversation).toEqual([]);
    });

    it('이력에도 원문이 없으면 보이는 대화의 읽음 보고가 재개된다', async () => {
      const { w, history } = await failedFirst(OLD);
      history.open();
      await settle();
      expect(threadPanel()).toBeNull();
      expect((await w.reads()).conversation).toEqual([{ ...CONVERSATION_READ, last_read_seq: 6 }]);
    });

    it('이력이 온 뒤에 원문이 따로 오면 스레드가 덮고 대화 읽음은 0', async () => {
      const { w, history } = await failedFirst(OLD);
      history.open();
      await settle();
      expect(threadPanel()).toBeNull();
      await act(async () => w.server.socket.push({ type: 'message.updated', change_id: 9, conversation_id: CONV, message: message(1, { root_reply_count: 1 }) }));
      await settle();
      expect(threadPanel()).not.toBeNull();
      expect((await w.reads()).conversation).toEqual([]);
    });

    it.each<[string, Reply]>([
      ['네트워크 오류', 'network'],
      ['500', { status: 500 }],
      ['계약에 어긋난 응답', { status: 200, body: {} }],
    ])('이력 조회도 실패하면(%s) 보류가 남지 않는다', async (_name, reply) => {
      const { w, history } = await failedFirst(OLD);
      w.server.on(`GET ${HISTORY}`, () => reply);
      history.open();
      await settle();
      expect((await w.reads()).conversation).toEqual([{ ...CONVERSATION_READ, last_read_seq: 6 }]);
    });

    it.each<[string, number, (w: Awaited<ReturnType<typeof world>>) => Promise<void>]>([
      ['다른 대화에 다녀와', 6, async (w) => {
        await w.go(`/c/${OTHER}`);
        await w.go(`/c/${CONV}?thread=${OLD}`);
      }],
      // 재구성은 받은 글을 비우고 첫 이력(4·5)부터 다시 쌓는다.
      ['410 재구성으로', 5, async (w) => {
        w.server.on('GET /api/sync', (url) =>
          url.searchParams.get('after') === '0'
            ? { status: 200, body: { changes: [], through_cursor: 0, scanned_through: 0, has_more: false, next_cursor: 0 } }
            : { status: 410 },
        );
        await act(async () => void (await w.ds.resume()));
      }],
    ])('첫 이력 조회가 %s 취소돼도 다시 받은 이력으로 보류가 풀린다', async (_name, seq, cancel) => {
      const { w } = await failedFirst(OLD);
      await cancel(w);
      await settle();
      expect((await w.reads()).conversation).toEqual([{ ...CONVERSATION_READ, last_read_seq: seq }]);
    });
  });

  describe('답글 조회가 실패해 대화가 보인 뒤, 읽음을 보내기 전에 원문이 도착', () => {
    const PATH = `/c/${CONV}?thread=${OLD}`;
    type World = Awaited<ReturnType<typeof world>>;
    /** 구독 재생이 첫 이력 밖의 원문을 실어 온다. */
    const rootArrives = async (w: World, n = 1) => {
      await act(async () => w.server.socket.push({ type: 'message.updated', change_id: 9, conversation_id: CONV, message: message(n, { root_reply_count: 1 }) }));
      await settle();
    };
    const failedShown = async (width = 390) => {
      // 떠 있는 앱에서 옮긴다 — 콜드는 연결 완료가 대기 중 읽음을 바로 보내 「보내기 전」이 없다.
      const w = await world({ width, entry: `/c/${OTHER}`, replies: () => 'network' });
      await w.go(PATH);
      expect(w.server.log.filter((l) => l.startsWith('PUT'))).toEqual([]);
      expect(threadPanel()).toBeNull();
      expect(pane()?.querySelector('[data-message-id]')).not.toBeNull();
      return w;
    };

    it('스레드가 덮으면 대화 읽음 0, 닫고 맨 아래가 보이면 1', async () => {
      const w = await failedShown();
      await rootArrives(w);
      expect(threadPanel()).not.toBeNull();
      expect((await w.reads()).conversation).toEqual([]);
      await closeThread();
      expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
    });

    it('원문이 끝내 안 오면 보이는 대화의 읽음은 그대로 나간다', async () => {
      const w = await failedShown();
      expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
    });

    it('스레드 주소로 오기 전에 본 위치는 남는다', async () => {
      const w = await world({ entry: `/c/${CONV}`, replies: () => 'network' });
      await w.go(PATH);
      await w.arrive(6);
      await rootArrives(w);
      expect(threadPanel()).not.toBeNull();
      expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
    });

    it('기다리던 스레드 대신 다른 스레드를 열면 본 대화의 읽음은 나간다', async () => {
      const w = await failedShown();
      await w.go(`/c/${CONV}?thread=${RECENT}`);
      expect(threadPanel()).not.toBeNull();
      expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
    });

    it('다른 대화로 옮긴 뒤 원문이 오면 본 대화의 읽음은 나간다', async () => {
      const w = await failedShown();
      await w.go(`/c/${OTHER}`);
      await rootArrives(w);
      expect(threadPanel()).toBeNull();
      expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
    });

    it.each([800, 1280])('폭 %i: 스레드가 열려도 대화가 계속 보여 읽음이 나간다', async (width) => {
      const w = await failedShown(width);
      await rootArrives(w);
      expect(threadPanel()).not.toBeNull();
      expect(pane()).not.toBeNull();
      expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
    });

    it.each([800, 1280])('폭 %i에서 본 위치는 390으로 좁아진 뒤 스레드가 덮어도 남는다', async (width) => {
      const w = await failedShown(width);
      await act(async () => resizeTo(390));
      await rootArrives(w);
      expect(threadPanel()).not.toBeNull();
      expect(pane()).toBeNull();
      expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
    });
  });

  describe('복귀 중 구독 재생의 원문과 연결 완료가 잇따라 도착', () => {
    const ROOT = { type: 'message.updated', change_id: 9, conversation_id: CONV, message: message(1, { root_reply_count: 1 }) };
    const ACK = { type: 'conversation.subscribed', conversation_id: CONV, through_cursor: 9 };
    const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const task = () => new Promise<void>((r) => setTimeout(r, 0));

    /** 원문을 기다리는 대화를 맨 아래까지 본 채 구독 응답만 남은 상태에서 `deliver`를 돌리고, 일어난 순서를 돌려준다. */
    const order = async (deliver: (push: (frame: typeof ROOT | typeof ACK) => void) => void | Promise<void>) => {
      const w = await world({ entry: `/c/${OTHER}`, replies: () => 'network' });
      await w.go(`/c/${CONV}?thread=${OLD}`);
      w.server.autoAck = false;
      let resumed: Promise<boolean> | undefined;
      await act(async () => {
        resumed = w.ds.resume();
        for (let i = 0; i < 12; i += 1) await flush();
      });
      // 묶음 지연은 끊긴 동안 이미 지났다 — 남은 전송 계기는 연결 완료뿐이다.
      expect((await w.reads()).conversation).toEqual([]);
      expect(w.server.log.at(-1)).toBe('ws conversation.subscribe');
      expect(w.ds.getSnapshot().connection).not.toBe('connected');
      expect(threadPanel()).toBeNull();
      expect(pane()?.querySelector('[data-message-id]')).not.toBeNull();
      const steps: string[] = [];
      const recall = w.ds.recallRead!;
      vi.spyOn(w.ds, 'recallRead').mockImplementation((...args) => {
        if (!steps.includes('recall')) steps.push('recall');
        recall(...args);
      });
      const put = w.server.routes.get('PUT /api/read-state')!;
      w.server.on('PUT /api/read-state', (url, init) => {
        const body = JSON.parse(String(init?.body)) as ReadBody;
        if (body.thread_root_id === null) steps.push(`put ${body.last_read_seq}`);
        return put(url, init);
      });
      // act는 React의 예약 방식을 바꿀 수 있다 — 브라우저와 같은 렌더·effect 순서를 보려고 그 밖에서 받는다.
      actEnv.IS_REACT_ACT_ENVIRONMENT = false;
      try {
        await deliver((frame) => {
          steps.push(frame === ROOT ? 'root' : 'ack');
          w.server.socket.push(frame);
        });
        expect(await resumed).toBe(true);
        for (let i = 0; i < 12; i += 1) await task();
      } finally {
        actEnv.IS_REACT_ACT_ENVIRONMENT = true;
      }
      return { w, steps };
    };

    it.each<[string, Parameters<typeof order>[0], string[]]>([
      ['프레임마다 다른 태스크(브라우저)', async (push) => {
        push(ROOT);
        await task();
        push(ACK);
      }, ['root', 'recall', 'ack']],
      ['한 태스크 안에서 연달아', (push) => {
        push(ROOT);
        push(ACK);
      }, ['root', 'ack', 'recall']],
    ])('%s: 연결 완료의 전송보다 먼저 거둬 대화 읽음 0', async (_name, deliver, steps) => {
      const r = await order(deliver);
      expect(r.steps).toEqual(steps);
      expect(threadPanel()).not.toBeNull();
      expect((await r.w.reads()).conversation).toEqual([]);
    });

    it('원문 없이 연결만 완료되면 보이는 대화의 읽음을 바로 보낸다', async () => {
      const r = await order((push) => push(ACK));
      expect(r.steps).toEqual(['ack', 'put 5']);
      expect(threadPanel()).toBeNull();
    });
  });

  it('맨 아래까지 본 직후 스레드를 직접 눌러 열면 대화 읽음은 그대로 나간다', async () => {
    const w = await world({ entry: `/c/${CONV}` });
    await act(async () => w.server.socket.push({ type: 'message.updated', change_id: 9, conversation_id: CONV, message: message(4, { root_reply_count: 1 }) }));
    await settle();
    await act(async () => document.querySelector<HTMLElement>(`[data-thread-summary-for="${RECENT}"]`)!.click());
    await settle();
    expect(threadPanel()).not.toBeNull();
    expect(pane()).toBeNull();
    expect((await w.reads()).conversation).toEqual([CONVERSATION_READ]);
  });

  it('답글 조회가 실패한 스레드를 닫으면 실패 표시도 사라진다', async () => {
    const w = await world({ entry: `/c/${CONV}?thread=${OLD}`, replies: () => 'network' });
    expect(w.ds.getSnapshot().failedReplies).toEqual([OLD]);
    await w.go(`/c/${CONV}`);
    expect(w.ds.getSnapshot().failedReplies).toEqual([]);
  });

  it('답글 조회 중에 스레드 주소는 그대로 대화만 바뀌면 답글을 다시 조회해 스레드가 열린다', async () => {
    const first = gate();
    let tries = 0;
    const w = await world({ entry: `/c/${OTHER}?thread=${OLD}`, hold: (p) => (p.startsWith(REPLIES(OLD)) && (tries += 1) === 1 ? first.wait : undefined) });
    await w.go(`/c/${CONV}?thread=${OLD}`);
    first.open();
    await settle();
    expect(threadPanel()).not.toBeNull();
    expect((await w.reads()).conversation).toEqual([]);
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

  const middleReplies = () => ({
    status: 200,
    body: { root: message(14, { root_reply_count: 1 }), replies: [message(3, { thread_root_id: MIDDLE })], has_more: false },
  });

  it('wide: 스레드를 열고 닫아도 목록은 같은 요소이고 대화 읽음은 한 번만 보고한다', async () => {
    const w = await world({ width: 1280, entry: `/c/${CONV}`, long: true, stillFocus: true });
    w.server.on(`GET ${REPLIES(MIDDLE)}`, middleReplies);
    const before = list();
    await w.go(`/c/${CONV}?thread=${MIDDLE}`);
    expect(threadPanel()).not.toBeNull();
    await closeThread();
    expect(list()).toBe(before);
    expect((await w.reads()).conversation).toEqual([READ_ALL]);
  });

  it.each([1280, 800])('폭 %i: 스레드를 연 채 저장 목록에 갔다가 같은 대화를 다시 고르면 닫기가 아니다 — 맨 아래에서 시작', async (width) => {
    const w = await world({ width, entry: `/c/${CONV}`, long: true, stillFocus: true });
    w.server.on(`GET ${REPLIES(MIDDLE)}`, middleReplies);
    await w.go(`/c/${CONV}?thread=${MIDDLE}`);
    expect(threadPanel()).not.toBeNull();
    await act(async () => screen.getByRole('link', { name: '저장된 항목' }).click());
    await settle();
    expect(document.querySelector('.message-list')).toBeNull();
    await act(async () => document.querySelector<HTMLElement>(`.sidebar [data-space-id="${CONV}"]`)!.click());
    await settle();
    expect(threadPanel()).toBeNull();
    expect(list().scrollTop).toBe(BOTTOM);
  });

  describe('첫 이력이 오기 전에 닫기', () => {
    /** 답글이 이력보다 먼저 와서 원문만 있는 스레드를 닫은 상태. */
    const closedEarly = async (root: string) => {
      const history = gate();
      const w = await world({ entry: cold(root), long: true, hold: (p) => (p.startsWith(HISTORY) ? history.wait : undefined) });
      await paint();
      await settle();
      expect(threadPanel()).not.toBeNull();
      await closeThread();
      expect(list()).not.toBeNull();
      return { w, history };
    };

    it('화면 밖 원문: 이력 전에 온 새 글도, 이력이 온 뒤에도 대화 읽음 0이고 원문에 착지한다', async () => {
      const { w, history } = await closedEarly(OLD);
      await w.arrive(24);
      expect((await w.reads()).conversation).toEqual([]);
      history.open();
      await settle();
      expect(list().scrollTop).toBe(0);
      expect((await w.reads()).conversation).toEqual([]);
    });

    it('최근 원문: 이력이 오면 맨 아래에 착지하고 읽음을 보고한다', async () => {
      const { w, history } = await closedEarly(LATEST);
      history.open();
      await settle();
      expect(list().scrollTop).toBe(BOTTOM);
      expect((await w.reads()).conversation).toEqual([READ_ALL]);
    });

    it('이력 조회가 실패로 끝나도 보류가 남지 않는다', async () => {
      const { w, history } = await closedEarly(OLD);
      w.server.on(`GET ${HISTORY}`, () => 'network');
      history.open();
      await settle();
      expect((await w.reads()).conversation).toEqual([{ ...READ_ALL, last_read_seq: 1 }]);
    });

    it('이력을 기다리다 medium으로 넓히면 medium의 평소 동작(맨 아래, 읽음 보고)', async () => {
      const { w, history } = await closedEarly(OLD);
      await act(async () => resizeTo(800));
      history.open();
      await settle();
      // 원문 1개 + 첫 이력
      expect(list().scrollTop).toBe(BOTTOM + ITEM);
      expect((await w.reads()).conversation).toContainEqual(READ_ALL);
    });
  });

  describe('본문 메시지 링크로 이동', () => {
    /** 가운데 정렬 스크롤 흉내. `now`가 false면 부드러운 스크롤처럼 아직 움직이지 않는다. */
    const scrolls = (now: boolean) => {
      Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
        const el = this.closest<HTMLElement>('.message-list');
        if (!now || el === null) return;
        const { top, bottom } = this.getBoundingClientRect();
        el.scrollTop += (top + bottom - VIEW) / 2;
        el.dispatchEvent(new Event('scroll'));
      };
    };
    const target = (id: string) => `/c/${CONV}#message-${id}`;
    const highlighted = () => document.querySelector('[data-highlighted="true"]')?.getAttribute('data-message-id');

    it.each([
      ['바로 옮겨지면', true],
      ['스크롤이 아직 움직이는 중이면', false],
    ])('compact 스레드를 보다가 같은 대화의 다른 메시지로: %s 대화 읽음 0, 옛 원문 착지·이전 이력 요청 없음', async (_name, now) => {
      scrolls(now);
      const w = await world({ entry: cold(RECENT), long: true, more: true });
      await paint();
      await settle();
      expect(threadPanel()).not.toBeNull();
      await w.go(target(MIDDLE));
      expect(threadPanel()).toBeNull();
      expect(highlighted()).toBe(MIDDLE);
      expect(list().scrollTop).toBe(now ? 10 * ITEM + ITEM / 2 - VIEW / 2 : BOTTOM);
      expect(w.olderRequests()).toBe(0);
      expect((await w.reads()).conversation).toEqual([]);
    });

    it('compact에서 본문 링크로 바로 열어도 대상으로 옮기기 전의 맨 아래는 읽음이 아니다', async () => {
      scrolls(true);
      const w = await world({ entry: target(MIDDLE), long: true });
      expect(highlighted()).toBe(MIDDLE);
      expect((await w.reads()).conversation).toEqual([]);
    });

    const focused = () => document.activeElement?.closest('[data-message-id]')?.getAttribute('data-message-id');
    /** 가운데 정렬된 MIDDLE의 위치. */
    const MIDDLE_TOP = 10 * ITEM + ITEM / 2 - VIEW / 2;
    const WIDTHS = [390, 800, 1280];

    it.each(WIDTHS.flatMap((width) => [false, true].map((flushEachPop) => ({ width, flushEachPop }))))(
      '폭 $width(구독자마다 렌더 $flushEachPop): 스레드를 보다가 본문 링크로 옮기면 포커스와 위치가 링크 대상에 남는다',
      async ({ width, flushEachPop }) => {
        scrolls(true);
        const w = await world({ width, entry: `/c/${CONV}?thread=${RECENT}`, long: true, flushEachPop });
        expect(threadPanel()).not.toBeNull();
        await w.go(target(MIDDLE));
        expect(threadPanel()).toBeNull();
        expect(highlighted()).toBe(MIDDLE);
        expect(document.activeElement).toBe(document.querySelector('[data-highlighted="true"]'));
        expect(list().scrollTop).toBe(MIDDLE_TOP);
      },
    );

    it('medium: 스레드에 가려진 동안 옮기지 못한 위치는 닫힌 뒤 대상에 다시 맞춘다', async () => {
      scrolls(true);
      const align = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
        if (threadPanel() === null) align.call(this);
      };
      const w = await world({ width: 800, entry: `/c/${CONV}?thread=${RECENT}`, long: true, flushEachPop: true });
      await w.go(target(MIDDLE));
      expect(focused()).toBe(MIDDLE);
      expect(list().scrollTop).toBe(MIDDLE_TOP);
    });

    /** 본문 「답글」로 스레드를 연다 — popstate가 없는 열기. */
    const openByReply = async (root: string) => {
      await act(async () => document.querySelector<HTMLElement>(`[data-reply-for="${root}"]`)!.click());
      await settle();
      expect(threadPanel()).not.toBeNull();
    };

    it.each([800, 1280])('폭 %i: 링크 강조가 남은 채 스레드를 열었다가 닫으면 포커스는 원문으로', async (width) => {
      scrolls(true);
      const w = await world({ width, entry: `/c/${CONV}`, long: true, flushEachPop: true });
      await w.go(target(MIDDLE));
      await openByReply(RECENT);
      expect(highlighted()).toBe(MIDDLE);
      await closeThread();
      expect(highlighted()).toBe(MIDDLE);
      expect(focused()).toBe(RECENT);
    });

    it.each([800, 1280])('폭 %i: 앞 링크의 강조가 남아 있어도 새 링크를 찾는 동안 포커스는 옛 원문에', async (width) => {
      scrolls(true);
      const older = gate();
      const w = await world({ width, entry: `/c/${CONV}`, long: true, more: true, flushEachPop: true, hold: (p) => (p.includes('before_seq') ? older.wait : undefined) });
      await w.go(target(MIDDLE));
      await openByReply(RECENT);
      await w.go(target(OLD));
      expect(threadPanel()).toBeNull();
      expect(highlighted()).toBe(MIDDLE);
      expect(focused()).toBe(RECENT);
    });

    it.each([800, 1280])('폭 %i: 링크 이동이 닫은 스레드를 바로 다시 열었다가 닫으면 포커스는 원문으로', async (width) => {
      scrolls(true);
      const w = await world({ width, entry: `/c/${CONV}?thread=${RECENT}`, long: true, flushEachPop: true });
      await w.go(target(MIDDLE));
      expect(focused()).toBe(MIDDLE);
      await openByReply(RECENT);
      await closeThread();
      expect(highlighted()).toBe(MIDDLE);
      expect(focused()).toBe(RECENT);
    });

    describe('medium: 대상을 찾는 동안 스레드를 열고, 찾은 뒤', () => {
      const revealedUnderThread = async () => {
        scrolls(true);
        const older = gate();
        const w = await world({ width: 800, entry: `/c/${CONV}`, long: true, more: true, flushEachPop: true, hold: (p) => (p.includes('before_seq') ? older.wait : undefined) });
        w.server.on(`GET ${HISTORY}`, () => ({ status: 200, body: { messages: [message(1)], has_more: false } }));
        await w.go(target(OLD));
        await openByReply(RECENT);
        older.open();
        await settle();
        expect(highlighted()).toBe(OLD);
        return w;
      };

      it('닫으면 포커스는 원문으로', async () => {
        await revealedUnderThread();
        await closeThread();
        expect(focused()).toBe(RECENT);
      });

      it('시스템 뒤로로 링크 주소에 돌아가면 포커스와 위치가 대상에', async () => {
        const w = await revealedUnderThread();
        await act(async () => w.history.back());
        await settle();
        expect(threadPanel()).toBeNull();
        expect(focused()).toBe(OLD);
        expect(list().scrollTop).toBe(0);
      });
    });

    it.each(WIDTHS)('폭 %i: 대상을 이전 이력에서 찾는 동안 포커스는 스크롤 없이 옛 원문에, 찾으면 대상에', async (width) => {
      scrolls(true);
      const older = gate();
      const w = await world({ width, entry: `/c/${CONV}?thread=${RECENT}`, long: true, more: true, hold: (p) => (p.includes('before_seq') ? older.wait : undefined) });
      w.server.on(`GET ${HISTORY}`, () => ({ status: 200, body: { messages: [message(1)], has_more: false } }));
      expect(threadPanel()).not.toBeNull();
      await w.go(target(OLD));
      expect(threadPanel()).toBeNull();
      expect(focused()).toBe(RECENT);
      expect(list().scrollTop).toBe(BOTTOM);
      older.open();
      await settle();
      expect(highlighted()).toBe(OLD);
      expect(focused()).toBe(OLD);
      expect(list().scrollTop).toBe(0);
    });

    it('wide: 대상을 찾는 동안 포커스가 사이드바에 있으면 옛 원문으로 옮기지 않는다', async () => {
      const older = gate();
      const w = await world({ width: 1280, entry: `/c/${CONV}?thread=${RECENT}`, long: true, more: true, hold: (p) => (p.includes('before_seq') ? older.wait : undefined) });
      const row = document.querySelector<HTMLElement>(`.sidebar [data-space-id="${CONV}"]`)!;
      await act(async () => row.focus());
      expect(document.activeElement).toBe(row);
      await w.go(target(OLD));
      expect(threadPanel()).toBeNull();
      expect(document.activeElement).toBe(row);
    });

    it(
      '강조 중 맨 아래로 내리면 보류하고, 강조가 끝나면 추가 스크롤 없이 대화 읽음을 보고한다',
      async () => {
        scrolls(true);
        const w = await world({ entry: target(MIDDLE), long: true });
        await act(async () => {
          list().scrollTop = BOTTOM;
          list().dispatchEvent(new Event('scroll'));
        });
        expect(highlighted()).toBe(MIDDLE);
        expect((await w.reads()).conversation).toEqual([]);
        await waitFor(() => expect(highlighted()).toBeUndefined(), { timeout: ANCHOR_HIGHLIGHT_MS * 2 });
        expect((await w.reads()).conversation).toEqual([READ_ALL]);
      },
      ANCHOR_HIGHLIGHT_MS * 3,
    );

    it('대상이 마지막 화면이면 맨 아래 착지와 함께 보고한다', async () => {
      scrolls(true);
      const w = await coldThread(RECENT);
      await w.go(target(LATEST));
      expect(list().scrollTop).toBe(BOTTOM);
      expect((await w.reads()).conversation).toEqual([READ_ALL]);
    });

    it('대상을 끝내 못 찾으면 맨 아래에서 보고를 재개한다', async () => {
      const w = await coldThread(RECENT);
      await w.go(target(U(199)));
      expect((await w.reads()).conversation).toEqual([]);
      await waitFor(() => expect(document.querySelector('.message-anchor-notice')?.textContent).toBe(MESSAGE_ANCHOR_COPY.notFound), { timeout: ANCHOR_GRACE_MS * 2 });
      expect(focused()).toBe(RECENT);
      expect((await w.reads()).conversation).toEqual([READ_ALL]);
    });

    it('스레드 답글 앵커가 끝나기 전에 닫으면 본문 링크가 아니라 닫기다 — 원문에 착지, 대화 읽음 0', async () => {
      const w = await coldThread(RECENT);
      await w.go(`/c/${CONV}?thread=${RECENT}#message-${U(199)}`);
      await closeThread();
      expect(list().scrollTop).toBe(0);
      expect((await w.reads()).conversation).toEqual([]);
    });
  });

  describe('폭 전환', () => {
    it('medium에서 연 스레드를 compact로 좁혀 닫으면 원문에 착지하고 그동안 온 새 글은 읽음이 아니다', async () => {
      const w = await world({ width: 800, entry: `/c/${CONV}?thread=${RECENT}`, long: true });
      expect(threadPanel()).not.toBeNull();
      expect((await w.reads()).conversation).toEqual([READ_ALL]);
      await act(async () => resizeTo(390));
      await w.arrive(24);
      await closeThread();
      expect(list().scrollTop).toBe(0);
      expect((await w.reads()).conversation).toEqual([READ_ALL]);
    });

    it('compact에서 연 스레드를 medium으로 넓혀 닫으면 평소처럼 맨 아래 그대로', async () => {
      const w = await world({ entry: cold(RECENT), long: true, stillFocus: true });
      await paint();
      await settle();
      expect((await w.reads()).conversation).toEqual([]);
      await act(async () => resizeTo(800));
      await settle();
      expect((await w.reads()).conversation).toEqual([READ_ALL]);
      await closeThread();
      expect(list().scrollTop).toBe(BOTTOM);
      expect((await w.reads()).conversation).toEqual([READ_ALL]);
    });
  });
});
