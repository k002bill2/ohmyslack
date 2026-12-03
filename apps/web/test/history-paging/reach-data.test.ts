/** CMP-06·CMP-09 조건까지 이전 페이지 연쇄(reachOlder) — http-source 데이터 계약(FR-MSG-04 웹 측, UI_STATES §2-10). */
import { describe, expect, it } from 'vitest';
import { HISTORY_REACH_MAX_PAGES, type Message } from '../../src/data';
import { writeCheckpoint } from '../../src/features/sync';
import { CONV, ME, U, flush, message, setup, summary, type FakeServer } from '../sync/fake-server.js';

const settle = async (n = 6) => {
  for (let i = 0; i < n; i += 1) await flush();
};

const requests = (server: FakeServer, conv = CONV) => server.log.filter((l) => l.startsWith(`GET /api/conversations/${conv}/messages`));
const befores = (server: FakeServer) => requests(server).map((l) => /before_seq=(\d+)/.exec(l)?.[1]).filter((s) => s !== undefined);
const has = (seq: number) => (roots: readonly Message[]) => roots.some((m) => m.seq === seq);
const roots = (ds: ReturnType<typeof setup>['ds'], conv = CONV) =>
  ds.getSnapshot().messages.filter((m) => m.conversationId === conv && m.rootId === undefined).map((m) => m.seq);

/** seq 1..total 원문 대화. before_seq 이전(없으면 끝) 최신 limit개를 오름차순으로, has_more 포함. */
function paged(server: FakeServer, total: number, conv = CONV) {
  server.on(`GET /api/conversations/${conv}/messages`, (url) => {
    const before = Number(url.searchParams.get('before_seq') ?? total + 1);
    const limit = Number(url.searchParams.get('limit'));
    const all = Array.from({ length: Math.min(total, before - 1) }, (_, i) => i + 1);
    const page = all.slice(-limit);
    return { status: 200, body: { messages: page.map((n) => message(n, { conversation_id: conv })), has_more: page.length < all.length } };
  });
}

async function opened(total: number) {
  const ctx = setup();
  writeCheckpoint(ME, 5, ctx.storage);
  paged(ctx.server, total);
  ctx.ds.open?.(CONV);
  await settle();
  return ctx;
}

/** before_seq 요청만 release() 전까지 붙잡는다. sent는 서버 도달 전(보낸 시점)의 before_seq 값. */
async function gated(total: number) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const box: { server?: FakeServer } = {};
  const sent: string[] = [];
  const fetch = (...args: Parameters<FakeServer['fetch']>) => {
    const s = box.server as FakeServer;
    const before = /before_seq=(\d+)/.exec(String(args[0]))?.[1];
    if (before === undefined) return s.fetch(...args);
    sent.push(before);
    return gate.then(() => s.fetch(...args));
  };
  const ctx = setup({ fetch });
  box.server = ctx.server;
  writeCheckpoint(ME, 5, ctx.storage);
  paged(ctx.server, total);
  ctx.ds.open?.(CONV);
  await settle();
  return { ...ctx, sent, release: () => release() };
}

