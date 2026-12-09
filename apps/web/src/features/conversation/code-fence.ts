export interface FenceEdit {
  readonly text: string;
  readonly caret: number;
}

const MARK = '```';

/**
 * 「코드 블록」 버튼의 순수 계산. 선택 없음 → 커서 자리에 `````` 쌍(가운데 커서),
 * 한 줄 선택 → 한 줄 fence, 여러 줄 선택 → 앞뒤 줄바꿈을 넣은 여러 줄 fence(커서는 닫는 fence 뒤).
 */
export function wrapCodeFence(text: string, start: number, end: number): FenceEdit {
  const before = text.slice(0, start);
  const after = text.slice(end);
  if (start === end) return { text: `${before}${MARK}${MARK}${after}`, caret: start + MARK.length };
  const selected = text.slice(start, end);
  const inner = selected.includes('\n') ? `\n${selected}\n` : selected;
  const wrapped = `${MARK}${inner}${MARK}`;
  return { text: `${before}${wrapped}${after}`, caret: start + wrapped.length };
}
