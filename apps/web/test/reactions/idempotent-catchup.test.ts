/** rx-fix3(SEC2 FAIL): 멱등(change_id null) 반응 응답은 fold에 직접 병합하지 않고 버전 있는 catch-up으로 수렴한다(B4). */
import { describe, expect, it } from 'vitest';
import { writeCheckpoint } from '../../src/features/sync';
import { CONV, ME, PEER, U, flush, message, setup, type FakeServer } from '../sync/fake-server.js';

const M1 = U(101);
const M2 = U(102);
const R0 = [{ emoji: '👀', count: 1, user_ids: [PEER] }];
const R1 = [{ emoji: '👍', count: 1, user_ids: [ME] }];
const R2 = [{ emoji: '👍', count: 2, user_ids: [ME, PEER] }];
const R3 = [{ emoji: '✅', count: 1, user_ids: [PEER] }];

const settle = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await flush();
};

type Deferred = { readonly path: string; resolve: (body: unknown) => void };

/** 반응 쓰기(PUT/DELETE …/reactions/…)만 보류하는 fetch. 나머지는 가짜 서버로. */
function harness() {
  const held: Deferred[] = [];
  const ref: { server?: FakeServer } = {};
  const fetch = (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input, 'https://oms.test');
    if (/\/reactions\//.test(url.pathname)) {
      return new Promise((res) => {
        held.push({ path: url.pathname, resolve: (body) => res(new Response(JSON.stringify(body), { status: 200 })) });
      });
    }
    if (ref.server === undefined) throw new Error('server not ready');
    return ref.server.fetch(input, init);
  };
  const w = setup({ fetch });
  ref.server = w.server;
  return { ...w, held };
}

const syncCalls = (log: readonly string[]) => log.filter((l) => l.startsWith('GET /api/sync?')).length;
const reactionsOf = (ds: { getSnapshot(): { messages: readonly { id: string; reactions?: unknown }[] } }, id: string) =>
  ds.getSnapshot().messages.find((m) => m.id === id)?.reactions;
const nullReply = (id: string, reactions: unknown) => ({ message_id: id, change_id: null, reactions });

/** checkpoint 5 → sync가 m1(반응 R0, change 5)을 준 상태로 연결. */
async function connected(extra: readonly ReturnType<typeof message>[] = []) {
  const h = harness();
  writeCheckpoint(ME, 5, h.storage);
  let afterSync: unknown = null;
  h.server.on('GET /api/sync', (url) => {
    const after = Number(url.searchParams.get('after'));
    if (after === 5) {
      const changes = [{ change_id: 6, message: message(1, { reactions: R0 }) }, ...extra.map((m, i) => ({ change_id: 7 + i, message: m }))];
      return { status: 200, body: { changes, through_cursor: 9, scanned_through: 9, has_more: false, next_cursor: 9 } };
    }
    return { status: 200, body: afterSync ?? { changes: [], through_cursor: after, scanned_through: after, has_more: false, next_cursor: after } };
  });
  h.ds.open?.(CONV);
  expect(await h.ds.resume()).toBe(true);
  return { ...h, setAfterSync: (b: unknown) => (afterSync = b) };
}

describe('rx-fix3 멱등(null) 반응 응답 — 직접 병합 없이 catch-up', () => {
  it('1. 같은 since의 A·B: R2 null → R1 null 순서여도 R1으로 되돌지 않고, 이후 sync(최신)로 수렴', async () => {
    const h = await connected();
    expect(reactionsOf(h.ds, M1)).toEqual(R0);
    const a = h.ds.react!(M1, '👍', true);
    const b = h.ds.react!(M1, '✅', true);
    await settle(2);
    expect(h.held).toHaveLength(2);
    h.setAfterSync({ changes: [{ change_id: 20, message: message(1, { reactions: R2 }) }], through_cursor: 20, scanned_through: 20, has_more: false, next_cursor: 20 });
    h.held[1]!.resolve(nullReply(M1, R2));
    await b;
    expect(reactionsOf(h.ds, M1)).not.toEqual(R1);
    h.held[0]!.resolve(nullReply(M1, R1));
    await a;
    expect(reactionsOf(h.ds, M1)).not.toEqual(R1);
    await settle();
    expect(reactionsOf(h.ds, M1)).toEqual(R2);
  });

  it('2. 버전 0 요청 보류 → 410 재초기화(snapshot R2) → 과거 null R1 도착: R2 유지', async () => {
    const h = harness();
    let phase: 'init' | 'gone' | 'after' = 'init';
    h.server.on('GET /api/sync', (url) => {
      const after = Number(url.searchParams.get('after'));
      if (phase === 'gone' && after === 0) return { status: 410 };
      return { status: 200, body: { changes: [], through_cursor: after, scanned_through: after, has_more: false, next_cursor: after } };
    });
    let snapReactions: unknown = R0;
    h.server.on('GET /api/sync/snapshot', () => ({
      status: 200,
      body: { snapshot_cursor: phase === 'init' ? 0 : 30, conversation_id: CONV, messages: [message(1, { reactions: snapReactions })], has_more: false, next_before_seq: null },
    }));
    h.ds.open?.(CONV);
    expect(await h.ds.resume()).toBe(true);
    expect(reactionsOf(h.ds, M1)).toEqual(R0);
    const a = h.ds.react!(M1, '👍', true);
    await settle(2);
    expect(h.held).toHaveLength(1);
    phase = 'gone';
    snapReactions = R2;
    expect(await h.ds.resume()).toBe(true);
    phase = 'after';
    expect(reactionsOf(h.ds, M1)).toEqual(R2);
    h.held[0]!.resolve(nullReply(M1, R1));
    await a;
    await settle();
    expect(reactionsOf(h.ds, M1)).toEqual(R2);
  });

  it('3. null 응답은 catch-up을 유발하고, 여러 null이 동시에 와도 catch-up은 1개', async () => {
    const h = await connected();
    const before = syncCalls(h.server.log);
    const a = h.ds.react!(M1, '👍', true);
    const b = h.ds.react!(M1, '✅', true);
    await settle(2);
    h.held[0]!.resolve(nullReply(M1, R1));
    h.held[1]!.resolve(nullReply(M1, R2));
    await Promise.all([a, b]);
    await settle();
    expect(syncCalls(h.server.log)).toBe(before + 1);
  });

  it('4. 다른 메시지의 변경은 대상 null 응답 처리(catch-up 수렴)에 영향 없음', async () => {
    const h = await connected([message(2, { reactions: R0 })]);
    const a = h.ds.react!(M1, '👍', true);
    await settle(2);
    h.server.socket.push({ type: 'message.reactions_updated', conversation_id: CONV, change_id: 15, message_id: M2, reactions: R3 });
    h.setAfterSync({ changes: [{ change_id: 16, message: message(1, { reactions: R1 }) }], through_cursor: 16, scanned_through: 16, has_more: false, next_cursor: 16 });
    const before = syncCalls(h.server.log);
    h.held[0]!.resolve(nullReply(M1, R1));
    await a;
    await settle();
    expect(syncCalls(h.server.log)).toBe(before + 1);
    expect(reactionsOf(h.ds, M1)).toEqual(R1);
    expect(reactionsOf(h.ds, M2)).toEqual(R3);
  });
});
