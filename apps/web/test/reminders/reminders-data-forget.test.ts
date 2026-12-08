/** Codex P1(W-35 fix1): 대화 삭제·접근 상실 → 알림 목록에서 그 대화 항목을 바로 빼고, 진행 중·늦은 조회도 되살리지 않는다. 참고 출처: 일반 관념. */
import { describe, expect, it } from 'vitest';
import { createReminderState, toReminderEntry } from '../../src/data/reminders.js';
import type { ReminderItem } from '../../../../packages/shared/src/reminders.js';
import { CONV, U, flush, setup } from '../sync/fake-server.js';

const M1 = U(201);
const M2 = U(202);
const OTHER = U(11);
const settle = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await flush();
};
const item = (id: string, conversationId: string = CONV): ReminderItem => ({
  message_id: id,
  conversation_id: conversationId,
  conversation: { kind: 'channel', name: 'general' },
  root_id: null,
  author_id: U(2),
  body: `본문 ${id}`,
  created_at: '2026-12-07T00:00:00Z',
  edited_at: null,
  attachment_count: 0,
  remind_at: '2026-12-08T00:00:00Z',
  fired_at: null,
});
const toEntry = (i: ReminderItem) => toReminderEntry(i, () => 'B');

describe('FR-MSG-16 대화 삭제 → 알림 목록 정리(데이터 소스)', () => {
  it('conversation.deleted → 그 대화 항목·표지를 바로 뺀다 — 삭제 직후 GET이 실패해도 본문이 남지 않는다', async () => {
    const h = setup();
    let fail = false;
    h.server.on('GET /api/reminders', () => (fail ? { status: 503 } : { status: 200, body: { items: [item(M1), item(M2, OTHER)] } }));
    await h.ds.resume();
    await settle();
    expect(h.ds.getSnapshot().reminderEntries?.map((e) => e.messageId)).toEqual([M1, M2]);
    fail = true;
    h.server.socket.push({ type: 'conversation.deleted', conversation_id: CONV });
    await settle();
    expect(h.ds.getSnapshot().reminderEntries?.map((e) => e.messageId)).toEqual([M2]);
    expect([...(h.ds.getSnapshot().reminders?.keys() ?? [])]).toEqual([M2]);
  });
});

describe('FR-MSG-16 dropConversation — 조회별 오버레이', () => {
  function pendingState() {
    const resolvers: ((v: unknown) => void)[] = [];
    const state = createReminderState({ get: () => new Promise((r) => resolvers.push(r)) }, () => undefined, toEntry);
    return { state, resolvers };
  }

  it('확인 전에도 삭제를 발행하고 clear·실패 뒤 유지한다 — 다음 성공 조회가 누락을 확정하면 해제', async () => {
    const changed = { count: 0 };
    let fail = true;
    const state = createReminderState({ get: async () => {
      if (fail) throw new TypeError('offline');
      return { items: [] };
    } }, () => { changed.count += 1; }, toEntry);
    const before = state.droppedConversations();
    state.dropConversation(CONV);
    expect(changed.count).toBe(1);
    expect(before.has(CONV)).toBe(false);
    expect(state.droppedConversations().has(CONV)).toBe(true);
    state.clear();
    expect((await state.refresh()).ok).toBe(false);
    expect(state.droppedConversations().has(CONV)).toBe(true);
    fail = false;
    expect((await state.refresh()).ok).toBe(true);
    expect(state.droppedConversations().size).toBe(0);
  });

  it('확인된 목록에서 그 대화 항목·표지를 바로 뺀다', async () => {
    const { state, resolvers } = pendingState();
    const first = state.refresh();
    resolvers[0]?.({ items: [item(M1), item(M2, OTHER)] });
    await first;
    state.dropConversation(CONV);
    expect(state.entries()?.map((e) => e.messageId)).toEqual([M2]);
    expect([...(state.marks()?.keys() ?? [])]).toEqual([M2]);
  });

  it('[late-drop] 삭제 전에 시작해 늦게 온(공유된) 조회는 그 대화를 되살리지 않는다', async () => {
    const { state, resolvers } = pendingState();
    const first = state.refresh();
    resolvers[0]?.({ items: [item(M1), item(M2, OTHER)] });
    await first;
    const stale = state.refresh();
    state.dropConversation(CONV);
    const shared = state.refresh();
    expect(resolvers).toHaveLength(2);
    resolvers[1]?.({ items: [item(M1), item(M2, OTHER)] });
    expect(await stale).toEqual({ ok: true, value: null });
    await shared;
    expect(state.entries()?.map((e) => e.messageId)).toEqual([M2]);
    expect([...(state.marks()?.keys() ?? [])]).toEqual([M2]);
    expect(state.droppedConversations().has(CONV)).toBe(true);
  });

  it('첫 조회 전(확인 전)에 시작된 조회도 그 대화를 빼고 반영한다', async () => {
    const { state, resolvers } = pendingState();
    const first = state.refresh();
    state.dropConversation(CONV);
    resolvers[0]?.({ items: [item(M1), item(M2, OTHER)] });
    await first;
    expect(state.entries()?.map((e) => e.messageId)).toEqual([M2]);
  });

  it('삭제 뒤 새로 시작한 조회는 서버 목록을 그대로 믿는다(다시 참여한 대화)', async () => {
    const { state, resolvers } = pendingState();
    state.dropConversation(CONV);
    const later = state.refresh();
    resolvers[0]?.({ items: [item(M1)] });
    await later;
    expect(state.entries()?.map((e) => e.messageId)).toEqual([M1]);
    expect(state.droppedConversations().size).toBe(0);
  });
});
