import type { SearchCursorKey } from './cursor.js';

/** 검색 조회 입력(서비스가 정규화·검증한 값). */
export interface SearchPageRequest {
  readonly userId: string;
  readonly terms: readonly string[];
  readonly phrase: string;
  readonly after?: SearchCursorKey;
  readonly sort: SearchCursorKey['sort'];
  /** 가져올 행 수(서비스가 limit+1로 다음 페이지 유무를 본다). */
  readonly limit: number;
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

export interface SearchStore {
  page(request: SearchPageRequest): Promise<readonly SearchRow[]>;
  /** 같은 필터의 결과 수, 최대 cap+1까지만 센다. */
  count(userId: string, terms: readonly string[], cap: number): Promise<number>;
}
