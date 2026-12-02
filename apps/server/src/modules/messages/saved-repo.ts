import type pg from 'pg';
import { withTransaction as inTransaction, type TxOutcome } from '../../db/pool.js';
import { SAVED_MAX_PER_USER } from '../../shared.js';
import { ATTACHMENT_COUNT_SQL } from '../attachments/index.js';
import type { SavedEntry, SavedPageRequest, SavedResult, SavedStore, SavedWrite } from './store.js';

/**
 * 저장된 항목 저장소(FR-MSG-12, TRD §2 saved_messages). 개인 상태라 conversation_changes에 쓰지 않는다.
 * 잠금 순서: 사용자 advisory 잠금 → 메시지 행(lockReactable: 살아 있는 메시지·대화 + 현재 참여자). 같은 사용자의 동시 저장이
 * 직렬화되어 상한 검사와 삽입 사이 경쟁이 없고, 메시지 삭제 트랜잭션과는 메시지 행 잠금으로 직렬화된다(삭제 뒤 저장 행 잔존 0).
 */
/** 메시지 행 잠금 + 살아 있는 메시지·대화·현재 참여자 확인(repo.ts lockReactable 주입 — 순환 import 회피). 대화 id 또는 undefined. */
export type LockLiveForMember = (client: pg.PoolClient, messageId: string, userId: string) => Promise<string | undefined>;

const lockUser = (client: pg.PoolClient, userId: string): Promise<unknown> =>
  client.query("SELECT pg_advisory_xact_lock(hashtextextended('saved_messages:' || $1::text, 0))", [userId]);

async function saveIn(lockReactable: LockLiveForMember, client: pg.PoolClient, w: SavedWrite): Promise<TxOutcome<SavedResult>> {
  await lockUser(client, w.userId);
  if ((await lockReactable(client, w.messageId, w.userId)) === undefined) return { commit: false, value: { kind: 'not_found' } };
  if (!w.admit()) return { commit: false, value: { kind: 'rate_limited' } };
  const existing = await client.query<{ saved_at: Date }>('SELECT saved_at FROM saved_messages WHERE user_id = $1 AND message_id = $2', [w.userId, w.messageId]);
  const found = existing.rows[0];
  if (found !== undefined) return { commit: false, value: { kind: 'unchanged', savedAt: found.saved_at } };
  // 상한은 사용자의 전체 저장 행 기준(탈퇴한 대화의 숨은 행 포함 — 저장 공간 상한, ids도 이 수를 넘지 않는다).
  const count = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM saved_messages WHERE user_id = $1', [w.userId]);
  if ((count.rows[0]?.n ?? 0) >= SAVED_MAX_PER_USER) return { commit: false, value: { kind: 'limit' } };
  await client.query('INSERT INTO saved_messages (user_id, message_id, saved_at) VALUES ($1, $2, $3)', [w.userId, w.messageId, w.at]);
  return { commit: true, value: { kind: 'changed', savedAt: w.at } };
}

async function unsaveIn(lockReactable: LockLiveForMember, client: pg.PoolClient, w: SavedWrite): Promise<TxOutcome<SavedResult>> {
  await lockUser(client, w.userId);
  if ((await lockReactable(client, w.messageId, w.userId)) === undefined) return { commit: false, value: { kind: 'not_found' } };
  if (!w.admit()) return { commit: false, value: { kind: 'rate_limited' } };
  const removed = await client.query('DELETE FROM saved_messages WHERE user_id = $1 AND message_id = $2', [w.userId, w.messageId]);
  return (removed.rowCount ?? 0) > 0 ? { commit: true, value: { kind: 'changed', savedAt: null } } : { commit: false, value: { kind: 'unchanged', savedAt: null } };
}

/** 보이는 저장만: 살아 있는 메시지 + 살아 있는 대화 + 현재 활성 멤버(행은 남기고 조회에서 거른다 — 재가입하면 다시 보인다). */
const VISIBLE_FROM = `FROM saved_messages s
  JOIN messages m ON m.id = s.message_id AND m.deleted_at IS NULL
  JOIN conversations c ON c.id = m.conversation_id AND c.deleted_at IS NULL
  JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = s.user_id AND cm.left_at IS NULL`;

const LIST_SQL = `SELECT s.message_id, s.saved_at, round(extract(epoch FROM s.saved_at) * 1000000)::bigint::text AS saved_micros,
    m.conversation_id, c.kind, c.name, m.thread_root_id, m.author_id, m.body, m.created_at, m.edited_at, ${ATTACHMENT_COUNT_SQL}
  ${VISIBLE_FROM}
  WHERE s.user_id = $1
    AND ($2::bigint IS NULL OR (s.saved_at, s.message_id) < ('epoch'::timestamptz + $2::bigint * interval '1 microsecond', $3::uuid))
  ORDER BY s.saved_at DESC, s.message_id DESC
  LIMIT $4`;

interface ListRow {
  message_id: string;
  saved_at: Date;
  saved_micros: string;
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

const toEntry = (r: ListRow): SavedEntry => ({
  messageId: r.message_id,
  conversationId: r.conversation_id,
  conversationKind: r.kind,
  // DM은 이름이 없다(대화 목록과 같은 규칙: 상대 이름은 클라이언트가 멤버 정보로 그린다).
  conversationName: r.kind === 'channel' ? r.name : null,
  rootId: r.thread_root_id,
  authorId: r.author_id,
  body: r.body,
  createdAt: r.created_at,
  editedAt: r.edited_at,
  attachmentCount: Number(r.attachment_count),
  savedAt: r.saved_at,
  savedAtMicros: r.saved_micros,
});

export function createPgSavedStore(pool: pg.Pool, lockLive: LockLiveForMember): SavedStore {
  return {
    save: (w) => inTransaction(pool, (client) => saveIn(lockLive, client, w)),
    unsave: (w) => inTransaction(pool, (client) => unsaveIn(lockLive, client, w)),
    async list(userId: string, page: SavedPageRequest) {
      const res = await pool.query<ListRow>(LIST_SQL, [userId, page.after?.savedAtMicros ?? null, page.after?.messageId ?? null, page.limit]);
      return res.rows.map(toEntry);
    },
    async ids(userId: string, limit: number) {
      const res = await pool.query<{ message_id: string }>(`SELECT s.message_id ${VISIBLE_FROM} WHERE s.user_id = $1 ORDER BY s.saved_at DESC, s.message_id DESC LIMIT $2`, [userId, limit]);
      return res.rows.map((r) => r.message_id);
    },
  };
}
