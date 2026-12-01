import { afterEach, describe, expect, it } from 'vitest';
import { as, createChannel, req } from '../conversations/conv-int-harness.js';
import { conversations } from '../sync/sync-int-harness.js';
import { device, flush, sendAs, setupPushInt, subscribe, teardownPushInt, type PushIntContext, type Session } from '../push/push-harness.js';

/** FR-MSG-11 / TRD R3.13 §2: 반응은 unread·멘션·읽음 커서·Web Push에 영향 0이다. 참고 출처: 일반 관념. */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

const react = (c: PushIntContext, who: Session, id: string, emoji: string, method: 'PUT' | 'DELETE') =>
  req(c.conv.app, method, `/api/messages/${id}/reactions/${encodeURIComponent(emoji)}`, who);

describe('메시지 반응 격리', () => {
  it('FR-MSG-11 반응 추가·제거는 unread·멘션·스레드 unread·읽음 커서·push 발송을 바꾸지 않는다', async () => {
    const c = (ctx = await setupPushInt());
    const a = await as(c.conv.app, 'a');
    const b = await as(c.conv.app, 'b');
    const channel = await createChannel(c.conv.app, a, 'react-iso');
    expect((await req(c.conv.app, 'POST', `/api/conversations/${channel}/join`, b)).statusCode).toBe(200);
    await subscribe(c, a, device('a'));
    await subscribe(c, b, device('b'));

    // B가 A를 멘션한 루트와 스레드 답글 → A에게 unread·멘션·스레드 unread가 이미 쌓여 있다.
    const root = await sendAs(c, c.conv.ids.b, channel, { mentionUserIds: [c.conv.ids.a], body: '멘션 원문' });
    await sendAs(c, c.conv.ids.b, channel, { threadRootId: root, body: '답글' });
    const mine = await sendAs(c, c.conv.ids.a, channel, { body: 'A의 글' });
    await flush(c);

    const snapshot = async () => ({
      a: (await conversations(c.conv.app, a)).find((x) => x.id === channel),
      b: (await conversations(c.conv.app, b)).find((x) => x.id === channel),
      reads: (await c.conv.schema.pool.query('SELECT user_id, last_read_seq::text FROM conversation_read_state ORDER BY user_id')).rows,
      threadReads: (await c.conv.schema.pool.query('SELECT * FROM thread_read_state ORDER BY user_id')).rows,
    });
    const before = await snapshot();
    expect(before.a?.unread_count).toBeGreaterThan(0);
    expect(before.a?.mention_count).toBeGreaterThan(0);
    expect(before.a?.unread_thread_count).toBeGreaterThan(0);
    const pushed = c.received.length;
    const scheduledBefore = c.tasks.length;

    // 남의 메시지·내 메시지·스레드 원문 모두에 서로 반응 추가 → 제거.
    for (const [who, id, emoji] of [
      [b, mine, '👍'],
      [a, root, '👀'],
      [b, root, '🎉'],
      [a, mine, '🔥'],
    ] as const) {
      expect((await react(c, who, id, emoji, 'PUT')).statusCode).toBe(200);
    }
    // 반응이 쌓인 중간 상태에서도 집계는 같다.
    expect(await snapshot()).toEqual(before);
    for (const [who, id, emoji] of [
      [b, mine, '👍'],
      [a, root, '👀'],
    ] as const) {
      expect((await react(c, who, id, emoji, 'DELETE')).statusCode).toBe(200);
    }

    expect(c.tasks.length).toBe(scheduledBefore); // push 예약 0
    c.now += 120_000; // 묶음 창이 가리지 않게 시계를 넘긴다
    await flush(c);
    expect(c.received.length).toBe(pushed); // 가짜 push service 수신 0
    expect(await snapshot()).toEqual(before);
  });
});
