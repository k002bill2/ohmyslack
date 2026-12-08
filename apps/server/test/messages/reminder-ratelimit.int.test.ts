import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { REMINDER_WRITES_PER_MINUTE } from '../../src/shared.js';
import { createChannel, req } from '../conversations/conv-int-harness.js';
import { sendAs, setupPushInt, teardownPushInt, type PushIntContext } from '../push/push-harness.js';
import { channelWithBot, errorCode, mute } from './thread-mute-int-harness.js';
import { inMs, remind, reminderRows, unremind } from './reminder-int-harness.js';

/** FR-MSG-16 / TRD R3.17 §5: 계정별 알림 쓰기 상한(60초 창, 버킷 reminder — 저장·반응·끄기와 분리), 404·400이 429보다 먼저(버킷 미소비). 참고 출처: 일반 관념. */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

const MIN = 60_000;

describe('나중에 알림 레이트 리밋', () => {
  it('FR-MSG-16 알림 쓰기 상한 초과는 429 rate_limited·저장 0, 저장·반응·끄기 버킷과 분리, 다른 계정 영향 없음, 창이 지나면 다시 허용', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'remind-rl');
    const root = await sendAs(c, c.conv.ids.b, channel, { body: '원문' });
    const other = await sendAs(c, c.conv.ids.b, channel, { body: '다른 원문' });

    for (let i = 0; i < REMINDER_WRITES_PER_MINUTE; i += 1) {
      expect((i % 2 === 0 ? await remind(c, a, root, inMs(c, 20 * MIN)) : await unremind(c, a, root)).statusCode).toBe(200);
    }
    expect(await reminderRows(c, c.conv.ids.a)).toEqual([]);
    const over = await remind(c, a, other, inMs(c, 20 * MIN));
    expect({ status: over.statusCode, code: errorCode(over) }).toEqual({ status: 429, code: 'rate_limited' });
    expect(await reminderRows(c, c.conv.ids.a)).toEqual([]);
    expect((await unremind(c, a, root)).statusCode).toBe(429);

    expect((await req(c.conv.app, 'PUT', `/api/messages/${root}/saved`, a)).statusCode).toBe(200);
    expect((await req(c.conv.app, 'PUT', `/api/messages/${root}/reactions/${encodeURIComponent('👍')}`, a)).statusCode).toBe(200);
    expect((await mute(c, a, root)).statusCode).toBe(200);
    expect((await remind(c, b, other, inMs(c, 20 * MIN))).statusCode).toBe(200);

    c.now += 59_000;
    expect((await remind(c, a, other, inMs(c, 20 * MIN))).statusCode).toBe(429);
    c.now += 1_001;
    expect((await remind(c, a, other, inMs(c, 20 * MIN))).statusCode).toBe(200);
    expect((await reminderRows(c, c.conv.ids.a)).map((r) => r.message_id)).toEqual([other]);
  });

  it('FR-MSG-16 범위 밖 시각 400·삭제·없는·비참여 메시지 404는 버킷을 쓰지 않는다, 리밋 소진 후에도 404가 429보다 먼저', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'remind-sec');
    const live = await sendAs(c, c.conv.ids.a, channel, { body: '살아 있음' });
    const gone = await sendAs(c, c.conv.ids.a, channel, { body: '지울 글' });
    expect((await req(c.conv.app, 'DELETE', `/api/messages/${gone}`, a)).statusCode).toBe(200);
    const secret = await createChannel(c.conv.app, a, 'secret');
    const hidden = await sendAs(c, c.conv.ids.a, secret, { body: 'b는 비참여' });

    for (let i = 0; i < REMINDER_WRITES_PER_MINUTE * 2; i += 1) {
      const res = await remind(c, b, live, inMs(c, 10_000));
      expect({ status: res.statusCode, code: errorCode(res) }).toEqual({ status: 400, code: 'invalid_reminder_time' });
    }
    for (let i = 0; i < REMINDER_WRITES_PER_MINUTE; i += 1) {
      expect((i % 2 === 0 ? await remind(c, b, live, inMs(c, 20 * MIN)) : await unremind(c, b, live)).statusCode).toBe(200);
    }
    for (const id of [gone, randomUUID(), hidden]) {
      for (const res of [await remind(c, b, id, inMs(c, 20 * MIN)), await unremind(c, b, id)]) {
        expect({ status: res.statusCode, code: errorCode(res) }).toEqual({ status: 404, code: 'not_found' });
      }
    }
    expect((await remind(c, b, live, inMs(c, 20 * MIN))).statusCode).toBe(429);
    expect((await unremind(c, b, live)).statusCode).toBe(429);
  });
});
