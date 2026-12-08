import type pg from 'pg';
import { withTransaction as inTransaction, type TxOutcome } from '../../db/pool.js';
import { REMINDER_MAX_PER_USER } from '../../shared.js';
import { ATTACHMENT_COUNT_SQL } from '../attachments/index.js';
import type { LockLiveForMember } from './saved-repo.js';
import type { ClaimedReminder, DeliverableReminder, ReminderEntry, ReminderResult, ReminderSet, ReminderStore, ReminderWrite } from './store.js';

/**
 * 나중에 알림 저장소(FR-MSG-16, TRD §2 message_reminders·§6-4). 개인 상태라 conversation_changes·saved_messages에 쓰지 않는다.
 * 잠금 순서(saved·thread_mutes와 같음): 사용자 advisory 잠금 → 메시지 행(lockReactable: 살아 있는 메시지·대화 + 현재 참여자).
 * 같은 사용자의 동시 걸기가 직렬화되어 상한 검사와 삽입 사이 경쟁이 없고 (사용자, 메시지) 1행만 남는다.
 * 판정 순서: 404(존재 은폐) → 400(시각 범위) → 429(쓰기 상한) → 409(행 상한).
 */
const lockUser = (client: pg.PoolClient, userId: string): Promise<unknown> =>
  client.query("SELECT pg_advisory_xact_lock(hashtextextended('message_reminders:' || $1::text, 0))", [userId]);

type Gate = { readonly ok: true } | { readonly ok: false; readonly value: ReminderResult };

async function gate(lockLive: LockLiveForMember, client: pg.PoolClient, w: ReminderWrite, inRange: boolean): Promise<Gate> {
  await lockUser(client, w.userId);
  if ((await lockLive(client, w.messageId, w.userId)) === undefined) return { ok: false, value: { kind: 'not_found' } };
  if (!inRange) return { ok: false, value: { kind: 'invalid_time' } };
  if (!w.admit()) return { ok: false, value: { kind: 'rate_limited' } };
  return { ok: true };
}

interface StateRow {
  remind_at: Date;
  fired_at: Date | null;
}

async function setIn(lockLive: LockLiveForMember, client: pg.PoolClient, w: ReminderSet): Promise<TxOutcome<ReminderResult>> {
  const g = await gate(lockLive, client, w, w.inRange);
  if (!g.ok) return { commit: false, value: g.value };
  const existing = await client.query<StateRow>('SELECT remind_at, fired_at FROM message_reminders WHERE user_id = $1 AND message_id = $2', [w.userId, w.messageId]);
  const found = existing.rows[0];
  if (found !== undefined) {
    // 같은 시각 재요청은 변화 0(지난 표시도 유지). 다른 시각은 교체 + 지난 표시 해제(다시 예정).
    if (found.remind_at.getTime() === w.remindAt.getTime()) return { commit: false, value: { kind: 'unchanged', remindAt: found.remind_at, firedAt: found.fired_at } };
    await client.query('UPDATE message_reminders SET remind_at = $3, fired_at = NULL WHERE user_id = $1 AND message_id = $2', [w.userId, w.messageId, w.remindAt]);
    return { commit: true, value: { kind: 'changed', remindAt: w.remindAt, firedAt: null } };
  }
  // 상한은 사용자의 전체 알림 행 기준(지난 알림·탈퇴한 대화의 숨은 행 포함 — TRD §5).
  const count = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM message_reminders WHERE user_id = $1', [w.userId]);
  if ((count.rows[0]?.n ?? 0) >= REMINDER_MAX_PER_USER) return { commit: false, value: { kind: 'limit' } };
  await client.query('INSERT INTO message_reminders (user_id, message_id, remind_at, created_at, fired_at) VALUES ($1, $2, $3, $4, NULL)', [
    w.userId,
    w.messageId,
    w.remindAt,
    w.at,
  ]);
  return { commit: true, value: { kind: 'changed', remindAt: w.remindAt, firedAt: null } };
}

async function clearIn(lockLive: LockLiveForMember, client: pg.PoolClient, w: ReminderWrite): Promise<TxOutcome<ReminderResult>> {
  const g = await gate(lockLive, client, w, true);
  if (!g.ok) return { commit: false, value: g.value };
  const removed = await client.query('DELETE FROM message_reminders WHERE user_id = $1 AND message_id = $2', [w.userId, w.messageId]);
  const kind = (removed.rowCount ?? 0) > 0 ? 'changed' : 'unchanged';
  return { commit: kind === 'changed', value: { kind, remindAt: null, firedAt: null } };
}

/** 보이는 알림만: 살아 있는 메시지 + 살아 있는 대화 + 현재 활성 멤버(저장 목록과 같은 필터 — 행은 남기고 조회에서 거른다). */
const LIST_SQL = `SELECT r.message_id, r.remind_at, r.fired_at,
    m.conversation_id, c.kind, c.name, m.thread_root_id, m.author_id, m.body, m.created_at, m.edited_at, ${ATTACHMENT_COUNT_SQL}
  FROM message_reminders r
  JOIN messages m ON m.id = r.message_id AND m.deleted_at IS NULL
  JOIN conversations c ON c.id = m.conversation_id AND c.deleted_at IS NULL
  JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = r.user_id AND cm.left_at IS NULL
  WHERE r.user_id = $1
  ORDER BY r.remind_at, r.message_id
  LIMIT $2`;

