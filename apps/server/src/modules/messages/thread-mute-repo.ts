import type pg from 'pg';
import { withTransaction as inTransaction, type TxOutcome } from '../../db/pool.js';
import { THREAD_MUTE_MAX_PER_USER } from '../../shared.js';
import type { LockLiveForMember } from './saved-repo.js';
import type { ThreadMuteResult, ThreadMuteStore, ThreadMuteWrite } from './store.js';

/**
 * 스레드 알림 끄기 저장소(FR-MSG-15, TRD §2 thread_mutes). 개인 상태라 conversation_changes·thread_unread_targets에 쓰지 않는다.
 * 잠금 순서(saved와 같음): 사용자 advisory 잠금 → 원문 행(lockReactable: 살아 있는 메시지·대화 + 현재 참여자).
 * 같은 사용자의 동시 끄기가 직렬화되어 상한 검사와 삽입 사이 경쟁이 없다.
 * 판정 순서: 404(존재 은폐) → 400(답글) → 429(쓰기 상한) → 409(행 상한). 원문 삭제 시 행은 지우지 않는다(남은 답글 필터에 쓰임).
 */
const lockUser = (client: pg.PoolClient, userId: string): Promise<unknown> =>
  client.query("SELECT pg_advisory_xact_lock(hashtextextended('thread_mutes:' || $1::text, 0))", [userId]);

type Gate = { readonly ok: true } | { readonly ok: false; readonly value: ThreadMuteResult };

async function gate(lockLive: LockLiveForMember, client: pg.PoolClient, w: ThreadMuteWrite): Promise<Gate> {
  await lockUser(client, w.userId);
  if ((await lockLive(client, w.rootId, w.userId)) === undefined) return { ok: false, value: { kind: 'not_found' } };
  // 행은 lockLive가 이미 잠갔다 — 같은 트랜잭션에서 원문 여부만 읽는다.
  const root = await client.query<{ thread_root_id: string | null }>('SELECT thread_root_id FROM messages WHERE id = $1', [w.rootId]);
  if (root.rows[0]?.thread_root_id !== null) return { ok: false, value: { kind: 'not_root' } };
  if (!w.admit()) return { ok: false, value: { kind: 'rate_limited' } };
  return { ok: true };
}

async function muteIn(lockLive: LockLiveForMember, client: pg.PoolClient, w: ThreadMuteWrite): Promise<TxOutcome<ThreadMuteResult>> {
  const g = await gate(lockLive, client, w);
  if (!g.ok) return { commit: false, value: g.value };
  const existing = await client.query<{ muted_at: Date }>('SELECT muted_at FROM thread_mutes WHERE user_id = $1 AND root_message_id = $2', [w.userId, w.rootId]);
  const found = existing.rows[0];
  if (found !== undefined) return { commit: false, value: { kind: 'unchanged', mutedAt: found.muted_at } };
  // 상한은 사용자의 전체 끄기 행 기준(탈퇴한 대화·삭제 원문의 숨은 행 포함 — TRD §5).
  const count = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM thread_mutes WHERE user_id = $1', [w.userId]);
  if ((count.rows[0]?.n ?? 0) >= THREAD_MUTE_MAX_PER_USER) return { commit: false, value: { kind: 'limit' } };
  await client.query('INSERT INTO thread_mutes (user_id, root_message_id, muted_at) VALUES ($1, $2, $3)', [w.userId, w.rootId, w.at]);
  return { commit: true, value: { kind: 'changed', mutedAt: w.at } };
}

async function unmuteIn(lockLive: LockLiveForMember, client: pg.PoolClient, w: ThreadMuteWrite): Promise<TxOutcome<ThreadMuteResult>> {
  const g = await gate(lockLive, client, w);
  if (!g.ok) return { commit: false, value: g.value };
  const removed = await client.query('DELETE FROM thread_mutes WHERE user_id = $1 AND root_message_id = $2', [w.userId, w.rootId]);
  return (removed.rowCount ?? 0) > 0 ? { commit: true, value: { kind: 'changed', mutedAt: null } } : { commit: false, value: { kind: 'unchanged', mutedAt: null } };
}

/** 현재 활성 멤버인 살아 있는 대화의 행만(원문 삭제 여부 무관). 동률은 root_message_id 내림차순. */
const MUTED_IDS_SQL = `SELECT t.root_message_id FROM thread_mutes t
  JOIN messages m ON m.id = t.root_message_id
  JOIN conversations c ON c.id = m.conversation_id AND c.deleted_at IS NULL
  JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = t.user_id AND cm.left_at IS NULL
  WHERE t.user_id = $1
  ORDER BY t.muted_at DESC, t.root_message_id DESC
  LIMIT $2`;

export function createPgThreadMuteStore(pool: pg.Pool, lockLive: LockLiveForMember): ThreadMuteStore {
  return {
    mute: (w) => inTransaction(pool, (client) => muteIn(lockLive, client, w)),
    unmute: (w) => inTransaction(pool, (client) => unmuteIn(lockLive, client, w)),
    async mutedRootIds(userId, limit) {
      const res = await pool.query<{ root_message_id: string }>(MUTED_IDS_SQL, [userId, limit]);
      return res.rows.map((r) => r.root_message_id);
    },
  };
}
