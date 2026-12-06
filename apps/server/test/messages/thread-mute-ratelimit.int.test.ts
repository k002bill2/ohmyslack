import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { SAVED_WRITES_PER_MINUTE, THREAD_MUTE_WRITES_PER_MINUTE } from '../../src/shared.js';
import { as, createChannel, req } from '../conversations/conv-int-harness.js';
import { sendAs, setupPushInt, teardownPushInt, type PushIntContext } from '../push/push-harness.js';
import { channelWithBot, errorCode, mute, muteRows, unmute } from './thread-mute-int-harness.js';

/** FR-MSG-15 / TRD R3.16 §5: 계정별 끄기 쓰기 상한(60초 창, 버킷 thread_mute — 저장·반응과 분리), 404가 429보다 먼저. 참고 출처: 일반 관념. */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

describe('스레드 알림 끄기 레이트 리밋', () => {
  it('FR-MSG-15 끄기 쓰기 상한 초과는 429 rate_limited·저장 0, 저장·반응 버킷과 분리, 다른 계정 영향 없음, 창이 지나면 다시 허용', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'mute-rl');
    const root = await sendAs(c, c.conv.ids.b, channel, { body: '원문' });
    const other = await sendAs(c, c.conv.ids.b, channel, { body: '다른 원문' });

    for (let i = 0; i < THREAD_MUTE_WRITES_PER_MINUTE; i += 1) {
      expect((i % 2 === 0 ? await mute(c, a, root) : await unmute(c, a, root)).statusCode).toBe(200);
    }
    expect(await muteRows(c, c.conv.ids.a)).toBe(0);
    const over = await mute(c, a, other);
    expect(over.statusCode).toBe(429);
    expect(errorCode(over)).toBe('rate_limited');
    expect(await muteRows(c, c.conv.ids.a)).toBe(0);
    expect((await unmute(c, a, root)).statusCode).toBe(429);

    // 저장·반응 버킷은 별도다.
    expect(SAVED_WRITES_PER_MINUTE).toBeGreaterThan(0);
    expect((await req(c.conv.app, 'PUT', `/api/messages/${root}/saved`, a)).statusCode).toBe(200);
    expect((await req(c.conv.app, 'PUT', `/api/messages/${root}/reactions/${encodeURIComponent('👍')}`, a)).statusCode).toBe(200);
    expect((await mute(c, b, other)).statusCode).toBe(200);

    c.now += 59_000;
    expect((await mute(c, a, other)).statusCode).toBe(429);
    c.now += 1_001;
    expect((await mute(c, a, other)).statusCode).toBe(200);
    expect(await muteRows(c, c.conv.ids.a)).toBe(1);
  });

  it('FR-MSG-15 리밋 소진 후에도 삭제·없는·비참여 원문은 404, 답글 400은 버킷을 쓰지 않는다, 접근 가능한 원문만 429', async () => {
    const c = (ctx = await setupPushInt());
    const { a, b, channel } = await channelWithBot(c, 'mute-sec');
    const live = await sendAs(c, c.conv.ids.a, channel, { body: '살아 있음' });
    const reply = await sendAs(c, c.conv.ids.a, channel, { threadRootId: live, body: '답글' });
    const gone = await sendAs(c, c.conv.ids.a, channel, { body: '지울 글' });
    expect((await req(c.conv.app, 'DELETE', `/api/messages/${gone}`, a)).statusCode).toBe(200);
    const secret = await createChannel(c.conv.app, a, 'secret');
    const hidden = await sendAs(c, c.conv.ids.a, secret, { body: 'b는 비참여' });
    expect(await as(c.conv.app, 'c')).toBeDefined();

    for (let i = 0; i < THREAD_MUTE_WRITES_PER_MINUTE * 2; i += 1) expect((await mute(c, b, reply)).statusCode).toBe(400);
    for (let i = 0; i < THREAD_MUTE_WRITES_PER_MINUTE; i += 1) {
      expect((i % 2 === 0 ? await mute(c, b, live) : await unmute(c, b, live)).statusCode).toBe(200);
    }
    for (const write of [mute, unmute]) {
      for (const id of [gone, randomUUID(), hidden]) {
        const res = await write(c, b, id);
        expect({ status: res.statusCode, code: errorCode(res) }).toEqual({ status: 404, code: 'not_found' });
      }
      expect((await write(c, b, live)).statusCode).toBe(429);
    }
  });
});
