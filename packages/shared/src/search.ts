import { z } from 'zod';

/**
 * 메시지 검색 계약(정본: TRD R3.39·R3.41, PRD FR-OPS-06, ADR-007).
 * `GET /api/search?q=&sort=&cursor=&limit=` + 2단계 선택 필터 `conversation_id`·`author_id`·`after`·`before`
 * — 사람 메인 리스너 전용, 세션 인증. 검색어·필터·결과는 웹 메모리에만 둔다(B7).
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
/** 필터 값 형식·순서(after > before)·같은 이름 반복 오류(400, R3.41). q 오류는 `invalid_query` 그대로. */
export const SEARCH_ERROR_INVALID_FILTER = 'invalid_filter';

/** 2단계 필터 쿼리 파라미터 이름(모두 선택, 각 0–1개). */
export const SEARCH_FILTER_KEYS = Object.freeze(['conversation_id', 'author_id', 'after', 'before'] as const);
export type SearchFilterKey = (typeof SEARCH_FILTER_KEYS)[number];

/** 날짜 필터 해석 시간대: Asia/Seoul 고정 UTC+9(일광절약 없음 — 과거 표준시 변경 이력은 쓰지 않는다). */
export const SEARCH_DATE_OFFSET_MINUTES = 540;
const OFFSET_MS = SEARCH_DATE_OFFSET_MINUTES * 60_000;
const DAY_MS = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const isLeapYear = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y: number, m: number): number => (m === 2 ? (isLeapYear(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);

/** `YYYY-MM-DD` 실제 달력 날짜(0001–9999년). 2026-02-30·0000년은 아니다. */
export function isSearchDate(value: string): boolean {
  const m = DATE_PATTERN.exec(value);
  if (m === null) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return y >= 1 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

/** 검증된 `YYYY-MM-DD`의 Asia/Seoul 00:00(+09:00) 에포크 밀리초. setUTCFullYear는 0–99년을 1900년대로 바꾸지 않는다. */
export function searchKstDayStartMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const at = new Date(0);
  at.setUTCFullYear(y ?? 0, (m ?? 1) - 1, d ?? 1);
  return at.getTime() - OFFSET_MS;
}

/** 에포크 밀리초 시각의 Asia/Seoul 달력 날짜(기기 시간대와 무관). */
const kstDate = (ms: number): string => new Date(ms + OFFSET_MS).toISOString().slice(0, 10);

/** 날짜 프리셋(UI_STATES §2-23-17, ★D25): 오늘·최근 7일·최근 30일 — 모두 오늘 포함. */
export const SEARCH_DATE_PRESETS = Object.freeze(['today', 'last7', 'last30'] as const);
export type SearchDatePreset = (typeof SEARCH_DATE_PRESETS)[number];
const PRESET_DAYS: Readonly<Record<SearchDatePreset, number>> = Object.freeze({ today: 1, last7: 7, last30: 30 });

/** 프리셋 → `after`/`before`(KST 달력, 오늘 포함 N일). 서버와 같은 시간대 규칙이라 웹이 그대로 보낸다. */
export function searchDateRange(preset: SearchDatePreset, nowMs: number): { readonly after: string; readonly before: string } {
  return { after: kstDate(nowMs - (PRESET_DAYS[preset] - 1) * DAY_MS), before: kstDate(nowMs) };
}

const filterDate = z.string().refine(isSearchDate);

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
    conversation_id: z.uuid().optional(),
    author_id: z.uuid().optional(),
    after: filterDate.optional(),
    before: filterDate.optional(),
  })
  .strict()
  // 같은 형식(YYYY-MM-DD)이라 문자열 비교 = 날짜 비교. 같은 날은 허용(그 하루).
  .refine((v) => v.after === undefined || v.before === undefined || v.after <= v.before, { path: ['after'] });

/**
 * 파싱 실패의 오류 코드: 모든 문제가 필터 키에만 있으면 `invalid_filter`, 아니면 `invalid_query`.
 * 반복 파라미터는 배열로 와서 그 키의 형식 오류가 되고, 알 수 없는 키(경로 없음)·q 오류가 섞이면 `invalid_query`.
 */
export function searchQueryErrorCode(error: z.ZodError): typeof SEARCH_ERROR_INVALID_QUERY | typeof SEARCH_ERROR_INVALID_FILTER {
  const keys: readonly PropertyKey[] = SEARCH_FILTER_KEYS;
  const onlyFilters = error.issues.length > 0 && error.issues.every((issue) => keys.includes(issue.path[0] ?? ''));
  return onlyFilters ? SEARCH_ERROR_INVALID_FILTER : SEARCH_ERROR_INVALID_QUERY;
}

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
