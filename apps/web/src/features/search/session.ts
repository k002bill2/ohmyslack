/**
 * 검색 세션(UI_STATES §2-23-3 ★D1·D9): 검색어·정렬·결과 페이지·스크롤·연 행을 메모리에만 둔다. 셸(AppShell)이 하나를 소유하고
 * 결과 화면이 다시 마운트돼도(대화 → 뒤로) 같은 값을 그린다 — 재요청 0. 새로고침·로그아웃이면 사라진다(idle).
 * 늦은 응답은 `createLatestRequests`(REVIEW 3.13)로 버린다: 첫 페이지 키 `first`, 다음 페이지 키 `more`.
 */
import { createLatestRequests } from '../../data/latest-request.js';
import type { SearchFailure, SearchFn, SearchHitEntry, SearchSort } from '../../data';
import { SEARCH_COPY } from './copy.js';

export type SearchView = 'idle' | 'loading' | 'results' | 'empty' | 'invalid' | 'rate_limited' | 'failed' | 'contract';

/** 결과 화면이 맞출 포커스·스크롤 요청. `tick`이 바뀔 때만 적용한다. */
export type SearchFocus = { readonly kind: 'h1' } | { readonly kind: 'row'; readonly index: number } | { readonly kind: 'more' } | { readonly kind: 'none' };

export interface SearchState {
  /** 입력 칸 값(사이드바·팝오버·compact 공용). */
  readonly draft: string;
  /** 실행한 검색어. null = 세션 없음(idle). */
  readonly q: string | null;
  readonly sort: SearchSort;
  readonly phase: 'loading' | 'done' | 'error';
  /** 정렬 전환 중(기존 목록을 aria-busy로 남김). */
  readonly resorting: boolean;
  readonly hits: readonly SearchHitEntry[];
  readonly total: number;
  readonly capped: boolean;
  readonly nextCursor: string | null;
  readonly error: SearchFailure | null;
  readonly more: 'idle' | 'loading';
  readonly moreError: SearchFailure | null;
  /** 429 `Retry-After`가 끝나는 시각(ms). 그 전에는 검색 요청 0. */
  readonly blockedUntil: number;
  readonly openedId: string | null;
  readonly scrollTop: number;
  readonly focus: SearchFocus;
  readonly focusTick: number;
}

/** 상태 표(§2-23-4) 이름 — 화면의 `data-state`는 이 하나의 파생 값만 쓴다. */
export function viewOf(s: SearchState): SearchView {
  if (s.q === null) return 'idle';
  if (s.phase === 'error' && s.error !== null) return s.error.kind;
  if (s.phase === 'loading' && !s.resorting) return 'loading';
  return s.hits.length === 0 && s.phase === 'done' ? 'empty' : 'results';
}

const INITIAL: SearchState = {
  draft: '',
  q: null,
  sort: 'relevance',
  phase: 'done',
  resorting: false,
  hits: [],
  total: 0,
  capped: false,
  nextCursor: null,
  error: null,
  more: 'idle',
  moreError: null,
  blockedUntil: 0,
  openedId: null,
  scrollTop: 0,
  focus: { kind: 'none' },
  focusTick: 0,
};
export const initialSearchState: SearchState = Object.freeze(INITIAL);

export interface SearchSession {
  readonly get: () => SearchState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly setDraft: (value: string) => void;
  /** 검색 실행(첫 페이지). 429 대기 중이면 요청 0. */
  readonly run: (q: string) => void;
  readonly setSort: (sort: SearchSort) => void;
  readonly more: () => void;
  readonly retry: () => void;
  /** 결과 행을 열 때: 연 행·스크롤 위치 기억(뒤로 복귀용). */
  readonly markOpened: (messageId: string, scrollTop: number) => void;
  readonly isBlocked: () => boolean;
  /** 로그아웃·계정 전환: 세션 폐기. */
  readonly clear: () => void;
}

const dedupe = (base: readonly SearchHitEntry[], next: readonly SearchHitEntry[]): readonly SearchHitEntry[] => {
  const known = new Set(base.map((h) => h.messageId));
  return next.filter((h) => !known.has(h.messageId) && (known.add(h.messageId), true));
};

