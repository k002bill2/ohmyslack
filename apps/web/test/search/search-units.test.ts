/** CMP-44 검색 — 순수 함수(snippet)·데이터 계층(createSearch·api Retry-After)·세션(경합). 참고 출처: 일반 관념(메신저 메시지 검색). */
import { describe, expect, it, vi } from 'vitest';
import { createApi, HttpStatusError } from '../../src/data/api.js';
import { createSearch } from '../../src/data/search.js';
import type { SearchHitEntry, SearchResult, SearchSort } from '../../src/data';
import { createSearchSession, snippet, SEARCH_SNIPPET_LEAD, viewOf } from '../../src/features/search';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const wire = (body: string, matches: { start: number; length: number }[], n = 1) => ({
  message_id: U(n), conversation_id: U(100), seq: n, thread_root_id: null, author_id: U(200), created_at: '2026-12-13T00:00:00.000Z', body, matches,
});
const pageOf = (results: unknown[], extra: Record<string, unknown> = {}) => ({ results, next_cursor: null, total: results.length, total_capped: false, ...extra });

describe('snippet(body, matches) — §2-23-3 본문 일부', () => {
  it('SEARCH-AC-16 첫 일치가 LEAD 뒤면 앞 공백 다음에서 자르고 오프셋을 옮긴다(줄바꿈은 공백 1:1)', () => {
    const body = `${'가나 '.repeat(40)}회의\n끝`;
    const start = body.indexOf('회의');
    const s = snippet(body, [{ start, length: 2 }]);
    expect(s.cut).toBe(true);
    expect(s.text.slice(s.matches[0]!.start, s.matches[0]!.start + 2)).toBe('회의');
    expect(s.matches[0]!.start).toBeGreaterThanOrEqual(SEARCH_SNIPPET_LEAD);
    expect(s.matches[0]!.start).toBeLessThan(SEARCH_SNIPPET_LEAD + '가나 '.length);
    expect(s.text.includes('\n')).toBe(false);
    expect(snippet('가나다 회의 라', [{ start: 4, length: 2 }])).toEqual({ text: '가나다 회의 라', cut: false, matches: [{ start: 4, length: 2 }] });
  });

  it('SEARCH-AC-16 서로게이트 쌍 가운데서 자르지 않는다(공백 없는 이모지 본문)', () => {
    const body = `${'😀'.repeat(60)}회의`;
    const start = body.indexOf('회의');
    const s = snippet(body, [{ start, length: 2 }]);
    const code = s.text.charCodeAt(0);
    expect(code >= 0xdc00 && code <= 0xdfff).toBe(false);
    expect(s.text.slice(s.matches[0]!.start, s.matches[0]!.start + 2)).toBe('회의');
  });
});

