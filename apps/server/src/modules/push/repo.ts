import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { withTransaction } from '../../db/pool.js';

/** 사용자당 push 구독 상한 — 한 사람의 기기 수(휴대폰·태블릿·노트북·데스크톱·예비)이며 구독마다 직렬 전송 1건이 늘기 때문(SR-D-05). */
export const PUSH_SUBSCRIPTIONS_PER_USER = 5;

/**
 * 구독 등록 트랜잭션 전체를 직렬화하는 전역 advisory lock 키(트랜잭션 종료 시 자동 해제).
 * 등록은 기기 시작·설정 변경 때만 일어나는 드문 쓰기라 전역 직렬화 비용이 무시할 만하고, 그 대가로
 * 소유 이전 삭제와 세션별 정리의 교차 잠금 교착, 같은 신규 endpoint 동시 삽입 경쟁, 사용자별 상한 판정 경쟁이 모두 사라진다.
 */
const PUSH_REGISTER_LOCK_KEY = 0x6f6d7370;

/**
 * 전역 잠금 순서(교착 방지): 사용자 행 → 구독 행. 계정 비활성화(members/repo)·비밀번호 재설정(bin/lib/reset-password)은 사용자 행을
 * FOR UPDATE로 잡은 뒤 구독을 지운다. 등록도 구독을 바꾸기 전에 영향받는 사용자 행(등록자 + endpoint의 기존 소유자)을
 * UUID 오름차순으로 먼저 잠가 같은 순서를 따른다.
 */

/** 등록 트랜잭션 재시도: 교착(40P01)·직렬화 실패(40001)면 전체를 다시 한다. 순서 통일 뒤에는 거의 없지만 남는 경쟁의 마지막 방어선이다. */
const REGISTER_MAX_ATTEMPTS = 3;
/** 재시도 전 지터 상한(ms). 같은 쌍의 재충돌을 흩기에 충분히 짧고 요청 시간 상한(20초)에 비해 무시할 만하다. */
const REGISTER_RETRY_JITTER_MS = 40;
const RETRYABLE_SQLSTATES: ReadonlySet<string> = new Set(['40P01', '40001']);

/** 잠금 대기 중 등록자 계정이 비활성화·세션 폐기된 경우: 등록하지 않는다. 서비스가 401로 변환한다. */
export class PushAccountInactiveError extends Error {
  constructor() {
    super('push 구독 등록 거부: 계정 또는 세션이 더 이상 유효하지 않음');
    this.name = 'PushAccountInactiveError';
  }
}

/** push 구독 저장소(정본: TRD §2 `push_subscriptions`, §6-2). 운영은 pg, 단위 테스트는 가짜 구현을 쓴다. */
export interface NewPushSubscription {
  readonly userId: string;
  readonly sessionId: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly keyId: string;
  readonly at: Date;
}

