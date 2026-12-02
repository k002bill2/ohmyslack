/** SEC-r1 P1: 대화 삭제 확정(conversation.deleted) 뒤 저장 ID 집합을 서버 기준으로 다시 맞춘다. 참고 출처: 일반 관념. */
import { describe, expect, it } from 'vitest';
import { CONV, U, flush, setup } from '../sync/fake-server.js';

const M1 = U(101);
const settle = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await flush();
};

describe('saved ids — 대화 삭제', () => {
  it('conversation.deleted 프레임이면 GET /api/saved/ids를 다시 받아 그 대화 저장 ID를 뺀다', async () => {
    const h = setup();
    let current: string[] = [M1];
    h.server.on('GET /api/saved/ids', () => ({ status: 200, body: { message_ids: current } }));
    await h.ds.resume();
    await settle();
    expect([...(h.ds.getSnapshot().savedIds ?? [])]).toEqual([M1]);
    current = [];
    h.server.socket.push({ type: 'conversation.deleted', conversation_id: CONV });
    await settle();
    expect(h.server.log.filter((l) => l === 'GET /api/saved/ids')).toHaveLength(2);
    expect([...(h.ds.getSnapshot().savedIds ?? [])]).toEqual([]);
  });
});
