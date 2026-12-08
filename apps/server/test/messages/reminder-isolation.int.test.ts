import { afterEach, describe, expect, it } from 'vitest';
import { as, req } from '../conversations/conv-int-harness.js';
import { send } from './msg-int-harness.js';
import { bot, http, setupBotListener, teardownBotListener, type BotListenerContext } from '../bots/bot-listener-harness.js';
import { conversations } from '../sync/sync-int-harness.js';
import { flush, sendAs, setupPushInt, teardownPushInt, type PushIntContext } from '../push/push-harness.js';
import { channelWithBot } from './thread-mute-int-harness.js';
import { inMs, remind, reminders, scheduler, unremind } from './reminder-int-harness.js';

/** FR-MSG-16 / TRD R3.17: 알림은 개인 상태 — change log·읽음·unread·저장·반응·이벤트·메시지 푸시 예약 영향 0, 봇 리스너 비노출, 다른 사용자 비노출. 참고 출처: 일반 관념. */
let ctx: PushIntContext | undefined;
let lc: BotListenerContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
  await teardownBotListener(lc);
  lc = undefined;
});

describe('나중에 알림 격리', () => {
  it('FR-MSG-16 걸기·바꾸기·지우기·스케줄러 발송은 conversation_changes·읽음·unread·저장·반응·edited_at·메시지 이벤트·메시지 푸시 예약을 바꾸지 않고, 다른 사용자 목록에 보이지 않는다', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'remind-iso');
    const root = await sendAs(c, c.conv.ids.a, channel, { body: 'A 원문', mentionUserIds: [c.conv.ids.b] });
    await sendAs(c, c.conv.ids.b, channel, { threadRootId: root, body: 'B 답글' });
    expect((await req(c.conv.app, 'PUT', `/api/messages/${root}/saved`, a)).statusCode).toBe(200);
    expect((await req(c.conv.app, 'PUT', `/api/messages/${root}/reactions/${encodeURIComponent('👍')}`, a)).statusCode).toBe(200);
    await flush(c);

    const events: string[] = [];
    for (const name of ['created', 'updated', 'deleted', 'reactions', 'saved'] as const) c.conv.app.messageEvents.on(name, () => events.push(name));
    const summary = async (who: typeof a) => {
      const found = (await conversations(c.conv.app, who)).find((x) => x.id === channel);
      return { unread: found?.unread_count, mention: found?.mention_count, threads: found?.unread_threads };
    };
    const q = async (sql: string, params: unknown[] = []) => (await c.conv.schema.pool.query(sql, params)).rows;
    const snapshot = async () => ({
      a: await summary(a),
      b: await summary(b),
      changes: await q('SELECT change_id::text, op FROM conversation_changes ORDER BY change_id'),
      reads: await q('SELECT conversation_id, user_id, last_read_seq::text FROM conversation_read_state ORDER BY conversation_id, user_id'),
      threadReads: await q('SELECT root_message_id, user_id, last_read_seq::text FROM thread_read_state ORDER BY user_id'),
      saved: await q('SELECT user_id, message_id, saved_at FROM saved_messages ORDER BY user_id'),
      reactions: await q('SELECT * FROM message_reactions ORDER BY user_id'),
      edited: await q('SELECT id, edited_at FROM messages ORDER BY id'),
    });
    const before = await snapshot();
    const scheduled = c.tasks.length;

    expect((await remind(c, b, root, inMs(c, 2 * 60_000))).statusCode).toBe(200);
    expect((await remind(c, b, root, inMs(c, 3 * 60_000))).statusCode).toBe(200);
    expect(await reminders(c, a)).toEqual([]);
    expect((await reminders(c, b)).map((i) => i.message_id)).toEqual([root]);
    expect(await snapshot()).toEqual(before);

    // 스케줄러 발송(가짜 notify)도 공유 상태를 바꾸지 않는다.
    const { s, calls } = scheduler(c);
    c.now += 5 * 60_000;
    expect(await s.runOnce()).toBe(1);
    expect(calls).toHaveLength(1);
    expect(await snapshot()).toEqual(before);

    expect((await unremind(c, b, root)).statusCode).toBe(200);
    expect(await snapshot()).toEqual(before);
    expect(events).toEqual([]);
    expect(c.tasks.length).toBe(scheduled);
  });

  it('FR-MSG-16 봇 리스너에는 알림 라우트가 없다(404), 봇 경로 메시지 projection에 알림 필드 0', async () => {
    lc = await setupBotListener();
    const owner = await as(lc.conv.app, 'a');
    const dm = lc.bot.dmConversationId;
    const root = await send(lc.conv.app, owner, dm, { body: '지시' });
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const own = await req(lc.conv.app, 'PUT', `/api/messages/${root.id}/reminder`, owner, { remind_at: at });
    expect(own.statusCode).toBe(200);
    expect((await bot(lc, 'PUT', `messages/${root.id}/reminder`, { remind_at: at })).status).toBe(404);
    expect((await bot(lc, 'DELETE', `messages/${root.id}/reminder`)).status).toBe(404);
    expect((await bot(lc, 'GET', 'reminders')).status).toBe(404);
    const auth = { authorization: `Bearer ${lc.token}` };
    expect((await http(lc.botPort, 'PUT', `/api/messages/${root.id}/reminder`, auth)).status).toBe(404);
    expect((await http(lc.botPort, 'GET', '/api/reminders', auth)).status).toBe(404);
    const history = await bot(lc, 'GET', `conversations/${dm}/messages`);
    expect(history.status).toBe(200);
    expect(JSON.stringify(history.json)).toContain(root.id);
    expect(JSON.stringify(history.json)).not.toContain('remind');
  });
});