interface ListRow {
  message_id: string;
  remind_at: Date;
  fired_at: Date | null;
  conversation_id: string;
  kind: 'channel' | 'dm';
  name: string | null;
  thread_root_id: string | null;
  author_id: string;
  body: string;
  created_at: Date;
  edited_at: Date | null;
  attachment_count: number;
}

const toEntry = (r: ListRow): ReminderEntry => ({
  messageId: r.message_id,
  conversationId: r.conversation_id,
  conversationKind: r.kind,
  // DM은 이름이 없다(저장 목록·대화 목록과 같은 규칙).
  conversationName: r.kind === 'channel' ? r.name : null,
  rootId: r.thread_root_id,
  authorId: r.author_id,
  body: r.body,
  createdAt: r.created_at,
  editedAt: r.edited_at,
  attachmentCount: Number(r.attachment_count),
  remindAt: r.remind_at,
  firedAt: r.fired_at,
});

/** TRD §6-4 선점: 한 문장으로 fired_at을 찍고 커밋(at-most-once). 다른 스캔이 잠근 행은 기다리지 않고 건너뛴다. */
const CLAIM_SQL = `UPDATE message_reminders r SET fired_at = $1
 WHERE (r.user_id, r.message_id) IN (
   SELECT user_id, message_id FROM message_reminders
    WHERE fired_at IS NULL AND remind_at <= $1
    ORDER BY remind_at, message_id
    LIMIT $2 FOR UPDATE SKIP LOCKED)
RETURNING r.user_id, r.message_id, r.remind_at`;

/**
 * TRD §6-4 발송 판정(전송 직전, 한 쿼리): 선점한 그대로의 행(그 사이 PUT으로 다시 예정되면 fired_at이 바뀌어 0행)
 * ① 메시지 ② 대화 살아 있음 ③ 현재 참여자 ④ 활성 사람 계정 ⑤ 늦은 발송 상한 이내. 읽음 위치는 보지 않는다.
 */
const DELIVERABLE_SQL = `SELECT m.conversation_id, m.thread_root_id, (au.kind = 'bot') AS from_bot
  FROM message_reminders r
  JOIN messages m ON m.id = r.message_id AND m.deleted_at IS NULL
  JOIN conversations c ON c.id = m.conversation_id AND c.deleted_at IS NULL
  JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = r.user_id AND cm.left_at IS NULL
  JOIN users u ON u.id = r.user_id AND u.kind = 'human' AND u.status = 'active'
  JOIN users au ON au.id = m.author_id
 WHERE r.user_id = $1 AND r.message_id = $2 AND r.fired_at = $3
   AND $4::timestamptz - r.remind_at <= $5::bigint * interval '1 millisecond'`;

/**
 * 스캔 쿼리(선점·발송 판정)의 서버측 statement_timeout(트랜잭션 로컬, set_config — 계측 store와 같은 방식, pool 전역 설정 불변).
 * 잠금에 막힌 스캔이 끝없이 기다리지 않게 해 shutdown의 스캔 완료 대기 상한을 쿼리 1개 분으로 묶는다(TRD §6-4).
 */
export const REMINDER_QUERY_TIMEOUT_MS = 5000;

export interface PgReminderStoreOptions {
  /** 기본 REMINDER_QUERY_TIMEOUT_MS(테스트 주입용). */
  readonly statementTimeoutMs?: number;
}

export function createPgReminderStore(pool: pg.Pool, lockLive: LockLiveForMember, options: PgReminderStoreOptions = {}): ReminderStore {
  const statementTimeout = String(options.statementTimeoutMs ?? REMINDER_QUERY_TIMEOUT_MS);
  const bounded = <R extends pg.QueryResultRow>(sql: string, params: readonly unknown[]): Promise<pg.QueryResult<R>> =>
    inTransaction(pool, async (client) => {
      await client.query("SELECT set_config('statement_timeout', $1, true)", [statementTimeout]);
      return { commit: true, value: await client.query<R>(sql, [...params]) };
    });
  return {
    set: (w) => inTransaction(pool, (client) => setIn(lockLive, client, w)),
    clear: (w) => inTransaction(pool, (client) => clearIn(lockLive, client, w)),
    async list(userId, limit) {
      const res = await pool.query<ListRow>(LIST_SQL, [userId, limit]);
      return res.rows.map(toEntry);
    },
    async claimDue(now, limit): Promise<readonly ClaimedReminder[]> {
      const res = await bounded<{ user_id: string; message_id: string; remind_at: Date }>(CLAIM_SQL, [now, limit]);
      return res.rows
        .map((r) => ({ userId: r.user_id, messageId: r.message_id, remindAt: r.remind_at }))
        .sort((x, y) => x.remindAt.getTime() - y.remindAt.getTime() || (x.messageId < y.messageId ? -1 : x.messageId > y.messageId ? 1 : 0));
    },
    async deliverable(claimed, claimedAt, now, lateMaxMs): Promise<DeliverableReminder | undefined> {
      const res = await bounded<{ conversation_id: string; thread_root_id: string | null; from_bot: boolean }>(DELIVERABLE_SQL, [
        claimed.userId,
        claimed.messageId,
        claimedAt,
        now,
        lateMaxMs,
      ]);
      const row = res.rows[0];
      return row === undefined ? undefined : { conversationId: row.conversation_id, threadRootId: row.thread_root_id, fromBot: row.from_bot };
    },
  };
}
