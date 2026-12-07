import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { REMINDER_MAX_AHEAD_MS, REMINDER_MAX_PER_USER, REMINDER_MIN_LEAD_MS, reminderListResponseSchema, type ReminderWriteResponse } from '../../src/shared.js';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { as, createChannel, req } from '../conversations/conv-int-harness.js';
import { sendAs, setupPushInt, teardownPushInt, type PushIntContext } from '../push/push-harness.js';
import { channelWithBot, errorCode } from './thread-mute-int-harness.js';
import { inMs, remind, reminderPath, reminderRows, reminders, unremind } from './reminder-int-harness.js';

/** FR-MSG-16 / TRD R3.17: 나중에 알림(사용자 개인 상태). 주입 시계로 시각 범위를 고정한다. 참고 출처: 일반 관념. */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

const MIN = 60_000;
const body = (res: { json: <T>() => T }): ReminderWriteResponse => res.json<ReminderWriteResponse>();

describe('나중에 알림', () => {
  it('FR-MSG-16 알림 걸기·같은 시각 재요청 변화 0·시각 바꾸기는 지난 표시 해제·지우기, 시각 범위 밖 400, 원문·답글 모두', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel } = await channelWithBot(c, 'remind-room');
    const root = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    const reply = await sendAs(c, c.conv.ids.a, channel, { threadRootId: root, body: '답글' });

    const at20 = inMs(c, 20 * MIN);
    const first = await remind(c, b, root, at20);
    expect(first.statusCode).toBe(200);
    expect(body(first)).toEqual({ message_id: root, remind_at: at20, fired_at: null });
    c.now += 5_000;
    const again = await remind(c, b, root, at20);
    expect(again.statusCode).toBe(200);
    expect(body(again)).toEqual({ message_id: root, remind_at: at20, fired_at: null });
    expect(await reminderRows(c, c.conv.ids.b)).toEqual([{ message_id: root, remind_at: at20, fired_at: null }]);

    // 지난 알림(fired_at 기록됨): 같은 시각 재요청은 변화 0(지난 표시 유지), 다른 시각은 교체 + fired_at NULL.
    const firedAt = new Date(c.now).toISOString();
    await c.conv.schema.pool.query('UPDATE message_reminders SET fired_at = $1 WHERE user_id = $2', [firedAt, c.conv.ids.b]);
    expect(body(await remind(c, b, root, at20))).toEqual({ message_id: root, remind_at: at20, fired_at: firedAt });
    const at60 = inMs(c, 60 * MIN);
    const moved = await remind(c, b, root, at60);
    expect(moved.statusCode).toBe(200);
    expect(body(moved)).toEqual({ message_id: root, remind_at: at60, fired_at: null });
    expect(await reminderRows(c, c.conv.ids.b)).toEqual([{ message_id: root, remind_at: at60, fired_at: null }]);

    // 답글도 걸 수 있다. 목록은 remind_at 오름차순.
    const at30 = inMs(c, 30 * MIN);
    expect(body(await remind(c, b, reply, at30))).toEqual({ message_id: reply, remind_at: at30, fired_at: null });
    const items = await reminders(c, b);
    expect(reminderListResponseSchema.safeParse({ items }).success).toBe(true);
    expect(items.map((i) => [i.message_id, i.root_id, i.remind_at, i.fired_at])).toEqual([
      [reply, root, at30, null],
      [root, null, at60, null],
    ]);

    // 시각 범위: +60초 이상·+30일 이하(경계 포함). 밖이면 400 invalid_reminder_time·저장 0.
    const before = await reminderRows(c, c.conv.ids.b);
    for (const bad of [inMs(c, REMINDER_MIN_LEAD_MS - 1), inMs(c, -MIN), inMs(c, REMINDER_MAX_AHEAD_MS + 1)]) {
      const res = await remind(c, b, root, bad);
      expect({ status: res.statusCode, code: errorCode(res) }).toEqual({ status: 400, code: 'invalid_reminder_time' });
    }
    // 형식 밖(UTC Z 아님·시각 아님·누락)은 400 invalid_request.
    for (const payload of [{ remind_at: '2026-11-09T09:30:00+09:00' }, { remind_at: 'tomorrow' }, {}]) {
      const res = await req(c.conv.app, 'PUT', reminderPath(root), b, payload);
      expect({ status: res.statusCode, code: errorCode(res) }).toEqual({ status: 400, code: 'invalid_request' });
    }
    expect(await reminderRows(c, c.conv.ids.b)).toEqual(before);
    expect(body(await remind(c, b, root, inMs(c, REMINDER_MIN_LEAD_MS)))).toEqual({ message_id: root, remind_at: inMs(c, REMINDER_MIN_LEAD_MS), fired_at: null });
    expect(body(await remind(c, b, root, inMs(c, REMINDER_MAX_AHEAD_MS)))).toEqual({ message_id: root, remind_at: inMs(c, REMINDER_MAX_AHEAD_MS), fired_at: null });

    // 지우기(예정·지난 공통) — 없던 지우기도 200(변화 0).
    const cleared = await unremind(c, b, root);
    expect(cleared.statusCode).toBe(200);
    expect(body(cleared)).toEqual({ message_id: root, remind_at: null, fired_at: null });
    expect(body(await unremind(c, b, root))).toEqual({ message_id: root, remind_at: null, fired_at: null });
    expect((await reminderRows(c, c.conv.ids.b)).map((r) => r.message_id)).toEqual([reply]);
    expect((await reminders(c, b)).map((i) => i.message_id)).toEqual([reply]);
  });

  it('FR-MSG-16 CSRF 없는 쓰기 403·미인증 401, 비참여자·없는·형식 밖 id·삭제된 메시지·삭제 채널 404(걸기·지우기 모두, 범위 밖 시각보다 404 먼저)', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'remind-sec');
    const cUser = await as(c.conv.app, 'c');
    const root = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    const at = inMs(c, 20 * MIN);
    const noCsrf = await c.conv.app.inject({
      method: 'PUT', url: reminderPath(root), headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${b.token}` }, payload: { remind_at: at },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect((await req(c.conv.app, 'PUT', reminderPath(root), undefined, { remind_at: at })).statusCode).toBe(401);
    expect((await req(c.conv.app, 'GET', '/api/reminders')).statusCode).toBe(401);

    const gone = await sendAs(c, c.conv.ids.a, channel, { body: '지울 글' });
    expect((await remind(c, b, gone, at)).statusCode).toBe(200);
    expect((await req(c.conv.app, 'DELETE', `/api/messages/${gone}`, a)).statusCode).toBe(200);
    const doomedChannel = await createChannel(c.conv.app, a, 'remind-gone');
    expect((await req(c.conv.app, 'POST', `/api/conversations/${doomedChannel}/join`, b)).statusCode).toBe(200);
    const doomed = await sendAs(c, c.conv.ids.a, doomedChannel, { body: '사라질 채널' });
    expect((await remind(c, b, doomed, at)).statusCode).toBe(200);
    expect((await req(c.conv.app, 'DELETE', `/api/conversations/${doomedChannel}`, a)).statusCode).toBe(204);

    const cases: [typeof b, string][] = [[cUser, root], [a, randomUUID()], [a, 'not-a-uuid'], [b, gone], [b, doomed]];
    for (const [who, id] of cases) {
      for (const res of [await remind(c, who, id, at), await remind(c, who, id, inMs(c, -MIN)), await unremind(c, who, id)]) {
        expect({ status: res.statusCode, code: errorCode(res) }).toEqual({ status: 404, code: 'not_found' });
      }
    }
    expect(await reminderRows(c, c.conv.ids.c)).toEqual([]);
    // 삭제된 메시지의 행은 삭제 트랜잭션이 지우고, 삭제된 채널의 행은 남지만 목록에서 숨는다.
    expect((await reminderRows(c, c.conv.ids.b)).map((r) => r.message_id)).toEqual([doomed]);
    expect(await reminders(c, b)).toEqual([]);
  });

  it('FR-MSG-16 같은 사용자 같은 메시지 동시 걸기 2회는 행 1', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel } = await channelWithBot(c, 'remind-race');
    const root = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    const [x, y] = await Promise.all([remind(c, b, root, inMs(c, 20 * MIN)), remind(c, b, root, inMs(c, 40 * MIN))]);
    expect([x.statusCode, y.statusCode]).toEqual([200, 200]);
    const rows = await reminderRows(c, c.conv.ids.b);
    expect(rows).toHaveLength(1);
    expect([body(x).remind_at, body(y).remind_at]).toContain(rows[0]?.remind_at);
  });

  it('FR-MSG-16 사용자당 알림 상한: 새 알림은 409 reminder_limit·행 불변, 기존 행 시각 바꾸기는 200, 지운 뒤 새 알림은 다시 허용', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'remind-limit');
    const target = await sendAs(c, c.conv.ids.a, channel, { body: '대상' });
    const seeded = await c.conv.schema.pool.query<{ id: string }>(
      `INSERT INTO messages (id, conversation_id, seq, author_id, client_message_id, body, created_at)
       SELECT gen_random_uuid(), $1, 100000 + g, $2, gen_random_uuid(), 'seed', now() FROM generate_series(1, $3::int) g RETURNING id`,
      [channel, c.conv.ids.a, REMINDER_MAX_PER_USER],
    );
    await c.conv.schema.pool.query(
      'INSERT INTO message_reminders (user_id, message_id, remind_at, created_at, fired_at) SELECT $1, unnest($2::uuid[]), $3, $3, $3',
      [c.conv.ids.b, seeded.rows.map((r) => r.id), new Date(c.now)],
    );
    expect(await reminderRows(c, c.conv.ids.b)).toHaveLength(REMINDER_MAX_PER_USER);

    const over = await remind(c, b, target, inMs(c, 20 * MIN));
    expect({ status: over.statusCode, code: errorCode(over) }).toEqual({ status: 409, code: 'reminder_limit' });
    expect(await reminderRows(c, c.conv.ids.b)).toHaveLength(REMINDER_MAX_PER_USER);
    const existing = seeded.rows[0]?.id as string;
    expect(body(await remind(c, b, existing, inMs(c, 20 * MIN)))).toEqual({ message_id: existing, remind_at: inMs(c, 20 * MIN), fired_at: null });
    expect((await reminders(c, b)).length).toBe(REMINDER_MAX_PER_USER);
    expect((await unremind(c, b, existing)).statusCode).toBe(200);
    expect((await remind(c, b, target, inMs(c, 20 * MIN))).statusCode).toBe(200);
    expect(await reminderRows(c, c.conv.ids.b)).toHaveLength(REMINDER_MAX_PER_USER);
    expect((await remind(c, a, target, inMs(c, 20 * MIN))).statusCode).toBe(200);
  });

  it('FR-MSG-16 메시지 삭제 → 그 메시지의 알림 행 0(모든 사용자), 이어 새 알림이 상한에 막히지 않는다', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'remind-del');
    const doomed = await sendAs(c, c.conv.ids.a, channel, { body: '지울 글' });
    const next = await sendAs(c, c.conv.ids.a, channel, { body: '다음 글' });
    const seeded = await c.conv.schema.pool.query<{ id: string }>(
      `INSERT INTO messages (id, conversation_id, seq, author_id, client_message_id, body, created_at)
       SELECT gen_random_uuid(), $1, 100000 + g, $2, gen_random_uuid(), 'seed', now() FROM generate_series(1, $3::int) g RETURNING id`,
      [channel, c.conv.ids.a, REMINDER_MAX_PER_USER - 1],
    );
    await c.conv.schema.pool.query(
      'INSERT INTO message_reminders (user_id, message_id, remind_at, created_at, fired_at) SELECT $1, unnest($2::uuid[]), $3, $3, $3',
      [c.conv.ids.b, seeded.rows.map((r) => r.id), new Date(c.now)],
    );
    expect((await remind(c, b, doomed, inMs(c, 20 * MIN))).statusCode).toBe(200);
    expect((await remind(c, a, doomed, inMs(c, 20 * MIN))).statusCode).toBe(200);
    expect(await reminderRows(c, c.conv.ids.b)).toHaveLength(REMINDER_MAX_PER_USER);

    expect((await req(c.conv.app, 'DELETE', `/api/messages/${doomed}`, a)).statusCode).toBe(200);
    const left = await c.conv.schema.pool.query('SELECT 1 FROM message_reminders WHERE message_id = $1', [doomed]);
    expect(left.rowCount).toBe(0);
    expect(await reminderRows(c, c.conv.ids.b)).toHaveLength(REMINDER_MAX_PER_USER - 1);
    expect((await remind(c, b, next, inMs(c, 20 * MIN))).statusCode).toBe(200);
  });

  it('FR-MSG-16 목록 항목 투영·정렬(remind_at, 동률 message_id)·필터: 탈퇴하면 숨고 재가입하면 다시 보이며, 지난 알림도 남는다', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'remind-list');
    const m1 = await sendAs(c, c.conv.ids.a, channel, { body: '첫째' });
    const m2 = await sendAs(c, c.conv.ids.a, channel, { body: '둘째' });
    const dmMsg = await sendAs(c, c.botUserId, c.botDm, { body: '봇 DM' });
    const same = inMs(c, 20 * MIN);
    expect((await remind(c, b, m1, same)).statusCode).toBe(200);
    expect((await remind(c, b, m2, same)).statusCode).toBe(200);
    expect((await remind(c, a, dmMsg, inMs(c, 10 * MIN))).statusCode).toBe(200);

    const listed = await reminders(c, b);
    expect(listed.map((i) => i.message_id)).toEqual([m1, m2].sort());
    const one = listed.find((i) => i.message_id === m1);
    expect(one).toEqual({
      message_id: m1, conversation_id: channel, conversation: { kind: 'channel', name: 'remind-list' }, root_id: null, author_id: c.conv.ids.a,
      body: '첫째', created_at: new Date(c.now).toISOString(), edited_at: null, attachment_count: 0, remind_at: same, fired_at: null,
    });
    expect(Object.keys(one ?? {})).not.toContain('saved_at');
    const dmItems = await reminders(c, a);
    expect(dmItems.map((i) => [i.message_id, i.conversation.kind, i.conversation.name])).toEqual([[dmMsg, 'dm', null]]);

    // 지난 알림도 목록에 남는다(fired_at 값).
    const firedAt = new Date(c.now).toISOString();
    await c.conv.schema.pool.query('UPDATE message_reminders SET fired_at = $1 WHERE message_id = $2', [firedAt, m1]);
    expect((await reminders(c, b)).find((i) => i.message_id === m1)?.fired_at).toBe(firedAt);

    expect((await req(c.conv.app, 'DELETE', `/api/conversations/${channel}/membership`, b)).statusCode).toBe(204);
    expect(await reminders(c, b)).toEqual([]);
    expect(await reminderRows(c, c.conv.ids.b)).toHaveLength(2);
    expect((await unremind(c, b, m1)).statusCode).toBe(404);
    expect((await req(c.conv.app, 'POST', `/api/conversations/${channel}/join`, b)).statusCode).toBe(200);
    expect((await reminders(c, b)).map((i) => i.message_id)).toEqual([m1, m2].sort());
  });

  it('FR-MSG-16 저장과 독립: 저장 없이 걸 수 있고, 저장 취소가 알림을 지우지 않으며, 알림 지우기가 저장을 지우지 않는다', async () => {
    const c = (ctx = await setupPushInt());
    const { b, channel } = await channelWithBot(c, 'remind-saved');
    const m = await sendAs(c, c.conv.ids.a, channel, { body: '원문' });
    const savedIds = async (): Promise<string[]> => (await req(c.conv.app, 'GET', '/api/saved/ids', b)).json<{ message_ids: string[] }>().message_ids;
    expect((await remind(c, b, m, inMs(c, 20 * MIN))).statusCode).toBe(200);
    expect(await savedIds()).toEqual([]);
    expect((await req(c.conv.app, 'PUT', `/api/messages/${m}/saved`, b)).statusCode).toBe(200);
    expect((await req(c.conv.app, 'DELETE', `/api/messages/${m}/saved`, b)).statusCode).toBe(200);
    expect((await reminders(c, b)).map((i) => i.message_id)).toEqual([m]);
    expect((await req(c.conv.app, 'PUT', `/api/messages/${m}/saved`, b)).statusCode).toBe(200);
    expect((await unremind(c, b, m)).statusCode).toBe(200);
    expect(await savedIds()).toEqual([m]);
  });
});
