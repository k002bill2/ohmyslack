import type pg from 'pg';
import { withTransaction as inTransaction } from '../../db/pool.js';
import { createPgSidebarFolderStore } from './sidebar-folders-repo.js';
import type {
  AddBotResult,
  ConversationKind,
  ConversationRow,
  ConversationsStore,
  CreateChannelResult,
  DeletedMember,
  JoinResult,
  MembershipEndResult,
  OpenDmResult,
  PeerKind,
  UnreadAggregate,
} from './store.js';

interface UnreadThreadRow {
  root_message_id: string;
  last_read_seq: number | string;
  last_reply_seq: number | string;
  unread_reply_count: number | string;
  mention_count: number | string;
}

function toAggregate(unreadCount: string, mentionCount: string, threads: readonly UnreadThreadRow[]): UnreadAggregate {
  return {
    unreadCount: Number(unreadCount),
    mentionCount: Number(mentionCount),
    threads: threads.map((t) => ({
      rootMessageId: t.root_message_id,
      lastReadSeq: Number(t.last_read_seq),
      lastReplySeq: Number(t.last_reply_seq),
      unreadReplyCount: Number(t.unread_reply_count),
      mentionCount: Number(t.mention_count),
    })),
  };
}

/** conversations 저장소의 pg 구현. 모든 SQL은 파라미터 바인딩만 쓴다(NC-25). */

/**
 * 접근 판정 SQL(assertAccess 단일 입력). 현재 멤버십은 `left_at IS NULL`만 인정한다(TRD §2).
 * 삭제된 대화(`deleted_at IS NOT NULL`)는 행이 없는 것과 같다 — 모든 대화 경로가 여기서 404가 된다(FR-CONV-06).
 */
export const ACCESS_SQL = `SELECT c.kind,
    EXISTS (SELECT 1 FROM conversation_members m
             WHERE m.conversation_id = c.id AND m.user_id = $2 AND m.left_at IS NULL) AS active_member
  FROM conversations c WHERE c.id = $1 AND c.deleted_at IS NULL`;

/** manage_bots·delete 전용: 같은 판정 + 요청자의 워크스페이스 역할(BOT_CHANNEL_SPEC §4-2, 쿼리 1개). */
export const ACCESS_ROLE_SQL = `SELECT c.kind,
    EXISTS (SELECT 1 FROM conversation_members m
             WHERE m.conversation_id = c.id AND m.user_id = $2 AND m.left_at IS NULL) AS active_member,
    (SELECT wm.role FROM workspace_members wm WHERE wm.workspace_id = c.workspace_id AND wm.user_id = $2) AS role
  FROM conversations c WHERE c.id = $1 AND c.deleted_at IS NULL`;

/** 봇 추가 대상: 대화와 같은 워크스페이스의 활성 봇(BOT_CHANNEL_SPEC §4-1). */
const BOT_TARGET_SQL = `SELECT 1 FROM users u
  JOIN workspace_members wm ON wm.user_id = u.id
  JOIN conversations c ON c.workspace_id = wm.workspace_id
  WHERE u.id = $2 AND u.kind = 'bot' AND u.status = 'active' AND c.id = $1 AND c.deleted_at IS NULL`;

/**
 * 멤버십 종료(leave·removeBot)는 대화 행을 잠그지 않는다. 같은 문장에서 c.deleted_at IS NULL을 확인하고, 삭제의
 * END_MEMBERSHIPS_SQL과는 **멤버 행** 잠금으로 직렬화된다: 삭제가 먼저 commit되면 재평가에서 left_at IS NULL이
 * 거짓이 돼 0행. 그래서 메시지 전송(sendIn의 대화 행 FOR UPDATE)과 서로 막지 않는다(agy r2 minor).
 */
const REMOVE_BOT_SQL = `UPDATE conversation_members m SET left_at = $3 FROM users u, conversations c
  WHERE m.conversation_id = $1 AND m.user_id = $2 AND m.left_at IS NULL AND u.id = m.user_id AND u.kind = 'bot'
    AND c.id = m.conversation_id AND c.deleted_at IS NULL`;

const LEAVE_SQL = `UPDATE conversation_members m SET left_at = $3 FROM conversations c
  WHERE m.conversation_id = $1 AND m.user_id = $2 AND m.left_at IS NULL AND c.id = m.conversation_id AND c.deleted_at IS NULL`;

