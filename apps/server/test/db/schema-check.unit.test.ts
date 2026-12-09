/**
 * S2-SEC3-01 기동 스키마 확인(fail-fast): 코드가 기대하는 최신 마이그레이션이 schema_migrations에 없으면 기동을 거부한다.
 * 참고 출처: 일반 관념(fail-fast 기동 확인).
 */
import { describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, loadMigrations } from '../../src/db/migrate.js';
import {
  REQUIRED_MIGRATION,
  SCHEMA_CHECK_RETRY_INTERVAL_MS,
  SCHEMA_CHECK_RETRY_WINDOW_MS,
  SchemaCheckFailedError,
  SchemaNotMigratedError,
  assertSchemaMigrated,
  waitForSchemaMigrated,
  type SchemaQuery,
} from '../../src/db/schema-check.js';

/** 가짜 pool: 장부 테이블 유무와 적용된 이름 목록만 흉내 낸다. */
function fakePool(ledger: boolean, applied: readonly string[]): SchemaQuery & { readonly sql: string[] } {
  const sql: string[] = [];
  return {
    sql,
    async query(text: string, values?: readonly unknown[]) {
      sql.push(text);
      if (text.includes('to_regclass')) return { rows: [{ ledger }] };
      if (!ledger) throw new Error('relation "schema_migrations" does not exist');
      return { rows: applied.includes(String(values?.[0])) ? [{ found: 1 }] : [] };
    },
  };
}

describe('기동 스키마 확인(S2-SEC3-01)', () => {
  it('기대 이름은 마이그레이션 디렉터리의 최신 파일과 같다(새 마이그레이션을 추가하면 이 상수도 함께 올린다)', async () => {
    const files = await loadMigrations(MIGRATIONS_DIR);
    expect(REQUIRED_MIGRATION).toBe(files.at(-1)?.name);
  });

  it('장부 테이블이 없으면 이름만 담은 오류로 거부한다', async () => {
    const pool = fakePool(false, []);
    const error = await assertSchemaMigrated(pool).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaNotMigratedError);
    expect((error as SchemaNotMigratedError).migration).toBe(REQUIRED_MIGRATION);
    expect((error as Error).message).toContain(REQUIRED_MIGRATION);
    expect(pool.sql.some((s) => s.includes('FROM schema_migrations'))).toBe(false);
  });

  it('장부에 최신 이름이 없으면(이전 마이그레이션까지만 적용) 거부한다', async () => {
    await expect(assertSchemaMigrated(fakePool(true, ['0014_message_reminders.sql']))).rejects.toBeInstanceOf(SchemaNotMigratedError);
  });

  it('DB 접속·조회 오류는 코드만 담은 오류로 바꾼다 — 원 문장(사용자명 등)은 버린다', async () => {
    const leak = Object.assign(new Error('password authentication failed for user "secretuser"'), { code: '28P01' });
    const error = await assertSchemaMigrated({ query: () => Promise.reject(leak) }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaCheckFailedError);
    expect((error as SchemaCheckFailedError).code).toBe('28P01');
    expect((error as Error).message).toContain('28P01');
    expect((error as Error).message).not.toContain('secretuser');
    const odd = await assertSchemaMigrated({ query: () => Promise.reject(Object.assign(new Error('x secretuser'), { code: 'bad code "secretuser"' })) }).catch((e: unknown) => e);
    expect((odd as SchemaCheckFailedError).code).toBe('unknown');
    expect(JSON.stringify({ m: (odd as Error).message, s: String(odd) })).not.toContain('secretuser');
  });

  it('장부에 최신 이름이 있으면 통과한다', async () => {
    await expect(assertSchemaMigrated(fakePool(true, ['0014_message_reminders.sql', REQUIRED_MIGRATION]))).resolves.toBeUndefined();
  });
});

/** 가짜 시계·잠: sleep이 시계를 앞으로 민다. */
function fakeTime() {
  let now = 0;
  const sleeps: number[] = [];
  return { now: () => now, sleep: async (ms: number) => { sleeps.push(ms); now += ms; }, sleeps };
}

/** 처음 failures번은 연결 오류(code)로 실패하고 그 뒤로는 장부 응답을 흉내 낸다. */
function flakyPool(failures: number, code: string, applied: readonly string[] = [REQUIRED_MIGRATION]): SchemaQuery & { readonly calls: () => number } {
  let calls = 0;
  const ok = fakePool(true, applied);
  return {
    calls: () => calls,
    async query(text: string, values?: unknown[]) {
      calls += 1;
      if (calls <= failures) throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432 user=secretuser'), { code });
      return ok.query(text, values);
    },
  };
}

