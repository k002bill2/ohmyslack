import { SEARCH_RATE_PER_MIN, SEARCH_TOTAL_CAP, type SearchHit, type SearchResponse } from '../../shared.js';
import { encodeSearchCursor, type SearchCursorKey } from './cursor.js';
import { findMatches } from './matches.js';
import type { SearchRow, SearchStore } from './store.js';

/** 라우트가 검증·정규화한 검색 입력. */
export interface SearchInput {
  readonly terms: readonly string[];
  /** 검색어를 공백 하나로 이은 구문(관련도 +2 판정). */
  readonly phrase: string;
  readonly sort: SearchCursorKey['sort'];
  readonly after?: SearchCursorKey;
  readonly limit: number;
}

export type SearchOutcome = { readonly kind: 'ok'; readonly response: SearchResponse } | { readonly kind: 'rate_limited'; readonly retryAfterSeconds: number };

export interface SearchService {
  search(userId: string, input: SearchInput): Promise<SearchOutcome>;
}

export interface SearchServiceDeps {
  readonly store: SearchStore;
  readonly clock: () => number;
}

const WINDOW_MS = 60_000;

const toHit = (row: SearchRow, terms: readonly string[]): SearchHit => ({
  message_id: row.id,
  conversation_id: row.conversationId,
  seq: row.seq,
  thread_root_id: row.threadRootId,
  author_id: row.authorId,
  created_at: row.createdAt.toISOString(),
  body: row.body,
  matches: findMatches(row.body, terms),
});

const cursorOf = (row: SearchRow, sort: SearchCursorKey['sort']): string =>
  encodeSearchCursor(sort === 'relevance' ? { sort, score: row.score, micros: row.createdMicros, id: row.id } : { sort, micros: row.createdMicros, id: row.id });

/** 메시지 검색(FR-OPS-06 1단계). 상태 변경·이벤트 없음. 검색어·본문은 로그·계측에 넘기지 않는다(B6). */
export function createSearchService(deps: SearchServiceDeps): SearchService {
  const { store, clock } = deps;
  const windows = new Map<string, number[]>();
  /** 계정별 60초 창 상한(메모리, 버킷 search). 검사·기록은 같은 동기 구간. 초과면 가장 오래된 기록이 창을 벗어날 때까지의 초. */
  const take = (userId: string): number | undefined => {
    const at = clock();
    const recent = (windows.get(userId) ?? []).filter((t) => at - t < WINDOW_MS);
    if (recent.length >= SEARCH_RATE_PER_MIN) {
      windows.set(userId, recent);
      return Math.max(1, Math.ceil(((recent[0] ?? at) + WINDOW_MS - at) / 1000));
    }
    windows.set(userId, [...recent, at]);
    return undefined;
  };

  return {
    async search(userId, input) {
      const retryAfterSeconds = take(userId);
      if (retryAfterSeconds !== undefined) return { kind: 'rate_limited', retryAfterSeconds };
      const request = { userId, terms: input.terms, phrase: input.phrase, sort: input.sort, limit: input.limit + 1, ...(input.after === undefined ? {} : { after: input.after }) };
      const [rows, counted] = await Promise.all([store.page(request), store.count(userId, input.terms, SEARCH_TOTAL_CAP)]);
      const items = rows.slice(0, input.limit);
      const last = rows.length > input.limit ? items.at(-1) : undefined;
      return {
        kind: 'ok',
        response: {
          results: items.map((row) => toHit(row, input.terms)),
          next_cursor: last === undefined ? null : cursorOf(last, input.sort),
          total: Math.min(counted, SEARCH_TOTAL_CAP),
          total_capped: counted > SEARCH_TOTAL_CAP,
        },
      };
    },
  };
}
