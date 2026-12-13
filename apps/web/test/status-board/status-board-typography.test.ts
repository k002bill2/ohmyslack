import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, '../../src/features/status-board/status-board.css'), 'utf8');

/** 선택자 목록(쉼표 묶음)에 selector가 들어 있는 모든 규칙 본문 — 들여쓴(@media 안) 규칙 포함. */
function ruleBody(selector: string, source: string = css): string {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const bodies = [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => (m[1] ?? '').split(',').some((s) => s.trim() === selector))
    .map((m) => m[2] ?? '');
  if (bodies.length === 0) throw new Error(`rule not found: ${selector}`);
  return bodies.join('\n');
}

describe('status-board 글자 단계 (stboard-font · STBOARD-AC-17)', () => {
  it('/status label은 --text-md이고 줄 수·높이 제한이 없다', () => {
    const body = ruleBody('.status-row-label');
    expect(body).toContain('font-size: var(--text-md)');
    expect(body).not.toMatch(/line-clamp|max-block-size|max-height/);
  });

  it('/status detail·group 소제목은 --text-sm', () => {
    expect(ruleBody('.status-row-detail')).toContain('font-size: var(--text-sm)');
    expect(ruleBody('.status-group-title')).toContain('font-size: var(--text-sm)');
  });

  it('레이어 안 label은 사이드바 행과 같은 --text-sm이고 2줄 clamp를 유지한다', () => {
    const body = ruleBody('.status-layer .status-row-label');
    expect(body).toContain('font-size: var(--text-sm)');
    expect(body).toContain('-webkit-line-clamp: 2');
  });

  it('compact 머리 칩 수는 --text-md', () => {
    expect(ruleBody('.conversation-status-count')).toContain('font-size: var(--text-md)');
  });
});
