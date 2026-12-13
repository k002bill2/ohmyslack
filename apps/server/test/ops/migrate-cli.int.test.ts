import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultDeps, runMigrateCli } from '../../bin/lib/migrate-cli.js';
import { pipedIo, type CapturedIo } from '../auth/bootstrap-harness.js';
import { createTestSchema, type TestSchema } from '../support/test-db.js';

/**
 * 운영 마이그레이션 CLI 통합 테스트(ohmyslack_test). 실행 스키마 t_<runid>는 test-db 하네스가 만들고 지운다.
 * CLI는 DATABASE_URL만 받으므로 test-db의 isolatedConfig와 같은 방식(options의 `-c search_path=<스키마>`)을 URL 쿼리로 넣는다.
 */
const SERVER_DIR = fileURLToPath(new URL('../..', import.meta.url));
const TSX = fileURLToPath(new URL('../../../../node_modules/.bin/tsx', import.meta.url));
/** 저장소의 마이그레이션 파일 전체(0002_bots 추가, W-18). 출력 순서 = 적용 순서. */
// 0003_attachments 추가(W-21).
// 0004_push 추가(W-23). 0005_attachment_documents 추가(W-26). 0006_session_device_label 추가(W-29). 0007_attachment_bind_order 추가(W-31). 0008_conversation_deletion 추가(FR-CONV-06). 0009_metric_daily 추가(PRD §10 계측). 0010_attachment_text_types 추가(file-types-ext). 0011_message_reactions 추가(FR-MSG-11). 0012_saved_messages 추가(FR-MSG-12). 0013_thread_mutes 추가(FR-MSG-15). 0014_message_reminders 추가(FR-MSG-16). 0015_attachment_previews 추가(FR-OPS-10 S2). 0016_attachment_html_renders 추가(FR-OPS-10 S5). 0017_attachment_html_snapshots 추가(FR-OPS-10 좁은 화면 HTML 스냅샷). 0018_sidebar_folders 추가(FR-CONV-07). 0019_sidebar_folder_item_position 추가(FR-CONV-07 폴더 안 순서, TRD R3.38). 0020_status_boards 추가(FR-BOT-12 봇 상태판).
const MIGRATIONS = [
  '0001_initial_schema.sql',
  '0002_bots.sql',
  '0003_attachments.sql',
  '0004_push.sql',
  '0005_attachment_documents.sql',
  '0006_session_device_label.sql',
  '0007_attachment_bind_order.sql',
  '0008_conversation_deletion.sql',
  '0009_metric_daily.sql',
  '0010_attachment_text_types.sql',
  '0011_message_reactions.sql',
  '0012_saved_messages.sql',
  '0013_thread_mutes.sql',
  '0014_message_reminders.sql',
  '0015_attachment_previews.sql',
  '0016_attachment_html_renders.sql',
  '0017_attachment_html_snapshots.sql',
  '0018_sidebar_folders.sql',
  '0019_sidebar_folder_item_position.sql',
  '0020_status_boards.sql',
];
const LISTED = MIGRATIONS.map((name) => `${name}\n`).join('');
const N = MIGRATIONS.length;

let schema: TestSchema;
let databaseUrl: string;

function schemaUrl(name: string): string {
  const parsed = new URL(process.env.TEST_DATABASE_URL ?? '');
  const existing = parsed.searchParams.get('options');
  parsed.searchParams.delete('options');
  const options = [existing, `-c search_path=${name}`].filter((part) => part !== null && part !== '').join(' ');
  parsed.searchParams.set('options', options);
  return parsed.toString();
}

async function run(argv: readonly string[], migrationsDir?: string): Promise<{ code: number; io: CapturedIo }> {
  const io = pipedIo('');
  const deps = migrationsDir === undefined ? defaultDeps : { ...defaultDeps, migrationsDir };
  const code = await runMigrateCli(argv, { DATABASE_URL: databaseUrl }, io, deps);
  return { code, io };
}

async function ledgerExists(): Promise<boolean> {
  const result = await schema.pool.query<{ reg: string | null }>("SELECT to_regclass('schema_migrations')::text AS reg");
  return result.rows[0]?.reg != null;
}

async function ledgerCount(): Promise<number> {
  const result = await schema.pool.query<{ n: string }>('SELECT count(*)::text AS n FROM schema_migrations');
  return Number(result.rows[0]?.n);
}

