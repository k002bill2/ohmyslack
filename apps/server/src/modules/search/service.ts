import { SEARCH_RATE_PER_MIN, SEARCH_TOTAL_CAP, type SearchHit, type SearchResponse } from '../../shared.js';
import { encodeSearchCursor, type SearchCursorKey } from './cursor.js';
import type { SearchFilters } from './filters.js';
import { findMatches } from './matches.js';
import { SEARCH_STATEMENT_TIMEOUT_MS } from './repo.js';
import type { SearchRow, SearchStore } from './store.js';

/** 라우트가 검증·정규화한 검색 입력. */
export interface SearchInput {
  readonly terms: readonly string[];
  /** 검색어를 공백 하나로 이은 구문(관련도 +2 판정). */
  readonly phrase: string;
  readonly sort: SearchCursorKey['sort'];
  readonly after?: SearchCursorKey;
  readonly limit: number;
  /** 2단계 필터(R3.41). 비어 있으면 1단계와 같은 결과. */
  readonly filters: SearchFilters;
  /** 다음 커서에 넣는 질의 지문(filters.ts searchFingerprint). */
  readonly fingerprint: string;
}

export type SearchOutcome = { readonly kind: 'ok'; readonly response: SearchResponse } | { readonly kind: 'rate_limited'; readonly retryAfterSeconds: number };

/** 요청 연결이 응답 전에 끊기면 listener를 부른다(라우트가 연결 이벤트로 구현). 대기 중인 요청은 실행하지 않고 자리를 반납한다. */
export type OnAbandon = (listener: () => void) => void;

export interface SearchService {
  search(userId: string, input: SearchInput, onAbandon?: OnAbandon): Promise<SearchOutcome>;
}

export interface SearchServiceDeps {
  readonly store: SearchStore;
  readonly clock: () => number;
  /** 대기 상한 ms(기본 SEARCH_QUEUE_WAIT_MS). 테스트 주입용. */
  readonly queueWaitMs?: number;
}

const WINDOW_MS = 60_000;
/** 대기 상한: 실행 상한(SQL 문 기준) + 풀 연결 획득·BEGIN·SET LOCAL 여유. 앞 검색이 실행 상한으로 503 끝나는 순간 대기자가 429가 되지 않게(r2 P3-1). */
export const SEARCH_QUEUE_WAIT_MS = SEARCH_STATEMENT_TIMEOUT_MS + 500;
/** 계정당 「실행 1 + 대기 1」 상한(보안 SS-01②, TRD R3.40) 거절(밀려남·대기 초과)의 Retry-After 초. */
const SEARCH_BUSY_RETRY_AFTER_SECONDS = 1;
const BUSY: SearchOutcome = { kind: 'rate_limited', retryAfterSeconds: SEARCH_BUSY_RETRY_AFTER_SECONDS };

/** 대기 중인 요청: 자리를 넘겨받으면 true, 밀려남·대기 초과·연결 끊김이면 false. */
interface Waiter {
  readonly settle: (granted: boolean) => void;
}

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

const cursorOf = (row: SearchRow, sort: SearchCursorKey['sort'], fingerprint: string): string =>
  encodeSearchCursor(
    sort === 'relevance' ? { sort, score: row.score, micros: row.createdMicros, id: row.id } : { sort, micros: row.createdMicros, id: row.id },
    fingerprint,
  );

/** 메시지 검색(FR-OPS-06 1단계). 상태 변경·이벤트 없음. 검색어·본문은 로그·계측에 넘기지 않는다(B6). */
export function createSearchService(deps: SearchServiceDeps): SearchService {
  const { store, clock } = deps;
  const queueWaitMs = deps.queueWaitMs ?? SEARCH_QUEUE_WAIT_MS;
  const windows = new Map<string, number[]>();
  /** 진행 중 검색이 있는 계정(메모리, 단일 프로세스). page·count 두 쿼리가 모두 끝난 뒤 release가 대기자에게 넘기거나 지운다. */
  const running = new Set<string>();
  /** 계정당 대기 1건(최신 우선 — 새 요청이 오면 기존 대기자는 429로 밀려난다). */
  const waiting = new Map<string, Waiter>();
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

  /** 실행 자리 반납: 대기자가 있으면 자리를 그대로 넘기고(running 유지), 없으면 비운다. */
  const release = (userId: string): void => {
    const next = waiting.get(userId);
    if (next === undefined) {
      running.delete(userId);
      return;
    }
    waiting.delete(userId);
    next.settle(true);
  };

  /** 진행 중 검색이 끝나기를 기다린다. 기존 대기자는 밀어낸다(웹 createLatestRequests와 같은 최신 우선). 이미 끊긴 요청은 대기·밀어내기 없이 false. */
  const wait = (userId: string, onAbandon: OnAbandon | undefined): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      let abandoned = false;
      let onGone = (): void => {
        abandoned = true;
      };
      onAbandon?.(() => onGone());
      if (abandoned) {
        resolve(false);
        return;
      }
      waiting.get(userId)?.settle(false);
      let done = false;
      const waiter: Waiter = {
        settle: (granted) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (waiting.get(userId) === waiter) waiting.delete(userId);
          resolve(granted);
        },
      };
      const timer = setTimeout(() => waiter.settle(false), queueWaitMs);
      waiting.set(userId, waiter);
      onGone = () => waiter.settle(false);
    });

  return {
    async search(userId, input, onAbandon) {
      // 동시 판정을 버킷보다 먼저: 밀려나거나 대기 초과로 거절된 요청은 조회를 하지 않으므로 분당 버킷을 소비하지 않는다.
      if (running.has(userId) && !(await wait(userId, onAbandon))) return BUSY;
      const granted = running.has(userId);
      const retryAfterSeconds = take(userId);
      if (retryAfterSeconds !== undefined) {
        if (granted) release(userId);
        return { kind: 'rate_limited', retryAfterSeconds };
      }
      running.add(userId);
      try {
        return await run(userId, input);
      } finally {
        release(userId);
      }
    },
  };

  async function run(userId: string, input: SearchInput): Promise<SearchOutcome> {
    const request = {
      userId,
      terms: input.terms,
      phrase: input.phrase,
      sort: input.sort,
      limit: input.limit + 1,
      filters: input.filters,
      ...(input.after === undefined ? {} : { after: input.after }),
    };
    const queries = [store.page(request), store.count(userId, input.terms, SEARCH_TOTAL_CAP, input.filters)] as const;
    try {
      const [rows, counted] = await Promise.all(queries);
      const items = rows.slice(0, input.limit);
      const last = rows.length > input.limit ? items.at(-1) : undefined;
      return {
        kind: 'ok',
        response: {
          results: items.map((row) => toHit(row, input.terms)),
          next_cursor: last === undefined ? null : cursorOf(last, input.sort, input.fingerprint),
          total: Math.min(counted, SEARCH_TOTAL_CAP),
          total_capped: counted > SEARCH_TOTAL_CAP,
        },
      };
    } finally {
      // 한 쿼리가 먼저 실패해도 다른 쿼리가 풀 연결을 쓰는 동안은 자리를 놓지 않는다.
      await Promise.allSettled(queries);
    }
  }
}
