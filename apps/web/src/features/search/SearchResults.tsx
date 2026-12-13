import { useEffect, useId, useLayoutEffect, useReducer, useRef, useSyncExternalStore } from 'react';
import type { ActionResult, Member, SearchAuthorFn, SearchFailure, Space } from '../../data';
import { ERROR_COPY } from '../../ui/copy.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { SEARCH_COPY } from './copy.js';
import { EMPTY_SEARCH_FILTERS } from './filters.js';
import { SearchBox, type SearchBoxProps } from './SearchBox.js';
import { activeChipLabels, SearchFilters } from './SearchFilters.js';
import { SearchHitItem } from './SearchHitItem.js';
import { viewOf, type SearchSession, type SearchState } from './session.js';
import './search.css';

/** 페이지 머리 입력(§2-23-1) — 세션·「뒤로」 슬롯은 결과 화면이 채운다. */
export type SearchPageInputProps = Omit<SearchBoxProps, 'session' | 'lead'>;

export interface SearchResultsProps {
  readonly session: SearchSession;
  /** 결과 카드의 대화 이름 해석용 공간 목록. */
  readonly spaces: readonly Space[];
  /** 페이지 머리 검색 입력·드롭다운(§2-23-1·2, page-spec — 결과 화면이 소유). */
  readonly input: SearchPageInputProps;
  /** 작성자 ID → 지금 아는 이름·봇(렌더 때 해석, 리뷰 P3-2). 없으면 이름 없음. */
  readonly authorOf?: SearchAuthorFn;
  /** 행 열기(같은 탭 이동) — 셸이 기존 메시지 이동 경로로 보낸다. */
  readonly onOpen: (href: string, messageId: string) => void;
  /** 「검색 칸으로 이동」(SF9) — 페이지 머리 입력 포커스 + 전체 선택. */
  readonly onFocusInput: () => void;
  /** compact 머리 「뒤로」(입력 왼쪽 같은 줄). */
  readonly onBack?: () => void;
  /** 작성자 필터 「나 ({이름})」(§2-23-17). */
  readonly me?: { readonly id: string; readonly displayName: string };
  /** 작성자 필터 목록 출처 `GET /api/members`(새 API 0, §2-23-15). */
  readonly listMembers?: () => Promise<ActionResult<readonly Member[]>>;
}

/** `{원인}` 문장(G-235 failed). 오프라인 전용 ERROR_COPY 문장이 없어 네트워크 문장을 쓴다. */
const causeOf = (f: SearchFailure): string =>
  f.kind === 'failed' ? (f.cause === 'timeout' ? ERROR_COPY.timeout : f.cause === 'server' ? ERROR_COPY.server : ERROR_COPY.network) : ERROR_COPY.network;

const moreCause = (f: SearchFailure): string =>
  f.kind === 'invalid' || f.kind === 'invalid_filter'
    ? SEARCH_COPY.cursorExpired
    : f.kind === 'rate_limited'
      ? f.retryAfter === null
        ? SEARCH_COPY.rateLimitedNoWait
        : SEARCH_COPY.rateLimited(f.retryAfter)
      : f.kind === 'contract'
        ? SEARCH_COPY.contract
        : causeOf(f);

function errorText(s: SearchState): string {
  const f = s.error;
  if (f === null) return '';
  if (f.kind === 'invalid') return SEARCH_COPY.invalid;
  if (f.kind === 'invalid_filter') return SEARCH_COPY.invalidFilter;
  if (f.kind === 'rate_limited') return f.retryAfter === null ? SEARCH_COPY.rateLimitedNoWait : SEARCH_COPY.rateLimited(f.retryAfter);
  if (f.kind === 'contract') return SEARCH_COPY.contract;
  return SEARCH_COPY.failed(causeOf(f));
}

/** 429 대기가 끝나면 다시 그린다(「다시 시도」 활성 전환 — 카운트다운 표시·낭독 없음). */
function useUnblockRender(until: number): void {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const wait = until - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(rerender, wait);
    return () => clearTimeout(timer);
  }, [until]);
}

/** CMP-44 결과 화면(§2-23-3·4). 상태는 `viewOf()` 하나만 — `.search-results[data-state]`. */
const NO_AUTHOR: SearchAuthorFn = () => ({ name: '', bot: false });

