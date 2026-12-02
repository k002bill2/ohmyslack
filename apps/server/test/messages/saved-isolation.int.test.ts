import { afterEach, describe, expect, it } from 'vitest';
import { as, createChannel, req } from '../conversations/conv-int-harness.js';
import { conversations } from '../sync/sync-int-harness.js';
import { device, flush, sendAs, setupPushInt, subscribe, teardownPushInt, type PushIntContext, type Session } from '../push/push-harness.js';

/** FR-MSG-12 / TRD R3.14: 저장은 unread·멘션·읽음 커서·Web Push·change log에 영향 0이다. 참고 출처: 일반 관념. */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

const save = (c: PushIntContext, who: Session, id: string, method: 'PUT' | 'DELETE') => req(c.conv.app, method, `/api/messages/${id}/saved`, who);

describe('저장 격리', () => {
  it('FR-MSG-12 저장·해제는 unread·멘션·스레드 unread·읽음 커서·push 발송·conversation_changes를 바꾸지 않는다', async () => {
    const c = (ctx = await setupPushInt());
    const a = await as(c.conv.app, 'a');
    const b = await as(c.conv.app, 'b');
    const channel = await createChannel(c.conv.app, a, 'saved-iso');
    expect((await req(c.conv.app, 'POST', `/api/conversations/${channel}/join`, b)).statusCode).toBe(200);
    await subscribe(c, a, device('a'));
    await subscribe(c, b, device('b'));

    const root = await sendAs(c, c.conv.ids.b, channel, { mentionUserIds: [c.conv.ids.a], body: '멘션 원문' });
    await sendAs(c, c.conv.ids.b, channel, { threadRootId: root, body: '답글' });
    const mine = await sendAs(c, c.conv.ids.a, channel, { body: 'A의 글' });
    await flush(c);

    const snapshot = async () => ({
      a: (await conversations(c.conv.app, a)).find((x) => x.id === channel),
      b: (await conversations(c.conv.app, b)).find((x) => x.id === channel),
      reads: (await c.conv.schema.pool.query('SELECT user_id, last_read_seq::text FROM conversation_read_state ORDER BY user_id')).rows,
      threadReads: (await c.conv.schema.pool.query('SELECT * FROM thread_read_state ORDER BY user_id')).rows,
      changes: (await c.conv.schema.pool.query('SELECT change_id::text, op FROM conversation_changes ORDER BY change_id')).rows,
    });
    const before = await snapshot();
    expect(before.a?.unread_count).toBeGreaterThan(0);
    expect(before.a?.mention_count).toBeGreaterThan(0);
    const pushed = c.received.length;
    const scheduledBefore = c.tasks.length;

    for (const [who, id] of [[b, mine], [a, root], [a, mine]] as const) expect((await save(c, who, id, 'PUT')).statusCode).toBe(200);
    expect(await snapshot()).toEqual(before);
    for (const [who, id] of [[b, mine], [a, root]] as const) expect((await save(c, who, id, 'DELETE')).statusCode).toBe(200);

    expect(c.tasks.length).toBe(scheduledBefore);
    c.now += 120_000;
    await flush(c);
    expect(c.received.length).toBe(pushed);
    expect(await snapshot()).toEqual(before);
  });
});
