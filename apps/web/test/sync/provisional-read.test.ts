/**
 * FR-SYNC-03 잠정 읽음: 스레드 원문을 기다리는 동안 보인 대화의 읽음은 그 스레드가 화면을 덮으면 거둔다.
 * 거둬도 그 전의 정상 위치·다른 대화·다른 스레드의 읽음은 그대로 나간다. 참고 출처: 일반 관념.
 */
import { describe, expect, it } from 'vitest';
import { READ_FLUSH_MS, READ_RETRY_BASE_MS } from '../../src/data/http-source.js';
import { writeCheckpoint } from '../../src/features/sync';
import { CONV, ME, U, flush, setup, summary, type Reply } from './fake-server.js';

const OTHER = U(20);
const WAITING = U(101);
const ANOTHER = U(102);

const settle = async () => {
  for (let i = 0; i < 8; i += 1) await flush();
};

async function world() {
  const queue: { fn: () => void; ms: number }[] = [];
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const ctx = setup({
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms };
      queue.push(t);
      return t;
    },
    clearTimer: (h: unknown) => {
      const i = queue.indexOf(h as { fn: () => void; ms: number });
      if (i >= 0) queue.splice(i, 1);
    },
    lifecycle: { doc, win: new EventTarget() },
  });
  ctx.server.on('GET /api/conversations', () => ({
    status: 200,
    body: { conversations: [summary({ last_seq: 20, unread_count: 9 }), summary({ id: OTHER, name: 'random', last_seq: 20, unread_count: 9 })], next_cursor: null },
  }));
  ctx.server.on(`GET /api/conversations/${OTHER}/messages`, () => ({ status: 200, body: { messages: [], has_more: false } }));
  const puts: string[] = [];
  /** 다음 PUT들의 응답(없으면 성공). 순서대로 하나씩 쓴다. */
  const replies: (() => Reply)[] = [];
  ctx.server.on('PUT /api/read-state', (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { conversation_id: string; last_read_seq: number };
    puts.push(`${body.conversation_id === CONV ? 'conv' : 'other'}:${body.last_read_seq}`);
    return replies.shift()?.() ?? { status: 200, body: { ...body, thread_root_id: null, updated_at: '2026-11-08T00:00:00Z' } };
  });
  writeCheckpoint(ME, 3, ctx.storage);
  ctx.ds.open?.(CONV);
  expect(await ctx.ds.start()).toBe(true);
  await settle();
  const run = async (ms: number = READ_FLUSH_MS) => {
    const due = queue.filter((t) => t.ms === ms);
    due.forEach((t) => queue.splice(queue.indexOf(t), 1));
    due.forEach((t) => t.fn());
    await settle();
  };
  return {
    ...ctx,
    doc,
    puts,
    replies,
    run,
    seen: (seq: number) => ctx.ds.markRead?.(CONV, null, seq),
    seenWaiting: (seq: number, root = WAITING) => ctx.ds.markRead?.(CONV, null, seq, root),
    covered: (root = WAITING, conversationId = CONV) => ctx.ds.recallRead?.(conversationId, root),
  };
}

const failed = (): Reply => ({ status: 500, body: { error: { code: 'internal' } } });

