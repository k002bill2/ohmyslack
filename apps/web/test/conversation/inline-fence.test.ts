/** 한 줄 fence(``` 내용 ```)도 code 블록(Slack 관념). 선형 시간 유지(F-1). */
import { describe, expect, it } from 'vitest';
import { parseBody } from '../../src/features/conversation/render.js';

describe('한 줄 fence', () => {
  it('앞뒤 공백 포함 한 줄 → code 블록 1개(내용 trim)', () => {
    expect(parseBody('  ``` dl ```  ')).toEqual([{ kind: 'code', text: 'dl' }]);
  });
  it('내용 안 인라인 백틱 포함', () => {
    expect(parseBody('```a `b` c```')).toEqual([{ kind: 'code', text: 'a `b` c' }]);
  });
  it('빈 내용은 텍스트', () => {
    for (const body of ['``````', '```   ```']) {
      const blocks = parseBody(body);
      expect(blocks.every((b) => b.kind === 'paragraph')).toBe(true);
    }
  });
  it('위아래 문단과 섞여도 분리된다', () => {
    expect(parseBody('앞\n```x```\n뒤').map((b) => b.kind)).toEqual(['paragraph', 'code', 'paragraph']);
  });
  it('여러 줄 fence 유지, 닫히지 않은 fence는 텍스트', () => {
    expect(parseBody('```\na\nb\n```')).toEqual([{ kind: 'code', text: 'a\nb' }]);
    expect(parseBody('```\na').every((b) => b.kind === 'paragraph')).toBe(true);
  });
  it('한 줄 fence 다음 여러 줄 fence도 짝이 맞는다', () => {
    expect(parseBody('```x```\n```\na\n```')).toEqual([
      { kind: 'code', text: 'x' },
      { kind: 'code', text: 'a' },
    ]);
  });
  it('인라인 코드(백틱 1개)는 그대로', () => {
    const [b] = parseBody('`x`');
    expect(b?.kind).toBe('paragraph');
  });
  it('4,000자 ``` 반복도 200ms 미만', () => {
    const body = '```'.repeat(1333) + '`';
    const t = performance.now();
    parseBody(body);
    parseBody('```\n'.repeat(800));
    expect(performance.now() - t).toBeLessThan(200);
  });
});
