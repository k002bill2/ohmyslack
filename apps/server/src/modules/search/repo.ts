import type pg from 'pg';
import type { SearchPageRequest, SearchRow, SearchStore } from './store.js';

/** ILIKE 패턴: \\ % _ 를 이스케이프하고(ESCAPE '\\') 앞뒤 %로 감싼 부분 일치. 값은 항상 바인딩 파라미터로만 넘긴다. */
export const likePattern = (term: string): string => `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * 검색 가시성 조건(PRD FR-OPS-06 「권한 밖 결과 0건」). 대화 접근 규칙(conversations 서비스 assertAccess = 살아 있는 대화의
 * 현재 참여자 `left_at IS NULL`)과 메시지 가시성(saved-repo VISIBLE_FROM과 같은 deleted_at 조건)을 이 한 곳의 SQL로 쓴다:
 * 검색은 여러 대화를 한 번에 거르므로 대화별 assertAccess 호출 대신 같은 조건을 JOIN으로 적용한다.
 * 비참여·탈퇴(탈퇴 전 메시지 포함)·삭제 대화·삭제 메시지·남의 DM은 결과 0건, 재참여하면 다시 보인다.
 */
const VISIBLE_FROM = `FROM conversation_members cm
  JOIN conversations c ON c.id = cm.conversation_id AND c.deleted_at IS NULL
  JOIN messages m ON m.conversation_id = cm.conversation_id AND m.deleted_at IS NULL
  WHERE cm.user_id = $1 AND cm.left_at IS NULL`;

/** 검색어별 조건(모두 포함 AND). SQL 문자열에는 자리표시자 번호만 들어가고 검색어 값은 넣지 않는다. */
const termFilter = (count: number, first: number): string =>
  Array.from({ length: count }, (_, i) => ` AND m.body ILIKE $${first + i} ESCAPE '\\'`).join('');

const HIT_SELECT = `SELECT m.id, m.conversation_id, m.seq::text AS seq, m.thread_root_id, m.author_id, m.created_at, m.body,
    round(extract(epoch FROM m.created_at) * 1000000)::bigint AS micros,
    (CASE WHEN m.body ILIKE $2 ESCAPE '\\' THEN 2 ELSE 0 END) + $3::int AS score`;

/**
 * 관련도: 점수 DESC → 최신(created_at, id) DESC. 최신순: (created_at, id) DESC. 키셋은 정렬 키 전체.
 * 파라미터: $1 사용자, $2 구문 패턴, $3 검색어 수, 그 뒤 키셋 값·LIMIT, 마지막에 검색어 패턴들(정렬마다 번호가 다르다).
 */
const ORDER = {
  relevance: {
    after: '($4::bigint IS NULL OR (h.score, h.micros, h.id) < ($5::int, $4::bigint, $6::uuid))',
    order: 'h.score DESC, h.micros DESC, h.id DESC',
    limit: 7,
  },
  newest: {
    after: '($4::bigint IS NULL OR (h.micros, h.id) < ($4::bigint, $5::uuid))',
    order: 'h.micros DESC, h.id DESC',
    limit: 6,
  },
} as const;

interface HitRow {
  id: string;
  conversation_id: string;
  seq: string;
  thread_root_id: string | null;
  author_id: string;
  created_at: Date;
  body: string;
  micros: string;
  score: number;
}

const toRow = (r: HitRow): SearchRow => ({
  id: r.id,
  conversationId: r.conversation_id,
  seq: Number(r.seq),
  threadRootId: r.thread_root_id,
  authorId: r.author_id,
  createdAt: r.created_at,
  createdMicros: String(r.micros),
  body: r.body,
  score: Number(r.score),
});

async function page(pool: pg.Pool, req: SearchPageRequest): Promise<readonly SearchRow[]> {
  const order = ORDER[req.sort];
  const sql = `SELECT * FROM (${HIT_SELECT} ${VISIBLE_FROM}${termFilter(req.terms.length, order.limit + 1)}) h
    WHERE ${order.after}
    ORDER BY ${order.order}
    LIMIT $${order.limit}`;
  const after = req.after;
  const keyset =
    req.sort === 'relevance'
      ? [after?.micros ?? null, after?.sort === 'relevance' ? after.score : null, after?.id ?? null]
      : [after?.micros ?? null, after?.id ?? null];
  const params = [req.userId, likePattern(req.phrase), req.terms.length, ...keyset, req.limit, ...req.terms.map(likePattern)];
  const res = await pool.query<HitRow>(sql, params);
  return res.rows.map(toRow);
}

async function count(pool: pg.Pool, userId: string, terms: readonly string[], cap: number): Promise<number> {
  const sql = `SELECT count(*)::int AS n FROM (SELECT 1 ${VISIBLE_FROM}${termFilter(terms.length, 3)} LIMIT $2) t`;
  const res = await pool.query<{ n: number }>(sql, [userId, cap + 1, ...terms.map(likePattern)]);
  return res.rows[0]?.n ?? 0;
}

/** 검색 저장소(TRD R3.39). 인덱스 없이 ILIKE + 접근 필터(ADR-007 1단계), statement_timeout은 기존 풀 설정을 따른다. */
export function createPgSearchStore(pool: pg.Pool): SearchStore {
  return {
    page: (req) => page(pool, req),
    count: (userId, terms, cap) => count(pool, userId, terms, cap),
  };
}