export interface PushTarget {
  readonly id: string;
  readonly userId: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

/** 알림 대상 판정에 필요한 대화·원문 사실. */
export interface PushContext {
  /** 봇 멤버가 있는 DM(Jarvis DM). */
  readonly botDm: boolean;
  /** 채널 대화(채널 최상위 봇 게시 → 채널 사람 멤버 전원). */
  readonly channel: boolean;
  /** 답글이면 원문 작성자, 아니면 null. */
  readonly rootAuthorId: string | null;
  /** 답글이면 원문 작성자 종류(봇 원문 스레드 보고 → 대화 사람 멤버 전원), 아니면 null. */
  readonly rootAuthorKind: 'human' | 'bot' | null;
}

export interface PushTargetQuery {
  readonly conversationId: string;
  /** 알림 대상 메시지. 삭제됐으면 대상 0(생성 → 전송 사이 삭제 경쟁). */
  readonly messageId: string;
  readonly threadRootId: string | null;
  readonly seq: number;
  /** true면 대화의 모든 멤버(Jarvis DM 새 원문·채널 최상위 봇 게시), 아니면 userIds만. */
  readonly everyone: boolean;
  readonly userIds: readonly string[];
  /** 자기 메시지는 보내지 않는다. */
  readonly authorId: string;
  readonly keyId: string;
  readonly now: Date;
  /**
   * 스레드 알림 끄기 예외(FR-MSG-15, TRD §6-2 R3.16): 답글이면 그 원문을 끈 사용자는 빼되, 봇 결정 요청 답글이면 빼지 않는다.
   * 최상위 원문(threadRootId null)에는 쓰이지 않는다.
   */
  readonly decisionRequest: boolean;
  /** 이 답글의 멘션 대상 — 원문을 껐어도 남긴다(FR-CLIENT-05 ② P0 유지). */
  readonly mentionUserIds: readonly string[];
}

export interface PushStore {
  /**
   * 같은 사용자의 같은 endpoint면 세션·키를 교체한다(재등록). 다른 사용자 소유 endpoint면 기존 행을 지우고 새 소유자의 새 행으로 만든다.
   * 세션당 1행(같은 세션의 다른 endpoint는 지운다), 사용자당 PUSH_SUBSCRIPTIONS_PER_USER행(초과분은 오래 전에 등록한 순으로 지운다).
   * 구독 ID를 돌려준다.
   */
  upsert(sub: NewPushSubscription): Promise<string>;
  /** 본인 구독만 지운다. 지웠으면 true. */
  deleteOwn(id: string, userId: string): Promise<boolean>;
  deleteById(id: string): Promise<void>;
  deleteBySessions(sessionIds: readonly string[]): Promise<void>;
  markSuccess(id: string, at: Date): Promise<void>;
  context(conversationId: string, threadRootId: string | null): Promise<PushContext>;
  /**
   * 전송 직전 대상별 재확인(단건 질의): 메시지·대화가 삭제되지 않았고, 구독 소유자가 활성 사람 계정·대화 활성 멤버이며
   * 구독 세션이 폐기·만료되지 않았으면 true.
   */
  isLive(messageId: string, subscriptionId: string, now: Date): Promise<boolean>;
  /**
   * 대상 사용자 중 살아 있는 사람 계정·살아 있는 세션·현재 VAPID 키·대화 멤버이고 아직 이 메시지를 읽지 않은 구독.
   * 읽음 위치는 원문이면 대화 읽음, 답글이면 스레드 읽음이다.
   */
  targets(query: PushTargetQuery): Promise<readonly PushTarget[]>;
  /**
   * 나중에 알림 대상(TRD §6-2 R3.17): 그 사용자 본인의 살아 있는 세션·현재 VAPID 키 구독 전부(활성 사람 계정). 읽음 조건 없음 —
   * 대화·메시지·멤버 판정은 스케줄러(§6-4)와 전송 직전 isLive가 한다.
   */
  reminderTargets(userId: string, keyId: string, now: Date): Promise<readonly PushTarget[]>;
}

const TARGETS_SQL = `
  SELECT ps.id, ps.user_id, ps.endpoint, ps.p256dh, ps.auth
    FROM push_subscriptions ps
    JOIN users u ON u.id = ps.user_id AND u.kind = 'human' AND u.status = 'active'
    JOIN sessions s ON s.id = ps.session_id AND s.revoked_at IS NULL AND s.expires_at > $5
    JOIN conversation_members cm ON cm.conversation_id = $1 AND cm.user_id = ps.user_id AND cm.left_at IS NULL
    JOIN conversations cv ON cv.id = $1 AND cv.deleted_at IS NULL
    JOIN messages msg ON msg.id = $9 AND msg.conversation_id = $1 AND msg.deleted_at IS NULL
    LEFT JOIN conversation_read_state crs ON crs.conversation_id = $1 AND crs.user_id = ps.user_id
    LEFT JOIN thread_read_state trs ON $2::uuid IS NOT NULL AND trs.root_message_id = $2::uuid AND trs.user_id = ps.user_id
   WHERE ($7::boolean OR ps.user_id = ANY($4::uuid[])) AND ps.user_id <> $8 AND ps.vapid_key_id = $6
     AND (CASE WHEN $2::uuid IS NULL THEN COALESCE(crs.last_read_seq, 0) ELSE COALESCE(trs.last_read_seq, 0) END) < $3
     AND ($2::uuid IS NULL OR $10::boolean OR ps.user_id = ANY($11::uuid[])
          OR NOT EXISTS (SELECT 1 FROM thread_mutes tm WHERE tm.root_message_id = $2::uuid AND tm.user_id = ps.user_id))
   ORDER BY ps.id`;

const REMINDER_TARGETS_SQL = `
  SELECT ps.id, ps.user_id, ps.endpoint, ps.p256dh, ps.auth
    FROM push_subscriptions ps
    JOIN users u ON u.id = ps.user_id AND u.kind = 'human' AND u.status = 'active'
    JOIN sessions s ON s.id = ps.session_id AND s.revoked_at IS NULL AND s.expires_at > $3
   WHERE ps.user_id = $1 AND ps.vapid_key_id = $2
   ORDER BY ps.id`;

const LIVE_SQL = `
  SELECT 1
    FROM messages msg
    JOIN conversations cv ON cv.id = msg.conversation_id AND cv.deleted_at IS NULL
    JOIN push_subscriptions ps ON ps.id = $2
    JOIN users u ON u.id = ps.user_id AND u.kind = 'human' AND u.status = 'active'
    JOIN sessions s ON s.id = ps.session_id AND s.revoked_at IS NULL AND s.expires_at > $3
    JOIN conversation_members cm ON cm.conversation_id = msg.conversation_id AND cm.user_id = ps.user_id AND cm.left_at IS NULL
   WHERE msg.id = $1 AND msg.deleted_at IS NULL`;

/** 구독을 바꾸기 전에 영향받는 사용자 행을 UUID 오름차순으로 잠그고, 등록자가 아직 유효한지 확인한다. */
async function lockAffectedUsers(client: pg.PoolClient, sub: NewPushSubscription): Promise<void> {
  const owners = await client.query<{ user_id: string }>('SELECT user_id FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]);
  const ids = [...new Set([sub.userId, ...owners.rows.map((r) => r.user_id)])].sort();
  for (const id of ids) await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [id]);
  const self = await client.query<{ status: string; revoked: boolean | null }>(
    `SELECT u.status, (s.id IS NULL OR s.revoked_at IS NOT NULL) AS revoked
       FROM users u LEFT JOIN sessions s ON s.id = $2 AND s.user_id = u.id WHERE u.id = $1`,
    [sub.userId, sub.sessionId],
  );
  const row = self.rows[0];
  if (row === undefined || row.status !== 'active' || row.revoked !== false) throw new PushAccountInactiveError();
}

async function upsertIn(client: pg.PoolClient, sub: NewPushSubscription): Promise<string> {
  await client.query('SELECT pg_advisory_xact_lock($1)', [PUSH_REGISTER_LOCK_KEY]);
  await lockAffectedUsers(client, sub);
  // 다른 사용자 소유 endpoint: 같은 브라우저에서 다른 계정으로 로그인한 경우다. 이전 소유자의 행(ID·성공 기록)을 넘기지 않고 지운다.
  await client.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id <> $2', [sub.endpoint, sub.userId]);
  await client.query('DELETE FROM push_subscriptions WHERE session_id = $1 AND endpoint <> $2', [sub.sessionId, sub.endpoint]);
  const res = await client.query<{ id: string }>(
        `INSERT INTO push_subscriptions (id, user_id, session_id, endpoint, p256dh, auth, vapid_key_id, created_at, last_success_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL)
         ON CONFLICT (endpoint) DO UPDATE SET session_id = EXCLUDED.session_id,
           p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, vapid_key_id = EXCLUDED.vapid_key_id,
           -- 재등록(앱 실행마다)이 등록 시각을 갱신해 상한 초과 시 오래 쓰지 않은 기기부터 빠진다.
           created_at = EXCLUDED.created_at,
           -- 같은 기기 재등록(앱 재실행마다 upsert)은 성공 기록을 지우지 않는다. 키·p256dh·auth가 바뀐 경우만 초기화.
           last_success_at = CASE
             WHEN push_subscriptions.p256dh = EXCLUDED.p256dh AND push_subscriptions.auth = EXCLUDED.auth
              AND push_subscriptions.vapid_key_id = EXCLUDED.vapid_key_id THEN push_subscriptions.last_success_at
             ELSE NULL END
         WHERE push_subscriptions.user_id = EXCLUDED.user_id
         RETURNING id`,
    [randomUUID(), sub.userId, sub.sessionId, sub.endpoint, sub.p256dh, sub.auth, sub.keyId, sub.at],
  );
  const id = res.rows[0]?.id;
  if (id === undefined) throw new Error('push 구독 저장 실패: 등록 직렬화 불변식 위반(도달 불가)');
  await client.query(
    `DELETE FROM push_subscriptions WHERE id IN (
       SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at DESC, id DESC OFFSET $3)`,
    [sub.userId, id, PUSH_SUBSCRIPTIONS_PER_USER],
  );
  return id;
}

async function upsertWithRetry(pool: pg.Pool, sub: NewPushSubscription): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await withTransaction(pool, async (client) => ({ commit: true, value: await upsertIn(client, sub) }));
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (attempt >= REGISTER_MAX_ATTEMPTS || typeof code !== 'string' || !RETRYABLE_SQLSTATES.has(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * REGISTER_RETRY_JITTER_MS));
    }
  }
}