describe('createSearch — 데이터 계층(§2-23-4 계약)', () => {
  const deps = (get: (path: string, options?: unknown) => Promise<unknown>) => ({ get });

  it('SEARCH-AC-10 요청 = /api/search?q=&sort= (limit·cursor 없음), 끊김 판정 제외(reportNetwork:false), snake → camel', async () => {
    const get = vi.fn(async () => pageOf([wire('회의록', [{ start: 0, length: 2 }])], { total: 1 }));
    const result = await createSearch(deps(get))('  회의 ', 'relevance', null);
    expect(get).toHaveBeenCalledWith('/api/search?q=%ED%9A%8C%EC%9D%98&sort=relevance', { reportNetwork: false });
    expect(result.ok && result.value.hits[0]).toMatchObject({ messageId: U(1), conversationId: U(100), threadRootId: null, authorId: U(200), matches: [{ start: 0, length: 2 }] });
  });

  it('SS-02·SS-01 웹: NUL 검색어 → 요청 0·invalid, 503 search_timeout → 기존 일반 오류(failed·server)', async () => {
    const get = vi.fn(async () => pageOf([]));
    expect(await createSearch(deps(get))(`회${String.fromCodePoint(0)}의`, 'relevance', null)).toEqual({ ok: false, kind: 'invalid' });
    expect(get).not.toHaveBeenCalled();
    const onNetwork = vi.fn();
    const api = createApi({
      fetch: async () => new Response(JSON.stringify({ error: { code: 'search_timeout' } }), { status: 503, headers: { 'Content-Type': 'application/json' } }),
      onUnauthorized: () => undefined,
      onNetwork,
    });
    expect(await createSearch({ get: (p, o) => api.get<unknown>(p, o) })('회의', 'relevance', null)).toEqual({ ok: false, kind: 'failed', cause: 'server' });
    // 503이어도 검색은 끊김 판정(연결 배너)을 건드리지 않는다(reportNetwork: false).
    expect(onNetwork).not.toHaveBeenCalled();
  });

  it('SEARCH-AC-23 계약 위반(필드 누락·matches 범위가 body 길이 초과·겹침) → contract, 부분 결과 없음', async () => {
    for (const body of [
      { results: [] },
      pageOf([wire('회의', [{ start: 1, length: 5 }])]),
      pageOf([wire('회의 회의', [{ start: 0, length: 3 }, { start: 2, length: 2 }])]),
    ]) {
      expect(await createSearch(deps(async () => body))('회의', 'relevance', null)).toEqual({ ok: false, kind: 'contract' });
    }
  });

  it('SEARCH-AC-21 검색어 검증 실패(9개 이상 낱말·길이 초과)는 요청 0 + invalid, 400 → invalid, 5xx → failed(server)', async () => {
    const get = vi.fn(async () => pageOf([]));
    const search = createSearch(deps(get));
    expect(await search('a b c d e f g h i', 'relevance', null)).toEqual({ ok: false, kind: 'invalid' });
    expect(await search('가'.repeat(101), 'relevance', null)).toEqual({ ok: false, kind: 'invalid' });
    expect(get).not.toHaveBeenCalled();
    expect(await createSearch(deps(async () => Promise.reject(new HttpStatusError(400, 'invalid_query'))))('a', 'relevance', null)).toEqual({ ok: false, kind: 'invalid' });
    expect(await createSearch(deps(async () => Promise.reject(new HttpStatusError(503))))('a', 'relevance', null)).toEqual({ ok: false, kind: 'failed', cause: 'server' });
  });

  it('SEARCH-AC-22 429 Retry-After 정수 초를 실어 rate_limited, 끊김 판정(onNetwork)은 건드리지 않는다', async () => {
    const onNetwork = vi.fn();
    const respond = (headers: Record<string, string>) =>
      new Response(JSON.stringify({ error: { code: 'search_rate_limited' } }), { status: 429, headers: { 'Content-Type': 'application/json', ...headers } });
    let next = respond({ 'Retry-After': '30' });
    const api = createApi({ fetch: async () => next, onUnauthorized: () => undefined, onNetwork });
    const search = createSearch({ get: (p, o) => api.get<unknown>(p, o) });
    expect(await search('회의', 'relevance', null)).toEqual({ ok: false, kind: 'rate_limited', retryAfter: 30 });
    next = respond({});
    expect(await search('회의', 'relevance', null)).toEqual({ ok: false, kind: 'rate_limited', retryAfter: null });
    expect(onNetwork).not.toHaveBeenCalled();
  });
});

type Call = { q: string; sort: SearchSort; cursor: string | null; resolve: (r: SearchResult) => void };
const hit = (id: string): SearchHitEntry => ({ messageId: id, conversationId: 'c1', seq: 1, threadRootId: null, authorId: 'u', createdAt: '2026-12-13T00:00:00.000Z', body: `회의 ${id}`, matches: [{ start: 0, length: 2 }] });
const ok = (ids: string[], nextCursor: string | null = null): SearchResult => ({ ok: true, value: { hits: ids.map(hit), nextCursor, total: 42, totalCapped: false } });
function harness(now = () => 0) {
  const calls: Call[] = [];
  const announce = vi.fn();
  const session = createSearchSession({ search: (q, sort, cursor) => new Promise((resolve) => calls.push({ q, sort, cursor, resolve })), announce, now });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { calls, announce, session, flush };
}

