/**
 * 기동 스키마 확인(S2-SEC3-01, fail-fast): 이 코드가 기대하는 최신 마이그레이션이 schema_migrations에 없으면 기동을 거부한다.
 * 마이그레이션 전 DB로 새 서버가 뜨면 보존 삭제 트랜잭션이 없는 테이블 때문에 조용히 롤백되기 때문이다(보존 정책 fail-open).
 * 마이그레이션은 자동 적용하지 않는다 — 사람이 런북(docs/runbooks/UPGRADE.md)대로 `migrate` 후 재기동한다.
 */

/** 코드가 기대하는 최신 마이그레이션 파일 이름 — 유일한 지정 지점. 단위 테스트가 migrations 디렉터리 최신 파일과 같음을 강제한다. */
export const REQUIRED_MIGRATION = '0015_attachment_previews.sql';

/**
 * 기동 시 DB 연결 오류 재시도 상한(review4 P2-1): 재부팅 직후 Postgres 컨테이너보다 서버가 먼저 뜨는 순서 어긋남만 흡수한다.
 * 이 시간 안에 연결되지 않으면 기동을 거부한다(LaunchAgent 재시작에 맡김 — docs/runbooks/UPGRADE.md 6단계).
 */
export const SCHEMA_CHECK_RETRY_WINDOW_MS = 60_000;
/** 연결 오류 재시도 간격. */
export const SCHEMA_CHECK_RETRY_INTERVAL_MS = 2_000;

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

/** Node 소켓·DNS 연결 오류 코드 — DB가 아직 안 떴거나 네트워크가 잠깐 끊긴 경우. */
const CONNECTION_ERROR_CODES: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE']);
/** Postgres가 기동·종료 중(57P01 admin_shutdown·57P02 crash_shutdown·57P03 cannot_connect_now). */
const STARTING_SQLSTATES: ReadonlySet<string> = new Set(['57P01', '57P02', '57P03']);

/**
 * 시간이 지나면 풀릴 수 있는 연결 계열 오류인가. 코드 없는 오류(`unknown` — pg 연결 시간 초과 등)도 연결 단계 실패로 본다.
 * 인증(28P01)·DB 없음(3D000)·권한(42501) 같은 그 밖 SQLSTATE는 기다려도 고쳐지지 않으므로 아니다.
 */
export function isTransientConnectionCode(code: string): boolean {
  return code === 'unknown' || CONNECTION_ERROR_CODES.has(code) || STARTING_SQLSTATES.has(code) || /^08[0-9A-Z]{3}$/.test(code);
}

export interface SchemaWaitOptions {
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** 연결 오류로 처음 기다리기 시작할 때 1번만 — 재시도마다 로그를 남기지 않는다. */
  readonly onWait?: (code: string) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * `assertSchemaMigrated`에 기동 순서 어긋남 흡수를 더한다. 연결 계열 오류는 SCHEMA_CHECK_RETRY_WINDOW_MS 동안
 * SCHEMA_CHECK_RETRY_INTERVAL_MS 간격으로 다시 시도하고, 미적용 스키마·인증·DB 없음·권한 오류는 바로 던진다.
 */
export async function waitForSchemaMigrated(db: SchemaQuery, options: SchemaWaitOptions = {}): Promise<void> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const start = now();
  let waiting = false;
  for (;;) {
    try {
      await assertSchemaMigrated(db);
      return;
    } catch (error) {
      if (!(error instanceof SchemaCheckFailedError) || !isTransientConnectionCode(error.code) || now() - start >= SCHEMA_CHECK_RETRY_WINDOW_MS) throw error;
      if (!waiting) options.onWait?.(error.code);
      waiting = true;
      await sleep(SCHEMA_CHECK_RETRY_INTERVAL_MS);
    }
  }
}
