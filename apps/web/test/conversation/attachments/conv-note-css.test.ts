// @vitest-environment node
/**
 * 보조 줄(G-195·G-203·G-204) 한국어 줄바꿈(QA P3-3, UI_STATES §2-21-5): 390·320 폭에서 「할 수 있습니 / 다」처럼 어절 중간이 끊겼다.
 * 어절 단위(keep-all)로 바꾸되 공백 없는 긴 토큰은 넘치지 않게 끊는다(overflow-wrap: anywhere). jsdom은 CSS 미적용이라 규칙으로 본다.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../../src/features/conversation/attachments/doc-preview.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ');

describe('FR-OPS-10 보조 줄 줄바꿈(QA P3-3)', () => {
  it('.doc-preview-conv-note는 어절 단위로 줄바꿈하고 긴 토큰만 끊는다', () => {
    const rule = /\.doc-preview-conv-note \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/word-break: ?keep-all/);
    expect(rule).toMatch(/overflow-wrap: ?anywhere/);
  });
});
