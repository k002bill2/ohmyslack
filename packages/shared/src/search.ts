import { z } from 'zod';

/**
 * 메시지 검색 1단계 계약(정본: TRD R3.39, PRD FR-OPS-06, ADR-007).
 * `GET /api/search?q=&sort=&cursor=&limit=` — 사람 메인 리스너 전용, 세션 인증. 검색어·결과는 웹 메모리에만 둔다(B7).
 */

/** q(NFC + 앞뒤 공백 제거 후) UTF-16 길이 상한. */
export const SEARCH_QUERY_MAX = 100;
/** 공백으로 나눈 검색어 수 상한(모두 포함 AND). 초과는 400. */
export const SEARCH_TERMS_MAX = 8;
export const SEARCH_LIMIT_DEFAULT = 20;
export const SEARCH_LIMIT_MAX = 50;
/** total 계산 상한. 넘으면 total = SEARCH_TOTAL_CAP, total_capped = true. */
export const SEARCH_TOTAL_CAP = 1000;
/** 계정별 60초 창 검색 요청 상한(메모리, 버킷 search). 초과 429 + Retry-After. */
export const SEARCH_RATE_PER_MIN = 30;

export const SEARCH_ERROR_INVALID_QUERY = 'invalid_query';
export const SEARCH_ERROR_RATE_LIMITED = 'search_rate_limited';
/** 검색 쿼리가 시간 상한을 넘김(503). 웹은 기존 일반 오류(server) 상태로 표시한다. */
export const SEARCH_ERROR_TIMEOUT = 'search_timeout';

export const SEARCH_SORTS = Object.freeze(['relevance', 'newest'] as const);
export type SearchSort = (typeof SEARCH_SORTS)[number];

/** NFC 정규화 + 앞뒤 공백 제거(서버·웹 공통 규칙). */
export const normalizeSearchQuery = (raw: string): string => raw.normalize('NFC').trim();

/** 정규화된 q를 공백으로 나눈 검색어(빈 조각 제외). */
export const splitSearchTerms = (q: string): string[] => q.split(/\s+/u).filter((t) => t.length > 0);

/** 요청 쿼리 파싱. q는 정규화된 값으로 바뀐다. 실패는 400 `invalid_query`. */
export const searchQuerySchema = z
  .object({
    q: z
      .string()
      .transform(normalizeSearchQuery)
      .pipe(
        z
          .string()
          .min(1)
          .max(SEARCH_QUERY_MAX)
          .refine((q) => splitSearchTerms(q).length <= SEARCH_TERMS_MAX)
          // NUL은 PG text에 넣을 수 없다(22021 → 500·버킷 소비) — 검증 단계에서 400으로 거른다(SS-02).
          .refine((q) => !q.includes(String.fromCodePoint(0))),
      ),
    sort: z.enum(SEARCH_SORTS).default('relevance'),
    cursor: z.string().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(SEARCH_LIMIT_MAX).default(SEARCH_LIMIT_DEFAULT),
  })
  .strict();

export type SearchQuery = z.infer<typeof searchQuerySchema>;

/** body의 UTF-16 오프셋 구간. 시작 오름차순, 겹침·맞닿음 병합. */
export const searchMatchSchema = z.object({
  start: z.number().int().min(0),
  length: z.number().int().min(1),
});

export type SearchMatch = z.infer<typeof searchMatchSchema>;

export const searchHitSchema = z.object({
  message_id: z.uuid(),
  conversation_id: z.uuid(),
  seq: z.number().int().min(0),
  thread_root_id: z.uuid().nullable(),
  author_id: z.uuid(),
  created_at: z.string(),
  body: z.string(),
  matches: z.array(searchMatchSchema),
});

export type SearchHit = z.infer<typeof searchHitSchema>;

export const searchResponseSchema = z.object({
  results: z.array(searchHitSchema),
  next_cursor: z.string().nullable(),
  total: z.number().int().min(0).max(SEARCH_TOTAL_CAP),
  total_capped: z.boolean(),
});

export type SearchResponse = z.infer<typeof searchResponseSchema>;
