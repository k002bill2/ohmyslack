/** FR-MSG-12 웹 데이터 계층: 저장 ID 집합·토글·saved.changed·삭제 프레임·재조회(시작·resume·410). */
import { describe, expect, it } from 'vitest';
import { writeCheckpoint } from '../../src/features/sync';
import { CONV, ME, U, flush, message, setup } from '../sync/fake-server.js';

const M1 = U(101);
const M2 = U(102);
const settle = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await flush();
};
const idsCalls = (log: readonly string[]) => log.filter((l) => l === 'GET /api/saved/ids').length;
const savedOf = (ds: ReturnType<typeof setup>['ds']) => [...(ds.getSnapshot().savedIds ?? [])].sort();

function withIds(ids: readonly string[]) {
  const h = setup();
  let current = [...ids];
  h.server.on('GET /api/saved/ids', () => ({ status: 200, body: { message_ids: current } }));
  return { ...h, setIds: (next: readonly string[]) => (current = [...next]) };
}

describe('saved ids 재조회', () => {
  it('시작(resume 성공) 뒤 GET /api/saved/ids로 저장 표시를 맞춘다', async () => {
    const h = withIds([M1]);
    h.ds.open?.(CONV);
    expect(await h.ds.resume()).toBe(true);
    await settle();
    expect(idsCalls(h.server.log)).toBe(1);
    expect(savedOf(h.ds)).toEqual([M1]);
  });

  it('재연결 복귀(resume) 성공마다 다시 조회해 다른 기기 변경을 반영한다', async () => {
    const h = withIds([M1]);
    await h.ds.resume();
    await settle();
    h.setIds([M2]);
    await h.ds.resume();
    await settle();
    expect(idsCalls(h.server.log)).toBe(2);
    expect(savedOf(h.ds)).toEqual([M2]);
  });

  it('410 snapshot 재초기화 뒤에도 ids를 다시 받는다', async () => {
    const h = withIds([M2]);
    writeCheckpoint(ME, 1, h.storage);
    h.server.on('GET /api/sync', (url) =>
      url.searchParams.get('after') === '1'
        ? { status: 410 }
        : { status: 200, body: { changes: [], through_cursor: 40, scanned_through: 40, has_more: false, next_cursor: 40 } },
    );
    h.server.on('GET /api/sync/snapshot', () => ({ status: 200, body: { snapshot_cursor: 30, conversation_id: CONV, messages: [message(1)], has_more: false, next_before_seq: null } }));
    h.ds.open?.(CONV);
    expect(await h.ds.resume()).toBe(true);
    await settle();
    expect(h.server.log.indexOf('GET /api/saved/ids')).toBeGreaterThan(h.server.log.indexOf(`GET /api/sync/snapshot?conversation_id=${CONV}`));
    expect(savedOf(h.ds)).toEqual([M2]);
  });
});

describe('saved.changed·삭제 프레임', () => {
  it('saved.changed는 그 메시지만 바꾸고 다른 메시지는 그대로 둔다', async () => {
    const h = withIds([M1]);
    h.ds.open?.(CONV);
    await h.ds.resume();
    await settle();
    h.server.socket.push({ type: 'saved.changed', message_id: M2, saved: true, saved_at: '2026-12-02T00:00:00Z' });
    expect(savedOf(h.ds)).toEqual([M1, M2].sort());
    h.server.socket.push({ type: 'saved.changed', message_id: M1, saved: false, saved_at: null });
    expect(savedOf(h.ds)).toEqual([M2]);
  });

  it('message.deleted 프레임을 받으면 저장 집합에서 뺀다', async () => {
    const h = withIds([M1]);
    h.ds.open?.(CONV);
    await h.ds.resume();
    await settle();
    h.server.socket.push({ type: 'message.deleted', conversation_id: CONV, change_id: 50, message_id: M1, seq: 1, deleted_at: '2026-12-02T00:00:00Z' });
    expect(savedOf(h.ds)).toEqual([]);
  });
});

describe('save/unsave', () => {
  it('2xx 뒤에만 반영(낙관적 표시 0), 404면 집합에서 뺀다, 409는 실패로 돌려준다', async () => {
    const h = withIds([]);
    await h.ds.resume();
    await settle();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.server.on(`PUT /api/messages/${M1}/saved`, () => ({ status: 200, body: { message_id: M1, saved: true, saved_at: '2026-12-02T00:00:00Z' } }));
    const p = h.ds.save!(M1);
    expect(savedOf(h.ds)).toEqual([]);
    release();
    await gate;
    expect(await p).toEqual({ ok: true, value: null });
    expect(savedOf(h.ds)).toEqual([M1]);
    h.server.on(`DELETE /api/messages/${M1}/saved`, () => ({ status: 404, body: { error: { code: 'not_found' } } }));
    const r = await h.ds.unsave!(M1);
    expect(r.ok).toBe(false);
    expect(savedOf(h.ds)).toEqual([]);
    h.server.on(`PUT /api/messages/${M2}/saved`, () => ({ status: 409, body: { error: { code: 'saved_limit', message: 'x' } } }));
    expect(await h.ds.save!(M2)).toMatchObject({ ok: false, status: 409, code: 'saved_limit' });
  });

  it('「더 보기」: listSaved(cursor)는 받은 next_cursor를 그대로 돌려보낸다', async () => {
    const h = withIds([]);
    await h.ds.resume();
    h.server.on('GET /api/saved', () => ({ status: 200, body: { items: [], next_cursor: null } }));
    const first = await h.ds.listSaved!(null);
    expect(first).toEqual({ ok: true, value: { items: [], nextCursor: null } });
    await h.ds.listSaved!('opaque:cursor/1');
    expect(h.server.log).toContain('GET /api/saved?cursor=opaque%3Acursor%2F1&limit=30');
  });
});
