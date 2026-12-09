import { describe, expect, it } from 'vitest';
import { cutUtf8 } from '../../src/modules/attachments/preview-cut.js';

/** 미리보기 본문 자르기(TRD §6-1-2, S2 `/render`가 재사용): 상한 안에서 UTF-8 문자를 쪼개지 않는다. */
describe('cutUtf8', () => {
  it('상한보다 짧거나 같으면 그대로다', () => {
    const bytes = Buffer.from('abc가');
    expect(cutUtf8(bytes, 100)).toEqual(bytes);
    expect(cutUtf8(bytes, bytes.length)).toEqual(bytes);
  });

  it('ASCII는 상한 바이트에서 자른다', () => {
    expect(cutUtf8(Buffer.from('abcdef'), 4).toString('utf8')).toBe('abcd');
  });

  it('문자가 상한에서 정확히 끝나면 그 문자까지 남긴다', () => {
    const bytes = Buffer.from('ab가나');
    expect(cutUtf8(bytes, 5).toString('utf8')).toBe('ab가');
  });

  it.each([
    ['2바이트', 'aé', 2, 'a'],
    ['3바이트(1 바이트 걸침)', 'a가', 2, 'a'],
    ['3바이트(2 바이트 걸침)', 'a가', 3, 'a'],
    ['4바이트(1 바이트 걸침)', 'a😀', 2, 'a'],
    ['4바이트(3 바이트 걸침)', 'a😀', 4, 'a'],
  ] as const)('%s 문자 안에서 잘리면 그 문자를 통째로 뺀다', (_label, text, max, expected) => {
    const out = cutUtf8(Buffer.from(text), max);
    expect(out.toString('utf8')).toBe(expected);
    expect(out.toString('utf8')).not.toContain('\u{FFFD}');
  });
});