/** 공개 채널만 소프트 삭제한다(이미 삭제·DM·없는 ID는 0행). 대화 행 잠금으로 동시 전송·참여와 직렬화된다. */
const DELETE_CHANNEL_SQL = `UPDATE conversations SET deleted_at = $3, deleted_by = $2
  WHERE id = $1 AND kind = 'channel' AND deleted_at IS NULL RETURNING id`;

/**
 * 삭제 통지 대상. 갱신(END_MEMBERSHIPS_SQL) 전에 읽는다. 사람은 멤버 행이 있었던 전원(먼저 나간 사람 포함 —
 * 웹이 「나간 채널」로 들고 있다), 봇은 삭제 시점 활성 멤버만(membership.changed left는 활성 봇에게만).
 */
const DELETION_RECIPIENTS_SQL = `SELECT m.user_id, u.kind FROM conversation_members m JOIN users u ON u.id = m.user_id
  WHERE m.conversation_id = $1 AND (u.kind = 'human' OR m.left_at IS NULL) ORDER BY m.user_id`;

/**
 * 삭제 = 활성 멤버십 전원 종료(사람·봇). 「활성 멤버 = left_at IS NULL」을 쓰는 모든 경로(sync·봇·푸시·쓰기)가
 * 삭제 채널을 비활성으로 보게 하는 구조 수정이다(FR-CONV-06 fix1). 재참여는 joinIn의 deleted_at 조건이 막는다.
 */
const END_MEMBERSHIPS_SQL = 'UPDATE conversation_members SET left_at = $2 WHERE conversation_id = $1 AND left_at IS NULL';

/** 멤버십 종료가 0행일 때만: 삭제됨/없음(→ deleted, 404)과 이미 나감(→ none)을 가른다. 잠그지 않는다. */
const LIVE_CONVERSATION_SQL = 'SELECT 1 FROM conversations WHERE id = $1 AND deleted_at IS NULL';

const WORKSPACE_OF_SQL = 'SELECT workspace_id FROM workspace_members WHERE user_id = $1';

/** 봇은 사람 DM 상대가 아니다 — 없는 상대와 같은 거부(봇 DM은 CLI create의 owner DM만, TRD §5-2 5항). */
const ACTIVE_PEER_SQL = `SELECT 1 FROM users u JOIN workspace_members wm ON wm.user_id = u.id
  WHERE u.id = $1 AND u.status = 'active' AND u.kind = 'human' AND wm.workspace_id = $2`;

/** 이미 활성 멤버면 갱신하지 않는다(RETURNING 0행). 나간 멤버는 재참여로 joined_seq·joined_at을 새로 쓴다. */
const UPSERT_MEMBER_SQL = `INSERT INTO conversation_members (conversation_id, user_id, joined_at, joined_seq, left_at)
  VALUES ($1, $2, $3, $4, NULL)
  ON CONFLICT (conversation_id, user_id) DO UPDATE
    SET joined_at = EXCLUDED.joined_at, joined_seq = EXCLUDED.joined_seq, left_at = NULL
    WHERE conversation_members.left_at IS NOT NULL
  RETURNING user_id`;

/** 읽음 위치는 뒤로 가지 않는다(TRD §2 단조 병합). */
const UPSERT_READ_STATE_SQL = `INSERT INTO conversation_read_state (conversation_id, user_id, last_read_seq, updated_at)
  VALUES ($1, $2, $3, $4)
  ON CONFLICT (conversation_id, user_id) DO UPDATE
    SET last_read_seq = GREATEST(conversation_read_state.last_read_seq, EXCLUDED.last_read_seq), updated_at = EXCLUDED.updated_at`;

/**
 * 목록 + 집계를 **한 문장**으로(대화 수에 비례한 추가 쿼리 금지, TRD §3:99). 자기 메시지·삭제 tombstone은 unread·mention에서 뺀다.
 * - unread_count: 본문 cursor 뒤의 top-level 원문만.
 * - 스레드 cursor: thread_read_state가 없으면 joined_seq(TRD §2). 이전 멤버십의 낮은 값도 joined_seq 아래로 내려가지 않는다.
 * - unread_threads: thread_unread_targets 대상 중 읽지 않은 답글이 있는 root만. 본인이 끈(thread_mutes) root는 읽지 않은 본인 대상 멘션이 없으면 뺀다(FR-MSG-15).
 * - mention_count: 미열람 원문(본문 cursor)·답글(스레드 cursor)의 본인 대상 mention.
 */
