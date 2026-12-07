// @vitest-environment node
/** W-33 r1 QA P2: 긴 채널 이름에서 부제 「· 알림 꺼짐」이 말줄임에 가려지지 않는다 — 「채널 · 답글 n」만 줄고 표지는 flex none(jsdom은 CSS 미적용 — 규칙으로 본다). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../src/features/thread/thread.css', import.meta.url)), 'utf8').replace(/\s+/g, ' ');
const rule = (selector: string) => new RegExp(`(?:^|[}/]) ${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('스레드 헤더 부제 CSS (W-33 r1)', () => {
  it('부제는 flex 줄 — 말줄임은 안쪽 텍스트 span이 맡는다', () => {
    expect(rule('.thread-subtitle')).toMatch(/display: flex;/);
    expect(rule('.thread-subtitle')).toMatch(/min-width: 0;/);
    expect(rule('.thread-subtitle')).not.toMatch(/text-overflow/);
  });
  it('「채널 · 답글 n」 span: min-width 0 + overflow hidden + 말줄임', () => {
    expect(rule('.thread-subtitle-text')).toMatch(/min-width: 0;/);
    expect(rule('.thread-subtitle-text')).toMatch(/overflow: hidden;/);
    expect(rule('.thread-subtitle-text')).toMatch(/text-overflow: ellipsis;/);
  });
  it('「· 알림 꺼짐」 표지는 줄지 않는다(flex: none)', () => {
    expect(rule('.thread-mute-mark')).toMatch(/flex: none;/);
  });
  it('표지 앞 공백(「 · 알림 꺼짐」)은 flex 항목 첫머리에서 접히지 않는다(white-space: pre)', () => {
    expect(rule('.thread-mute-mark')).toMatch(/white-space: pre;/);
  });
});
