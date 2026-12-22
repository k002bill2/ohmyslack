/**
 * compact에서 탭 화면(대화를 덮는 화면)에 다녀온 뒤 같은 대화의 메시지 링크로 이동(UI_STATES §2-10·§2-16-4).
 * 실제 데이터 소스와 셸을 묶는다 — 결함은 둘 사이(스냅샷이 `open(null)` 뒤에도 옛 값)에 있었다. 참고 출처: 일반 관념.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { flushSync } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import type { FetchLike } from '../../src/data/api.js';
import { READ_FLUSH_MS } from '../../src/data/http-source.js';
import { AppShell } from '../../src/features/layout';
import { writeCheckpoint } from '../../src/features/sync';
import { MESSAGE_ANCHOR_COPY } from '../../src/ui/copy.js';
import { installViewport } from '../helpers/viewport.js';
import { installFocusScroll, installInertFocus, installLayout, restoreLayout } from '../layout/list-layout.js';
import { CONV, ME, U, flush, message, setup, summary, type FakeServer } from './fake-server.js';

const OTHER = U(11);
const HISTORY = `/api/conversations/${CONV}/messages`;
/** 첫 페이지 21~40, 이전 페이지 1~20. */
const page = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i));
const OLD = U(103);
const RECENT = U(140);
/** 첫 페이지에 없는 원문. */
const OLD_ROOT = U(105);
const REPLY = U(150);
const PATH = `/c/${CONV}`;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  installLayout();
  installFocusScroll();
  installInertFocus();
});
afterEach(() => {
  cleanup();
  restoreLayout();
  vi.restoreAllMocks();
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 12; i += 1) await flush();
  });

function serve(server: FakeServer) {
  server.on('GET /api/conversations', () => ({
    status: 200,
    body: { conversations: [summary({ last_seq: 40, unread_count: 1 }), summary({ id: OTHER, name: 'random' })], next_cursor: null },
  }));
  server.on(`GET ${HISTORY}`, (url) =>
    url.searchParams.get('before_seq') === '21'
      ? { status: 200, body: { messages: page(1, 20), has_more: false } }
      : { status: 200, body: { messages: page(21, 40), has_more: true } },
  );
  server.on(`GET /api/conversations/${OTHER}/messages`, () => ({ status: 200, body: { messages: [], has_more: false } }));
}

async function world(entry: string, flushEachPop: boolean) {
  installViewport(390);
  let hold: ((path: string) => boolean) | null = null;
  let waiting: (() => void)[] = [];
  const late: { server?: FakeServer } = {};
  const fetch: FetchLike = (input, init) => {
    const go = () => late.server!.fetch(input, init);
    return hold?.(input) === true ? new Promise<void>((r) => waiting.push(r)).then(go) : go();
  };
  const reads: { readonly thread_root_id: string | null }[] = [];
  const timers = new Set<{ readonly fn: () => void; readonly ms: number }>();
  const ctx = setup({
    fetch,
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms };
      timers.add(t);
      return t;
    },
    clearTimer: (t: unknown) => void timers.delete(t as { fn: () => void; ms: number }),
  });
  late.server = ctx.server;
  serve(ctx.server);
  ctx.server.on('PUT /api/read-state', (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { readonly thread_root_id: string | null };
    reads.push(body);
    return { status: 200, body: { ...body, updated_at: '2026-11-08T00:00:00Z' } };
  });
  writeCheckpoint(ME, 3, ctx.storage);
  const memory = createMemoryHistory(entry);
  const history: MemoryHistory = flushEachPop ? { ...memory, listen: (onPop) => memory.listen(() => flushSync(onPop)) } : memory;
  render(<AppShell dataSource={ctx.ds} history={history} />);
  await act(async () => void (await ctx.ds.resume()));
  await settle();
  return {
    ...ctx,
    /** 이 경로의 응답을 `release()`까지 미룬다. */
    holdOn: (match: (path: string) => boolean) => void (hold = match),
    release: async () => {
      hold = null;
      waiting.forEach((r) => r());
      waiting = [];
      await settle();
    },
    toSaved: async () => {
      await act(async () => document.querySelector<HTMLElement>('.app-shell > nav.tab-bar a[href="/saved"]')!.click());
      await settle();
      expect(document.querySelector('.saved-pane, .saved-body')).not.toBeNull();
    },
    go: async (href: string) => {
      await act(async () => history.navigate?.(href));
      await settle();
    },
    conversationReads: async () => {
      await act(async () => [...timers].filter((t) => t.ms === READ_FLUSH_MS).forEach((t) => (timers.delete(t), t.fn())));
      await settle();
      return reads.filter((r) => r.thread_root_id === null);
    },
  };
}

