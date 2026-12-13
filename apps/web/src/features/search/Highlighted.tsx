import type { SearchMatchView } from '../../data';
import { splitByMatches } from './snippet.js';

/** 일치 구간 강조(§2-23-3): 텍스트 노드 분할 + `<mark>`. innerHTML 없음. 낭독용 별도 문구 없음(★D8). */
export function Highlighted({ text, matches }: { readonly text: string; readonly matches: readonly SearchMatchView[] }) {
  return (
    <>
      {splitByMatches(text, matches).map((part, i) =>
        part.match ? (
          <mark key={i} className="search-mark">
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </>
  );
}