export interface SearchSessionDeps {
  readonly search: SearchFn;
  readonly announce: (text: string) => void;
  readonly now?: () => number;
}

export function createSearchSession({ search, announce, now = Date.now }: SearchSessionDeps): SearchSession {
  let state: SearchState = initialSearchState;
  const listeners = new Set<() => void>();
  const latest = createLatestRequests<'first' | 'more'>();
  const set = (patch: Partial<SearchState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const focusOn = (focus: SearchFocus): Partial<SearchState> => ({ focus, focusTick: state.focusTick + 1 });
  const blocked = () => now() < state.blockedUntil;
  const blockFor = (f: SearchFailure): number =>
    f.kind === 'rate_limited' && f.retryAfter !== null ? now() + f.retryAfter * 1000 : state.blockedUntil;

  const firstPage = (q: string, sort: SearchSort, resorting: boolean, focus: SearchFocus) => {
    if (blocked()) return;
    latest.abort('more');
    const req = latest.start('first');
    set({
      q,
      sort,
      phase: 'loading',
      resorting,
      error: null,
      more: 'idle',
      moreError: null,
      ...(resorting ? {} : { hits: [], total: 0, capped: false, nextCursor: null, openedId: null, scrollTop: 0 }),
      ...focusOn(focus),
    });
    void search(q, sort, null).then((result) => {
      req.settle(() => {
        if (!result.ok) {
          set({ phase: 'error', resorting: false, error: result, hits: [], nextCursor: null, blockedUntil: blockFor(result) });
          return;
        }
        const page = result.value;
        set({
          phase: 'done',
          resorting: false,
          hits: dedupe([], page.hits),
          total: page.total,
          capped: page.totalCapped,
          nextCursor: page.nextCursor,
          openedId: null,
          scrollTop: 0,
          ...focusOn({ kind: 'none' }),
        });
        announce(page.hits.length === 0 ? SEARCH_COPY.announceNone : page.totalCapped ? SEARCH_COPY.announceCapped() : SEARCH_COPY.announce(page.total));
      });
    });
  };

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setDraft: (draft) => set({ draft }),
    run(q) {
      const sort = state.q === null ? 'relevance' : state.sort;
      if (!blocked()) {
        firstPage(q, sort, false, { kind: 'h1' });
        return;
      }
      // 429 대기 중 새 검색어: 요청 0, 새 q 기준 rate_limited(남은 초)로 전이(리뷰 P3-1).
      const retryAfter = Math.ceil((state.blockedUntil - now()) / 1000);
      set({
        q,
        sort,
        phase: 'error',
        resorting: false,
        error: { kind: 'rate_limited', retryAfter },
        hits: [],
        total: 0,
        capped: false,
        nextCursor: null,
        more: 'idle',
        moreError: null,
        openedId: null,
        scrollTop: 0,
        ...focusOn({ kind: 'h1' }),
      });
    },
    setSort(sort) {
      if (state.q === null || sort === state.sort || (state.phase === 'loading' && !state.resorting)) return;
      firstPage(state.q, sort, true, { kind: 'none' });
    },
    more() {
      const cursor = state.nextCursor;
      const q = state.q;
      if (q === null || cursor === null || state.more === 'loading' || state.phase !== 'done' || blocked()) return;
      const req = latest.start('more');
      set({ more: 'loading', moreError: null });
      void search(q, state.sort, cursor).then((result) => {
        req.settle(() => {
          if (!result.ok) {
            set({ more: 'idle', moreError: result, blockedUntil: blockFor(result) });
            return;
          }
          const added = dedupe(state.hits, result.value.hits);
          set({
            more: 'idle',
            hits: [...state.hits, ...added],
            nextCursor: result.value.nextCursor,
            ...focusOn(added.length > 0 ? { kind: 'row', index: state.hits.length } : result.value.nextCursor !== null ? { kind: 'more' } : { kind: 'row', index: state.hits.length - 1 }),
          });
        });
      });
    },
    retry() {
      if (state.q !== null) firstPage(state.q, state.sort, false, { kind: 'h1' });
    },
    markOpened: (openedId, scrollTop) => set({ openedId, scrollTop }),
    isBlocked: blocked,
    clear() {
      latest.abortAll();
      set({ ...initialSearchState, focusTick: state.focusTick });
    },
  };
}
