/**
 * 기동 스키마 확인(S2-SEC3-01, fail-fast): 이 코드가 기대하는 최신 마이그레이션이 schema_migrations에 없으면 기동을 거부한다.
 * 마이그레이션 전 DB로 새 서버가 뜨면 보존 삭제 트랜잭션이 없는 테이블 때문에 조용히 롤백되기 때문이다(보존 정책 fail-open).
 * 마이그레이션은 자동 적용하지 않는다 — 사람이 런북(docs/runbooks/UPGRADE.md)대로 `migrate` 후 재기동한다.
 */

/** 코드가 기대하는 최신 마이그레이션 파일 이름 — 유일한 지정 지점. 단위 테스트가 migrations 디렉터리 최신 파일과 같음을 강제한다. */
export const REQUIRED_MIGRATION = '0015_attachment_previews.sql';

/** pg.Pool·PoolClient의 query 중 이 확인이 쓰는 모양만. */
export interface SchemaQuery {
  query(text: string, values?: unknown[]): Promise<{ readonly rows: readonly unknown[] }>;
}

export class SchemaNotMigratedError extends Error {
  override readonly name = 'SchemaNotMigratedError';
  constructor(readonly migration: string) {
    super(`마이그레이션 미적용: ${migration} — migrate 실행 후 서버를 다시 기동하세요(docs/runbooks/UPGRADE.md)`);
  }
}

/** DB 접속·조회 실패 — 원 오류 문장(사용자명·호스트가 들어갈 수 있음)은 버리고 코드(SQLSTATE·연결 오류 코드)만 담는다. */
export class SchemaCheckFailedError extends Error {
  override readonly name = 'SchemaCheckFailedError';
  constructor(readonly code: string) {
    super(`기동 스키마 확인 실패(DB 접속·조회 오류 ${code}) — DB가 떠 있는지 확인 후 서버를 다시 기동하세요`);
  }
}

function errorCode(error: unknown): string {
  const code = typeof error === 'object' && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : 'unknown';
}

async function rowsOf(db: SchemaQuery, text: string, values?: unknown[]): Promise<readonly unknown[]> {
  try {
    return (await db.query(text, values)).rows;
  } catch (error) {
    throw new SchemaCheckFailedError(errorCode(error));
  }
}

function isTrue(rows: readonly unknown[]): boolean {
  const row = rows[0];
  return typeof row === 'object' && row !== null && (row as { readonly ledger?: unknown }).ledger === true;
}

/**
 * 현재 search_path 스키마의 장부에 `migration`이 있는지 확인하고, 없으면 SchemaNotMigratedError(이름만 담음)를 던진다.
 * DB에 닿지 못하거나 조회가 실패하면 SchemaCheckFailedError(코드만) — 기동 거부는 같다.
 */
export async function assertSchemaMigrated(db: SchemaQuery, migration: string = REQUIRED_MIGRATION): Promise<void> {
  if (!isTrue(await rowsOf(db, "SELECT to_regclass('schema_migrations') IS NOT NULL AS ledger"))) throw new SchemaNotMigratedError(migration);
  const found = await rowsOf(db, 'SELECT 1 AS found FROM schema_migrations WHERE name = $1', [migration]);
  if (found.length === 0) throw new SchemaNotMigratedError(migration);
}