export function createPgPushStore(pool: pg.Pool): PushStore {
  return {
    upsert(sub) {
      return upsertWithRetry(pool, sub);
    },
    async deleteOwn(id, userId) {
      const res = await pool.query('DELETE FROM push_subscriptions WHERE id = $1 AND user_id = $2', [id, userId]);
      return (res.rowCount ?? 0) > 0;
    },
    async deleteById(id) {
      await pool.query('DELETE FROM push_subscriptions WHERE id = $1', [id]);
    },
    async deleteBySessions(sessionIds) {
      if (sessionIds.length === 0) return;
      await pool.query('DELETE FROM push_subscriptions WHERE session_id = ANY($1::uuid[])', [sessionIds]);
    },
    async markSuccess(id, at) {
      await pool.query('UPDATE push_subscriptions SET last_success_at = $2 WHERE id = $1', [id, at]);
    },
    async context(conversationId, threadRootId) {
      const res = await pool.query<{ bot_dm: boolean; channel: boolean; root_author_id: string | null; root_author_kind: 'human' | 'bot' | null }>(
        `SELECT (c.kind = 'dm' AND EXISTS (
                   SELECT 1 FROM conversation_members m JOIN users u ON u.id = m.user_id
                    WHERE m.conversation_id = c.id AND u.kind = 'bot')) AS bot_dm,
                c.kind = 'channel' AS channel,
                ra.author_id AS root_author_id,
                ra.kind AS root_author_kind
           FROM conversations c
           LEFT JOIN LATERAL (
             SELECT r.author_id, ru.kind FROM messages r JOIN users ru ON ru.id = r.author_id
              WHERE r.id = $2::uuid AND r.conversation_id = c.id) ra ON true
          WHERE c.id = $1 AND c.deleted_at IS NULL`,
        [conversationId, threadRootId],
      );
      const row = res.rows[0];
      return {
        botDm: row?.bot_dm === true,
        channel: row?.channel === true,
        rootAuthorId: row?.root_author_id ?? null,
        rootAuthorKind: row?.root_author_kind ?? null,
      };
    },
    async isLive(messageId, subscriptionId, now) {
      const res = await pool.query(LIVE_SQL, [messageId, subscriptionId, now]);
      return (res.rowCount ?? 0) > 0;
    },
    async targets(q) {
      const res = await pool.query<{ id: string; user_id: string; endpoint: string; p256dh: string; auth: string }>(TARGETS_SQL, [
        q.conversationId,
        q.threadRootId,
        q.seq,
        q.userIds,
        q.now,
        q.keyId,
        q.everyone,
        q.authorId,
        q.messageId,
        q.decisionRequest,
        q.mentionUserIds,
      ]);
      return res.rows.map((r) => ({ id: r.id, userId: r.user_id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth }));
    },
    async reminderTargets(userId, keyId, now) {
      const res = await pool.query<{ id: string; user_id: string; endpoint: string; p256dh: string; auth: string }>(REMINDER_TARGETS_SQL, [userId, keyId, now]);
      return res.rows.map((r) => ({ id: r.id, userId: r.user_id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth }));
    },
  };
}
