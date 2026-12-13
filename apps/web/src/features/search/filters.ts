/**
 * 검색 2단계 필터 값(UI_STATES §2-23-17, ★D18 단일 선택). 세션에는 사용자가 고른 값(프리셋 이름 포함)을 두고,
 * 요청 파라미터는 첫 페이지 때만 `resolveSearchFilters`로 만든다 — 날짜 프리셋은 shared `searchDateRange`(서버와 같은 KST 규칙).
 */
import { searchDateRange, type SearchDatePreset } from '../../../../../packages/shared/src/search.js';
import type { SearchFilterParams } from '../../data';

export type SearchDateFilter = { readonly preset: SearchDatePreset } | { readonly after: string | null; readonly before: string | null };

export interface SearchFilters {
  readonly conversationId: string | null;
  readonly authorId: string | null;
  readonly date: SearchDateFilter | null;
}

export const EMPTY_SEARCH_FILTERS: SearchFilters = Object.freeze({ conversationId: null, authorId: null, date: null });

/** 최근 검색어 상한(§2-23-18 ★, 웹 상수). */
export const SEARCH_RECENT_MAX = 5;

export const hasSearchFilters = (f: SearchFilters): boolean => f.conversationId !== null || f.authorId !== null || f.date !== null;

const sameDate = (a: SearchDateFilter | null, b: SearchDateFilter | null): boolean => {
  if (a === null || b === null) return a === b;
  if ('preset' in a || 'preset' in b) return 'preset' in a && 'preset' in b && a.preset === b.preset;
  return a.after === b.after && a.before === b.before;
};

export const sameSearchFilters = (a: SearchFilters, b: SearchFilters): boolean =>
  a.conversationId === b.conversationId && a.authorId === b.authorId && sameDate(a.date, b.date);

/** 고른 필터 → 요청 파라미터(값 있는 키만). 프리셋은 `nowMs` 기준 KST 오늘로 계산한다. */
export function resolveSearchFilters(f: SearchFilters, nowMs: number): SearchFilterParams {
  const range = f.date === null ? null : 'preset' in f.date ? searchDateRange(f.date.preset, nowMs) : f.date;
  return {
    ...(f.conversationId === null ? {} : { conversationId: f.conversationId }),
    ...(f.authorId === null ? {} : { authorId: f.authorId }),
    ...(range?.after == null ? {} : { after: range.after }),
    ...(range?.before == null ? {} : { before: range.before }),
  };
}

export const hasSearchFilterParams = (p: SearchFilterParams): boolean => Object.keys(p).length > 0;
