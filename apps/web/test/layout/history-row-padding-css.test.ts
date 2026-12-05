// @vitest-environment node
/**
 * 「대화의 시작」·이력 상태 행 좌우 여백 CSS 계약: 형제 행(.msg-item·.date-separator)처럼 화면 끝에 붙지 않는다.
 * jsdom은 레이아웃이 없어 소스 규칙만 고정한다. AppShell.tsx import 순(layout.css → refresh.css)대로 읽는다.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(fileURLToPath(new URL(`../../src/features/layout/${name}`, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const css = read('layout.css') + '\n' + read('refresh.css');

type Rule = { selectors: string[]; body: string };
const rules: Rule[] = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: (m[1] ?? '').split(',').map((s) => s.trim()),
  body: m[2] ?? '',
}));
const decl = (body: string, prop: string) => new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`).exec(body)?.[1]?.trim();
/** 선택자별 마지막 선언(캐스케이드 승자 근사 — 같은 특이도 규칙은 소스 순). */
const winner = (selector: string, prop: string) => rules.filter((r) => r.selectors.includes(selector)).map((r) => decl(r.body, prop)).filter(Boolean).at(-1);

const ROWS = ['.message-history-status', '.message-history-start'] as const;
const compact = (row: string) => `.app-shell[data-layout='compact'] ${row}`;

describe('이력 상태·대화의 시작 행 좌우 여백', () => {
  it('실패 행: 안쪽 .error-state의 가로 padding을 0으로 — li 여백과 겹치지 않고 세로 padding은 건드리지 않는다', () => {
    const sel = '.message-history-status .error-state';
    const mine = rules.filter((r) => r.selectors.includes(sel));
    expect(winner(sel, 'padding-inline')).toBe('0');
    for (const r of mine) expect(r.body).not.toMatch(/(?:^|[;\s])padding\s*:|padding-(?:block|top|bottom)/);
  });
  it('wide/medium: 두 행 모두 padding-inline: var(--space-4)', () => {
    for (const row of ROWS) expect(winner(row, 'padding-inline')).toBe('var(--space-4)');
  });
  it('compact: 두 행 모두 시작 여백이 메시지 열(--msg-gutter)이고 새 메시지 구분선과 같다', () => {
    const divider = winner(compact('.new-messages-divider'), 'padding-inline-start');
    expect(divider).toBe('var(--msg-gutter)');
    for (const row of ROWS) expect(winner(compact(row), 'padding-inline-start')).toBe(divider);
  });
  it('세로 padding은 선언하지 않는다 — 상태 행 높이·세로 리듬 유지', () => {
    const touching = rules.filter((r) => r.selectors.some((s) => ROWS.some((row) => s === row || s === compact(row))));
    expect(touching.length).toBeGreaterThan(0);
    for (const r of touching) expect(r.body).not.toMatch(/(?:^|[;\s])padding\s*:|padding-(?:block|top|bottom)/);
  });
});
