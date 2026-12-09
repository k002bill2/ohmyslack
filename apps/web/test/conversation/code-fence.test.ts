import { describe, expect, it } from 'vitest';
import { wrapCodeFence } from '../../src/features/conversation/code-fence';
import { parseBody } from '../../src/features/conversation/render';

function render(text: string, start: number, end: number) {
  const edit = wrapCodeFence(text, start, end);
  return { edit, blocks: parseBody(edit.text) };
}
const codes = (b: ReturnType<typeof parseBody>) => b.filter((x) => x.kind === 'code');
const all = (b: ReturnType<typeof parseBody>) => JSON.stringify(b);

describe('wrapCodeFence — 렌더 결과로 확인', () => {
  it('줄 가운데 한 단어 선택 → code 블록 + 앞뒤 글자 보존', () => {
    const { blocks } = render('a dl b', 2, 4);
    expect(codes(blocks)).toEqual([{ kind: 'code', text: 'dl' }]);
    expect(all(blocks)).toContain('a');
    expect(all(blocks)).toContain('b');
    expect(all(blocks)).not.toContain('```');
  });
  it('여러 줄 선택(앞뒤 글자 있음)', () => {
    const { blocks } = render('x l1\nl2 y', 2, 7);
    expect(codes(blocks)).toHaveLength(1);
    expect(all(blocks)).toContain('x');
    expect(all(blocks)).toContain('y');
    expect(all(blocks)).not.toContain('```');
  });
  it('줄 끝 커서 → 코드 블록 쌍 + caret은 쌍 가운데', () => {
    const { edit, blocks } = render('hello', 5, 5);
    expect(all(blocks)).toContain('hello');
    expect(edit.text.slice(edit.caret - 3, edit.caret + 3)).toBe('``````');
    expect(edit.text.startsWith('hello\n')).toBe(true);
  });
  it('빈 입력 커서 → 그대로 쌍, caret 3', () => {
    const { edit } = render('', 0, 0);
    expect(edit).toEqual({ text: '``````', caret: 3 });
  });
  it('줄 전체 선택 → 줄바꿈 추가 없음', () => {
    const { edit, blocks } = render('abc', 0, 3);
    expect(edit.text).toBe('```abc```');
    expect(codes(blocks)).toEqual([{ kind: 'code', text: 'abc' }]);
  });
});
