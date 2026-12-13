import { createHash } from 'node:crypto';
import { searchKstDayStartMs, type SearchQuery, type SearchSort } from '../../shared.js';

const DAY_MS = 86_400_000;

/**
 * 검증된 2단계 필터(TRD R3.41). 날짜는 Asia/Seoul 달력 반열린 구간의 에포크 초:
 * `after=A` → created_at ≥ A 00:00+09:00, `before=B` → created_at < (B+1일) 00:00+09:00. 접근 조건 위에 AND로만 더한다.
 */
export interface SearchFilters {
  readonly conversationId?: string;
  readonly authorId?: string;
  readonly createdFromSeconds?: number;
  readonly createdBeforeSeconds?: number;
}

type FilterFields = Pick<SearchQuery, 'conversation_id' | 'author_id' | 'after' | 'before'>;

/** 파싱된 쿼리 → 저장소 필터(날짜 경계 계산은 서버에서 여기 한 곳). uuid는 소문자로 맞춘다. */
export function toSearchFilters(query: FilterFields): SearchFilters {
  return {
    ...(query.conversation_id === undefined ? {} : { conversationId: query.conversation_id.toLowerCase() }),
    ...(query.author_id === undefined ? {} : { authorId: query.author_id.toLowerCase() }),
    ...(query.after === undefined ? {} : { createdFromSeconds: searchKstDayStartMs(query.after) / 1000 }),
    ...(query.before === undefined ? {} : { createdBeforeSeconds: (searchKstDayStartMs(query.before) + DAY_MS) / 1000 }),
  };
}

export const hasSearchFilters = (filters: SearchFilters): boolean => Object.keys(filters).length > 0;

/**
 * 커서 묶음 지문(R3.41): 정규화된 검색어 구문·정렬·필터 값의 SHA-256 앞 22자(base64url). 서명이 아니다 — 커서는 위치만 정하고
 * 접근 조건은 매 요청 다시 적용되므로, 지문은 「다른 질의에 커서를 섞지 않음」만 보장하면 된다.
 */
export function searchFingerprint(phrase: string, sort: SearchSort, filters: SearchFilters): string {
  const parts = [phrase, sort, filters.conversationId ?? null, filters.authorId ?? null, filters.createdFromSeconds ?? null, filters.createdBeforeSeconds ?? null];
  return createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('base64url').slice(0, 22);
}
