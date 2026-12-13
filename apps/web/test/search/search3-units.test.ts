/** search3-web 단위: 필터 → 요청 파라미터·날짜 프리셋(shared 재사용)·세션 필터/최근 검색어·data 계층 invalid_filter. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { describe, expect, it } from 'vitest';
import { searchDateRange } from '../../../../packages/shared/src/search.js';
import { HttpStatusError } from '../../src/data/api.js';
import { createSearch, type SearchFilterParams, type SearchResult, type SearchSort } from '../../src/data/search.js';
import { createSearchSession, EMPTY_SEARCH_FILTERS, resolveSearchFilters, SEARCH_RECENT_MAX, viewOf, type SearchFilters } from '../../src/features/search';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
/** 2026-12-13 12:00 KST */
const NOON = Date.parse('2026-12-13T03:00:00.000Z');
const ok = (n = 1): SearchResult => ({ ok: true, value: { hits: Array.from({ length: n }, (_, i) => ({ messageId: 'm' + i, conversationId: 'c1', seq: i, threadRootId: null, authorId: 'u1', createdAt: '2026-12-13T00:00:00.000Z', body: 'x', matches: [] })), nextCursor: n > 0 ? 'cur' : null, total: n, totalCapped: false } });

function harness(start = NOON) {
  let now = start;
  const calls: { q: string; sort: SearchSort; cursor: string | null; filters: SearchFilterParams | undefined; resolve: (r: SearchResult) => void }[] = [];
  const said: string[] = [];
  const session = createSearchSession({
    search: (q, sort, cursor, filters) => new Promise((resolve) => calls.push({ q, sort, cursor, filters, resolve })),
    announce: (t) => said.push(t),
    now: () => now,
  });
  const answer = async (i: number, r: SearchResult) => {
    calls[i]!.resolve(r);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { session, calls, said, answer, setNow: (v: number) => (now = v) };
}

describe('search3-web 필터 파라미터(§2-23-15·17)', () => {
  it('SEARCH3-WEB-01 날짜 프리셋 → shared searchDateRange와 같은 after/before(웹 별도 계산 0), 값 있을 때만 키', () => {
    for (const preset of ['today', 'last7', 'last30'] as const) {
      expect(resolveSearchFilters({ ...EMPTY_SEARCH_FILTERS, date: { preset } }, NOON)).toEqual(searchDateRange(preset, NOON));
    }
    expect(resolveSearchFilters({ ...EMPTY_SEARCH_FILTERS, date: { preset: 'last7' } }, NOON)).toEqual({ after: '2026-12-07', before: '2026-12-13' });
    expect(resolveSearchFilters({ ...EMPTY_SEARCH_FILTERS, date: { preset: 'last30' } }, NOON)).toEqual({ after: '2026-11-14', before: '2026-12-13' });
    expect(resolveSearchFilters(EMPTY_SEARCH_FILTERS, NOON)).toEqual({});
    expect(resolveSearchFilters({ conversationId: U1, authorId: null, date: { after: null, before: '2026-12-01' } }, NOON)).toEqual({ conversationId: U1, before: '2026-12-01' });
  });

  it('SEARCH3-WEB-02 data: 필터는 값 있을 때만 snake_case 파라미터, 해제 시 빠짐', async () => {
    const paths: string[] = [];
    const search = createSearch({ get: (path) => (paths.push(path), Promise.resolve({ results: [], next_cursor: null, total: 0, total_capped: false })) });
    await search('회의', 'relevance', null, { conversationId: U1, authorId: U2, after: '2026-12-01', before: '2026-12-13' });
    await search('회의', 'relevance', null, {});
    await search('회의', 'newest', null);
    const q0 = new URL(paths[0]!, 'https://x.invalid').searchParams;
    expect([q0.get('conversation_id'), q0.get('author_id'), q0.get('after'), q0.get('before')]).toEqual([U1, U2, '2026-12-01', '2026-12-13']);
    for (const p of paths.slice(1)) for (const k of ['conversation_id', 'author_id', 'after', 'before']) expect(new URL(p, 'https://x.invalid').searchParams.has(k)).toBe(false);
  });

  it('SEARCH-AC-47 data: 400 invalid_filter → kind invalid_filter, 400 invalid_query는 invalid 그대로, 잘못된 필터 값은 요청 0·invalid_filter', async () => {
    let code = 'invalid_filter';
    let n = 0;
    const search = createSearch({ get: () => (n++, Promise.reject(new HttpStatusError(400, code))) });
    expect(await search('회의', 'relevance', null, { conversationId: U1 })).toEqual({ ok: false, kind: 'invalid_filter' });
    code = 'invalid_query';
    expect(await search('회의', 'relevance', null, { conversationId: U1 })).toEqual({ ok: false, kind: 'invalid' });
    expect(n).toBe(2);
    expect(await search('회의', 'relevance', null, { after: '2026-12-10', before: '2026-12-01' })).toEqual({ ok: false, kind: 'invalid_filter' });
    expect(await search('', 'relevance', null, { after: '2026-12-10', before: '2026-12-01' })).toEqual({ ok: false, kind: 'invalid' });
    expect(n).toBe(2);
  });
});

describe('search3-web 세션 필터(§2-23-17·19)', () => {
  const conv: SearchFilters = { ...EMPTY_SEARCH_FILTERS, conversationId: U1 };
  it('SEARCH-AC-44 idle 필터 선택 → 요청 0, 다음 run에 포함 · 검색어 있으면 즉시 첫 페이지 1회(cursor 없음) · 같은 값 0회 · 늦은 응답 버림', async () => {
    const { session, calls, answer } = harness();
    session.setFilters(conv);
    expect(calls).toHaveLength(0);
    session.run('회의');
    expect(calls[0]!.filters).toEqual({ conversationId: U1 });
    await answer(0, ok(2));
    session.setFilters({ ...conv, authorId: U2 });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ cursor: null, filters: { conversationId: U1, authorId: U2 } });
    expect(session.get().resorting).toBe(true);
    expect(session.get().hits).toHaveLength(2);
    session.setFilters({ ...conv, authorId: U2 });
    expect(calls).toHaveLength(2);
    session.setFilters(EMPTY_SEARCH_FILTERS);
    expect(calls[2]!.filters).toEqual({});
    await answer(2, ok(5));
    await answer(1, ok(1));
    expect(session.get().hits).toHaveLength(5);
  });

  it('SEARCH-AC-43 자정 넘긴 세션: 「더 보기」는 첫 페이지 after/before 고정, 필터·정렬 변경(첫 페이지)은 새 오늘 기준', async () => {
    const { session, calls, answer, setNow } = harness(Date.parse('2026-12-13T14:59:00.000Z'));
    session.setFilters({ ...EMPTY_SEARCH_FILTERS, date: { preset: 'today' } });
    session.run('회의');
    expect(calls[0]!.filters).toEqual({ after: '2026-12-13', before: '2026-12-13' });
    await answer(0, ok(1));
    setNow(Date.parse('2026-12-13T15:01:00.000Z'));
    session.more();
    expect(calls[1]).toMatchObject({ cursor: 'cur', filters: { after: '2026-12-13', before: '2026-12-13' } });
    await answer(1, ok(0));
    session.setSort('newest');
    expect(calls[2]).toMatchObject({ cursor: null, filters: { after: '2026-12-14', before: '2026-12-14' } });
  });

  it('SEARCH-AC-44 429 Retry-After 30 대기 중 필터 변경 → 요청 0·필터 불변, 30초 뒤 필터 변경 → 새 필터로 1회', async () => {
    const { session, calls, answer, setNow } = harness();
    session.run('회의');
    await answer(0, { ok: false, kind: 'rate_limited', retryAfter: 30 });
    session.setFilters(conv);
    expect(calls).toHaveLength(1);
    expect(session.get().filters).toEqual(EMPTY_SEARCH_FILTERS);
    expect(viewOf(session.get())).toBe('rate_limited');
    setNow(NOON + 30_000);
    session.setFilters(conv);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.filters).toEqual({ conversationId: U1 });
  });

  it('SEARCH-AC-46·48 필터 있는 0건 → filtered_empty·「필터 적용 검색 결과 없음」, 필터 없는 0건 → empty, 필터 1개 이상 2xx → announceFiltered', async () => {
    const { session, answer, said } = harness();
    session.run('회의');
    await answer(0, ok(0));
    expect(viewOf(session.get())).toBe('empty');
    expect(said.at(-1)).toBe('검색 결과 없음');
    session.setFilters(conv);
    await answer(1, ok(0));
    expect(viewOf(session.get())).toBe('filtered_empty');
    expect(said.at(-1)).toBe('필터 적용 검색 결과 없음');
    session.setFilters({ ...conv, authorId: U2 });
    await answer(2, ok(3));
    expect(said.at(-1)).toBe('필터 적용 검색 결과 3건');
    session.setFilters({ ...conv, authorId: null });
    await answer(3, { ok: false, kind: 'invalid_filter' });
    expect(viewOf(session.get())).toBe('invalid_filter');
  });
});

describe('search3-web 최근 검색어(§2-23-18)', () => {
  it('SEARCH-AC-54 a·b·a·c·d·e·f → f,e,d,c,a(상한 5, 중복 0), 정렬·필터·더 보기·retry는 추가 0, clear(계정 전환) → recent·filters 0', async () => {
    const { session, answer } = harness();
    ['a', 'b', 'a', 'c', 'd', 'e', 'f'].forEach((q) => session.run(q));
    expect(SEARCH_RECENT_MAX).toBe(5);
    expect(session.get().recent).toEqual(['f', 'e', 'd', 'c', 'a']);
    await answer(6, ok(1));
    session.setSort('newest');
    session.setFilters({ ...EMPTY_SEARCH_FILTERS, authorId: U2 });
    session.retry();
    expect(session.get().recent).toEqual(['f', 'e', 'd', 'c', 'a']);
    session.removeRecent('d');
    expect(session.get().recent).toEqual(['f', 'e', 'c', 'a']);
    session.clear();
    expect(session.get().recent).toEqual([]);
    expect(session.get().filters).toEqual(EMPTY_SEARCH_FILTERS);
    expect(createSearchSession({ search: () => new Promise(() => undefined), announce: () => undefined }).get().recent).toEqual([]);
  });
});