describe('기동 스키마 확인 — 연결 오류 재시도(review4 P2-1)', () => {
  it('연결 오류가 몇 번 난 뒤 DB가 뜨면 통과한다(대기 알림은 1번만)', async () => {
    const time = fakeTime();
    const waits: string[] = [];
    await expect(waitForSchemaMigrated(flakyPool(5, 'ECONNREFUSED'), { ...time, onWait: (code) => waits.push(code) })).resolves.toBeUndefined();
    expect(time.sleeps).toHaveLength(5);
    expect(time.sleeps.every((ms) => ms === SCHEMA_CHECK_RETRY_INTERVAL_MS)).toBe(true);
    expect(waits).toEqual(['ECONNREFUSED']);
  });

  it('연결 오류가 계속되면 상한(SCHEMA_CHECK_RETRY_WINDOW_MS)까지 재시도한 뒤 코드만 담아 거부한다', async () => {
    const time = fakeTime();
    const waits: string[] = [];
    const pool = flakyPool(Number.POSITIVE_INFINITY, '57P03');
    const error = await waitForSchemaMigrated(pool, { ...time, onWait: (code) => waits.push(code) }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaCheckFailedError);
    expect((error as SchemaCheckFailedError).code).toBe('57P03');
    expect((error as Error).message).not.toContain('secretuser');
    expect(time.now()).toBeGreaterThanOrEqual(SCHEMA_CHECK_RETRY_WINDOW_MS);
    expect(time.now()).toBeLessThan(SCHEMA_CHECK_RETRY_WINDOW_MS + SCHEMA_CHECK_RETRY_INTERVAL_MS);
    expect(pool.calls()).toBe(SCHEMA_CHECK_RETRY_WINDOW_MS / SCHEMA_CHECK_RETRY_INTERVAL_MS + 1);
    expect(waits).toHaveLength(1);
  });

  it.each(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', '57P03', '08006'])('%s는 연결 계열이라 재시도한다', async (code) => {
    const time = fakeTime();
    await expect(waitForSchemaMigrated(flakyPool(1, code), time)).resolves.toBeUndefined();
    expect(time.sleeps).toHaveLength(1);
  });

  it.each([
    ['timeout exceeded when trying to connect', 'db_pool_timeout'],
    ['Connection terminated due to connection timeout', 'db_pool_timeout'],
    ['Connection terminated unexpectedly', 'connection_lost'],
  ])('코드 없는 pg 오류 중 연결 시간 초과·연결 끊김(%s)은 고정 코드(%s)로 재시도한다', async (message, code) => {
    const time = fakeTime();
    const waits: string[] = [];
    let calls = 0;
    const pool: SchemaQuery = {
      async query(text, values) {
        calls += 1;
        if (calls === 1) throw new Error(message);
        return fakePool(true, [REQUIRED_MIGRATION]).query(text, values);
      },
    };
    await expect(waitForSchemaMigrated(pool, { ...time, onWait: (c) => waits.push(c) })).resolves.toBeUndefined();
    expect(time.sleeps).toHaveLength(1);
    expect(waits).toEqual([code]);
  });

  it('그 밖의 코드 없는 오류(SSL 미지원 등)는 기다려도 고쳐지지 않으므로 재시도 없이 즉시 거부한다', async () => {
    const time = fakeTime();
    const waits: string[] = [];
    const pool: SchemaQuery = { query: () => Promise.reject(new Error('The server does not support SSL connections')) };
    const error = await waitForSchemaMigrated(pool, { ...time, onWait: (c) => waits.push(c) }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaCheckFailedError);
    expect((error as SchemaCheckFailedError).code).toBe('unknown');
    expect((error as Error).message).not.toContain('SSL');
    expect(time.sleeps).toHaveLength(0);
    expect(waits).toHaveLength(0);
  });

  it.each(['28P01', '3D000', '42501', '28000'])('%s(인증·DB 없음·권한)는 재시도 없이 즉시 거부한다', async (code) => {
    const time = fakeTime();
    const waits: string[] = [];
    const error = await waitForSchemaMigrated(flakyPool(1, code), { ...time, onWait: (c) => waits.push(c) }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaCheckFailedError);
    expect((error as SchemaCheckFailedError).code).toBe(code);
    expect(time.sleeps).toHaveLength(0);
    expect(waits).toHaveLength(0);
  });

  it('미적용 스키마는 재시도 없이 즉시 거부한다', async () => {
    const time = fakeTime();
    const error = await waitForSchemaMigrated(fakePool(true, ['0014_message_reminders.sql']), time).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaNotMigratedError);
    expect(time.sleeps).toHaveLength(0);
  });

  it('연결 오류로 기다리다 DB가 뜬 뒤 미적용이면 그때 즉시 거부한다', async () => {
    const time = fakeTime();
    const error = await waitForSchemaMigrated(flakyPool(2, 'ECONNREFUSED', []), time).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SchemaNotMigratedError);
    expect(time.sleeps).toHaveLength(2);
  });

  it('재시도 상한은 약 60초다', () => {
    expect(SCHEMA_CHECK_RETRY_WINDOW_MS).toBe(60_000);
    expect(SCHEMA_CHECK_RETRY_INTERVAL_MS).toBeLessThanOrEqual(5_000);
  });
});