describe('검색 세션 — 늦은 응답·중복 요청(REVIEW 3.13)', () => {
  it('SEARCH-RACE-a 검색어 A 보류 → B 검색 → A 응답 도착 → 화면은 B만', async () => {
    const { calls, session, flush } = harness();
    session.run('A');
    session.run('B');
    calls[1]!.resolve(ok(['b1']));
    calls[0]!.resolve(ok(['a1', 'a2']));
    await flush();
    expect(session.get().q).toBe('B');
    expect(session.get().hits.map((h) => h.messageId)).toEqual(['b1']);
  });

  it('SEARCH-RACE-b 「더 보기」 진행 중 정렬 변경 → 늦은 페이지 버림, 진행 중 「더 보기」 중복 요청 0', async () => {
    const { calls, session, flush } = harness();
    session.run('회의');
    calls[0]!.resolve(ok(['h1'], 'c1'));
    await flush();
    session.more();
    session.more();
    expect(calls).toHaveLength(2);
    session.setSort('newest');
    calls[2]!.resolve(ok(['n1']));
    calls[1]!.resolve(ok(['late'], null));
    await flush();
    expect(session.get().hits.map((h) => h.messageId)).toEqual(['n1']);
    expect(session.get().sort).toBe('newest');
  });

  it('SEARCH-AC-22 SEARCH-RACE-d 429 → Retry-After 동안 검색·다시 시도 요청 0, 지나면 다시 시도 1회', async () => {
    let t = 0;
    const { calls, session, flush } = harness(() => t);
    session.run('회의');
    calls[0]!.resolve({ ok: false, kind: 'rate_limited', retryAfter: 30 });
    await flush();
    expect(viewOf(session.get())).toBe('rate_limited');
    session.run('다른');
    session.retry();
    t = 29_999;
    session.retry();
    expect(calls).toHaveLength(1);
    t = 30_000;
    session.retry();
    expect(calls).toHaveLength(2);
  });

it('리뷰 P3-1 429 대기 중 새 검색어 → 요청 0, 새 q 기준 rate_limited(남은 초)', async () => {
    let t = 0;
    const { calls, session, flush } = harness(() => t);
    session.run('회의');
    calls[0]!.resolve({ ok: false, kind: 'rate_limited', retryAfter: 30 });
    await flush();
    t = 10_500;
    session.run('다른');
    expect(calls).toHaveLength(1);
    expect(session.get().q).toBe('다른');
    expect(viewOf(session.get())).toBe('rate_limited');
    expect(session.get().error).toEqual({ kind: 'rate_limited', retryAfter: 20 });
    expect(session.get().focus).toEqual({ kind: 'h1' });
  });

  it('SEARCH-AC-19 더 보기: 같은 q·sort·cursor, 덧붙임·중복 행 제외, total은 첫 페이지 값 유지', async () => {
    const { calls, session, flush, announce } = harness();
    session.run('회의');
    expect(viewOf(session.get())).toBe('loading');
    calls[0]!.resolve(ok(['h1', 'h2'], 'c1'));
    await flush();
    expect(announce).toHaveBeenCalledWith('검색 결과 42건');
    session.more();
    expect(calls[1]).toMatchObject({ q: '회의', sort: 'relevance', cursor: 'c1' });
    calls[1]!.resolve({ ok: true, value: { hits: [hit('h2'), hit('h3')], nextCursor: null, total: 7, totalCapped: false } });
    await flush();
    expect(session.get().hits.map((h) => h.messageId)).toEqual(['h1', 'h2', 'h3']);
    expect(session.get().total).toBe(42);
    expect(session.get().focus).toEqual({ kind: 'row', index: 2 });
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('SEARCH-AC-26 세션 폐기(로그아웃) → idle, 진행 중 응답은 반영하지 않는다', async () => {
    const { calls, session, flush } = harness();
    session.run('회의');
    session.clear();
    calls[0]!.resolve(ok(['h1']));
    await flush();
    expect(viewOf(session.get())).toBe('idle');
    expect(session.get().hits).toEqual([]);
  });
});
