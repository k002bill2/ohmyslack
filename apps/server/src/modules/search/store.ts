import type { SearchCursorKey } from './cursor.js';
import type { SearchFilters } from './filters.js';

/** 검색 조회 입력(서비스가 정규화·검증한 값). */
export interface SearchPageRequest {
  readonly userId: string;
  readonly terms: readonly string[];
  readonly phrase: string;
  readonly after?: SearchCursorKey;
  readonly sort: SearchCursorKey['sort'];
  /** 가져올 행 수(서비스가 limit+1로 다음 페이지 유무를 본다). */
  readonly limit: number;
  /** 2단계 필터(R3.41). 없으면 1단계와 같은 쿼리. */
  readonly filters?: SearchFilters;
}

export interface SearchRow {
  readonly id: string;
  readonly conversationId: string;
  readonly seq: number;
  readonly threadRootId: string | null;
  readonly authorId: string;
  readonly createdAt: Date;
  readonly createdMicros: string;
  readonly body: string;
  readonly score: number;
}

/** 검색 쿼리가 `SEARCH_STATEMENT_TIMEOUT_MS`를 넘김(SQLSTATE 57014). 라우트가 503 `search_timeout`으로 바꾼다. */
export class SearchTimeoutError extends Error {
  override readonly name = 'SearchTimeoutError';
  constructor() {
    super('search_timeout');
  }
}

export interface SearchStore {
  page(request: SearchPageRequest): Promise<readonly SearchRow[]>;
  /** 같은 필터(검색어·2단계 필터)의 결과 수, 최대 cap+1까지만 센다. */
  count(userId: string, terms: readonly string[], cap: number, filters?: SearchFilters): Promise<number>;
}
