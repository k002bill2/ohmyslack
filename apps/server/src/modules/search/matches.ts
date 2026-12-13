import type { SearchMatch } from '../../shared.js';
import { searchTermForms } from './forms.js';

const REGEXP_SPECIAL = /[\\^$.*+?()[\]{}|/]/g;
const escapeRegExp = (term: string): string => term.replace(REGEXP_SPECIAL, (c) => `\\${c}`);

/** 한 검색어의 모든 일치(겹치는 일치 포함). 오프셋은 원문 body의 UTF-16 인덱스라 대소문자 변환으로 길이가 바뀌지 않는다. */
function occurrences(body: string, term: string): SearchMatch[] {
  const pattern = new RegExp(escapeRegExp(term), 'giu');
  const found: SearchMatch[] = [];
  let hit = pattern.exec(body);
  while (hit !== null) {
    found.push({ start: hit.index, length: hit[0].length });
    const codePoint = body.codePointAt(hit.index) ?? 0;
    pattern.lastIndex = hit.index + (codePoint > 0xffff ? 2 : 1);
    hit = pattern.exec(body);
  }
  return found;
}

/** 정렬된 구간의 겹침·맞닿음 병합(새 배열). */
function merge(sorted: readonly SearchMatch[]): SearchMatch[] {
  return sorted.reduce<SearchMatch[]>((acc, m) => {
    const last = acc.at(-1);
    if (last === undefined || m.start > last.start + last.length) return [...acc, m];
    const end = Math.max(last.start + last.length, m.start + m.length);
    return [...acc.slice(0, -1), { start: last.start, length: end - last.start }];
  }, []);
}

/**
 * 검색 결과 강조 구간(TRD R3.39): body 대상, 대소문자 무시, 검색어별 모든 일치, 겹침 병합, 시작 오름차순.
 * 검색어마다 NFC·NFD 두 형태로 찾아 원문 body 오프셋으로 병합한다(R3.40). HTML을 만들지 않는다 — 웹이 오프셋으로 텍스트 노드를 나눈다.
 */
export function findMatches(body: string, terms: readonly string[]): SearchMatch[] {
  const all = terms.flatMap(searchTermForms).flatMap((form) => occurrences(body, form));
  return merge([...all].sort((a, b) => a.start - b.start || b.length - a.length));
}
