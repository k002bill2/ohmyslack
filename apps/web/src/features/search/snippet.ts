import type { SearchMatchView } from '../../data';

/** 첫 일치 앞에 남길 글자 수(UTF-16, ★D7 웹 상수 — UI_STATES §2-23-11 #3). */
export const SEARCH_SNIPPET_LEAD = 40;

export interface Snippet {
  /** 화면에 그릴 본문(줄바꿈 → 공백, 앞 자름 반영). */
  readonly text: string;
  /** 앞을 잘랐으면 true — 앞에 「…」를 붙인다. */
  readonly cut: boolean;
  /** `text` 기준 오프셋. */
  readonly matches: readonly SearchMatchView[];
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/**
 * 결과 행 본문 일부(§2-23-3): ① `\n` → 공백(길이 1:1, 오프셋 유지) ② 첫 일치가 LEAD보다 뒤면 그 앞 LEAD 지점에서
 * 가장 가까운 앞쪽 공백 다음부터 자르고 오프셋을 뺀다(서로게이트 쌍 가운데서 자르지 않음). 서식 기호는 지우지 않는다.
 */
export function snippet(body: string, matches: readonly SearchMatchView[]): Snippet {
  const flat = body.replace(/\n/g, ' ');
  const first = matches[0];
  if (first === undefined || first.start <= SEARCH_SNIPPET_LEAD) return { text: flat, cut: false, matches };
  const point = first.start - SEARCH_SNIPPET_LEAD;
  const space = flat.lastIndexOf(' ', point - 1);
  let at = space >= 0 ? space + 1 : point;
  if (at > 0 && isLow(flat.charCodeAt(at)) && isHigh(flat.charCodeAt(at - 1))) at -= 1;
  if (at <= 0) return { text: flat, cut: false, matches };
  return { text: flat.slice(at), cut: true, matches: matches.map((m) => ({ start: m.start - at, length: m.length })) };
}

export interface TextPart {
  readonly text: string;
  readonly match: boolean;
}

/** `matches`로 텍스트를 나눈다(순수 — innerHTML 없이 텍스트 노드·mark로 그리기 위함). */
export function splitByMatches(text: string, matches: readonly SearchMatchView[]): readonly TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of matches) {
    if (m.start < at || m.start + m.length > text.length) continue;
    if (m.start > at) parts.push({ text: text.slice(at, m.start), match: false });
    parts.push({ text: text.slice(m.start, m.start + m.length), match: true });
    at = m.start + m.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}
