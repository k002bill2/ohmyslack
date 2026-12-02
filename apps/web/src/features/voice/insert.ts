/**
 * 받아쓴 텍스트 삽입(U §2-17-4) — 순수 함수. 시작 시점 캐럿(또는 선택 영역)에 넣고 앞뒤 초안은 그대로 둔다.
 * 앞 글자가 공백·줄바꿈이 아니면 공백 1개를 앞에, 뒤 글자가 공백·줄바꿈·문장부호가 아니면 공백 1개를 뒤에 붙인다.
 * 받아쓴 텍스트가 trim 후 비면 아무것도 바꾸지 않는다(선택 영역도 지우지 않음).
 */

export interface InsertResult {
  readonly text: string;
  /** 삽입한 텍스트(뒤 공백 제외) 끝 위치 — 다음 조각·캐럿 이동 기준. */
  readonly caret: number;
}

const TRAILING_OK = /[\s.,!?…)\]}'"」』:;]/u;

export function insertTranscript(text: string, selStart: number, selEnd: number, transcript: string): InsertResult {
  const start = Math.max(0, Math.min(selStart, text.length));
  const end = Math.max(start, Math.min(selEnd, text.length));
  const spoken = transcript.trim();
  if (spoken === '') return { text, caret: start };
  const before = text.slice(0, start);
  const after = text.slice(end);
  const lead = before === '' || /\s$/u.test(before) ? '' : ' ';
  const first = after.charAt(0);
  const trail = after === '' || TRAILING_OK.test(first) ? '' : ' ';
  const inserted = `${lead}${spoken}`;
  return { text: `${before}${inserted}${trail}${after}`, caret: start + inserted.length };
}
