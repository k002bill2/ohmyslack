import type pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { SECRET } from '../auth/members-int-harness.js';
import { resetPassword } from '../../bin/lib/reset-password.js';
import { as, device, req, setupPushInt, subscribe, subscriptionBody, teardownPushInt, type PushIntContext } from './push-harness.js';

/**
 * 구독 등록 ∥ 계정 폐기(비활성화·비밀번호 재설정) 잠금 순서: 사용자 행 → 구독 행.
 * 폐기 트랜잭션을 "사용자 행 잠금을 쥔 채 진행 중"으로 고정해 등록을 그 뒤에 겹치면(결정적), 옛 순서(구독 삭제 → 사용자 FK 대기)는 교착이 난다.
 */
let ctx: PushIntContext | undefined;

afterEach(async () => {
  await teardownPushInt(ctx);
  ctx = undefined;
});

const ROUNDS = 20;
/**
 * 한 라운드(로그인 argon2 해시 + 구독 + 겹친 등록·폐기 + 검증 쿼리)의 시간 예산. 기본 testTimeout 5초는 20~40라운드에 빠듯하다:
 * 실측(load average ~200) (a)~(c) 20라운드 3.1~3.8초 ≈ 190ms/라운드, (d) 40라운드 + 재설정 해시 20회는 5초 초과.
 * 교착은 Postgres deadlock_timeout 뒤 40P01 오류(revokeError·500)로 드러나므로 예산을 늘려도 검출력은 같다.
 */
const ROUND_BUDGET_MS = 1000;
const TEST_TIMEOUT_MS = ROUNDS * ROUND_BUDGET_MS;

async function waitForLockWait(pool: pg.Pool): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    const res = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
    if ((res.rows[0]?.n ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** 비활성화 트랜잭션과 같은 순서(사용자 행 FOR UPDATE → 상태 변경 → 구독 DELETE)를 쥔 채, 등록이 대기하기 시작한 뒤에 끝낸다. */
async function revokeWhileRegistering(pool: pg.Pool, userId: string, register: () => Promise<{ statusCode: number }>): Promise<{ statusCode: number; revokeError?: string }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const pending = register();
    await waitForLockWait(pool);
    let revokeError: string | undefined;
    try {
      await client.query("UPDATE users SET status = 'disabled' WHERE id = $1", [userId]);
      await client.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      await client.query('DELETE FROM push_subscriptions WHERE user_id = $1', [userId]);
      await client.query('COMMIT');
    } catch (error) {
      revokeError = (error as { code?: string }).code ?? 'unknown';
      await client.query('ROLLBACK').catch(() => undefined);
    }
    const res = await pending;
    return revokeError === undefined ? { statusCode: res.statusCode } : { statusCode: res.statusCode, revokeError };
  } finally {
    client.release();
  }
}

async function countFor(c: PushIntContext, userId: string): Promise<number> {
  const res = await c.conv.schema.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id = $1', [userId]);
  return res.rows[0]?.n ?? -1;
}

