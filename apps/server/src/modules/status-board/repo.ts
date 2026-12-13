import type pg from 'pg';
import type { StatusBoardPutInput, StatusBoardRow, StatusBoardStore } from './store.js';

/**
 * status_boards 저장소(pg, TRD §2). 모든 SQL은 파라미터 바인딩만 쓴다. 쓰기는 한 트랜잭션에서
 * 「없으면 삽입 → 행 잠금 → 비교 → 갱신」 순서라 같은 봇의 동시 PUT이 직렬화된다.
 */

/**
 * 봇 워크스페이스의 활성 owner 1명(`GET /api/bot/v1/me`의 owner 판정과 같은 규칙 — bots repo botMe: role owner·활성·user_id 오름차순 첫 행).
 * `bot`은 봇 user id SQL 식이다.
 */
const ownerOf = (bot: string): string => `(SELECT wm.user_id FROM workspace_members bm
    JOIN workspace_members wm ON wm.workspace_id = bm.workspace_id AND wm.role = 'owner'
    JOIN users u ON u.id = wm.user_id AND u.status = 'active'
   WHERE bm.user_id = ${bot} ORDER BY wm.user_id LIMIT 1)`;

interface RawRow {
  bot_user_id: string;
  doc: unknown;
  revision: string;
  updated_at: Date;
}

const RETURNING = 'RETURNING bot_user_id, doc, revision::text AS revision, updated_at';

function toRow(raw: RawRow): StatusBoardRow {
  return { botUserId: raw.bot_user_id, doc: raw.doc, revision: Number(raw.revision), updatedAt: raw.updated_at };
}

function only(res: pg.QueryResult<RawRow>): StatusBoardRow {
  const raw = res.rows[0];
  if (raw === undefined) throw new Error('status_boards 행 없음');
  return toRow(raw);
}

async function putIn(client: pg.PoolClient, input: StatusBoardPutInput): Promise<{ row: StatusBoardRow; changed: boolean }> {
  const doc = JSON.stringify(input.doc);
  const inserted = await client.query<RawRow>(
    `INSERT INTO status_boards (bot_user_id, doc, revision, updated_at) VALUES ($1, $2::jsonb, 1, $3)
     ON CONFLICT (bot_user_id) DO NOTHING ${RETURNING}`,
    [input.botUserId, doc, input.at],
  );
  if ((inserted.rowCount ?? 0) > 0) return { row: only(inserted), changed: true };
  const current = await client.query<RawRow>(
    'SELECT bot_user_id, doc, revision::text AS revision, updated_at FROM status_boards WHERE bot_user_id = $1 FOR UPDATE',
    [input.botUserId],
  );
  const previous = only(current);
  if (input.sameContent(previous.doc)) {
    const touched = await client.query<RawRow>(`UPDATE status_boards SET updated_at = $2 WHERE bot_user_id = $1 ${RETURNING}`, [input.botUserId, input.at]);
    return { row: only(touched), changed: false };
  }
  const replaced = await client.query<RawRow>(
    `UPDATE status_boards SET doc = $2::jsonb, revision = revision + 1, updated_at = $3 WHERE bot_user_id = $1 ${RETURNING}`,
    [input.botUserId, doc, input.at],
  );
  return { row: only(replaced), changed: true };
}

export function createPgStatusBoardStore(pool: pg.Pool): StatusBoardStore {
  return {
    async put(input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await putIn(client, input);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async remove(botUserId) {
      const res = await pool.query('DELETE FROM status_boards WHERE bot_user_id = $1', [botUserId]);
      return (res.rowCount ?? 0) > 0;
    },
    async listForOwner(userId) {
      const res = await pool.query<RawRow>(
        `SELECT s.bot_user_id, s.doc, s.revision::text AS revision, s.updated_at FROM status_boards s
           JOIN users b ON b.id = s.bot_user_id AND b.kind = 'bot' AND b.status = 'active'
          WHERE ${ownerOf('s.bot_user_id')} = $1
          ORDER BY s.bot_user_id`,
        [userId],
      );
      return res.rows.map(toRow);
    },
    async ownerOf(botUserId) {
      const res = await pool.query<{ user_id: string | null }>(`SELECT ${ownerOf('$1')} AS user_id`, [botUserId]);
      return res.rows[0]?.user_id ?? undefined;
    },
  };
}
