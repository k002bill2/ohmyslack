import type pg from 'pg';
import { withTransaction } from '../../db/pool.js';
import type { SearchFilters } from './filters.js';
import { searchTermForms } from './forms.js';
import { SearchTimeoutError, type SearchPageRequest, type SearchRow, type SearchStore } from './store.js';

/** 검색 쿼리 하나의 시간 상한(트랜잭션 로컬 statement_timeout, 보안 SS-01①). 초과 → 503 `search_timeout`. */
export const SEARCH_STATEMENT_TIMEOUT_MS = 2000;
/** PG query_canceled(statement_timeout). */
const QUERY_CANCELED = '57014';

type Bounded = <R extends pg.QueryResultRow>(sql: string, params: readonly unknown[]) => Promise<pg.QueryResult<R>>;

/** 쿼리를 트랜잭션 로컬 statement_timeout으로 감싼다(reminder-repo와 같은 패턴) — 연결은 withTransaction이 풀에 돌려준다. */
function boundedQuery(pool: pg.Pool, timeoutMs: number): Bounded {
  const timeout = String(timeoutMs);
  return async (sql, params) => {
    try {
      return await withTransaction(pool, async (client) => {
        await client.query("SELECT set_config('statement_timeout', $1, true)", [timeout]);
        return { commit: true, value: await client.query(sql, [...params]) };
      });
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === QUERY_CANCELED) throw new SearchTimeoutError();
      throw e;
    }
  };
}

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

/** 자리표시자 $at부터 n개 중 하나라도 일치(OR). */
const anyLike = (at: number, n: number): string => Array.from({ length: n }, (_, i) => `m.body ILIKE $${at + i} ESCAPE '\\'`).join(' OR ');

/**
 * 검색어별 조건(모두 포함 AND), 검색어 하나 = NFC·NFD 형태 OR(R3.40). SQL 문자열에는 자리표시자 번호만 들어가고
 * 검색어 값은 params로만 넘긴다. 검색어 SEARCH_TERMS_MAX(8)개 × 2형태 = 패턴 바인딩 최대 16개.
 */
const termFilter = (terms: readonly string[], first: number): { readonly sql: string; readonly params: readonly string[] } =>
  terms.reduce<{ readonly sql: string; readonly params: readonly string[] }>(
    (acc, term) => {
      const patterns = searchTermForms(term).map(likePattern);
      return { sql: `${acc.sql} AND (${anyLike(first + acc.params.length, patterns.length)})`, params: [...acc.params, ...patterns] };
    },
    { sql: '', params: [] },
  );

type Clause = { readonly sql: string; readonly params: readonly unknown[] };

/**
 * 2단계 필터 조건(R3.41) — 가시성 조건(VISIBLE_FROM) 위에 AND로만 더한다. 대화·작성자는 같은 쿼리의 조건이라
 * 비참여·없는 id는 별도 존재 조회 없이 0건이 된다(존재 오라클 없음). 날짜는 에포크 초(+09:00 경계, filters.ts)로 바인딩한다.
 */
function scopeFilter(filters: SearchFilters | undefined, first: number): Clause {
  const parts: readonly (readonly [string, unknown] | undefined)[] = [
    filters?.conversationId === undefined ? undefined : ['m.conversation_id = $#::uuid', filters.conversationId],
    filters?.authorId === undefined ? undefined : ['m.author_id = $#::uuid', filters.authorId],
    filters?.createdFromSeconds === undefined ? undefined : ['m.created_at >= to_timestamp($#::double precision)', filters.createdFromSeconds],
    filters?.createdBeforeSeconds === undefined ? undefined : ['m.created_at < to_timestamp($#::double precision)', filters.createdBeforeSeconds],
  ];
  return parts.reduce<Clause>((acc, part) => {
    if (part === undefined) return acc;
    const [sql, value] = part;
    return { sql: `${acc.sql} AND ${sql.replace('$#', () => `$${first + acc.params.length}`)}`, params: [...acc.params, value] };
  }, { sql: '', params: [] });
}

/** 구문 패턴은 $2(NFC)와 $alt(NFD) 두 개를 늘 바인딩한다(같은 값이어도 무해) — 정렬별 번호가 고정된다. */
const hitSelect = (alt: number): string => `SELECT m.id, m.conversation_id, m.seq::text AS seq, m.thread_root_id, m.author_id, m.created_at, m.body,
    round(extract(epoch FROM m.created_at) * 1000000)::bigint AS micros,
    (CASE WHEN m.body ILIKE $2 ESCAPE '\\' OR m.body ILIKE $${alt} ESCAPE '\\' THEN 2 ELSE 0 END) + $3::int AS score`;

/**
 * 관련도: 점수 DESC → 최신(created_at, id) DESC. 최신순: (created_at, id) DESC. 키셋은 정렬 키 전체.
 * 파라미터: $1 사용자, $2 구문 패턴(NFC), $3 검색어 수, 그 뒤 키셋 값·LIMIT·구문 패턴(NFD), 마지막에 검색어 형태별 패턴들(정렬마다 번호가 다르다).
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

async function page(query: Bounded, req: SearchPageRequest): Promise<readonly SearchRow[]> {
  const order = ORDER[req.sort];
  const filter = termFilter(req.terms, order.limit + 2);
  const scope = scopeFilter(req.filters, order.limit + 2 + filter.params.length);
  const sql = `SELECT * FROM (${hitSelect(order.limit + 1)} ${VISIBLE_FROM}${filter.sql}${scope.sql}) h
    WHERE ${order.after}
    ORDER BY ${order.order}
    LIMIT $${order.limit}`;
  const after = req.after;
  const keyset =
    req.sort === 'relevance'
      ? [after?.micros ?? null, after?.sort === 'relevance' ? after.score : null, after?.id ?? null]
      : [after?.micros ?? null, after?.id ?? null];
  const [phrase, phraseAlt = phrase] = searchTermForms(req.phrase).map(likePattern);
  const params = [req.userId, phrase, req.terms.length, ...keyset, req.limit, phraseAlt, ...filter.params, ...scope.params];
  const res = await query<HitRow>(sql, params);
  return res.rows.map(toRow);
}

async function count(query: Bounded, userId: string, terms: readonly string[], cap: number, filters?: SearchFilters): Promise<number> {
  const filter = termFilter(terms, 3);
  const scope = scopeFilter(filters, 3 + filter.params.length);
  const sql = `SELECT count(*)::int AS n FROM (SELECT 1 ${VISIBLE_FROM}${filter.sql}${scope.sql} LIMIT $2) t`;
  const res = await query<{ n: number }>(sql, [userId, cap + 1, ...filter.params, ...scope.params]);
  return res.rows[0]?.n ?? 0;
}

export interface PgSearchStoreOptions {
  /** 기본 SEARCH_STATEMENT_TIMEOUT_MS(테스트 주입용). */
  readonly statementTimeoutMs?: number;
}

/** 검색 저장소(TRD R3.39). 인덱스 없이 ILIKE + 접근 필터(ADR-007 1단계), page·count 각각 트랜잭션 로컬 시간 상한. */
export function createPgSearchStore(pool: pg.Pool, options: PgSearchStoreOptions = {}): SearchStore {
  const query = boundedQuery(pool, options.statementTimeoutMs ?? SEARCH_STATEMENT_TIMEOUT_MS);
  return {
    page: (req) => page(query, req),
    count: (userId, terms, cap, filters) => count(query, userId, terms, cap, filters),
  };
}