describe('조건까지 이전 페이지(reachOlder)', () => {
  it('원문 250개·대상 seq 30: 첫 페이지 151..250 → before_seq=151·51 연쇄 2건 → reached, 대상이 snapshot에', async () => {
    const { server, ds } = await opened(250);
    expect(roots(ds)[0]).toBe(151);
    expect(await ds.reachOlder?.(CONV, has(30))).toBe('reached');
    expect(befores(server)).toEqual(['151', '51']);
    expect(roots(ds)).toContain(30);
    expect(roots(ds)).toEqual(Array.from({ length: 250 }, (_, i) => i + 1));
  });

  it('상한: maxPages=1이면 before_seq 정확히 1건 뒤 limit', async () => {
    const { server, ds } = await opened(250);
    expect(await ds.reachOlder?.(CONV, has(30), 1)).toBe('limit');
    expect(befores(server)).toEqual(['151']);
    expect(roots(ds)).not.toContain(30);
    expect(ds.getSnapshot().olderHistory?.state).toBe('idle');
  });

  it('첫 before_seq 응답이 네트워크 오류 → error, olderHistory error, 이후 요청 0건(자동 재시도 없음)', async () => {
    const { server, ds } = await opened(250);
    server.on(`GET /api/conversations/${CONV}/messages`, () => 'network');
    expect(await ds.reachOlder?.(CONV, has(30))).toBe('error');
    expect(ds.getSnapshot().olderHistory).toEqual({ conversationId: CONV, state: 'error', failure: { status: 'network' } });
    expect(requests(server)).toHaveLength(2);
    // 이미 error면 요청 없이 error.
    expect(await ds.reachOlder?.(CONV, has(30))).toBe('error');
    await settle();
    expect(requests(server)).toHaveLength(2);
  });

  it('요청 중 대화 전환 → cancelled, 응답 뒤 before_seq 추가 요청 0건', async () => {
    const { ds, sent, release } = await gated(250);
    const p = ds.reachOlder?.(CONV, has(30));
    await settle();
    expect(sent).toEqual(['151']);
    ds.open?.(null);
    release();
    expect(await p).toBe('cancelled');
    await settle();
    expect(sent).toEqual(['151']);
  });

  it('다른 대화로 전환해도 cancelled', async () => {
    const { server, ds, sent, release } = await gated(250);
    const OTHER = U(11);
    server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: [summary(), summary({ id: OTHER, name: 'b' })], next_cursor: null } }));
    paged(server, 3, OTHER);
    const p = ds.reachOlder?.(CONV, has(30));
    await settle();
    ds.open?.(OTHER);
    release();
    expect(await p).toBe('cancelled');
    await settle();
    expect(sent).toEqual(['151']);
  });

  it('이미 조건 충족 → reached, before_seq 0건', async () => {
    const { server, ds } = await opened(250);
    expect(await ds.reachOlder?.(CONV, has(200))).toBe('reached');
    expect(befores(server)).toEqual([]);
  });

  it('이력을 다 받았는데(has_more=false) 대상 없음 → done, before_seq 0건', async () => {
    const { server, ds } = await opened(30);
    expect(ds.getSnapshot().olderHistory?.state).toBe('done');
    expect(await ds.reachOlder?.(CONV, has(999))).toBe('done');
    expect(befores(server)).toEqual([]);
  });

  it('끝까지 받아도 대상 없음 → done', async () => {
    const { server, ds } = await opened(250);
    expect(await ds.reachOlder?.(CONV, () => false)).toBe('done');
    expect(befores(server)).toEqual(['151', '51']);
  });

  it('첫 이력 응답 전 → cancelled, 요청 0건', async () => {
    const { server, ds, storage } = setup();
    writeCheckpoint(ME, 5, storage);
    paged(server, 250);
    ds.open?.(CONV);
    expect(await ds.reachOlder?.(CONV, has(30))).toBe('cancelled');
    await settle();
    expect(befores(server)).toEqual([]);
  });

  it('기본 상한은 HISTORY_REACH_MAX_PAGES(10): 원문 1,200개·대상 seq 1 → before_seq 10건 뒤 limit', async () => {
    const { server, ds } = await opened(1200);
    expect(await ds.reachOlder?.(CONV, has(1))).toBe('limit');
    expect(befores(server)).toHaveLength(HISTORY_REACH_MAX_PAGES);
    expect(roots(ds)).not.toContain(1);
  });

  it('요청 중 전환 후 복귀한 새 reachOlder는 옛 연쇄를 기다리지 않는다', async () => {
    const { ds, sent, release } = await gated(250);
    const p1 = ds.reachOlder?.(CONV, has(30));
    await settle();
    ds.open?.(null);
    ds.open?.(CONV);
    await settle();
    const p2 = ds.reachOlder?.(CONV, has(30));
    await settle();
    expect(sent).toEqual(['151', '151']);
    release();
    expect(await p1).toBe('cancelled');
    expect(await p2).toBe('reached');
  });

  it('겹침: loadOlder와 reachOlder 동시 → 첫 페이지 before_seq 요청 1건(중복 없음) → reached', async () => {
    const { ds, sent, release } = await gated(250);
    ds.loadOlder?.(CONV);
    const p = ds.reachOlder?.(CONV, has(30));
    await settle();
    expect(sent).toEqual(['151']);
    release();
    expect(await p).toBe('reached');
    expect(sent).toEqual(['151', '51']);
  });

  it('reachOlder 동시 2회 → 둘 다 끝나고 요청 중복 없음', async () => {
    const { server, ds } = await opened(250);
    const a = ds.reachOlder?.(CONV, has(120));
    const b = ds.reachOlder?.(CONV, has(30));
    expect(await Promise.all([a, b])).toEqual(['reached', 'reached']);
    expect(befores(server)).toEqual(['151', '51']);
  });

  it('같은 조건 동시 2회도 중복 요청 없음', async () => {
    const { server, ds } = await opened(250);
    const [a, b] = await Promise.all([ds.reachOlder?.(CONV, has(30)), ds.reachOlder?.(CONV, has(30))]);
    expect([a, b]).toEqual(['reached', 'reached']);
    expect(befores(server)).toEqual(['151', '51']);
  });

  it('요청 중 전환 후 복귀하면 loadOlder는 새 before_seq 요청을 보낸다(옛 진행 중 요청에 묶이지 않음)', async () => {
    const { ds, sent } = await gated(250);
    ds.loadOlder?.(CONV);
    await settle();
    expect(sent).toEqual(['151']);
    ds.open?.(null);
    ds.open?.(CONV);
    await settle();
    ds.loadOlder?.(CONV);
    await settle();
    expect(sent).toEqual(['151', '151']);
  });
});