const LIST_FOR_USER_SQL = `SELECT c.id, c.kind, c.name, c.last_seq::text AS last_seq, rd.seq::text AS last_read_seq,
    (SELECT o.user_id FROM conversation_members o
      WHERE c.kind = 'dm' AND o.conversation_id = c.id AND o.user_id <> $1 LIMIT 1) AS peer_user_id,
    (SELECT u.kind FROM conversation_members o JOIN users u ON u.id = o.user_id
      WHERE c.kind = 'dm' AND o.conversation_id = c.id AND o.user_id <> $1 LIMIT 1) AS peer_kind,
    (SELECT count(*) FROM messages x
      WHERE x.conversation_id = c.id AND x.thread_root_id IS NULL AND x.seq > rd.seq
        AND x.author_id <> $1 AND x.deleted_at IS NULL)::text AS unread_count,
    (SELECT count(*) FROM message_mentions mm JOIN messages x ON x.id = mm.message_id
      WHERE mm.user_id = $1 AND x.conversation_id = c.id AND x.author_id <> $1 AND x.deleted_at IS NULL
        AND x.seq > CASE WHEN x.thread_root_id IS NULL THEN rd.seq ELSE GREATEST(m.joined_seq,
          COALESCE((SELECT t.last_read_seq FROM thread_read_state t WHERE t.root_message_id = x.thread_root_id AND t.user_id = $1), 0)) END
    )::text AS mention_count,
    (SELECT COALESCE(json_agg(json_build_object(
        'root_message_id', s.root_message_id, 'last_read_seq', s.read_seq, 'last_reply_seq', s.last_reply_seq,
        'unread_reply_count', s.unread_reply_count, 'mention_count', s.mention_count) ORDER BY s.root_seq), '[]'::json)
      FROM (
        SELECT q.root_message_id, root.seq AS root_seq, tr.read_seq,
          (SELECT COALESCE(max(x.seq), 0) FROM messages x
            WHERE x.conversation_id = c.id AND x.thread_root_id = q.root_message_id AND x.deleted_at IS NULL) AS last_reply_seq,
          (SELECT count(*) FROM messages x
            WHERE x.conversation_id = c.id AND x.thread_root_id = q.root_message_id AND x.seq > tr.read_seq
              AND x.author_id <> $1 AND x.deleted_at IS NULL) AS unread_reply_count,
          (SELECT count(*) FROM messages x JOIN message_mentions mm ON mm.message_id = x.id AND mm.user_id = $1
            WHERE x.conversation_id = c.id AND x.thread_root_id = q.root_message_id AND x.seq > tr.read_seq
              AND x.author_id <> $1 AND x.deleted_at IS NULL) AS mention_count
        FROM thread_unread_targets q
        JOIN messages root ON root.id = q.root_message_id AND root.conversation_id = c.id
        LEFT JOIN thread_read_state trs ON trs.root_message_id = q.root_message_id AND trs.user_id = $1
        CROSS JOIN LATERAL (SELECT GREATEST(m.joined_seq, COALESCE(trs.last_read_seq, 0)) AS read_seq) tr
        WHERE q.user_id = $1
      ) s WHERE s.unread_reply_count > 0
        -- FR-MSG-15(TRD R3.16): 끈 스레드는 빼되 읽지 않은 본인 대상 멘션이 있으면 넣는다. 대화 단위 집계는 무관.
        AND (s.mention_count > 0 OR NOT EXISTS (
          SELECT 1 FROM thread_mutes tm WHERE tm.user_id = $1 AND tm.root_message_id = s.root_message_id))) AS unread_threads
  FROM conversation_members m
  JOIN conversations c ON c.id = m.conversation_id
  LEFT JOIN conversation_read_state r ON r.conversation_id = c.id AND r.user_id = m.user_id
  CROSS JOIN LATERAL (SELECT COALESCE(r.last_read_seq, m.joined_seq) AS seq) rd
  WHERE m.user_id = $1 AND m.left_at IS NULL AND c.deleted_at IS NULL AND ($2::uuid IS NULL OR c.id > $2::uuid)
  ORDER BY c.id LIMIT $3`;

