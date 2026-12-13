/**
 * 메시지 검색 1단계(FR-OPS-06, TRD R3.39, UI_STATES §2-23). `GET /api/search` 한 페이지를 화면 항목으로 바꾼다.
 * 검색어·결과는 메모리에만 둔다(B7) — 이 모듈은 아무것도 저장하지 않는다.
 */
import {
  SEARCH_ERROR_INVALID_FILTER,
  SEARCH_FILTER_KEYS,
  searchQueryErrorCode,
  searchQuerySchema,
  searchResponseSchema,
  type SearchSort,
} from '../../../../packages/shared/src/search.js';
import { HttpStatusError, NetworkError, TimeoutError, type RequestOptions } from './api.js';

export type { SearchSort };

export interface SearchMatchView {
  readonly start: number;
  readonly length: number;
}

export interface SearchHitEntry {
  readonly messageId: string;
  readonly conversationId: string;
  readonly seq: number;
  readonly threadRootId: string | null;
  /** 작성자 — 이름·봇 표시는 렌더 때 `SearchAuthorFn`으로 해석한다(이름 목록이 응답보다 늦어도 갱신, 리뷰 P3-2). */
  readonly authorId: string;
  readonly createdAt: string;
  readonly body: string;
  readonly matches: readonly SearchMatchView[];
}

export interface SearchPage {
  readonly hits: readonly SearchHitEntry[];
  readonly nextCursor: string | null;
  readonly total: number;
  readonly totalCapped: boolean;
}

export type SearchFailureCause = 'offline' | 'timeout' | 'server' | 'network';

/** 상태 표(§2-23-4)의 오류 갈래. 401은 api 계층의 공통 처리(세션 종료)가 맡는다. */
export type SearchFailure =
  | { readonly kind: 'invalid' }
  /** 400 `invalid_filter`(R3.41) — 원인을 「필터」로 말한다(G-242). 오류 코드로만 고른다. */
  | { readonly kind: 'invalid_filter' }
  | { readonly kind: 'rate_limited'; readonly retryAfter: number | null }
  | { readonly kind: 'failed'; readonly cause: SearchFailureCause }
  | { readonly kind: 'contract' };

export type SearchResult = { readonly ok: true; readonly value: SearchPage } | ({ readonly ok: false } & SearchFailure);

/** 작성자 ID → 지금 아는 이름(G-50·G-51)·봇 여부. */
export interface SearchAuthor {
  readonly name: string;
  readonly bot: boolean;
}
export type SearchAuthorFn = (authorId: string) => SearchAuthor;

/** 2단계 필터 요청 값(값 있는 것만, §2-23-15). 날짜는 KST `YYYY-MM-DD`. */
export interface SearchFilterParams {
  readonly conversationId?: string;
  readonly authorId?: string;
  readonly after?: string;
  readonly before?: string;
}

export type SearchFn = (q: string, sort: SearchSort, cursor: string | null, filters?: SearchFilterParams) => Promise<SearchResult>;

/** 2xx 본문이 계약과 다르다(필드 누락·matches 범위 밖·겹침). 원시 응답은 담지 않는다. */
export class SearchContractError extends Error {
  constructor() {
    super('response_contract');
  }
}

/**
 * 응답 스키마 + matches 범위 검사(§2-23-3 「범위가 본문 길이를 넘거나 정렬·겹침 규칙을 어기는 항목은 계약 위반」).
 * shared 계약은 범위를 본문 길이와 대조하지 않으므로 웹 경계에서 더한다.
 */
const searchPageSchema = searchResponseSchema.superRefine((page, ctx) => {
  page.results.forEach((hit, index) => {
    let end = 0;
    for (const m of hit.matches) {
      if (m.start < end || m.start + m.length > hit.body.length) {
        ctx.addIssue({ code: 'custom', message: 'matches_out_of_range', path: ['results', index, 'matches'] });
        return;
      }
      end = m.start + m.length;
    }
  });
});

/** 요청 실패 → 상태 표 갈래. */
export function searchFailureOf(e: unknown, online: () => boolean = () => typeof navigator === 'undefined' || navigator.onLine !== false): SearchFailure {
  if (e instanceof SearchContractError) return { kind: 'contract' };
  if (e instanceof TimeoutError) return { kind: 'failed', cause: 'timeout' };
  if (e instanceof NetworkError) return { kind: 'failed', cause: online() ? 'network' : 'offline' };
  if (e instanceof HttpStatusError) {
    if (e.status === 400) return e.code === SEARCH_ERROR_INVALID_FILTER ? { kind: 'invalid_filter' } : { kind: 'invalid' };
    if (e.status === 429) return { kind: 'rate_limited', retryAfter: e.retryAfter ?? null };
    return { kind: 'failed', cause: e.status >= 500 ? 'server' : 'network' };
  }
  return { kind: 'failed', cause: 'network' };
}

export interface SearchDeps {
  readonly get: (path: string, options?: RequestOptions) => Promise<unknown>;
}

/**
 * 검색 함수. 요청 전에 `searchQuerySchema`로 검증하고(실패 = 요청 0, invalid), 검색 요청은 끊김 판정(C6)에 알리지 않는다
 * (`reportNetwork: false` — 검색 실패가 연결 배너를 바꾸지 않게). 2xx는 safeParse, 실패는 contract.
 */
export function createSearch(deps: SearchDeps): SearchFn {
  return async (q, sort, cursor, filters = {}) => {
    const query = searchQuerySchema.safeParse({
      q,
      sort,
      ...(cursor === null ? {} : { cursor }),
      ...(filters.conversationId === undefined ? {} : { conversation_id: filters.conversationId }),
      ...(filters.authorId === undefined ? {} : { author_id: filters.authorId }),
      ...(filters.after === undefined ? {} : { after: filters.after }),
      ...(filters.before === undefined ? {} : { before: filters.before }),
    });
    if (!query.success) return { ok: false, kind: searchQueryErrorCode(query.error) === SEARCH_ERROR_INVALID_FILTER ? 'invalid_filter' : 'invalid' };
    const params = new URLSearchParams({ q: query.data.q, sort: query.data.sort });
    if (query.data.cursor !== undefined) params.set('cursor', query.data.cursor);
    for (const key of SEARCH_FILTER_KEYS) {
      const value = query.data[key];
      if (value !== undefined) params.set(key, value);
    }
    try {
      const parsed = searchPageSchema.safeParse(await deps.get(`/api/search?${params.toString()}`, { reportNetwork: false }));
      if (!parsed.success) throw new SearchContractError();
      const page = parsed.data;
      return {
        ok: true,
        value: {
          hits: page.results.map((hit) => ({
            messageId: hit.message_id,
            conversationId: hit.conversation_id,
            seq: hit.seq,
            threadRootId: hit.thread_root_id,
            authorId: hit.author_id,
            createdAt: hit.created_at,
            body: hit.body,
            matches: hit.matches,
          })),
          nextCursor: page.next_cursor,
          total: page.total,
          totalCapped: page.total_capped,
        },
      };
    } catch (e) {
      return { ok: false, ...searchFailureOf(e) };
    }
  };
}
