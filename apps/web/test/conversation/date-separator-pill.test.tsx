/** CMP-10 DateSeparator 「가로선 + 가운데 알약」(UI_STATES §2-4). aria-label·알약 마크업은 렌더로, 선 규칙은 CSS 소스 계약으로 본다(jsdom은 CSS 미적용). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DateSeparator } from '../../src/features/conversation/index.js';

afterEach(cleanup);

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
const now = new Date('2026-11-08T12:00:00');

describe('DateSeparator 마크업', () => {
  it('오늘: 알약 span이 두 글자 span을 감싸고 aria-label이 화면 문구와 같다', () => {
    render(<ul><DateSeparator at="2026-11-08T01:00:00" now={now} /></ul>);
    const sep = screen.getByRole('separator');
    expect(sep.getAttribute('aria-label')).toBe('오늘 11월 8일 일요일');
    const pill = sep.querySelector('.date-separator-pill');
    expect(pill).not.toBeNull();
    expect(pill?.querySelector('.date-separator-day')?.textContent).toBe('오늘');
    expect(pill?.querySelector('.date-separator-weekday')?.textContent).toBe('11월 8일 일요일');
    expect(sep.children).toHaveLength(1);
  });
  it('과거 날짜: aria-label은 「YYYY-MM-DD 요일」', () => {
    render(<ul><DateSeparator at="2026-10-30T10:00:00" now={now} /></ul>);
    expect(screen.getByRole('separator').getAttribute('aria-label')).toBe('2026-10-30 금요일');
  });
});

describe('DateSeparator CSS 계약', () => {
  const conv = read('../../src/features/conversation/conversation.css');
  const refresh = read('../../src/features/layout/refresh.css');
  it('양쪽 선: ::before/::after 1px border-top, 알약 nowrap', () => {
    expect(conv).toMatch(/\.date-separator::before, \.date-separator::after \{[^}]*flex: 1 1 auto;[^}]*min-width: 0;[^}]*border-top: 1px solid var\(--border\);/);
    expect(conv).toMatch(/\.date-separator-pill \{[^}]*white-space: nowrap;/);
  });
  it('compact 비대칭 패딩 규칙은 NewMessagesDivider만', () => {
    const m = refresh.match(/([^{}]*)\{ padding-inline-start: var\(--msg-gutter\); \}/g) ?? [];
    const joined = m.join(' ');
    expect(joined).toContain(".new-messages-divider");
    expect(joined).not.toContain('.date-separator');
  });
});