const DISCOVER_SQL = `SELECT c.id, c.name FROM conversations c
  WHERE c.kind = 'channel' AND c.deleted_at IS NULL
    AND c.workspace_id IN (SELECT workspace_id FROM workspace_members WHERE user_id = $1)
    AND ($2::uuid IS NULL OR c.id > $2::uuid)
    AND NOT EXISTS (SELECT 1 FROM conversation_members m
                     WHERE m.conversation_id = c.id AND m.user_id = $1 AND m.left_at IS NULL)
  ORDER BY c.id LIMIT $3`;


/** 멤버십 생성·재참여: 대화 행을 잠가 last_seq를 읽고 joined_seq·read cursor를 그 값으로 둔다(TRD §2). */
/** 'deleted' = 삭제됐거나 없는 대화(가드 통과 후 삭제 커밋 경쟁 포함, 호출자는 404). */
type JoinOutcome = JoinResult;

async function joinIn(client: pg.PoolClient, conversationId: string, userId: string, at: Date): Promise<JoinOutcome> {
  const conv = await client.query<{ last_seq: string }>('SELECT last_seq::text AS last_seq FROM conversations WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [
    conversationId,
  ]);
  const lastSeq = conv.rows[0]?.last_seq;
  if (lastSeq === undefined) return 'deleted';
  const member = await client.query(UPSERT_MEMBER_SQL, [conversationId, userId, at, lastSeq]);
  if ((member.rowCount ?? 0) === 0) return 'exists';
  await client.query(UPSERT_READ_STATE_SQL, [conversationId, userId, lastSeq, at]);
  return 'added';
}

/** 멤버십 종료 문장 실행 → ended / none(대화는 살아 있음) / deleted(삭제됨·없음). */
async function endMembership(client: pg.PoolClient, sql: string, conversationId: string, userId: string, at: Date): Promise<MembershipEndResult> {
  if (((await client.query(sql, [conversationId, userId, at])).rowCount ?? 0) > 0) return 'ended';
  return ((await client.query(LIVE_CONVERSATION_SQL, [conversationId])).rowCount ?? 0) > 0 ? 'none' : 'deleted';
}

async function workspaceOf(client: pg.PoolClient, userId: string): Promise<string | undefined> {
  const res = await client.query<{ workspace_id: string }>(WORKSPACE_OF_SQL, [userId]);
  return res.rows[0]?.workspace_id;
}

