import { describe, expect, it } from 'vitest';
import { decodeSearchCursor, encodeSearchCursor } from '../../src/modules/search/cursor.js';
import { hasSearchFilters, searchFingerprint, toSearchFilters } from '../../src/modules/search/filters.js';

const ID = '11111111-1111-4111-8111-111111111111';
const CONV = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

/** TRD R3.41 필터 변환·커서 묶음. 참고 출처: 일반 관념(메신저 메시지 검색). */
describe('검색 필터 변환·커서 지문', () => {
  it('SEARCH3-SRV-03 after/before → KST 반열린 구간 에포크 초, uuid 소문자, 끝 날짜 9999-12-31도 유한 값', () => {
    expect(toSearchFilters({})).toEqual({});
    expect(hasSearchFilters(toSearchFilters({}))).toBe(false);
    const f = toSearchFilters({ conversation_id: CONV, author_id: ID, after: '2026-12-13', before: '2026-12-13' });
    expect(f).toEqual({
      conversationId: CONV.toLowerCase(),
      authorId: ID,
      createdFromSeconds: Date.parse('2026-12-13T00:00:00+09:00') / 1000,
      createdBeforeSeconds: Date.parse('2026-12-14T00:00:00+09:00') / 1000,
    });
    expect(hasSearchFilters(f)).toBe(true);
    const edge = toSearchFilters({ after: '0001-01-01', before: '9999-12-31' });
    expect(Number.isInteger(edge.createdFromSeconds)).toBe(true);
    expect(edge.createdBeforeSeconds).toBe(Date.parse('9999-12-31T15:00:00.000Z') / 1000);
  });

  it('SEARCH3-SRV-03 커서 지문: 같은 질의만 통과, q·정렬·필터 하나라도 다르면 거부, 지문 없는 옛 커서는 필터 없는 요청에서만', () => {
    const none = toSearchFilters({});
    const inConv = toSearchFilters({ conversation_id: CONV });
    const fp = searchFingerprint('위젯', 'newest', inConv);
    expect(fp).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(searchFingerprint('위젯', 'newest', toSearchFilters({ conversation_id: CONV.toLowerCase() }))).toBe(fp);
    const others = [
      searchFingerprint('위젯 ', 'newest', inConv),
      searchFingerprint('위젯', 'relevance', inConv),
      searchFingerprint('위젯', 'newest', none),
      searchFingerprint('위젯', 'newest', toSearchFilters({ conversation_id: CONV, after: '2026-12-01' })),
      searchFingerprint('위젯', 'newest', toSearchFilters({ author_id: CONV })),
    ];
    expect(new Set([fp, ...others]).size).toBe(others.length + 1);

    const key = { sort: 'newest', micros: '1', id: ID } as const;
    const token = encodeSearchCursor(key, fp);
    expect(decodeSearchCursor(token, 'newest', { fingerprint: fp, filtered: true })).toEqual(key);
    for (const other of others) expect(decodeSearchCursor(token, 'newest', { fingerprint: other, filtered: true })).toBeUndefined();
    expect(decodeSearchCursor(token, 'newest', { fingerprint: others[2] ?? '', filtered: false })).toBeUndefined();

    const legacy = encodeSearchCursor(key);
    expect(decodeSearchCursor(legacy, 'newest', { fingerprint: searchFingerprint('위젯', 'newest', none), filtered: false })).toEqual(key);
    expect(decodeSearchCursor(legacy, 'newest', { fingerprint: fp, filtered: true })).toBeUndefined();
    for (const bad of [b64({ s: 'n', t: '1', i: ID, f: 'short' }), b64({ s: 'n', t: '1', i: ID, f: 1 }), b64({ s: 'n', t: '1', i: ID, f: `${fp}!` })]) {
      expect(decodeSearchCursor(bad, 'newest', { fingerprint: fp, filtered: true })).toBeUndefined();
    }
  });
});
