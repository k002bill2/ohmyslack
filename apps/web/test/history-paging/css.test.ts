// @vitest-environment node
/** CMP-06 이전 페이지 위치 보존: 자동 스크롤 앵커와 수동 보정이 이중으로 움직이지 않게(layout.css 계약). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../src/features/layout/layout.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => (m[1] ?? '').trim() === selector).map((m) => m[2] ?? '');

describe('.message-list overflow-anchor', () => {
  it('본문 목록은 overflow-anchor: none', () => {
    expect(rules('.conversation-pane > .message-list').join('\n')).toMatch(/overflow-anchor:\s*none/);
  });
});