describe('snapshot 재구성 틈(floor 없음·첫 이력 재조회 중)', () => {
  it('그 틈에 시작한 reach는 새 첫 페이지를 기다린 뒤 이어 받는다 — 진전 없음 done으로 끝나지 않는다', async () => {
    let hold = false;
    let release: () => void = () => undefined;
    const box: { server?: FakeServer } = {};
    const fetch = (...args: Parameters<FakeServer['fetch']>) => {
      const s = box.server as FakeServer;
      if (hold && String(args[0]).includes('/messages?limit=')) {
        hold = false;
        return new Promise<Awaited<ReturnType<FakeServer['fetch']>>>((r) => (release = () => r(s.fetch(...args))));
      }
      return s.fetch(...args);
    };
    const ctx = setup({ fetch });
    box.server = ctx.server;
    writeCheckpoint(ME, 5, ctx.storage);
    paged(ctx.server, 250);
    ctx.ds.open?.(CONV);
    await settle();
    ctx.server.on('GET /api/sync', (url) =>
      url.searchParams.get('after') === '5'
        ? { status: 410 }
        : { status: 200, body: { changes: [], through_cursor: 40, scanned_through: 40, has_more: false, next_cursor: 40 } },
    );
    ctx.server.on('GET /api/sync/snapshot', () => ({ status: 200, body: { snapshot_cursor: 30, conversation_id: CONV, messages: [message(250)], has_more: false, next_before_seq: null } }));
    hold = true;
    expect(await ctx.ds.resume()).toBe(true);
    // 첫 페이지 재조회가 붙잡혀 floor가 비어 있다(loadedHistory는 그대로).
    expect(ctx.ds.getSnapshot().loadedHistory).toBe(CONV);
    let outcome: string | undefined;
    void ctx.ds.reachOlder?.(CONV, has(30)).then((o) => (outcome = o));
    await settle();
    expect(outcome).toBeUndefined();
    const before = befores(ctx.server).length;
    release();
    await settle(12);
    expect(outcome).toBe('reached');
    expect(befores(ctx.server).slice(before)).toEqual(['151', '51']);
  });
});