const item = (id: string) => document.querySelector(`[data-message-id="${id}"]`);
const highlighted = () => document.querySelector('[data-highlighted="true"]')?.getAttribute('data-message-id') ?? null;
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

describe.each([['한 번에', false], ['구독자마다', true]])('탭 화면을 거친 뒤 링크 이동(popstate 렌더 %s)', (_name, flushEachPop) => {
  it('아직 받지 않은 오래된 글: 이전 페이지를 이어 받아 그 글을 강조한다', async () => {
    const w = await world(PATH, flushEachPop);
    expect(item(RECENT)).not.toBeNull();
    expect(item(OLD)).toBeNull();
    await w.toSaved();
    w.holdOn((p) => p.startsWith(HISTORY));
    await w.go(`${PATH}#message-${OLD}`);
    await w.release();
    await waitFor(() => expect(highlighted()).toBe(OLD), { timeout: 2500 });
    expect(document.body.textContent).not.toContain(MESSAGE_ANCHOR_COPY.notFound);
  });

  it('스레드를 연 채 다녀와도 답글 링크는 답글 조회를 기다려 그 답글을 강조한다', async () => {
    const w = await world(`${PATH}?thread=${RECENT}`, flushEachPop);
    let more = false;
    w.server.on(`GET /api/messages/${RECENT}/replies`, () => ({
      status: 200,
      body: { root: message(40, { root_reply_count: 1 }), replies: more ? [message(50, { thread_root_id: RECENT })] : [], has_more: false },
    }));
    await w.go(PATH);
    await w.go(`${PATH}?thread=${RECENT}`);
    expect(document.querySelector('.thread-panel')).not.toBeNull();
    await w.toSaved();
    more = true;
    w.holdOn((p) => p.includes('/replies') || p.startsWith(HISTORY));
    await w.go(`${PATH}?thread=${RECENT}#message-${REPLY}`);
    // 이력만 끝나고 답글이 늦는 동안 유예(1.5초)로 포기하지 않는다.
    await wait(1700);
    expect(document.body.textContent).not.toContain(MESSAGE_ANCHOR_COPY.notFound);
    await w.release();
    await waitFor(() => expect(highlighted()).toBe(REPLY), { timeout: 2500 });
  }, 10_000);

  it('원문을 못 받아 실패했던 스레드로 돌아오면 다시 조회하는 동안 대화를 읽음으로 보고하지 않는다', async () => {
    const w = await world('/', flushEachPop);
    w.server.on(`GET /api/messages/${OLD_ROOT}/replies`, () => 'network');
    w.holdOn((p) => p.startsWith(HISTORY));
    await w.go(`${PATH}?thread=${OLD_ROOT}`);
    await w.toSaved();
    expect(w.ds.getSnapshot().failedReplies).toEqual([]);
    await w.release();
    w.server.on(`GET /api/messages/${OLD_ROOT}/replies`, () => ({ status: 200, body: { root: message(5, { root_reply_count: 0 }), replies: [], has_more: false } }));
    w.holdOn((p) => p.includes('/replies'));
    await w.go(`${PATH}?thread=${OLD_ROOT}`);
    expect(document.querySelector('.thread-panel')).toBeNull();
    expect(await w.conversationReads()).toEqual([]);
    await w.release();
    expect(document.querySelector('.thread-panel')).not.toBeNull();
    expect(await w.conversationReads()).toEqual([]);
  });
});

describe('대화 전환 직후 스냅샷 = 내부 상태', () => {
  it.each([['열린 대화 없음', null], ['다른 대화', OTHER]])('%s: 이력·답글·이전 페이지 상태를 비워 한 번만 알리고, 같은 값이면 알리지 않는다', async (_name, next) => {
    const { server, ds, storage } = setup();
    serve(server);
    server.on(`GET /api/messages/${RECENT}/replies`, () => ({ status: 200, body: { root: message(40), replies: [], has_more: false } }));
    writeCheckpoint(ME, 3, storage);
    await ds.resume();
    ds.open?.(CONV);
    ds.openThread?.(RECENT);
    for (let i = 0; i < 12; i += 1) await flush();
    expect(ds.getSnapshot()).toMatchObject({ loadedHistory: CONV, loadedReplies: [RECENT], olderHistory: { conversationId: CONV } });
    const heard = vi.fn();
    ds.subscribe(heard);
    ds.open?.(next);
    expect(ds.getSnapshot()).toMatchObject({ loadedHistory: null, loadedReplies: [], failedReplies: [], olderHistory: next === null ? null : { conversationId: next, state: 'idle' } });
    expect(heard).toHaveBeenCalledTimes(1);
    ds.open?.(next);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
