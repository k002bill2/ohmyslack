import { afterEach, describe, expect, it } from 'vitest';
import { createChannel } from '../conversations/conv-int-harness.js';
import { as, device, flush, req, sendAs, setupPushInt, subscribe, teardownPushInt, type PushIntContext, type Session } from './push-harness.js';

/** TRD §6-2: 대상 조회 뒤 전송 전에 수신자 퇴장·채널 삭제·세션 폐기가 일어나면 그 대상에는 보내지 않는다. */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

interface Fixture {
  readonly c: PushIntContext;
  readonly a: Session;
  readonly b: Session;
  readonly channel: string;
}

/** 채널(owner A + 멤버 B + 봇), A·B 모두 구독. 봇 최상위 게시 → 사람 멤버 전원 대상. */
async function fixture(): Promise<Fixture> {
  const c = (ctx = await setupPushInt());
  const a = await as(c.conv.app, 'a');
  const b = await as(c.conv.app, 'b');
  const channel = await createChannel(c.conv.app, a, 'recheck-room');
  expect((await req(c.conv.app, 'POST', `/api/conversations/${channel}/join`, b)).statusCode).toBe(200);
  expect((await req(c.conv.app, 'POST', `/api/conversations/${channel}/bots`, a, { bot_user_id: c.botUserId })).statusCode).toBe(201);
  await subscribe(c, a, device('a'));
  await subscribe(c, b, device('b'));
  return { c, a, b, channel };
}

const sentTo = (c: PushIntContext, who: 'a' | 'b'): number => c.received.filter((r) => r.path.includes(`-${who}-`)).length;

describe('push 대상 조회 뒤 재확인', () => {
  it('조회 뒤 수신자가 채널을 나가면 그 사람에게는 보내지 않고 남은 멤버에게는 보낸다', async () => {
    const { c, channel } = await fixture();
    c.afterTargets = async () => {
      await c.conv.schema.pool.query('UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2', [
        channel,
        c.conv.ids.b,
      ]);
    };
    await sendAs(c, c.botUserId, channel);
    await flush(c);
    expect(sentTo(c, 'b')).toBe(0);
    expect(sentTo(c, 'a')).toBe(1);
  });

  it('조회 뒤 채널이 삭제되면 아무에게도 보내지 않는다', async () => {
    const { c, a, channel } = await fixture();
    c.afterTargets = async () => {
      expect((await req(c.conv.app, 'DELETE', `/api/conversations/${channel}`, a)).statusCode).toBeLessThan(300);
    };
    await sendAs(c, c.botUserId, channel);
    await flush(c);
    expect(c.received).toHaveLength(0);
  });

  it('조회 뒤 수신자 세션이 폐기되면 그 기기에는 보내지 않고 다른 기기에는 보낸다', async () => {
    const { c, channel } = await fixture();
    c.afterTargets = async () => {
      await c.conv.schema.pool.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1', [c.conv.ids.b]);
    };
    await sendAs(c, c.botUserId, channel);
    await flush(c);
    expect(sentTo(c, 'b')).toBe(0);
    expect(sentTo(c, 'a')).toBe(1);
  });

  it('조회 뒤 수신자 계정이 비활성화되면 그 사람에게는 보내지 않는다', async () => {
    const { c, channel } = await fixture();
    c.afterTargets = async () => {
      await c.conv.schema.pool.query("UPDATE users SET status = 'disabled' WHERE id = $1", [c.conv.ids.b]);
    };
    await sendAs(c, c.botUserId, channel);
    await flush(c);
    expect(sentTo(c, 'b')).toBe(0);
    expect(sentTo(c, 'a')).toBe(1);
  });
});
