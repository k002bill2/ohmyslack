/**
 * S2-SEC3-01 기동 스키마 확인(fail-fast): 코드가 기대하는 최신 마이그레이션이 schema_migrations에 없으면 기동을 거부한다.
 * 참고 출처: 일반 관념(fail-fast 기동 확인).
 */
import { describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, loadMigrations } from '../../src/db/migrate.js';
import { REQUIRED_MIGRATION, SchemaNotMigratedError, assertSchemaMigrated, type SchemaQuery } from '../../src/db/schema-check.js';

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

  it('장부에 최신 이름이 있으면 통과한다', async () => {
    await expect(assertSchemaMigrated(fakePool(true, ['0014_message_reminders.sql', REQUIRED_MIGRATION]))).resolves.toBeUndefined();
  });
});
