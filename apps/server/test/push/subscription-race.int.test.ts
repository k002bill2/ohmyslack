import { afterEach, describe, expect, it } from 'vitest';
import { as, device, req, setupPushInt, subscribe, subscriptionBody, teardownPushInt, type PushIntContext } from './push-harness.js';

/** 구독 등록 동시 실행: 교차 소유 이전 교착·신규 endpoint 동시 삽입 경쟁이 500·누락 없이 직렬화된다. */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

const ROUNDS = 20;

describe('push 구독 동시 등록', () => {
  it('교차 등록 X(A,a)·Y(B,b)를 동시에 실행해도 둘 다 성공하고 소유는 각 등록자다', async () => {
    const c = (ctx = await setupPushInt());
    const a = await as(c.conv.app, 'a');
    const b = await as(c.conv.app, 'b');
    for (let i = 0; i < ROUNDS; i += 1) {
      const x = device(`x${i}`);
      const y = device(`y${i}`);
      // 준비: X는 B 소유, Y는 A 소유로 만든 뒤, A가 X를·B가 Y를 동시에 등록한다(서로의 행을 지우며 반대 순서로 잠금).
      await subscribe(c, b, x);
      await subscribe(c, a, y);
      const [r1, r2] = await Promise.all([
        req(c.conv.app, 'POST', '/api/push/subscriptions', a, subscriptionBody(x)),
        req(c.conv.app, 'POST', '/api/push/subscriptions', b, subscriptionBody(y)),
      ]);
      expect([r1.statusCode, r2.statusCode]).toEqual([201, 201]);
      const rows = await c.conv.schema.pool.query<{ endpoint: string; user_id: string }>('SELECT endpoint, user_id FROM push_subscriptions');
      const owner = new Map(rows.rows.map((r) => [r.endpoint, r.user_id]));
      expect(owner.get(x.endpoint)).toBe(c.conv.ids.a);
      expect(owner.get(y.endpoint)).toBe(c.conv.ids.b);
    }
  });

  it('같은 신규 endpoint를 두 사용자가 동시에 등록하면 둘 다 2xx이고 행 1개·소유자는 하나다', async () => {
    const c = (ctx = await setupPushInt());
    const a = await as(c.conv.app, 'a');
    const b = await as(c.conv.app, 'b');
    for (let i = 0; i < ROUNDS; i += 1) {
      const d = device(`n${i}`);
      const [r1, r2] = await Promise.all([
        req(c.conv.app, 'POST', '/api/push/subscriptions', a, subscriptionBody(d)),
        req(c.conv.app, 'POST', '/api/push/subscriptions', b, subscriptionBody(d)),
      ]);
      expect([r1.statusCode, r2.statusCode].every((s) => s >= 200 && s < 300)).toBe(true);
      const rows = await c.conv.schema.pool.query<{ user_id: string }>('SELECT user_id FROM push_subscriptions WHERE endpoint = $1', [d.endpoint]);
      expect(rows.rows).toHaveLength(1);
    }
  });
});