function assertNoSecrets(text: string): void {
  const url = new URL(databaseUrl);
  expect(text).not.toContain(databaseUrl);
  if (url.password !== '') expect(text).not.toContain(url.password);
  if (url.username !== '') expect(text).not.toContain(url.username);
  expect(text).not.toMatch(/postgres(ql)?:\/\//);
}

/**
 * 추가형 마이그레이션 검사: name 앞까지 적용·데이터가 있는 DB에 name 하나만 올려도 기존 열·행이 그대로이고 table만 새로 생긴다.
 * 임시 디렉터리에 name까지만 두므로 뒤에 마이그레이션이 더 생겨도 이 검사는 바뀌지 않는다.
 */
async function expectAdditive(name: string, table: string, extraTables: readonly string[] = []): Promise<void> {
  const created = [table, ...extraTables];
  const dir = await mkdtemp(join(tmpdir(), 'migrate-additive-'));
  try {
    const index = MIGRATIONS.indexOf(name);
    for (const earlier of MIGRATIONS.slice(0, index)) await copyFile(join(SERVER_DIR, 'migrations', earlier), join(dir, earlier));
    expect((await run([], dir)).code).toBe(0);
    await schema.pool.query("INSERT INTO workspaces (id, name, created_at) VALUES (gen_random_uuid(), 'Home', now())");
    const columns = async (): Promise<unknown[]> =>
      (
        await schema.pool.query(
          'SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name <> ALL($2::text[]) ORDER BY table_name, column_name',
          [schema.name, created],
        )
      ).rows;
    const before = { columns: await columns(), workspaces: (await schema.pool.query('SELECT id, name FROM workspaces')).rows };
    for (const t of created) expect(await schema.pool.query('SELECT to_regclass($1)::text AS reg', [t]).then((r) => r.rows[0])).toEqual({ reg: null });

    await copyFile(join(SERVER_DIR, 'migrations', name), join(dir, name));
    const up = await run([], dir);
    expect(up.code).toBe(0);
    expect(up.io.out()).toBe(`${name}\nMIGRATE OK applied=1 total=${index + 1}\n`);
    expect({ columns: await columns(), workspaces: (await schema.pool.query('SELECT id, name FROM workspaces')).rows }).toEqual(before);
    for (const t of created) expect(await schema.pool.query('SELECT to_regclass($1)::text AS reg', [t]).then((r) => r.rows[0])).toEqual({ reg: t });
    expect((await run([], dir)).io.out()).toBe(`MIGRATE OK applied=0 total=${index + 1}\n`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

beforeEach(async () => {
  schema = await createTestSchema();
  databaseUrl = schemaUrl(schema.name);
});

afterEach(async () => {
  await schema.drop();
});

describe('migrate CLI (실DB, 격리 스키마)', () => {
  it('dry-run은 적용 예정 목록만 내고 DB에 쓰지 않는다(schema_migrations도 만들지 않음)', async () => {
    const { code, io } = await run(['--dry-run']);
    expect(code).toBe(0);
    expect(io.out()).toBe(`${LISTED}MIGRATE DRY-RUN pending=${N} total=0\n`);
    expect(await ledgerExists()).toBe(false);
    const tables = await schema.pool.query('SELECT 1 FROM information_schema.tables WHERE table_schema = $1', [schema.name]);
    expect(tables.rowCount).toBe(0);
    assertNoSecrets(io.out() + io.err());
  });

  it('적용 → 새 파일 이름과 MIGRATE OK applied=N total=N, 재실행은 applied=0(멱등)', async () => {
    const first = await run([]);
    expect(first.code).toBe(0);
    expect(first.io.out()).toBe(`${LISTED}MIGRATE OK applied=${N} total=${N}\n`);
    expect(await ledgerCount()).toBe(N);
    const users = await schema.pool.query("SELECT to_regclass('users')::text AS reg");
    expect(users.rows[0]).toEqual({ reg: 'users' });

    const second = await run([]);
    expect(second.code).toBe(0);
    expect(second.io.out()).toBe(`MIGRATE OK applied=0 total=${N}\n`);
    expect(await ledgerCount()).toBe(N);

    const dry = await run(['--dry-run']);
    expect(dry.io.out()).toBe(`MIGRATE DRY-RUN pending=0 total=${N}\n`);
    assertNoSecrets(first.io.out() + first.io.err() + second.io.out() + second.io.err() + dry.io.out());
  });

  it('적용 기록 sha256이 다르면 적용·dry-run 모두 MIGRATE FAILED migration_error, 종료 1', async () => {
    expect((await run([])).code).toBe(0);
    await schema.pool.query("UPDATE schema_migrations SET sha256 = 'tampered'");
    for (const argv of [[], ['--dry-run']]) {
      const { code, io } = await run(argv);
      expect(code).toBe(1);
      expect(io.out()).toBe('');
      expect(io.err()).toMatch(/^MIGRATE FAILED migration_error$/m);
      assertNoSecrets(io.err());
    }
  });

  it('적용된 파일보다 앞선 미적용 파일이 생기면 dry-run도 실제 적용과 같이 migration_error(Codex P2)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'migrate-cli-'));
    try {
      await writeFile(join(dir, '0002_later.sql'), 'CREATE TABLE later_t (id int)');
      expect((await run([], dir)).code).toBe(0);
      await writeFile(join(dir, '0001_earlier.sql'), 'CREATE TABLE earlier_t (id int)');
      for (const argv of [['--dry-run'], []]) {
        const { code, io } = await run(argv, dir);
        expect(code).toBe(1);
        expect(io.out()).toBe('');
        expect(io.err()).toContain('0001_earlier.sql');
        expect(io.err()).toMatch(/^MIGRATE FAILED migration_error$/m);
      }
      expect(await ledgerCount()).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('0013_thread_mutes는 추가형: 0012까지 적용·데이터가 있는 DB에 올려도 기존 열·행 불변, 새 테이블만 생긴다(FR-MSG-15)', async () => {
    await expectAdditive('0013_thread_mutes.sql', 'thread_mutes');
  });

  it('0014_message_reminders는 추가형: 0013까지 적용·데이터가 있는 DB에 올려도 기존 열·행 불변, 새 테이블만 생긴다(FR-MSG-16)', async () => {
    await expectAdditive('0014_message_reminders.sql', 'message_reminders');
  });

  it('0018_sidebar_folders는 추가형: 0017까지 적용·데이터가 있는 DB에 올려도 기존 열·행 불변, 폴더 테이블 2개만 생긴다(FR-CONV-07)', async () => {
    await expectAdditive('0018_sidebar_folders.sql', 'sidebar_folders', ['sidebar_folder_items']);
  });

  it('0019_sidebar_folder_item_position: 0018까지 적용·배치가 있는 DB에 올리면 폴더별 position = 대화 id 순 0..n-1(목록 순서 불변), 다른 열 불변, DEFAULT 0·CHECK(FR-CONV-07, DND-AC-22)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'migrate-0019-'));
    try {
      const index = MIGRATIONS.indexOf('0019_sidebar_folder_item_position.sql');
      for (const earlier of MIGRATIONS.slice(0, index)) await copyFile(join(SERVER_DIR, 'migrations', earlier), join(dir, earlier));
      expect((await run([], dir)).code).toBe(0);
      const ws = '00000000-0000-4000-8000-0000000000aa';
      const user = '00000000-0000-4000-8000-0000000000bb';
      const [f1, f2] = ['00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000f2'];
      const convs = ['c3', 'c1', 'c4', 'c2', 'c5'].map((s) => `00000000-0000-4000-8000-0000000000${s}`);
      await schema.pool.query("INSERT INTO workspaces (id, name, created_at) VALUES ($1, 'Home', now())", [ws]);
      await schema.pool.query("INSERT INTO users (id, email_norm, display_name, password_hash, status) VALUES ($1, 'a@x', 'A', 'h', 'active')", [user]);
      for (const id of convs) {
        await schema.pool.query("INSERT INTO conversations (id, workspace_id, kind, name, name_norm, created_at) VALUES ($1, $2, 'channel', $3, $3, now())", [id, ws, id]);
        await schema.pool.query('INSERT INTO conversation_members (conversation_id, user_id, joined_at, joined_seq) VALUES ($1, $2, now(), 0)', [id, user]);
      }
      await schema.pool.query("INSERT INTO sidebar_folders (id, user_id, name, position) VALUES ($1, $3, 'one', 0), ($2, $3, 'two', 1)", [f1, f2, user]);
      // 0018 시절 배치(넣은 순서 ≠ id 순). f1 = c3, c1, c4 / f2 = c2, c5.
      for (const [conv, folderId] of [[convs[0], f1], [convs[1], f1], [convs[2], f1], [convs[3], f2], [convs[4], f2]]) {
        await schema.pool.query('INSERT INTO sidebar_folder_items (user_id, conversation_id, folder_id) VALUES ($1, $2, $3)', [user, conv, folderId]);
      }
      const { createPgSidebarFolderStore } = await import('../../src/modules/conversations/sidebar-folders-repo.js');
      const listOf = async () => (await createPgSidebarFolderStore(schema.pool).list(user)).map((f) => [f.name, [...f.conversationIds]]);
      const otherColumns = async (): Promise<unknown[]> =>
        (
          await schema.pool.query(
            "SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = $1 AND NOT (table_name = 'sidebar_folder_items' AND column_name = 'position') ORDER BY table_name, column_name",
            [schema.name],
          )
        ).rows;
      const before = await otherColumns();
      const byId = (folderIds: string[]) => [...folderIds].sort();

      await copyFile(join(SERVER_DIR, 'migrations', '0019_sidebar_folder_item_position.sql'), join(dir, '0019_sidebar_folder_item_position.sql'));
      const up = await run([], dir);
      expect(up.code).toBe(0);
      expect(up.io.out()).toBe(`0019_sidebar_folder_item_position.sql\nMIGRATE OK applied=1 total=${index + 1}\n`);
      expect(await otherColumns()).toEqual(before);
      // 백필 = 폴더별 대화 id 순 0..n-1 → GET 순서 = 백필 전(대화 id 오름차순) 순서.
      expect(await listOf()).toEqual([['one', byId([convs[0], convs[1], convs[2]] as string[])], ['two', byId([convs[3], convs[4]] as string[])]]);
      const rows = (await schema.pool.query<{ folder_id: string; conversation_id: string; position: number }>('SELECT folder_id, conversation_id, position FROM sidebar_folder_items ORDER BY folder_id, position')).rows;
      expect(rows.map((r) => [r.folder_id, r.conversation_id, r.position])).toEqual([
        [f1, convs[1], 0],
        [f1, convs[0], 1],
        [f1, convs[2], 2],
        [f2, convs[3], 0],
        [f2, convs[4], 1],
      ]);
      const col = (await schema.pool.query("SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'sidebar_folder_items' AND column_name = 'position'", [schema.name])).rows;
      expect(col).toEqual([{ data_type: 'integer', is_nullable: 'NO', column_default: '0' }]);
      // 롤백한 이전 코드의 INSERT(position 모름)는 DEFAULT 0으로 성공, 음수는 CHECK 위반.
      await schema.pool.query('DELETE FROM sidebar_folder_items WHERE conversation_id = $1', [convs[4]]);
      await schema.pool.query('INSERT INTO sidebar_folder_items (user_id, conversation_id, folder_id) VALUES ($1, $2, $3)', [user, convs[4], f2]);
      await expect(schema.pool.query('UPDATE sidebar_folder_items SET position = -1 WHERE conversation_id = $1', [convs[4]])).rejects.toThrow(/sidebar_folder_items_position_check/);
      const idx = (await schema.pool.query<{ indexdef: string }>("SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = 'sidebar_folder_items'", [schema.name])).rows;
      expect(idx.some((r) => /btree \(folder_id, "?position"?\)$/.test(r.indexdef))).toBe(true);
      expect((await run([], dir)).io.out()).toBe(`MIGRATE OK applied=0 total=${index + 1}\n`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('0017_attachment_html_snapshots는 추가형: 0016까지 적용·데이터가 있는 DB에 올려도 기존 열·행 불변, 스냅샷 테이블 2개만 생긴다(FR-OPS-10 좁은 화면 HTML 스냅샷)', async () => {
    await expectAdditive('0017_attachment_html_snapshots.sql', 'attachment_html_snapshots', ['attachment_html_snapshot_pages']);
  });

  it('0016_attachment_html_renders는 추가형: 0015까지 적용·데이터가 있는 DB에 올려도 기존 열·행 불변, 정화 렌더 테이블 1개만 생긴다(FR-OPS-10 S5)', async () => {
    await expectAdditive('0016_attachment_html_renders.sql', 'attachment_html_renders');
  });

  it('0015_attachment_previews는 추가형: 0014까지 적용·데이터가 있는 DB에 올려도 기존 열·행 불변, 미리보기 테이블 2개만 생긴다(FR-OPS-10)', async () => {
    await expectAdditive('0015_attachment_previews.sql', 'attachment_previews', ['attachment_preview_pages']);
  });

  it('bin/migrate.ts 프로세스: dry-run 종료 0, 원격 호스트는 종료 2', { timeout: 30_000 }, async () => {
    const exec = promisify(execFile);
    const ok = await exec(TSX, ['bin/migrate.ts', '--dry-run'], { cwd: SERVER_DIR, env: { ...process.env, DATABASE_URL: databaseUrl } });
    expect(ok.stdout.trim().split('\n').at(-1)).toBe(`MIGRATE DRY-RUN pending=${N} total=0`);
    expect(await ledgerExists()).toBe(false);

    const remote = new URL(databaseUrl);
    remote.hostname = 'db.example.com';
    const refused = await exec(TSX, ['bin/migrate.ts'], { cwd: SERVER_DIR, env: { ...process.env, DATABASE_URL: remote.toString() } }).then(
      () => ({ code: 0, stderr: '' }),
      (error: { code: number; stderr: string }) => ({ code: error.code, stderr: error.stderr }),
    );
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain('non_loopback');
    assertNoSecrets(ok.stdout + ok.stderr + refused.stderr);
  });
});
