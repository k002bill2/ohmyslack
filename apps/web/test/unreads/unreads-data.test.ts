/** FR-MSG-14 웹 데이터 계층: 안 읽은 원문 조회(listUnread)·명시적 읽음 표시(markReadUpTo)·Space.lastReadSeq. 참고 출처: 일반 관념. */
import { describe, expect, it } from 'vitest';
import { CONV, ME, flush, message, setup, summary } from '../sync/fake-server.js';

const settle = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await flush();
};

function withUnread() {
  const h = setup();
  h.server.on('GET /api/conversations', () => ({
    status: 200,
    body: { conversations: [summary({ last_seq: 6, last_read_seq: 3, unread_count: 1 })], next_cursor: null },
  }));
  h.server.on(`GET /api/conversations/${CONV}/messages`, () => ({
    status: 200,
    body: {
      messages: [message(4), message(5, { author_id: ME }), message(6, { body: null, deleted_at: '2026-11-07T00:00:00Z' })],
      has_more: false,
    },
  }));
  const puts: unknown[] = [];
  h.server.on('PUT /api/read-state', (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { last_read_seq: number };
    puts.push(body);
    return { status: 200, body: { conversation_id: CONV, thread_root_id: null, last_read_seq: body.last_read_seq } };
  });
  return { ...h, puts };
}

describe('FR-MSG-14 데이터 계층', () => {
  it('Space에 병합된 읽음 위치(lastReadSeq)를 싣는다', async () => {
    const h = withUnread();
    await h.ds.resume();
    await settle();
    expect(h.ds.getSnapshot().spaces[0]?.lastReadSeq).toBe(3);
  });

  it('listUnread는 after_seq로 조회하고 내 글·삭제된 글을 뺀 원문만 오래된 순으로 준다', async () => {
    const h = withUnread();
    await h.ds.resume();
    await settle();
    const result = await h.ds.listUnread!(CONV, 3);
    expect(h.server.log.some((l) => l.startsWith(`GET /api/conversations/${CONV}/messages?`) && l.includes('after_seq=3'))).toBe(true);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.messages.map((m) => m.seq)).toEqual([4]);
    expect(result.value.messages[0]?.author).toBe('B');
  });

  it('markReadUpTo는 열린 대화가 아니어도 PUT /api/read-state를 그 seq로 1회 보내고 읽음 위치를 올린다', async () => {
    const h = withUnread();
    await h.ds.resume();
    await settle();
    const result = await h.ds.markReadUpTo!(CONV, 4);
    await settle();
    expect(result.ok).toBe(true);
    expect(h.puts).toEqual([{ conversation_id: CONV, thread_root_id: null, last_read_seq: 4 }]);
    expect(h.ds.getSnapshot().spaces[0]?.lastReadSeq).toBe(4);
    // 이미 그 위치 이하면 다시 보내지 않는다(단조).
    await h.ds.markReadUpTo!(CONV, 4);
    await settle();
    expect(h.puts).toHaveLength(1);
  });
});
