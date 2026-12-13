import { describe, expect, it } from 'vitest';
import {
  SEARCH_DATE_OFFSET_MINUTES,
  SEARCH_DATE_PRESETS,
  SEARCH_ERROR_INVALID_FILTER,
  SEARCH_FILTER_KEYS,
  SEARCH_LIMIT_DEFAULT,
  SEARCH_LIMIT_MAX,
  SEARCH_QUERY_MAX,
  SEARCH_TERMS_MAX,
  SEARCH_TOTAL_CAP,
  isSearchDate,
  searchDateRange,
  searchKstDayStartMs,
  searchQueryErrorCode,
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


describe('검색 2단계 필터 계약', () => {
  const OTHER = '22222222-2222-4222-8222-222222222222';
  const codeOf = (query: Record<string, unknown>): string => {
    const parsed = searchQuerySchema.safeParse(query);
    if (parsed.success) return 'ok';
    return searchQueryErrorCode(parsed.error);
  };

  it('FR-OPS-06 SEARCH3-SRV-01 필터 4개 선택(기본값 없음), 형식·달력·순서·반복·빈 값은 invalid_filter, q 오류·알 수 없는 키가 섞이면 invalid_query', () => {
    expect(SEARCH_ERROR_INVALID_FILTER).toBe('invalid_filter');
    expect(SEARCH_FILTER_KEYS).toEqual(['conversation_id', 'author_id', 'after', 'before']);
    expect(searchQuerySchema.parse({ q: 'a' })).toEqual({ q: 'a', sort: 'relevance', limit: SEARCH_LIMIT_DEFAULT });
    const full = { q: 'a', conversation_id: ID, author_id: OTHER, after: '2026-12-01', before: '2026-12-13' };
    expect(searchQuerySchema.parse(full)).toEqual({ ...full, sort: 'relevance', limit: SEARCH_LIMIT_DEFAULT });
    expect(codeOf({ q: 'a', after: '2026-12-13', before: '2026-12-13' })).toBe('ok');
    expect(codeOf({ q: 'a', after: '0001-01-01', before: '9999-12-31' })).toBe('ok');
    expect(codeOf({ q: 'a', after: '2024-02-29' })).toBe('ok');
    expect(codeOf({ q: 'a', after: '2099-01-01' })).toBe('ok');
    for (const bad of [
      { conversation_id: 'x' },
      { conversation_id: '' },
      { author_id: 'not-a-uuid' },
      { conversation_id: [ID, ID] },
      { after: ['2026-12-01', '2026-12-02'] },
      { after: '2026-02-30' },
      { after: '2025-02-29' },
      { before: '2026-13-01' },
      { before: '0000-01-01' },
      { before: '2026-1-01' },
      { after: '2026-12-01T00:00' },
      { after: '' },
      { after: '2026-12-14', before: '2026-12-13' },
    ]) {
      expect(codeOf({ q: 'a', ...bad }), JSON.stringify(bad)).toBe('invalid_filter');
    }
    expect(codeOf({ q: '', conversation_id: 'x' })).toBe('invalid_query');
    expect(codeOf({ q: 'a', from: 'x', author_id: 'x' })).toBe('invalid_query');
    expect(codeOf({ q: ['a', 'b'] })).toBe('invalid_query');
    expect(codeOf({ q: 'a', limit: '0', after: 'x' })).toBe('invalid_query');
  });

  it('SEARCH3-SRV-02 KST 날짜: 하루 시작 = +09:00 자정(UTC 날짜와 다른 경우 포함), 프리셋은 오늘 포함 1·7·30일', () => {
    expect(SEARCH_DATE_OFFSET_MINUTES).toBe(540);
    expect(new Date(searchKstDayStartMs('2026-12-13')).toISOString()).toBe('2026-12-12T15:00:00.000Z');
    expect(new Date(searchKstDayStartMs('2024-02-29')).toISOString()).toBe('2024-02-28T15:00:00.000Z');
    expect(new Date(searchKstDayStartMs('0050-01-01')).getUTCFullYear()).toBe(49);
    expect(isSearchDate('2026-12-13')).toBe(true);
    expect(isSearchDate('2026-02-29')).toBe(false);
    expect(SEARCH_DATE_PRESETS).toEqual(['today', 'last7', 'last30']);
    // 2026-12-13T15:00Z = 2026-12-14 00:00 KST — UTC로는 아직 12-13이지만 KST 오늘은 12-14.
    const kstMidnight = Date.parse('2026-12-13T15:00:00.000Z');
    expect(searchDateRange('today', kstMidnight)).toEqual({ after: '2026-12-14', before: '2026-12-14' });
    expect(searchDateRange('today', kstMidnight - 1)).toEqual({ after: '2026-12-13', before: '2026-12-13' });
    const noonKst = Date.parse('2026-12-13T03:00:00.000Z');
    expect(searchDateRange('today', noonKst)).toEqual({ after: '2026-12-13', before: '2026-12-13' });
    expect(searchDateRange('last7', noonKst)).toEqual({ after: '2026-12-07', before: '2026-12-13' });
    expect(searchDateRange('last30', noonKst)).toEqual({ after: '2026-11-14', before: '2026-12-13' });
    for (const preset of SEARCH_DATE_PRESETS) {
      const range = searchDateRange(preset, noonKst);
      expect(searchQuerySchema.safeParse({ q: 'a', ...range }).success).toBe(true);
    }
  });
});
