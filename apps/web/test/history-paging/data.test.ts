/** CMP-06 위로 스크롤 → 이전 페이지(before_seq, roots_only) — http-source 데이터 계약(FR-MSG-04 웹 측). */
import { describe, expect, it } from 'vitest';
import { writeCheckpoint } from '../../src/features/sync';
import { CONV, ME, U, flush, message, setup, summary, type FakeServer } from '../sync/fake-server.js';

const settle = async (n = 6) => {
  for (let i = 0; i < n; i += 1) await flush();
};

const HISTORY = '/messages';
const requests = (server: FakeServer, conv = CONV) => server.log.filter((l) => l.startsWith(`GET /api/conversations/${conv}${HISTORY}`));

/** seq 1..total 원문 대화. before_seq 이전(없으면 끝) 최신 limit개를 오름차순으로, has_more 포함. */
function paged(server: FakeServer, total: number, extra: (n: number) => Record<string, unknown> = () => ({}), conv = CONV) {
  server.on(`GET /api/conversations/${conv}/messages`, (url) => {
    const before = Number(url.searchParams.get('before_seq') ?? total + 1);
    const limit = Number(url.searchParams.get('limit'));
    const all = Array.from({ length: Math.min(total, before - 1) }, (_, i) => i + 1);
    const page = all.slice(-limit);
    return { status: 200, body: { messages: page.map((n) => message(n, { conversation_id: conv, ...extra(n) })), has_more: page.length < all.length } };
  });
}

const roots = (ds: ReturnType<typeof setup>['ds'], conv = CONV) =>
  ds.getSnapshot().messages.filter((m) => m.conversationId === conv && m.rootId === undefined).map((m) => m.seq);

async function opened(total: number, extra?: (n: number) => Record<string, unknown>) {
  const ctx = setup();
  writeCheckpoint(ME, 5, ctx.storage);
  paged(ctx.server, total, extra);
  ctx.ds.open?.(CONV);
  await settle();
  return ctx;
}

/** before_seq 요청만 release() 전까지 붙잡는 fetch(FakeServer 핸들러는 동기라 응답 지연을 여기서 만든다). */
async function gated(total: number) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const box: { server?: FakeServer } = {};
  const fetch = (...args: Parameters<FakeServer['fetch']>) => {
    const s = box.server as FakeServer;
    return String(args[0]).includes('before_seq=') ? gate.then(() => s.fetch(...args)) : s.fetch(...args);
  };
  const ctx = setup({ fetch });
  box.server = ctx.server;
  writeCheckpoint(ME, 5, ctx.storage);
  paged(ctx.server, total);
  ctx.ds.open?.(CONV);
  await settle();
  return { ...ctx, release: () => release() };
}