export function SearchResults({ session, spaces, input, authorOf = NO_AUTHOR, onOpen, onFocusInput, onBack, me, listMembers }: SearchResultsProps) {
  const state = useSyncExternalStore(session.subscribe, session.get, session.get);
  const view = viewOf(state);
  const titleId = useId();
  const root = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const appliedTick = useRef<number | null>(null);
  useUnblockRender(state.blockedUntil);

  // 진입: 뒤로 복귀면 메모리 스크롤·방금 연 행(SF5), idle(새로고침·직접 진입)이면 페이지 입력(AC-26), 아니면 h1(SF3). 이후엔 세션의 포커스 요청(tick)만 따른다.
  useLayoutEffect(() => {
    const el = root.current;
    if (el === null) return;
    if (appliedTick.current === null) {
      appliedTick.current = state.focusTick;
      if (body.current !== null) body.current.scrollTop = state.scrollTop;
      const opened = state.openedId === null ? null : el.querySelector<HTMLElement>(`[data-search-id="${CSS.escape(state.openedId)}"] .search-link`);
      if (opened !== null) opened.focus();
      else if (state.q === null) el.querySelector<HTMLElement>('input.search-input')?.focus();
      else el.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
      return;
    }
    if (appliedTick.current === state.focusTick) return;
    appliedTick.current = state.focusTick;
    const want = state.focus;
    if (want.kind === 'h1') el.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    else if (want.kind === 'row') el.querySelectorAll<HTMLElement>('.search-link')[want.index]?.focus();
    else if (want.kind === 'more') el.querySelector<HTMLElement>('.search-more-button')?.focus();
    else if (body.current !== null && state.phase === 'done') body.current.scrollTop = 0;
  });

  const open = (href: string, messageId: string) => {
    session.markOpened(messageId, body.current?.scrollTop ?? 0);
    onOpen(href, messageId);
  };
  const focusInputButton = (
    <button type="button" className="btn btn-secondary search-focus-input" onClick={onFocusInput}>
      {SEARCH_COPY.focusInput}
    </button>
  );
  const blocked = session.isBlocked();
  /** 429 대기 중 필터 변경 불가(「더 보기」 429 포함, 리뷰 P2-1) — 남은 초는 시도 시점에 잰다. */
  const blockedNotice = blocked ? () => SEARCH_COPY.rateLimited(Math.max(1, Math.ceil((state.blockedUntil - Date.now()) / 1000))) : null;
  const loading = view === 'loading';
  const showSummary = view === 'loading' || view === 'results' || view === 'empty' || view === 'filtered_empty';
  const zero = view === 'empty' || view === 'filtered_empty';
  const filterSpaces = input.spaces.filter((s) => s.left !== true);
  const hitAuthors = [...new Set(state.hits.map((h) => h.authorId))];
  /** filtered_empty·invalid_filter 「필터 지우기」(SF17): 해제 + 같은 q·sort 재검색, 포커스 h1. */
  const clearFilters = () => session.setFilters(EMPTY_SEARCH_FILTERS, { kind: 'h1' });
  const clearFiltersButton = (
    <button type="button" className="btn btn-primary search-clear-filters" onClick={clearFilters}>
      {SEARCH_COPY.clearFilters}
    </button>
  );
  const filterContext = { spaces: filterSpaces, titleOf: input.titleOf, authorOf, ...(me === undefined ? {} : { me }) };
  const spaceOf = (id: string) => spaces.find((s) => s.id === id && s.left !== true);

  const back = onBack === undefined ? null : (
    <button type="button" className="icon-button conversation-back search-back" aria-label="뒤로" title="뒤로" onClick={onBack}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
        <path d="m10 3.5-4.5 4.5 4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );

  // 페이지 머리(입력 → h1 → 요약 줄)는 스크롤하지 않고, 본문만 스크롤한다(§2-23-3, AC-36). 머리·본문은 같은 48rem 열.
  return (
    <section ref={root} className="search-screen" aria-labelledby={titleId}>
      <div className="search-page-head">
        <div className="search-page-col">
          <SearchBox session={session} {...input} lead={back} />
          <h1 id={titleId} className="search-title" tabIndex={-1} {...(state.q === null ? {} : { title: state.q })}>
            {state.q === null ? SEARCH_COPY.titleIdle : SEARCH_COPY.title(state.q)}
          </h1>
          <div className="search-summary">
            <SearchFilters
              key={me?.id ?? ''}
              value={state.filters}
              onChange={(next) => session.setFilters(next)}
              blockedNotice={blockedNotice}
              spaces={filterSpaces}
              titleOf={input.titleOf}
              hitAuthors={hitAuthors}
              authorOf={authorOf}
              {...(me === undefined ? {} : { me })}
              {...(listMembers === undefined ? {} : { listMembers })}
            />
            {showSummary && (
              <span className="search-count">
                {loading ? '' : zero ? SEARCH_COPY.count(0) : state.capped ? SEARCH_COPY.countCapped() : SEARCH_COPY.count(state.total)}
              </span>
            )}
            {showSummary && !zero && (
                <div role="group" aria-label={SEARCH_COPY.sortLabel} className="search-sort">
                  {(['relevance', 'newest'] as const).map((sort) => (
                    <button
                      key={sort}
                      type="button"
                      className="search-sort-button"
                      aria-pressed={state.sort === sort}
                      {...(loading ? { 'aria-disabled': true } : {})}
                      onClick={() => {
                        if (!loading) session.setSort(sort);
                      }}
                    >
                      {sort === 'relevance' ? SEARCH_COPY.sortRelevance : SEARCH_COPY.sortNewest}
                    </button>
                  ))}
                </div>
              )}
          </div>
        </div>
      </div>
      <div ref={body} className="search-page-body search-results" data-state={view}>
        <div className="search-page-col">
          {view === 'idle' && (
            <div className="saved-empty empty-state search-empty">
              <h2 tabIndex={-1}>{SEARCH_COPY.idleTitle}</h2>
              <p>{SEARCH_COPY.idleBody}</p>
            </div>
          )}
          {view === 'empty' && state.q !== null && (
            <div className="saved-empty empty-state search-empty">
              <h2 tabIndex={-1}>{SEARCH_COPY.emptyTitle(state.q)}</h2>
              <p>{SEARCH_COPY.emptyBody}</p>
              {focusInputButton}
            </div>
          )}
          {view === 'filtered_empty' && state.q !== null && (
            <div className="saved-empty empty-state search-empty">
              <h2 tabIndex={-1}>{SEARCH_COPY.emptyTitle(state.q)}</h2>
              <p>{SEARCH_COPY.filteredEmptyBody(activeChipLabels(state.filters, filterContext).join(' · '))}</p>
              <div className="search-empty-actions">
                {clearFiltersButton}
                {focusInputButton}
              </div>
            </div>
          )}
          {view === 'invalid_filter' && (
            <>
              <ErrorState message={errorText(state)} />
              {clearFiltersButton}
            </>
          )}
          {view === 'invalid' && (
            <>
              <ErrorState message={errorText(state)} />
              {focusInputButton}
            </>
          )}
          {(view === 'failed' || view === 'contract' || view === 'rate_limited') && (
            <ErrorState message={errorText(state)} onRetry={() => session.retry()} retryBlocked={view === 'rate_limited' && blocked} />
          )}
          {(view === 'loading' || view === 'results') && (
            <ul className="search-list" role="list" aria-labelledby={titleId} aria-busy={loading || state.resorting || state.more === 'loading'}>
              {loading
                ? [0, 1, 2].map((i) => <li key={i} className="skeleton search-skeleton" aria-hidden="true" />)
                : state.hits.map((hit) => <SearchHitItem key={hit.messageId} hit={hit} space={spaceOf(hit.conversationId)} author={authorOf(hit.authorId)} onOpen={open} />)}
            </ul>
          )}
          {view === 'results' && state.nextCursor !== null && (
            <div className="saved-more search-more">
              {state.moreError !== null && (
                <p className="saved-note" role="status">
                  {SEARCH_COPY.moreFailed(moreCause(state.moreError))}
                </p>
              )}
              {state.moreError?.kind === 'invalid' ? (
                <button type="button" className="btn btn-secondary search-more-button" onClick={() => session.retry()}>
                  {SEARCH_COPY.rerun}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary saved-more-button search-more-button"
                  {...(state.more === 'loading' ? { 'aria-busy': true, 'aria-disabled': true } : {})}
                  onClick={() => session.more()}
                >
                  {SEARCH_COPY.more}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
