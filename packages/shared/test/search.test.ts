import { describe, expect, it } from 'vitest';
import {
  SEARCH_LIMIT_DEFAULT,
  SEARCH_LIMIT_MAX,
  SEARCH_QUERY_MAX,
  SEARCH_TERMS_MAX,
  SEARCH_TOTAL_CAP,
  searchQuerySchema,
  searchResponseSchema,
} from '../src/search.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('검색 계약', () => {
  it('FR-OPS-06 쿼리: NFC·trim, 길이 1..100(UTF-16), 검색어 8개 상한, sort·limit 기본값과 범위', () => {
    expect(SEARCH_LIMIT_DEFAULT).toBeLessThanOrEqual(SEARCH_LIMIT_MAX);
    const nfd = String.fromCodePoint(0x1100, 0x1161); // 「가」 자모 분리형
    expect(searchQuerySchema.parse({ q: `  ${nfd} ` })).toEqual({ q: '가', sort: 'relevance', limit: SEARCH_LIMIT_DEFAULT });
    expect(searchQuerySchema.parse({ q: 'a', sort: 'newest', limit: '5' })).toEqual({ q: 'a', sort: 'newest', limit: 5 });
    expect(searchQuerySchema.safeParse({ q: '   ' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'x'.repeat(SEARCH_QUERY_MAX) }).success).toBe(true);
    expect(searchQuerySchema.safeParse({ q: 'x'.repeat(SEARCH_QUERY_MAX + 1) }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: Array.from({ length: SEARCH_TERMS_MAX }, () => 'a').join(' ') }).success).toBe(true);
    expect(searchQuerySchema.safeParse({ q: Array.from({ length: SEARCH_TERMS_MAX + 1 }, () => 'a').join(' ') }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'a', sort: 'oldest' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'a', limit: '0' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'a', limit: String(SEARCH_LIMIT_MAX + 1) }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'a', from: 'x' }).success).toBe(false);
  });

  it('SS-02 q에 NUL(U+0000)이 있으면 거부(400 invalid_query — PG 22021·500 방지)', () => {
    const nul = String.fromCodePoint(0);
    expect(searchQuerySchema.safeParse({ q: `회${nul}의` }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: `${nul}` }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: '회의' }).success).toBe(true);
  });

  it('FR-OPS-06 응답: SearchHit 필드, total 상한', () => {
    const hit = { message_id: ID, conversation_id: ID, seq: 1, thread_root_id: null, author_id: ID, created_at: '2026-12-13T00:00:00.000Z', body: '위젯', matches: [{ start: 0, length: 2 }] };
    expect(searchResponseSchema.parse({ results: [hit], next_cursor: null, total: 1, total_capped: false }).results[0]).toEqual(hit);
    expect(searchResponseSchema.safeParse({ results: [], next_cursor: null, total: SEARCH_TOTAL_CAP + 1, total_capped: true }).success).toBe(false);
  });
});