describe('FR-SYNC-03 잠정 대화 읽음', () => {
  it('스레드가 덮으면 보내지 않고, 덮지 않으면 같은 묶음 지연 뒤 보낸다', async () => {
    const w = await world();
    w.seenWaiting(7);
    w.covered();
    await w.run();
    expect(w.puts).toEqual([]);
    w.seenWaiting(7);
    await w.run();
    expect(w.puts).toEqual(['conv:7']);
  });

  it('정상 5 → 잠정 7 → 덮임이면 5만 보낸다', async () => {
    const w = await world();
    w.seen(5);
    w.seenWaiting(7);
    w.covered();
    await w.run();
    expect(w.puts).toEqual(['conv:5']);
  });

  it('정상 5 → 잠정 7이고 덮이지 않으면 7 한 번만 보낸다', async () => {
    const w = await world();
    w.seen(5);
    w.seenWaiting(7);
    await w.run();
    await w.run();
    expect(w.puts).toEqual(['conv:7']);
  });

  it('잠정 6 뒤에 정상으로 8을 봤으면 8 한 번만 보낸다', async () => {
    const w = await world();
    w.seenWaiting(6);
    w.seen(8);
    await w.run();
    await w.run();
    expect(w.puts).toEqual(['conv:8']);
  });

  it('삭제된 대화의 잠정 위치는 보내지 않는다', async () => {
    const w = await world();
    w.seenWaiting(7);
    w.server.socket.push({ type: 'conversation.deleted', conversation_id: CONV });
    await settle();
    await w.run();
    expect(w.puts).toEqual([]);
  });

  it('잠정 7 뒤에 정상으로 본 7은 덮여도 보낸다', async () => {
    const w = await world();
    w.seenWaiting(7);
    w.seen(7);
    w.covered();
    await w.run();
    expect(w.puts).toEqual(['conv:7']);
  });

  it('정상 7 뒤의 잠정 7은 정상 위치를 거두게 하지 않는다', async () => {
    const w = await world();
    w.seen(7);
    w.seenWaiting(7);
    w.covered();
    await w.run();
    expect(w.puts).toEqual(['conv:7']);
  });

  it('기다린 스레드가 아닌 다른 스레드가 덮으면 거두지 않는다', async () => {
    const w = await world();
    w.seenWaiting(7);
    w.covered(ANOTHER);
    await w.run();
    expect(w.puts).toEqual(['conv:7']);
  });

  it('두 스레드를 차례로 기다렸으면 덮은 쪽의 위치만 거둔다', async () => {
    const w = await world();
    w.seenWaiting(6);
    w.seenWaiting(8, ANOTHER);
    w.covered(ANOTHER);
    await w.run();
    expect(w.puts).toEqual(['conv:6']);
  });

  it('두 잠정 위치가 모두 남으면 큰 쪽 한 번만 보낸다', async () => {
    const w = await world();
    w.seenWaiting(6);
    w.seenWaiting(8, ANOTHER);
    await w.run();
    await w.run();
    expect(w.puts).toEqual(['conv:8']);
  });

  it('대화를 옮긴 뒤 늦게 덮여도 다른 대화의 읽음은 그대로 나간다', async () => {
    const w = await world();
    w.seenWaiting(7);
    w.ds.open?.(OTHER);
    await settle();
    w.ds.markRead?.(OTHER, null, 4, WAITING);
    w.covered();
    await w.run();
    expect(w.puts).toEqual(['other:4']);
  });

  it('전경을 떠나면 잠정 위치도 바로 보낸다 — 그때 보고 있던 화면은 대화다', async () => {
    const w = await world();
    w.seenWaiting(7);
    w.doc.visibilityState = 'hidden';
    w.doc.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(w.puts).toEqual(['conv:7']);
  });

  it.each([
    ['덮이면 이전 정상 위치만', true, ['conv:5']],
    ['덮이지 않으면 잠정 위치를', false, ['conv:7']],
  ])('끊긴 동안 쌓였다가 %s 복귀 뒤 보낸다', async (_name, cover, expected) => {
    const w = await world();
    w.seen(5);
    w.server.autoAck = false;
    const resumed = w.ds.resume();
    await settle();
    expect(w.ds.getSnapshot().connection).not.toBe('connected');
    w.seenWaiting(7);
    await w.run();
    expect(w.puts).toEqual([]);
    if (cover) w.covered();
    w.server.socket.push({ type: 'conversation.subscribed', conversation_id: CONV, through_cursor: 3 });
    expect(await resumed).toBe(true);
    await settle();
    expect(w.puts).toEqual(expected);
  });

  it.each<[string, (w: Awaited<ReturnType<typeof world>>) => void, string[]]>([
    ['덮이지 않으면 다시 보낸다', () => undefined, ['conv:7', 'conv:7']],
    ['덮이면 이전 정상 위치만 보낸다', (w) => w.covered(), ['conv:7', 'conv:5']],
  ])('전송 실패 뒤 재시도 대기 중 %s', async (_name, then, expected) => {
    const w = await world();
    w.seen(5);
    w.seenWaiting(7);
    w.replies.push(failed);
    await w.run();
    then(w);
    await w.run(READ_RETRY_BASE_MS);
    expect(w.puts).toEqual(expected);
  });

  it.each<[string, (w: Awaited<ReturnType<typeof world>>) => void, string[]]>([
    ['잠정 위치만 있었으면 다시 보내지 않는다', () => undefined, ['conv:7']],
    ['그사이 정상으로 본 7은 다시 보낸다', (w) => w.seen(7), ['conv:7', 'conv:7']],
  ])('전송 중 덮이고 그 요청이 실패하면: %s', async (_name, then, expected) => {
    const w = await world();
    w.seenWaiting(7);
    // 실패 응답이 돌아오기 전에(요청 처리 중) 스레드가 덮는다.
    w.replies.push(() => {
      w.covered();
      then(w);
      return failed();
    });
    await w.run();
    await w.run(READ_RETRY_BASE_MS);
    expect(w.puts).toEqual(expected);
  });

  it('4xx로 거절된 잠정 위치는 다시 보내지 않는다', async () => {
    const w = await world();
    w.seenWaiting(7);
    w.replies.push(() => ({ status: 400, body: { error: { code: 'invalid' } } }), failed);
    await w.run();
    expect((await w.ds.markReadUpTo!(CONV, 10)).ok).toBe(false);
    await w.run();
    await w.run(READ_RETRY_BASE_MS);
    expect(w.puts).toEqual(['conv:7', 'conv:10']);
  });

  describe('「읽음으로 표시」가 진행 중이라 보류된 잠정 위치', () => {
    const heldBehind = async (cover: boolean) => {
      const w = await world();
      w.seenWaiting(7);
      w.replies.push(failed);
      const explicit = w.ds.markReadUpTo!(CONV, 10);
      if (cover) w.covered();
      // 그 요청이 끝나기 전에 묶음 지연이 지나도 더 작은 위치는 보내지 않는다.
      const flushed = w.run();
      expect(w.puts).toEqual(['conv:10']);
      expect((await explicit).ok).toBe(false);
      await flushed;
      await w.run(READ_RETRY_BASE_MS);
      return w.puts;
    };

    it('덮였으면 그 요청이 실패해도 되살리지 않는다', async () => {
      expect(await heldBehind(true)).toEqual(['conv:10']);
    });

    it('덮이지 않았으면 그 요청이 실패한 뒤 보낸다', async () => {
      expect(await heldBehind(false)).toEqual(['conv:10', 'conv:7']);
    });
  });
});