export function createPgConversationsStore(pool: pg.Pool): ConversationsStore {
  return {
    sidebarFolders: createPgSidebarFolderStore(pool),
    async findAccess(conversationId, userId, withRole = false) {
      const res = await pool.query<{ kind: ConversationKind; active_member: boolean; role?: string | null }>(
        withRole ? ACCESS_ROLE_SQL : ACCESS_SQL,
        [conversationId, userId],
      );
      const row = res.rows[0];
      if (row === undefined) return undefined;
      const base = { kind: row.kind, activeMember: row.active_member };
      return withRole ? { ...base, role: row.role ?? '' } : base;
    },
    addBot(conversationId, botUserId, at) {
      return inTransaction<AddBotResult>(pool, async (client) => {
        const target = await client.query(BOT_TARGET_SQL, [conversationId, botUserId]);
        if ((target.rowCount ?? 0) === 0) return { commit: false, value: 'invalid_target' };
        const joined = await joinIn(client, conversationId, botUserId, at);
        return joined === 'deleted' ? { commit: false, value: 'deleted' } : { commit: true, value: joined };
      });
    },
    deleteChannel(conversationId, deletedBy, at) {
      return inTransaction<readonly DeletedMember[] | undefined>(pool, async (client) => {
        const updated = await client.query(DELETE_CHANNEL_SQL, [conversationId, deletedBy, at]);
        if ((updated.rowCount ?? 0) === 0) return { commit: false, value: undefined };
        const members = await client.query<{ user_id: string; kind: PeerKind }>(DELETION_RECIPIENTS_SQL, [conversationId]);
        await client.query(END_MEMBERSHIPS_SQL, [conversationId, at]);
        // 사이드바 폴더 배치(FR-CONV-07, 전 사용자)도 같은 트랜잭션에서 지운다 — 폴더 자체는 남는다.
        await client.query('DELETE FROM sidebar_folder_items WHERE conversation_id = $1', [conversationId]);
        return { commit: true, value: members.rows.map((r) => ({ userId: r.user_id, kind: r.kind })) };
      });
    },
    removeBot(conversationId, botUserId, at) {
      return inTransaction<MembershipEndResult>(pool, async (client) => {
        const value = await endMembership(client, REMOVE_BOT_SQL, conversationId, botUserId, at);
        return { commit: value === 'ended', value };
      });
    },
    createChannel(channel) {
      return inTransaction<CreateChannelResult>(pool, async (client) => {
        const workspaceId = await workspaceOf(client, channel.creatorId);
        if (workspaceId === undefined) return { commit: false, value: { ok: false, reason: 'no_workspace' } };
        const inserted = await client.query(
          `INSERT INTO conversations (id, workspace_id, kind, name, name_norm, created_at)
           VALUES ($1, $2, 'channel', $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
          [channel.id, workspaceId, channel.name, channel.nameNorm, channel.at],
        );
        if ((inserted.rowCount ?? 0) === 0) return { commit: false, value: { ok: false, reason: 'name_taken' } };
        await joinIn(client, channel.id, channel.creatorId, channel.at);
        return { commit: true, value: { ok: true } };
      });
    },
    async discover(userId, after, limit) {
      const res = await pool.query<{ id: string; name: string }>(DISCOVER_SQL, [userId, after ?? null, limit]);
      return res.rows.map((r) => ({ id: r.id, name: r.name }));
    },
    join(conversationId, userId, at) {
      return inTransaction<JoinOutcome>(pool, async (client) => {
        const joined = await joinIn(client, conversationId, userId, at);
        return { commit: joined !== 'deleted', value: joined };
      });
    },
    leave(conversationId, userId, at) {
      return inTransaction<MembershipEndResult>(pool, async (client) => {
        const value = await endMembership(client, LEAVE_SQL, conversationId, userId, at);
        return { commit: value === 'ended', value };
      });
    },
    async listMembers(conversationId) {
      const res = await pool.query<{ id: string; display_name: string }>(
        `SELECT u.id, u.display_name FROM conversation_members m JOIN users u ON u.id = m.user_id
         WHERE m.conversation_id = $1 AND m.left_at IS NULL AND u.status = 'active' ORDER BY u.display_name, u.id`,
        [conversationId],
      );
      return res.rows.map((r) => ({ id: r.id, displayName: r.display_name }));
    },
    async listForUser(userId, after, limit) {
      const res = await pool.query<{
        id: string;
        kind: ConversationKind;
        name: string | null;
        last_seq: string;
        last_read_seq: string;
        peer_user_id: string | null;
        peer_kind?: PeerKind | null;
        unread_count?: string;
        mention_count: string;
        unread_threads: UnreadThreadRow[];
      }>(LIST_FOR_USER_SQL, [userId, after ?? null, limit]);
      return res.rows.map(
        (r): ConversationRow => ({
          id: r.id,
          kind: r.kind,
          name: r.name,
          peerUserId: r.peer_user_id,
          peerKind: r.peer_kind ?? null,
          lastSeq: Number(r.last_seq),
          lastReadSeq: Number(r.last_read_seq),
          ...(r.unread_count === undefined ? {} : { unread: toAggregate(r.unread_count, r.mention_count, r.unread_threads) }),
        }),
      );
    },
    openDm(dm) {
      const rejected = { commit: false, value: { ok: false } } as const;
      return inTransaction<OpenDmResult>(pool, async (client) => {
        const workspaceId = await workspaceOf(client, dm.userId);
        if (workspaceId === undefined) return rejected;
        const peer = await client.query(ACTIVE_PEER_SQL, [dm.peerId, workspaceId]);
        if ((peer.rowCount ?? 0) === 0) return rejected;
        // 동시 요청: 같은 키의 진행 중 INSERT를 기다린 뒤 DO NOTHING → 새 문장 스냅숏으로 재조회한다.
        const inserted = await client.query(
          `INSERT INTO conversations (id, workspace_id, kind, normalized_pair_key, created_at)
           VALUES ($1, $2, 'dm', $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
          [dm.id, workspaceId, dm.pairKey, dm.at],
        );
        if ((inserted.rowCount ?? 0) > 0) {
          await joinIn(client, dm.id, dm.userId, dm.at);
          await joinIn(client, dm.id, dm.peerId, dm.at);
          return { commit: true, value: { ok: true, id: dm.id } };
        }
        const existing = await client.query<{ id: string }>(
          "SELECT id FROM conversations WHERE kind = 'dm' AND normalized_pair_key = $1",
          [dm.pairKey],
        );
        const id = existing.rows[0]?.id;
        return id === undefined ? rejected : { commit: true, value: { ok: true, id } };
      });
    },
  };
}
