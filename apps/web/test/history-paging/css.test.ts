// @vitest-environment node
/** CMP-06 위치 보존: 브라우저 자동 스크롤 앵커(overflow-anchor 기본 auto)를 끄지 않는다 — 앵커 보정은 차이가 0이면 손대지 않는다(layout.css 계약). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../src/features/layout/layout.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = (selector: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => (m[1] ?? '').trim() === selector).map((m) => m[2] ?? '');

describe('.message-list overflow-anchor', () => {
  it('본문 목록에 overflow-anchor: none이 없다', () => {
    const body = rules('.conversation-pane > .message-list').join('\n');
    expect(body).toMatch(/overflow-y:\s*auto/);
    expect(body).not.toMatch(/overflow-anchor:\s*none/);
  });
});