describe('push 구독 등록 ∥ 계정 폐기 교착', () => {
  it('(a) 등록이 그 사용자의 기존 구독(같은 세션)을 정리하는 중 비활성화가 겹쳐도 교착 0, 비활성화가 이기면 구독 0행·등록 거부', { timeout: TEST_TIMEOUT_MS }, async () => {
    const c = (ctx = await setupPushInt());
    for (let i = 0; i < ROUNDS; i += 1) {
      const b = await as(c.conv.app, 'b');
      await subscribe(c, b, device(`old${i}`));
      const next = device(`new${i}`);
      const out = await revokeWhileRegistering(c.conv.schema.pool, c.conv.ids.b, () => req(c.conv.app, 'POST', '/api/push/subscriptions', b, subscriptionBody(next)));
      expect(out.revokeError).toBeUndefined();
      expect(out.statusCode).toBe(401);
      expect(await countFor(c, c.conv.ids.b)).toBe(0);
      await c.conv.schema.pool.query("UPDATE users SET status = 'active' WHERE id = $1", [c.conv.ids.b]);
    }
  });

  it('(b) 소유 이전으로 다른 사용자 구독을 지우는 등록 ∥ 그 다른 사용자 비활성화 → 교착 0, 등록은 성공하고 소유는 등록자', { timeout: TEST_TIMEOUT_MS }, async () => {
    const c = (ctx = await setupPushInt());
    const a = await as(c.conv.app, 'a');
    for (let i = 0; i < ROUNDS; i += 1) {
      const b = await as(c.conv.app, 'b');
      const d = device(`xfer${i}`);
      await subscribe(c, b, d);
      const out = await revokeWhileRegistering(c.conv.schema.pool, c.conv.ids.b, () => req(c.conv.app, 'POST', '/api/push/subscriptions', a, subscriptionBody(d)));
      expect(out.revokeError).toBeUndefined();
      expect(out.statusCode).toBe(201);
      const rows = await c.conv.schema.pool.query<{ user_id: string }>('SELECT user_id FROM push_subscriptions WHERE endpoint = $1', [d.endpoint]);
      expect(rows.rows.map((r) => r.user_id)).toEqual([c.conv.ids.a]);
      expect(await countFor(c, c.conv.ids.b)).toBe(0);
      await c.conv.schema.pool.query("UPDATE users SET status = 'active' WHERE id = $1", [c.conv.ids.b]);
      await c.conv.schema.pool.query('DELETE FROM push_subscriptions WHERE user_id = $1', [c.conv.ids.a]);
    }
  });

  it('(c) 실제 비활성화 API ∥ 등록을 동시에 실행해도 교착·500이 없고 결과가 일관된다', { timeout: TEST_TIMEOUT_MS }, async () => {
    const c = (ctx = await setupPushInt());
    const owner = await as(c.conv.app, 'a');
    for (let i = 0; i < ROUNDS; i += 1) {
      const b = await as(c.conv.app, 'b');
      await subscribe(c, b, device(`r${i}`));
      const [reg, off] = await Promise.all([
        req(c.conv.app, 'POST', '/api/push/subscriptions', b, subscriptionBody(device(`r2-${i}`))),
        req(c.conv.app, 'POST', `/api/admin/members/${c.conv.ids.b}/deactivate`, owner),
      ]);
      expect(off.statusCode).toBe(204);
      expect([201, 401]).toContain(reg.statusCode);
      expect(await countFor(c, c.conv.ids.b)).toBe(0);
      await c.conv.schema.pool.query("UPDATE users SET status = 'active' WHERE id = $1", [c.conv.ids.b]);
    }
  });

  it('(d) 비밀번호 재설정 트랜잭션 ∥ 등록: 고정 겹침 20회·실제 동시 20회 모두 교착 0, 재설정 뒤 그 사용자 구독 0행', { timeout: 2 * TEST_TIMEOUT_MS }, async () => {
    const c = (ctx = await setupPushInt());
    const email = (await c.conv.schema.pool.query<{ email_norm: string }>('SELECT email_norm FROM users WHERE id = $1', [c.conv.ids.b])).rows[0]?.email_norm ?? '';
    for (let i = 0; i < ROUNDS; i += 1) {
      const b = await as(c.conv.app, 'b');
      await subscribe(c, b, device(`p${i}`));
      const out = await revokeWhileRegistering(c.conv.schema.pool, c.conv.ids.b, () => req(c.conv.app, 'POST', '/api/push/subscriptions', b, subscriptionBody(device(`p2-${i}`))));
      expect(out.revokeError).toBeUndefined();
      expect(await countFor(c, c.conv.ids.b)).toBe(0);
      await c.conv.schema.pool.query("UPDATE users SET status = 'active' WHERE id = $1", [c.conv.ids.b]);
    }
    for (let i = 0; i < ROUNDS; i += 1) {
      const b = await as(c.conv.app, 'b');
      await subscribe(c, b, device(`q${i}`));
      const [reg] = await Promise.all([
        req(c.conv.app, 'POST', '/api/push/subscriptions', b, subscriptionBody(device(`q2-${i}`))),
        resetPassword(c.conv.schema.pool, { email, password: SECRET }),
      ]);
      expect([201, 401]).toContain(reg.statusCode);
      const live = await c.conv.schema.pool.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM push_subscriptions ps JOIN sessions s ON s.id = ps.session_id WHERE ps.user_id = $1 AND s.revoked_at IS NOT NULL',
        [c.conv.ids.b],
      );
      expect(live.rows[0]?.n).toBe(0);
    }
  });
});