describe('이전 페이지(loadOlder)', () => {
  it('원문 150개: 첫 요청은 before_seq 없음 → loadOlder는 첫 페이지 최소 seq로 → 150개 오름차순·중복 0, 그 뒤 done', async () => {
    const { server, ds } = await opened(150);
    expect(requests(server)).toEqual([`GET /api/conversations/${CONV}/messages?limit=100&roots_only=true`]);
    expect(roots(ds)).toHaveLength(100);
    expect(ds.getSnapshot().olderHistory).toEqual({ conversationId: CONV, state: 'idle' });
    ds.loadOlder?.(CONV);
    expect(ds.getSnapshot().olderHistory?.state).toBe('loading');
    await settle();
    expect(requests(server)[1]).toBe(`GET /api/conversations/${CONV}/messages?before_seq=51&limit=100&roots_only=true`);
    const seqs = roots(ds);
    expect(seqs).toHaveLength(150);
    expect(seqs).toEqual(Array.from({ length: 150 }, (_, i) => i + 1));
    expect(ds.getSnapshot().olderHistory?.state).toBe('done');
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server)).toHaveLength(2);
  });

  it('sync가 원문 10을 접어도 이력 floor 51로 이어서 1..150 연속', async () => {
    const { server, ds } = await opened(150);
    server.on('GET /api/sync', () => ({ status: 200, body: { changes: [{ type: 'message.updated', change_id: 6, conversation_id: CONV, message: message(10) }], through_cursor: 6, scanned_through: 6, has_more: false, next_cursor: 6 } }));
    expect(await ds.resume()).toBe(true);
    expect(roots(ds)).toContain(10);
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server)[1]).toContain('before_seq=51&');
    expect(roots(ds)).toEqual(Array.from({ length: 150 }, (_, i) => i + 1));
  });

  it('floor는 방문 단위: 재방문 첫 페이지 351..450이면 이전 방문 floor 151이 아니라 before_seq=351', async () => {
    const { server, ds } = await opened(350);
    ds.loadOlder?.(CONV);
    await settle();
    ds.open?.(null);
    paged(server, 450);
    ds.open?.(CONV);
    await settle();
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server).at(-1)).toContain('before_seq=351&');
  });

  it('리뷰 재현: 나가 있는 동안 151..300(sync·replay 없음) → 재방문 첫 페이지 201..300 → before_seq=201로 틈 151..200을 채워 1..300 연속·중복 0', async () => {
    const { server, ds } = await opened(150);
    expect(roots(ds)[0]).toBe(51);
    ds.open?.(null);
    paged(server, 300);
    ds.open?.(CONV);
    await settle();
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server).at(-1)).toContain('before_seq=201&');
    expect(roots(ds)).toEqual(Array.from({ length: 250 }, (_, i) => i + 51));
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server).at(-1)).toContain('before_seq=101&');
    expect(roots(ds)).toEqual(Array.from({ length: 300 }, (_, i) => i + 1));
    expect(ds.getSnapshot().olderHistory?.state).toBe('done');
  });

  it('재방문 때 done은 첫 페이지 has_more로 다시 정한다(지난 방문 done이 남지 않음)', async () => {
    const { server, ds } = await opened(30);
    expect(ds.getSnapshot().olderHistory?.state).toBe('done');
    ds.open?.(null);
    paged(server, 150);
    ds.open?.(CONV);
    await settle();
    expect(ds.getSnapshot().olderHistory?.state).toBe('idle');
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server).at(-1)).toContain('before_seq=51&');
  });

  it('첫 페이지 네트워크 오류 → error(failure) → loadOlder(다시 시도)는 before_seq 없는 첫 페이지 1건 → idle', async () => {
    const { server, ds, storage } = setup();
    writeCheckpoint(ME, 5, storage);
    server.on(`GET /api/conversations/${CONV}/messages`, () => 'network');
    ds.open?.(CONV);
    await settle();
    expect(ds.getSnapshot().olderHistory).toEqual({ conversationId: CONV, state: 'error', failure: { status: 'network' } });
    paged(server, 150);
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server)).toHaveLength(2);
    expect(requests(server)[1]).toBe(`GET /api/conversations/${CONV}/messages?limit=100&roots_only=true`);
    expect(ds.getSnapshot().olderHistory?.state).toBe('idle');
    expect(roots(ds)).toHaveLength(100);
  });

  it('floor가 내려가지 않는 응답(같은 페이지 반복)은 done — 무한 재요청 방어', async () => {
    const { server, ds } = await opened(150);
    server.on(`GET /api/conversations/${CONV}/messages`, () => ({ status: 200, body: { messages: [message(51), message(52)], has_more: true } }));
    ds.loadOlder?.(CONV);
    await settle();
    expect(ds.getSnapshot().olderHistory?.state).toBe('done');
  });

  it('옛 첫 페이지 has_more=false는 재방문 새 세대 floor·done·loadedHistory 불변', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const box: { server?: FakeServer } = {};
    let first = true;
    const ctx = setup({ fetch: async (...args) => {
      if (String(args[0]).includes('/messages?') && first) {
        first = false;
        await gate;
        return new Response(JSON.stringify({ messages: [message(1)], has_more: false }), { status: 200 });
      }
      return (box.server as FakeServer).fetch(...args);
    } });
    box.server = ctx.server;
    paged(ctx.server, 150);
    ctx.ds.open?.(CONV);
    await settle();
    ctx.ds.open?.(null);
    ctx.ds.open?.(CONV);
    await settle();
    const loaded = ctx.ds.getSnapshot().loadedHistory;
    release();
    await settle();
    expect(ctx.ds.getSnapshot().loadedHistory).toBe(loaded);
    expect(ctx.ds.getSnapshot().olderHistory?.state).toBe('idle');
    ctx.ds.loadOlder?.(CONV);
    await settle();
    expect(requests(ctx.server).at(-1)).toContain('before_seq=51&');
  });

  it('계약 위반 200 {}는 error·재시도 가능·unhandled rejection 0', async () => {
    const { server, ds } = await opened(150);
    const errors: unknown[] = [];
    const rejected = (e: unknown) => { errors.push(e); };
    process.on('unhandledRejection', rejected);
    try {
      server.on(`GET /api/conversations/${CONV}/messages`, () => ({ status: 200, body: {} }));
      ds.loadOlder?.(CONV);
      await settle();
      expect(ds.getSnapshot().olderHistory?.state).toBe('error');
      paged(server, 150);
      ds.loadOlder?.(CONV);
      await settle();
      expect(roots(ds)).toHaveLength(150);
      expect(errors).toEqual([]);
    } finally { process.off('unhandledRejection', rejected); }
  });

  it('첫 페이지 계약 위반도 loadedHistory 완료로 처리', async () => {
    const { server, ds } = setup();
    server.on(`GET /api/conversations/${CONV}/messages`, () => ({ status: 200, body: {} }));
    ds.open?.(CONV);
    await settle();
    expect(ds.getSnapshot().loadedHistory).toBe(CONV);
  });

  it('첫 페이지 has_more=false면 처음부터 done — loadOlder 요청 0건', async () => {
    const { server, ds } = await opened(30);
    expect(ds.getSnapshot().olderHistory?.state).toBe('done');
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server)).toHaveLength(1);
  });

  it('동시 loadOlder 2회 → 요청 1건', async () => {
    const { server, ds } = await opened(250);
    ds.loadOlder?.(CONV);
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server)).toHaveLength(2);
    expect(ds.getSnapshot().olderHistory?.state).toBe('idle');
    // 대조: 한 번 끝난 뒤에는 다음 페이지를 받는다.
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server)[2]).toContain('before_seq=51&');
  });

  it('첫 이력 응답 전에는 요청하지 않는다', async () => {
    const { server, ds, storage } = setup();
    writeCheckpoint(ME, 5, storage);
    paged(server, 150);
    ds.open?.(CONV);
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server)).toHaveLength(1);
  });

  it('요청 중 대화 전환 → 늦은 응답은 fold·olderHistory를 바꾸지 않는다', async () => {
    const { server, ds, release } = await gated(150);
    const OTHER = U(11);
    server.on('GET /api/conversations', () => ({ status: 200, body: { conversations: [summary(), summary({ id: OTHER, name: 'b' })], next_cursor: null } }));
    paged(server, 3, () => ({}), OTHER);
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server)).toHaveLength(1);
    ds.open?.(OTHER);
    await settle();
    release();
    await settle();
    expect(requests(server)[1]).toContain('before_seq=51&');
    expect(roots(ds, CONV)).toHaveLength(100);
    expect(ds.getSnapshot().olderHistory).toEqual({ conversationId: OTHER, state: 'done' });
    // 돌아오면 그 대화는 idle(진행 중이던 loading이 남지 않음).
    ds.open?.(CONV);
    await settle();
    expect(ds.getSnapshot().olderHistory?.state).toBe('idle');
  });

  it('요청 중 410 snapshot 재구성 → 늦은 응답은 새 fold·상태를 바꾸지 않는다', async () => {
    const { server, ds, release } = await gated(150);
    server.on('GET /api/sync', (url) =>
      url.searchParams.get('after') === '5'
        ? { status: 410 }
        : { status: 200, body: { changes: [], through_cursor: 40, scanned_through: 40, has_more: false, next_cursor: 40 } },
    );
    server.on('GET /api/sync/snapshot', () => ({ status: 200, body: { snapshot_cursor: 30, conversation_id: CONV, messages: [message(150)], has_more: false, next_before_seq: null } }));
    ds.loadOlder?.(CONV);
    await settle();
    expect(ds.getSnapshot().olderHistory?.state).toBe('loading');
    expect(await ds.resume()).toBe(true);
    release();
    await settle();
    expect(requests(server)[1]).not.toContain('before_seq=');
    expect(roots(ds)).toEqual(Array.from({ length: 100 }, (_, i) => i + 51));
    expect(ds.getSnapshot().olderHistory?.state).toBe('idle');
  });

  it('410 답글만 있는 snapshot 뒤 현재 원문 재조회로 floor 복구·loadedHistory 유지', async () => {
    const { server, ds } = await opened(150);
    const seen: (string | null | undefined)[] = [];
    ds.subscribe(() => { seen.push(ds.getSnapshot().loadedHistory); });
    server.on('GET /api/sync', (url) => url.searchParams.get('after') === '5' ? { status: 410 } : { status: 200, body: { changes: [], through_cursor: 40, scanned_through: 40, has_more: false, next_cursor: 40 } });
    server.on('GET /api/sync/snapshot', () => ({ status: 200, body: { snapshot_cursor: 30, conversation_id: CONV, messages: [message(151, { thread_root_id: U(250), root_reply_count: null })], has_more: false, next_before_seq: null } }));
    expect(await ds.resume()).toBe(true);
    expect(requests(server)).toHaveLength(2);
    expect(seen.every((id) => id === CONV)).toBe(true);
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server).at(-1)).toContain('before_seq=51&');
    expect(roots(ds)).toHaveLength(150);
  });

  it('네트워크 오류 → error(failure) → 다시 loadOlder → 성공', async () => {
    const { server, ds } = await opened(150);
    const ok = server.routes.get(`GET /api/conversations/${CONV}/messages`);
    server.on(`GET /api/conversations/${CONV}/messages`, () => 'network');
    ds.loadOlder?.(CONV);
    await settle();
    expect(ds.getSnapshot().olderHistory).toEqual({ conversationId: CONV, state: 'error', failure: { status: 'network' } });
    if (ok !== undefined) server.on(`GET /api/conversations/${CONV}/messages`, ok);
    ds.loadOlder?.(CONV);
    await settle();
    expect(roots(ds)).toHaveLength(150);
    expect(ds.getSnapshot().olderHistory?.state).toBe('done');
  });

  it('최소 seq 원문이 삭제 자리표시자여도 커서는 그 seq', async () => {
    const { server, ds } = await opened(150, (n) => (n === 51 ? { deleted_at: '2026-11-07T00:00:01Z', body: '' } : {}));
    expect(ds.getSnapshot().messages.find((m) => m.seq === 51)?.deleted).toBe(true);
    ds.loadOlder?.(CONV);
    await settle();
    expect(requests(server)[1]).toContain('before_seq=51&');
  });

  it('스냅숏 비교: 상태가 그대로면 olderHistory 객체를 다시 만들지 않는다', async () => {
    const { ds } = await opened(150);
    const a = ds.getSnapshot().olderHistory;
    ds.markRead?.(CONV, null, 1);
    expect(ds.getSnapshot().olderHistory).toBe(a);
  });
});
