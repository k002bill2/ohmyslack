import { afterEach, describe, expect, it } from 'vitest';
import { PUSH_SUBSCRIPTIONS_PER_USER } from '../../src/modules/push/index.js';
import { as, device, flush, req, sendAs, setupPushInt, subscribe, subscriptionBody, teardownPushInt, type PushIntContext } from './push-harness.js';

/** 구독 수 상한(세션당 1, 사용자당 PUSH_SUBSCRIPTIONS_PER_USER)과 다른 사용자 endpoint 등록 시 소유 이전. */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

async function rowsOf(c: PushIntContext, userId: string): Promise<string[]> {
  const res = await c.conv.schema.pool.query<{ endpoint: string }>(
    'SELECT endpoint FROM push_subscriptions WHERE user_id = $1 ORDER BY endpoint',
    [userId],
  );
  return res.rows.map((r) => r.endpoint);
}

describe('push 구독 수 상한', () => {
  it('같은 세션이 다른 endpoint를 상한+1번 등록하면 마지막 1건만 남고 알림도 그 기기로만 간다', async () => {
    const c = (ctx = await setupPushInt());
    const a = await as(c.conv.app, 'a');
    const devices = Array.from({ length: PUSH_SUBSCRIPTIONS_PER_USER + 1 }, (_, i) => device(`s${i}`));
    for (const d of devices) {
      await subscribe(c, a, d);
      c.now += 1_000;
    }
    const last = devices.at(-1);
    if (last === undefined) throw new Error('unreachable');
    expect(await rowsOf(c, c.conv.ids.a)).toEqual([last.endpoint]);
    await sendAs(c, c.botUserId, c.botDm);
    await flush(c);
    expect(c.received).toHaveLength(1);
    expect(c.received[0]?.path).toContain(`-s${PUSH_SUBSCRIPTIONS_PER_USER}-`);
  });

  it('사용자가 상한+1개 세션에서 등록하면 행은 상한 개이고 가장 오래 전에 등록한 기기가 빠진다', async () => {
    const c = (ctx = await setupPushInt());
    const devices = [];
    for (let i = 0; i <= PUSH_SUBSCRIPTIONS_PER_USER; i += 1) {
      const session = await as(c.conv.app, 'a');
      const d = device(`u${i}`);
      await subscribe(c, session, d);
      devices.push(d);
      c.now += 1_000;
    }
    const rows = await rowsOf(c, c.conv.ids.a);
    expect(rows).toHaveLength(PUSH_SUBSCRIPTIONS_PER_USER);
    expect(rows).not.toContain(devices[0]?.endpoint);
    expect(rows).toEqual(devices.slice(1).map((d) => d.endpoint).sort());
  });

  it('같은 세션·같은 endpoint 재등록은 1행을 유지하고 다른 사용자의 구독 수는 상한 판정에 들어가지 않는다', async () => {
    const c = (ctx = await setupPushInt());
    const a = await as(c.conv.app, 'a');
    const b = await as(c.conv.app, 'b');
    const bDevice = device('b');
    await subscribe(c, b, bDevice);
    const d = device('a');
    const first = await subscribe(c, a, d);
    expect(await subscribe(c, a, d)).toBe(first);
    expect(await rowsOf(c, c.conv.ids.a)).toEqual([d.endpoint]);
    expect(await rowsOf(c, c.conv.ids.b)).toEqual([bDevice.endpoint]);
  });

  it('다른 사용자가 같은 endpoint를 등록하면 기존 행을 지우고 새 소유자의 새 구독으로 만든다', async () => {
    const c = (ctx = await setupPushInt());
    const a = await as(c.conv.app, 'a');
    const b = await as(c.conv.app, 'b');
    const d = device('shared');
    const aId = await subscribe(c, a, d);
    await c.conv.schema.pool.query('UPDATE push_subscriptions SET last_success_at = now()');
    const res = await req(c.conv.app, 'POST', '/api/push/subscriptions', b, subscriptionBody(d));
    expect(res.statusCode).toBe(201);
    const bId = res.json<{ subscription: { id: string } }>().subscription.id;
    expect(bId).not.toBe(aId);
    expect(await rowsOf(c, c.conv.ids.a)).toEqual([]);
    expect(await rowsOf(c, c.conv.ids.b)).toEqual([d.endpoint]);
    const row = await c.conv.schema.pool.query<{ last_success_at: Date | null }>('SELECT last_success_at FROM push_subscriptions');
    expect(row.rows).toEqual([{ last_success_at: null }]);
    // 이전 소유자는 새 구독을 지울 수 없다.
    expect((await req(c.conv.app, 'DELETE', `/api/push/subscriptions/${bId}`, a)).statusCode).toBe(404);
  });
});
