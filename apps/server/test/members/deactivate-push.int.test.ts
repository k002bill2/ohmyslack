import { afterEach, describe, expect, it } from 'vitest';
import { as, device, req, setupPushInt, subscribe, teardownPushInt, type PushIntContext } from '../push/push-harness.js';

/** 멤버 비활성화는 세션 폐기와 같은 트랜잭션에서 그 사용자의 push 구독을 지운다(원격 로그아웃과 같은 규칙). */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

async function countFor(c: PushIntContext, userId: string): Promise<number> {
  const res = await c.conv.schema.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id = $1', [userId]);
  return res.rows[0]?.n ?? -1;
}

describe('멤버 비활성화와 push 구독', () => {
  it('비활성화하면 그 사용자의 구독이 0행이 되고 다른 사용자 구독은 그대로다', async () => {
    const c = (ctx = await setupPushInt());
    const owner = await as(c.conv.app, 'a');
    await subscribe(c, owner, device('owner'));
    await subscribe(c, await as(c.conv.app, 'b'), device('b1'));
    await subscribe(c, await as(c.conv.app, 'b'), device('b2'));
    expect(await countFor(c, c.conv.ids.b)).toBe(2);
    expect((await req(c.conv.app, 'POST', `/api/admin/members/${c.conv.ids.b}/deactivate`, owner)).statusCode).toBe(204);
    expect(await countFor(c, c.conv.ids.b)).toBe(0);
    expect(await countFor(c, c.conv.ids.a)).toBe(1);
  });

  it('비활성화가 거부되면(마지막 owner) 구독은 지워지지 않는다', async () => {
    const c = (ctx = await setupPushInt());
    const owner = await as(c.conv.app, 'a');
    await subscribe(c, owner, device('owner'));
    expect((await req(c.conv.app, 'POST', `/api/admin/members/${c.conv.ids.a}/deactivate`, owner)).statusCode).toBe(409);
    expect(await countFor(c, c.conv.ids.a)).toBe(1);
  });
});
