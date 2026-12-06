import { afterEach, describe, expect, it } from 'vitest';
import { as, req } from '../conversations/conv-int-harness.js';
import { send } from './msg-int-harness.js';
import { bot, http, setupBotListener, teardownBotListener, type BotListenerContext } from '../bots/bot-listener-harness.js';
import { conversations } from '../sync/sync-int-harness.js';
import { flush, sendAs, setupPushInt, teardownPushInt, type PushIntContext } from '../push/push-harness.js';
import { channelWithBot, mute, mutedIds, unmute } from './thread-mute-int-harness.js';

/** FR-MSG-15 / TRD R3.16: 끄기는 개인 상태 — change log·읽음·스레드 대상 자격·다른 사용자 집계·이벤트·푸시 예약 영향 0, 봇 리스너 비노출. 참고 출처: 일반 관념. */
let ctx: PushIntContext | undefined;
let lc: BotListenerContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
  await teardownBotListener(lc);
  lc = undefined;
});

describe('스레드 알림 끄기 격리', () => {
  it('FR-MSG-15 끄기·켜기는 conversation_changes·읽음 위치·thread_unread_targets·다른 사용자 unread_threads·대화 unread/mention·메시지 이벤트·푸시 예약을 바꾸지 않는다', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'mute-iso');
    const root = await sendAs(c, c.conv.ids.a, channel, { body: 'A 원문', mentionUserIds: [c.conv.ids.b] });
    await sendAs(c, c.conv.ids.b, channel, { threadRootId: root, body: 'B 답글' });
    // C는 대상 자격이 없다 — 끄기가 자격을 만들지 않는지 본다.
    const cUser = await as(c.conv.app, 'c');
    expect((await req(c.conv.app, 'POST', `/api/conversations/${channel}/join`, cUser)).statusCode).toBe(200);
    await flush(c);

    const events: string[] = [];
    for (const name of ['created', 'updated', 'deleted', 'reactions', 'saved'] as const) c.conv.app.messageEvents.on(name, () => events.push(name));
    const summary = async (who: typeof a) => {
      const found = (await conversations(c.conv.app, who)).find((x) => x.id === channel);
      return { unread: found?.unread_count, mention: found?.mention_count, threads: found?.unread_threads };
    };
    const snapshot = async () => ({
      a: await summary(a),
      changes: (await c.conv.schema.pool.query('SELECT change_id::text, op FROM conversation_changes ORDER BY change_id')).rows,
      reads: (await c.conv.schema.pool.query('SELECT conversation_id, user_id, last_read_seq::text FROM conversation_read_state ORDER BY conversation_id, user_id')).rows,
      threadReads: (await c.conv.schema.pool.query('SELECT root_message_id, user_id, last_read_seq::text FROM thread_read_state ORDER BY user_id')).rows,
      targets: (await c.conv.schema.pool.query('SELECT root_message_id, user_id FROM thread_unread_targets ORDER BY user_id')).rows,
      edited: (await c.conv.schema.pool.query('SELECT edited_at FROM messages WHERE id = $1', [root])).rows,
    });
    const before = await snapshot();
    const bBefore = await summary(b);
    expect(before.a.threads?.map((t) => t.root_message_id)).toEqual([root]);
    const scheduled = c.tasks.length;

    for (const who of [b, cUser, a]) expect((await mute(c, who, root)).statusCode).toBe(200);
    expect(await snapshot()).toEqual({ ...before, a: { ...before.a, threads: [] } });
    // B의 대화 단위 unread·mention은 끄기와 무관.
    const bMuted = await summary(b);
    expect({ unread: bMuted.unread, mention: bMuted.mention }).toEqual({ unread: bBefore.unread, mention: bBefore.mention });
    // 끄기가 대상 자격을 만들지 않는다: C는 thread_unread_targets에 없다.
    expect(before.targets.some((r: { user_id: string }) => r.user_id === c.conv.ids.c)).toBe(false);
    for (const who of [b, cUser, a]) expect((await unmute(c, who, root)).statusCode).toBe(200);
    expect(await snapshot()).toEqual(before);
    expect(await mutedIds(c, a)).toEqual([]);

    expect(events).toEqual([]);
    expect(c.tasks.length).toBe(scheduled);
  });

  it('FR-MSG-15 봇 리스너에는 끄기 라우트가 없다(404), 봇 경로 메시지 projection에 끄기 필드 0', async () => {
    lc = await setupBotListener();
    const owner = await as(lc.conv.app, 'a');
    const dm = lc.bot.dmConversationId;
    const root = await send(lc.conv.app, owner, dm, { body: '지시' });
    expect((await req(lc.conv.app, 'PUT', `/api/threads/${root.id}/mute`, owner)).statusCode).toBe(200);
    expect((await bot(lc, 'PUT', `threads/${root.id}/mute`)).status).toBe(404);
    expect((await bot(lc, 'DELETE', `threads/${root.id}/mute`)).status).toBe(404);
    expect((await bot(lc, 'GET', 'threads/muted')).status).toBe(404);
    const auth = { authorization: `Bearer ${lc.token}` };
    expect((await http(lc.botPort, 'PUT', `/api/threads/${root.id}/mute`, auth)).status).toBe(404);
    expect((await http(lc.botPort, 'GET', '/api/threads/muted', auth)).status).toBe(404);
    const history = await bot(lc, 'GET', `conversations/${dm}/messages`);
    expect(history.status).toBe(200);
    expect(JSON.stringify(history.json)).toContain(root.id);
    expect(JSON.stringify(history.json)).not.toContain('mute');
  });
});
