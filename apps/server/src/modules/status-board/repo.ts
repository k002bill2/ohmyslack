import type pg from 'pg';
import {
  STATUS_BOARD_BOT_INACTIVE,
  type StatusBoardBotInactive,
  type StatusBoardDismissInput,
  type StatusBoardDismissResult,
  type StatusBoardPutInput,
  type StatusBoardPutResult,
  type StatusBoardRow,
  type StatusBoardStore,
} from './store.js';

/**
 * status_boards 저장소(pg, TRD §2). 모든 SQL은 파라미터 바인딩만 쓴다. 쓰기(PUT·DELETE·dismiss)는 한 트랜잭션에서
 * 「봇 활성 재확인(users FOR SHARE) → owner 조회 → 삽입 또는 행 잠금 → 비교 → 갱신」 순서라 같은 봇의 동시 PUT이 직렬화되고,
 * 봇 비활성화(disableBot: users FOR UPDATE → status_boards 행 삭제)와도 같은 잠금 순서로 직렬화된다.
 */

/**
 * 봇 워크스페이스의 활성 owner 1명(`GET /api/bot/v1/me`의 owner 판정과 같은 규칙 — bots repo botMe: role owner·활성·user_id 오름차순 첫 행).
 * `bot`은 봇 user id SQL 식이다.
 */
const ownerSql = (bot: string): string => `(SELECT wm.user_id FROM workspace_members bm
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

interface UpsertRow extends RawRow {
  inserted: boolean;
}

/**
 * 트랜잭션 첫 문장: 봇 활성 재확인(bots repo grantUpload와 같은 FOR SHARE — 비활성화의 FOR UPDATE와 충돌해 직렬화).
 * 활성이면 같은 트랜잭션에서 활성 owner를 읽어 돌려준다.
 */
async function lockActiveBot(client: pg.PoolClient, botUserId: string): Promise<{ ownerUserId: string | undefined } | StatusBoardBotInactive> {
  const bot = await client.query("SELECT 1 FROM users WHERE id = $1 AND kind = 'bot' AND status = 'active' FOR SHARE", [botUserId]);
  if ((bot.rowCount ?? 0) === 0) return STATUS_BOARD_BOT_INACTIVE;
  const owner = await client.query<{ user_id: string | null }>(`SELECT ${ownerSql('$1')} AS user_id`, [botUserId]);
  return { ownerUserId: owner.rows[0]?.user_id ?? undefined };
}

async function putIn(client: pg.PoolClient, input: StatusBoardPutInput): Promise<StatusBoardPutResult | StatusBoardBotInactive> {
  const bot = await lockActiveBot(client, input.botUserId);
  if (bot === STATUS_BOARD_BOT_INACTIVE) return bot;
  const doc = JSON.stringify(input.doc);
  // 없으면 삽입, 있으면 같은 문장에서 행을 잠근다(내용 변경 0) — 그 사이 다른 트랜잭션이 행을 지워도 0행이 되지 않는다.
  const upserted = await client.query<UpsertRow>(
    `INSERT INTO status_boards AS s (bot_user_id, doc, revision, updated_at) VALUES ($1, $2::jsonb, 1, $3)
     ON CONFLICT (bot_user_id) DO UPDATE SET updated_at = s.updated_at
     RETURNING bot_user_id, doc, revision::text AS revision, updated_at, (xmax = 0) AS inserted`,
    [input.botUserId, doc, input.at],
  );
  const current = upserted.rows[0];
  if (current === undefined) throw new Error('status_boards 행 없음');
  if (current.inserted) return { row: toRow(current), changed: true, ownerUserId: bot.ownerUserId, dismissed: [] };
  // 행 잠금 안에서 보류 거르기·해제·만료와 내용 비교를 한다(dismiss와 같은 행 잠금 — 보류 유실 0).
  const next = input.reconcile(current.doc);
  const bump = next.same ? '' : ', revision = revision + 1';
  const written = await client.query<RawRow>(`UPDATE status_boards SET doc = $2::jsonb${bump}, updated_at = $3 WHERE bot_user_id = $1 ${RETURNING}`, [
    input.botUserId,
    JSON.stringify(next.doc),
    input.at,
  ]);
  return { row: only(written), changed: !next.same, ownerUserId: bot.ownerUserId, dismissed: next.dismissed };
}

/** 소유자 항목 확인: 봇 활성(FOR SHARE) → owner 일치 → 행 FOR UPDATE → 판정 → doc 교체·revision +1(updated_at 불변 — 봇 생존 신호). */
async function dismissIn(client: pg.PoolClient, input: StatusBoardDismissInput): Promise<StatusBoardDismissResult> {
  const bot = await lockActiveBot(client, input.botUserId);
  if (bot === STATUS_BOARD_BOT_INACTIVE || bot.ownerUserId === undefined || bot.ownerUserId !== input.requesterId) return { kind: 'not_found' };
  const locked = await client.query<RawRow>('SELECT bot_user_id, doc, revision::text AS revision, updated_at FROM status_boards WHERE bot_user_id = $1 FOR UPDATE', [input.botUserId]);
  const raw = locked.rows[0];
  if (raw === undefined) return { kind: 'not_found' };
  const next = input.apply(raw.doc);
  if (next === 'not_found' || next === 'unchanged') return { kind: next };
  const updated = await client.query<RawRow>(`UPDATE status_boards SET doc = $2::jsonb, revision = revision + 1 WHERE bot_user_id = $1 ${RETURNING}`, [
    input.botUserId,
    JSON.stringify(next.doc),
  ]);
  return { kind: 'dismissed', row: only(updated), ownerUserId: bot.ownerUserId };
}

async function inTransaction<T>(pool: pg.Pool, run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function createPgStatusBoardStore(pool: pg.Pool): StatusBoardStore {
  return {
    put: (input) => inTransaction(pool, (client) => putIn(client, input)),
    remove: (botUserId) =>
      inTransaction(pool, async (client) => {
        const bot = await lockActiveBot(client, botUserId);
        if (bot === STATUS_BOARD_BOT_INACTIVE) return bot;
        const res = await client.query('DELETE FROM status_boards WHERE bot_user_id = $1', [botUserId]);
        return { removed: (res.rowCount ?? 0) > 0, ownerUserId: bot.ownerUserId };
      }),
    dismiss: (input) => inTransaction(pool, (client) => dismissIn(client, input)),
    whileTokenLive: ({ botUserId, tokenId }, run) =>
      inTransaction(pool, async (client) => {
        // 잠금 순서는 첨부 업로드(bots repo lockUploadGrant)·비활성화와 같은 users → bot_tokens(교착 방지).
        if ((await lockActiveBot(client, botUserId)) === STATUS_BOARD_BOT_INACTIVE) return STATUS_BOARD_BOT_INACTIVE;
        const token = await client.query('SELECT 1 FROM bot_tokens WHERE id = $1 AND bot_user_id = $2 AND revoked_at IS NULL FOR SHARE', [tokenId, botUserId]);
        return (token.rowCount ?? 0) === 0 ? STATUS_BOARD_BOT_INACTIVE : run();
      }),
    async listForOwner(userId) {
      const res = await pool.query<RawRow>(
        `SELECT s.bot_user_id, s.doc, s.revision::text AS revision, s.updated_at FROM status_boards s
           JOIN users b ON b.id = s.bot_user_id AND b.kind = 'bot' AND b.status = 'active'
          WHERE ${ownerSql('s.bot_user_id')} = $1
          ORDER BY s.bot_user_id`,
        [userId],
      );
      return res.rows.map(toRow);
    },
  };
}
