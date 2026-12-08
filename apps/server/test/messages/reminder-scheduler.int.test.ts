import { afterEach, describe, expect, it, vi } from 'vitest';
import { REMINDER_LATE_PUSH_MAX_MS, pushPayloadSchema } from '../../src/shared.js';
import { createReminderScheduler, startReminderTimer } from '../../src/modules/messages/index.js';
import { createPgReminderStore } from '../../src/modules/messages/reminder-repo.js';
import { req } from '../conversations/conv-int-harness.js';
import { markRead } from '../sync/sync-int-harness.js';
import { decrypt, flush, sendAs, setupPushInt, teardownPushInt, type PushIntContext } from '../push/push-harness.js';
import { channelWithBot } from './thread-mute-int-harness.js';
import { inMs, remind, reminderRows, scheduler } from './reminder-int-harness.js';

/**
 * FR-MSG-16 / TRD §6-4: 나중에 알림 스케줄러 — DB 정본, 한 문장 선점(SKIP LOCKED) 후 커밋·발송, 최대 1회, 발송 판정 ①–⑤.
 * 가짜 시계(c.now)·가짜 sender(notify 기록, 또는 가짜 push service). 참고 출처: 일반 관념.
 */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

const MIN = 60_000;

describe('나중에 알림 스케줄러', () => {
  it('FR-MSG-16 기한 도래 알림은 1회만 발송(두 번째 스캔 0)하고 fired_at을 기록, 기한 전은 0, 다시 걸면 다시 예정된다', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel } = await channelWithBot(c, 'sched-once');
    const root = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    const reply = await sendAs(c, c.conv.ids.a, channel, { threadRootId: root, body: '답글' });
    const due = inMs(c, 2 * MIN);
    expect((await remind(c, b, root, due)).statusCode).toBe(200);
    expect((await remind(c, b, reply, inMs(c, 3 * MIN))).statusCode).toBe(200);
    const { s, calls } = scheduler(c);

    c.now += MIN;
    expect(await s.runOnce()).toBe(0);
    expect(calls).toEqual([]);

    c.now += MIN;
    const firedAt = new Date(c.now).toISOString();
    expect(await s.runOnce()).toBe(1);
    expect(calls).toEqual([{ userId: c.conv.ids.b, message: { id: root, conversationId: channel, threadRootId: null, fromBot: false, remindAt: new Date(due), claimedAt: new Date(firedAt) } }]);
    expect((await reminderRows(c, c.conv.ids.b)).find((r) => r.message_id === root)).toEqual({ message_id: root, remind_at: due, fired_at: firedAt });
    expect(await s.runOnce()).toBe(0);
    expect(calls).toHaveLength(1);

    c.now += MIN;
    expect(await s.runOnce()).toBe(1);
    expect(calls[1]).toEqual({ userId: c.conv.ids.b, message: expect.objectContaining({ id: reply, conversationId: channel, threadRootId: root, fromBot: false, claimedAt: new Date(c.now) }) });

    // 다시 걸면 fired_at NULL → 그 시각에 다시 발송.
    expect((await remind(c, b, root, inMs(c, 2 * MIN))).statusCode).toBe(200);
    c.now += 2 * MIN;
    expect(await s.runOnce()).toBe(1);
    expect(calls.map((x) => x.message.id)).toEqual([root, reply, root]);
  });

  it('FR-MSG-16 동시 스캔 2개(SKIP LOCKED)는 같은 알림을 두 번 보내지 않는다', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'sched-race');
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) ids.push(await sendAs(c, c.conv.ids.a, channel, { body: `m${i}` }));
    for (const [i, id] of ids.entries()) {
      expect((await remind(c, b, id, inMs(c, 2 * MIN + i))).statusCode).toBe(200);
      expect((await remind(c, a, id, inMs(c, 2 * MIN + i))).statusCode).toBe(200);
    }
    const one = scheduler(c);
    const two = scheduler(c);
    c.now += 10 * MIN;
    const [n1, n2] = await Promise.all([one.s.runOnce(), two.s.runOnce()]);
    expect(n1 + n2).toBe(12);
    const sent = [...one.calls, ...two.calls].map((x) => `${x.userId}:${x.message.id}`);
    expect(new Set(sent).size).toBe(12);
    expect(await one.s.runOnce()).toBe(0);
  });

  it('FR-MSG-16 다른 트랜잭션이 잠근 알림 행은 건너뛰고(대기 없음) 나머지를 선점, 잠금이 풀리면 다음 스캔이 가져간다', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel } = await channelWithBot(c, 'sched-skip');
    const held = await sendAs(c, c.conv.ids.a, channel, { body: '잠긴 행' });
    const free = await sendAs(c, c.conv.ids.a, channel, { body: '풀린 행' });
    expect((await remind(c, b, held, inMs(c, 2 * MIN))).statusCode).toBe(200);
    expect((await remind(c, b, free, inMs(c, 3 * MIN))).statusCode).toBe(200);
    c.now += 5 * MIN;
    const { s, calls } = scheduler(c);
    const client = await c.conv.schema.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT 1 FROM message_reminders WHERE message_id = $1 FOR UPDATE', [held]);
      const timeout = new Promise<'blocked'>((resolve) => setTimeout(() => resolve('blocked'), 3_000));
      expect(await Promise.race([s.runOnce(), timeout])).toBe(1);
      expect(calls.map((x) => x.message.id)).toEqual([free]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect(await s.runOnce()).toBe(1);
    expect(calls.map((x) => x.message.id)).toEqual([free, held]);
  });

  it('FR-MSG-16 발송 시점에 메시지 삭제·채널 삭제·탈퇴·비활성 계정이면 푸시 0, fired_at은 기록된다', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'sched-gone');
    const gone = await sendAs(c, c.conv.ids.a, channel, { body: '지울 글' });
    const left = await sendAs(c, c.conv.ids.a, channel, { body: '탈퇴할 채널' });
    const doomedChannel = (await req(c.conv.app, 'POST', '/api/conversations', a, { kind: 'channel', name: 'sched-doomed' })).json<{ id: string }>().id;
    expect((await req(c.conv.app, 'POST', `/api/conversations/${doomedChannel}/join`, b)).statusCode).toBe(200);
    const doomed = await sendAs(c, c.conv.ids.a, doomedChannel, { body: '사라질 채널' });
    const inactive = await sendAs(c, c.conv.ids.b, channel, { body: 'A가 걸 글' });
    for (const id of [gone, left, doomed]) expect((await remind(c, b, id, inMs(c, 2 * MIN))).statusCode).toBe(200);
    expect((await remind(c, a, inactive, inMs(c, 2 * MIN))).statusCode).toBe(200);

    expect((await req(c.conv.app, 'DELETE', `/api/messages/${gone}`, a)).statusCode).toBe(200);
    expect((await req(c.conv.app, 'DELETE', `/api/conversations/${doomedChannel}`, a)).statusCode).toBe(204);
    expect((await req(c.conv.app, 'DELETE', `/api/conversations/${channel}/membership`, b)).statusCode).toBe(204);
    await c.conv.schema.pool.query("UPDATE users SET status = 'disabled' WHERE id = $1", [c.conv.ids.a]);

    const { s, calls } = scheduler(c);
    c.now += 5 * MIN;
    // 삭제된 메시지의 행은 삭제 트랜잭션이 이미 지웠다 — 남은 3행(채널 삭제·탈퇴·비활성)만 선점.
    expect(await s.runOnce()).toBe(3);
    expect(calls).toEqual([]);
    const fired = new Date(c.now).toISOString();
    expect((await reminderRows(c, c.conv.ids.b)).map((r) => r.fired_at)).toEqual([fired, fired]);
    expect((await reminderRows(c, c.conv.ids.a)).map((r) => r.fired_at)).toEqual([fired]);
  });

  it('FR-MSG-16 예정 시각에서 12시간 넘게 늦으면 푸시 0·fired_at만 기록(정확히 12시간은 발송), 읽은 메시지도 발송한다', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel } = await channelWithBot(c, 'sched-late');
    const onTime = await sendAs(c, c.conv.ids.a, channel, { body: '12시간 경계' });
    const stale = await sendAs(c, c.conv.ids.a, channel, { body: '너무 늦음' });
    const lastSeq = (await c.conv.schema.pool.query<{ seq: string }>('SELECT max(seq)::text AS seq FROM messages WHERE conversation_id = $1', [channel])).rows[0]?.seq;
    await markRead(c.conv.app, b, channel, Number(lastSeq));
    const base = c.now;
    expect((await remind(c, b, onTime, inMs(c, 2 * MIN + 1))).statusCode).toBe(200);
    expect((await remind(c, b, stale, inMs(c, 2 * MIN))).statusCode).toBe(200);
    const { s, calls } = scheduler(c);
    c.now = base + 2 * MIN + 1 + REMINDER_LATE_PUSH_MAX_MS;
    expect(await s.runOnce()).toBe(2);
    expect(calls.map((x) => x.message.id)).toEqual([onTime]);
    const fired = new Date(c.now).toISOString();
    expect((await reminderRows(c, c.conv.ids.b)).map((r) => r.fired_at)).toEqual([fired, fired]);
  });

  it('FR-MSG-16 기동 즉시 1회 스캔(주기를 기다리지 않음), 정지 뒤에는 스캔 0', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel } = await channelWithBot(c, 'sched-boot');
    const m = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    expect((await remind(c, b, m, inMs(c, 2 * MIN))).statusCode).toBe(200);
    c.now += 3 * MIN;
    const { s, calls } = scheduler(c);
    const errors: unknown[] = [];
    const stop = startReminderTimer(s, 3_600_000, (error) => errors.push(error));
    // 주기(1시간)를 기다리지 않고 기동 즉시 스캔이 발송한다. 정지 신호는 진행 중 스캔의 남은 행 발송을 막으므로 발송을 본 뒤 정지한다.
    await vi.waitFor(() => expect(calls.map((x) => x.message.id)).toEqual([m]));
    await stop();
    expect(await s.runOnce()).toBe(0);
    expect(calls).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it('FR-MSG-16 실제 push 경로: 본인 구독에만 kind:"reminder" payload(식별자만), Topic 헤더 없음', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel, bDevice } = await channelWithBot(c, 'sched-push');
    const root = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    const botReply = await sendAs(c, c.botUserId, channel, { threadRootId: root, body: '봇 답글' });
    await flush(c);
    c.received.splice(0);
    expect((await remind(c, b, botReply, inMs(c, 2 * MIN))).statusCode).toBe(200);
    const push = c.conv.app.pushService;
    if (push === undefined) throw new Error('push 서비스 없음');
    const { s } = scheduler(c, (userId, message) => push.notifyReminder(userId, message));
    c.now += 3 * MIN;
    expect(await s.runOnce()).toBe(1);
    await flush(c);
    expect(c.received).toHaveLength(1);
    const sent = c.received[0];
    if (sent === undefined) throw new Error('전송 없음');
    expect(sent.path).toContain('-b-');
    expect(sent.headers.topic).toBeUndefined();
    const payload = JSON.parse(decrypt(bDevice, sent.body)) as unknown;
    expect(pushPayloadSchema.parse(payload)).toEqual({ v: 1, kind: 'reminder', conversation_id: channel, message_id: botReply, thread_root_id: root, from_bot: true });
    expect(Object.keys(payload as object).sort()).toEqual(['conversation_id', 'from_bot', 'kind', 'message_id', 'thread_root_id', 'v']);
  });

  it('FR-MSG-16 스캔 쿼리에는 statement_timeout: 다른 연결이 테이블을 ACCESS EXCLUSIVE로 잠그면 상한 안에 57014로 끝나 onError·stop resolve·notify 0, 잠금 해제 뒤 다음 스캔 정상', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel } = await channelWithBot(c, 'sched-timeout');
    const m = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    expect((await remind(c, b, m, inMs(c, 2 * MIN))).statusCode).toBe(200);
    c.now += 3 * MIN;
    // 상한을 짧게 주입(운영 기본 REMINDER_QUERY_TIMEOUT_MS). 선점·판정 쿼리만 쓰므로 lockLive는 호출되지 않는다.
    const store = createPgReminderStore(c.conv.schema.pool, async () => undefined, { statementTimeoutMs: 200 });
    const calls: string[] = [];
    const s = createReminderScheduler({ store, clock: () => c.now, notify: (_userId, message) => calls.push(message.id) });
    const errors: unknown[] = [];
    const client = await c.conv.schema.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('LOCK TABLE message_reminders IN ACCESS EXCLUSIVE MODE');
      const stop = startReminderTimer(s, 3_600_000, (error) => errors.push(error));
      // 테스트측 상한으로 감싸 statement_timeout이 없어도 매달리지 않고 단언으로 실패하게 한다(finally 정리 보장).
      const blocked = new Promise<'blocked'>((resolve) => setTimeout(() => resolve('blocked'), 3_000));
      expect(await Promise.race([stop().then(() => 'stopped' as const), blocked])).toBe('stopped');
      expect(errors.map((error) => (error as { code?: string }).code)).toEqual(['57014']);
      expect(calls).toEqual([]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect(await s.runOnce()).toBe(1);
    expect(calls).toEqual([m]);
  });
});
