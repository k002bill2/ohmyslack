/**
 * S2-SEC3-01 기동 스키마 확인을 실제 테스트 DB 스키마로: migrate 전에는 거부, migrate 뒤에는 통과.
 * 참고 출처: 일반 관념(fail-fast 기동 확인).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '../../src/db/migrate.js';
import { SchemaNotMigratedError, assertSchemaMigrated } from '../../src/db/schema-check.js';
import { createTestSchema, withClient, type TestSchema } from '../support/test-db.js';

describe('기동 스키마 확인(실DB)', () => {
  const schemas: TestSchema[] = [];
  afterEach(async () => {
    await Promise.all(schemas.splice(0).map((s) => s.drop()));
  });

  it('빈 스키마는 거부하고 migrate 뒤에는 통과한다', async () => {
    const schema = await createTestSchema();
    schemas.push(schema);
    await expect(assertSchemaMigrated(schema.pool)).rejects.toBeInstanceOf(SchemaNotMigratedError);
    await withClient(schema.pool, (client) => migrate(client));
    await expect(assertSchemaMigrated(schema.pool)).resolves.toBeUndefined();
  });
});
