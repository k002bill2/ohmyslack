import { parseBody, type Inline } from './render.js';

/** 미리보기 조각: 일반 글자 또는 인라인 코드(`--font-mono` 텍스트로 그린다). */
export interface PlainSegment {
  readonly text: string;
  readonly code?: true;
}

function inlineSegments(inline: Inline): PlainSegment[] {
  switch (inline.kind) {
    case 'code':
      return [{ text: inline.text, code: true }];
    case 'strong':
      return inline.children.flatMap(inlineSegments);
    case 'link':
      return inline.children === undefined ? [{ text: inline.text }] : inline.children.flatMap(inlineSegments);
    default:
      return [{ text: inline.text }];
  }
}

/**
 * 본문 → 평문 조각(UI_STATES §2-16-5 3줄 미리보기, §2-16-11 #6): 기존 파서로 토큰을 얻어 텍스트만 잇는다.
 * 굵게·제목·목록 기호는 버리고, 링크는 보이는 글자만, 줄·블록 경계는 공백 1개로 접는다. HTML을 만들지 않는다.
 */
export function plainSegments(body: string): readonly PlainSegment[] {
  const lines: (readonly Inline[] | PlainSegment[])[] = [];
  for (const block of parseBody(body)) {
    if (block.kind === 'paragraph') lines.push(...block.lines);
    else if (block.kind === 'heading') lines.push(block.line);
    else if (block.kind === 'list') lines.push(...block.items);
    else lines.push([{ text: block.text.replace(/\s+/g, ' '), code: true }]);
  }
  const out: PlainSegment[] = [];
  lines.forEach((line, i) => {
    if (i > 0) out.push({ text: ' ' });
    for (const part of line) {
      const segs = 'kind' in part ? inlineSegments(part) : [part];
      for (const seg of segs) out.push(seg.code === true ? seg : { text: seg.text.replace(/\s+/g, ' ') });
    }
  });
  return out;
}
