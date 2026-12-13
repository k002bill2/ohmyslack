import { describe, expect, it } from 'vitest';
import { findMatches } from '../../src/modules/search/matches.js';
import { decodeSearchCursor, encodeSearchCursor } from '../../src/modules/search/cursor.js';
import { likePattern } from '../../src/modules/search/repo.js';

const ID = '11111111-1111-4111-8111-111111111111';
const b64 = (value: unknown): string => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8').toString('base64url');

describe('검색 강조 구간', () => {
  it('SEARCH-SRV-12 한글·조사·영문 대소문자 무시·이모지(서로게이트) UTF-16 오프셋', () => {
    expect(findMatches('새 위젯을 추가', ['위젯'])).toEqual([{ start: 2, length: 2 }]);
    expect(findMatches('APFS 와 apfs 와 ApFs', ['apfs'])).toEqual([
      { start: 0, length: 4 },
      { start: 7, length: 4 },
      { start: 14, length: 4 },
    ]);
    // 🎉는 서로게이트 쌍(UTF-16 길이 2) — 그 뒤 오프셋이 2칸 밀린다.
    expect(findMatches('🎉 축하 🎉', ['🎉'])).toEqual([
      { start: 0, length: 2 },
      { start: 6, length: 2 },
    ]);
    expect(findMatches('🎉위젯', ['위젯'])).toEqual([{ start: 2, length: 2 }]);
  });

  it('SEARCH-SRV-12 겹침·맞닿음 병합, 정렬, 정규식 특수문자는 리터럴, 일치 없음은 빈 배열', () => {
    expect(findMatches('aaaa', ['aa'])).toEqual([{ start: 0, length: 4 }]);
    expect(findMatches('대시보드위젯 대시보드', ['위젯', '대시보드'])).toEqual([
      { start: 0, length: 6 },
      { start: 7, length: 4 },
    ]);
    expect(findMatches('가격 (1+1) a.b a-b', ['(1+1)', 'a.b', 'a-b'])).toEqual([
      { start: 3, length: 5 },
      { start: 9, length: 3 },
      { start: 13, length: 3 },
    ]);
    expect(findMatches('axb', ['a.b'])).toEqual([]);
    expect(findMatches('본문', ['없음'])).toEqual([]);
  });
});

describe('검색 강조 구간 NFC·NFD', () => {
  const nfd = (s: string): string => s.normalize('NFD');

  it('SEARCH2-HARD-05 SEARCH2-HARD-07 NFC 검색어로 NFD 본문 일치 오프셋, 섞인 본문은 두 형태 병합', () => {
    const n = nfd('위젯').length;
    expect(findMatches(`새 ${nfd('위젯')}을`, ['위젯'])).toEqual([{ start: 2, length: n }]);
    expect(findMatches(`${nfd('위젯')}위젯 위젯`, ['위젯'])).toEqual([
      { start: 0, length: n + 2 },
      { start: n + 3, length: 2 },
    ]);
    expect(findMatches('새 위젯을', [nfd('위젯')])).toEqual([{ start: 2, length: 2 }]);
    expect(findMatches(`É ${nfd('é')}`, ['é'])).toEqual([
      { start: 0, length: 1 },
      { start: 2, length: 2 },
    ]);
  });

  it('SEARCH2-HARD-10 NFD 본문 음절 중간에서 끝나는 일치(가 → 각)는 강조하지 않음, 받침까지 맞으면 강조', () => {
    // 각 = ᄀ+ᅡ+ᆨ: 「가」의 NFD(ᄀ+ᅡ)가 부분 일치하지만 끝 다음이 종성 — 강조 범위만 버린다.
    expect(findMatches(nfd('각'), ['가'])).toEqual([]);
    expect(findMatches(`${nfd('각')} ${nfd('가')}`, ['가'])).toEqual([{ start: 4, length: 2 }]);
    expect(findMatches(nfd('각'), ['각'])).toEqual([{ start: 0, length: 3 }]);
    // NFC 본문은 음절 하나가 한 글자라 영향 없음.
    expect(findMatches('각 가', ['가'])).toEqual([{ start: 2, length: 1 }]);
  });
});

describe('검색 커서·LIKE 패턴', () => {
  it('SEARCH-SRV-05 커서 왕복, 정렬 불일치·형식 밖·19자리 범위 밖·추가 필드는 undefined', () => {
    const r = encodeSearchCursor({ sort: 'relevance', score: 3, micros: '1765000000000000', id: ID });
    expect(decodeSearchCursor(r, 'relevance')).toEqual({ sort: 'relevance', score: 3, micros: '1765000000000000', id: ID });
    expect(decodeSearchCursor(r, 'newest')).toBeUndefined();
    const n = encodeSearchCursor({ sort: 'newest', micros: '1', id: ID });
    expect(decodeSearchCursor(n, 'newest')).toEqual({ sort: 'newest', micros: '1', id: ID });
    expect(decodeSearchCursor(n, 'relevance')).toBeUndefined();
    for (const bad of [
      '',
      'not base64!',
      b64('not json'),
      b64({ s: 'n', t: '9999999999999999999', i: ID }),
      b64({ s: 'n', t: '-1', i: ID }),
      b64({ s: 'n', t: '1', i: 'x' }),
      b64({ s: 'n', t: '1', i: ID, extra: 1 }),
      b64({ s: 'r', sc: 99, t: '1', i: ID }),
      b64({ s: 'r', sc: 1.5, t: '1', i: ID }),
      'A'.repeat(501),
    ]) {
      expect(decodeSearchCursor(bad, 'newest') ?? decodeSearchCursor(bad, 'relevance')).toBeUndefined();
    }
  });

  it('SEARCH-SRV-03 LIKE 패턴은 역슬래시·%·_ 를 이스케이프하고 앞뒤 %로 감싼다', () => {
    expect(likePattern('위젯')).toBe('%위젯%');
    expect(likePattern('100%')).toBe('%100\\%%');
    expect(likePattern('a_b')).toBe('%a\\_b%');
    expect(likePattern('C:\\temp')).toBe('%C:\\\\temp%');
  });
});
