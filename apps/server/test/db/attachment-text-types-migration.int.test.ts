import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../../src/db/migrate.js';
import { ATTACHMENT_ALL_MIMES, ATTACHMENT_FILE_MIMES } from '../../src/shared.js';
import { createTestSchema, withClient, type TestSchema } from '../support/test-db.js';

/** 0010_attachment_text_types(file-types-ext, TRD §6-1-1 R3.6 확장): 0009까지 적용된 DB에 기존 첨부 행을 두고 0010을 얹는다. */
const TARGET = '0010_attachment_text_types.sql';
const NEW_MIMES = ['text/html', 'application/json', 'application/xml', 'application/yaml'] as const;

function sqlState(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

async function expectState(work: Promise<unknown>, state: string): Promise<void> {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(sqlState(error)).toBe(state);
}

const INSERT_ATT =
  "INSERT INTO attachments (id, uploader_id, conversation_id, mime, byte_size, sha256, filename, created_at, expires_at) VALUES ($1, $2, $3, $4, 3, 'x', $5, now(), now() + interval '1 day')";

describe('0010_attachment_text_types 마이그레이션', () => {
  let schema: TestSchema | undefined;
  let dir: string | undefined;

  afterEach(async () => {
    await schema?.drop();
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
    schema = undefined;
    dir = undefined;
  });

  it('기존 행(미디어·문서·텍스트)은 그대로이고, 새 MIME 4종은 파일명과 함께만 들어가며, svg·xhtml MIME은 여전히 CHECK 위반', async () => {
    schema = await createTestSchema();
    dir = await mkdtemp(join(tmpdir(), 'ohmyslack-0010-'));
    const migrationsDir = dir;
    const before = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql') && f < TARGET).sort();
    expect(before.at(-1)).toBe('0009_metric_daily.sql');
    for (const f of before) await copyFile(join(MIGRATIONS_DIR, f), join(migrationsDir, f));
    const s = schema;
    await withClient(s.pool, async (client) => {
      expect((await migrate(client, migrationsDir)).applied).toEqual(before);
      const user = randomUUID();
      const conv = randomUUID();
      await client.query("INSERT INTO users (id, email_norm, display_name, password_hash, status) VALUES ($1, 'u@example.test', 'U', 'phc', 'active')", [user]);
      const ws = randomUUID();
      await client.query("INSERT INTO workspaces (id, name, created_at) VALUES ($1, 'w', now())", [ws]);
      await client.query("INSERT INTO conversations (id, workspace_id, kind, name, name_norm, created_at) VALUES ($1, $2, 'channel', 'c', 'c', now())", [conv, ws]);
      const legacy: [string, string, string | null][] = [
        [randomUUID(), 'image/png', null],
        [randomUUID(), 'application/pdf', 'a.pdf'],
        [randomUUID(), 'text/plain', 'a.txt'],
      ];
      for (const [id, mime, name] of legacy) await client.query(INSERT_ATT, [id, user, conv, mime, name]);
      // 0010 전에는 새 MIME이 CHECK 위반(23514) — 이 테스트가 0010의 효과를 보고 있음을 증명.
      await expectState(client.query(INSERT_ATT, [randomUUID(), user, conv, 'text/html', 'p.html']), '23514');
      const snapshot = (await client.query('SELECT id, mime, filename, byte_size, has_macros FROM attachments ORDER BY id')).rows;

      await copyFile(join(MIGRATIONS_DIR, TARGET), join(migrationsDir, TARGET));
      expect((await migrate(client, migrationsDir)).applied).toEqual([TARGET]);

      expect((await client.query('SELECT id, mime, filename, byte_size, has_macros FROM attachments ORDER BY id')).rows).toEqual(snapshot);
      for (const mime of NEW_MIMES) {
        await client.query(INSERT_ATT, [randomUUID(), user, conv, mime, 'f.txt']);
        await expectState(client.query(INSERT_ATT, [randomUUID(), user, conv, mime, null]), '23514');
      }
      for (const mime of ['image/svg+xml', 'application/xhtml+xml', 'text/javascript']) {
        await expectState(client.query(INSERT_ATT, [randomUUID(), user, conv, mime, 'x.svg']), '23514');
      }
      // 정본 상수와 DB CHECK의 표류 방지(SEC-02, 양방향): 두 CHECK 정의의 '…' 리터럴 집합 = shared 상수 집합.
      // 한쪽에만 있는 MIME(DB에만 허용·상수에만 존재)이나 presence 집합 누락(파일명 NULL 문서 행)을 모두 잡는다.
      const literals = async (conname: string): Promise<string[]> => {
        const def = (await client.query<{ def: string }>('SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = $1 AND connamespace = current_schema()::regnamespace', [conname])).rows[0]?.def ?? '';
        return [...new Set([...def.matchAll(/'([^']+)'/gu)].map((m) => m[1] ?? ''))].sort();
      };
      expect(await literals('attachments_mime_check')).toEqual([...ATTACHMENT_ALL_MIMES].sort());
      expect(await literals('attachments_filename_presence_check')).toEqual([...ATTACHMENT_FILE_MIMES].sort());
    });
  });
});
