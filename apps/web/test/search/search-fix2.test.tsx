/** search-web-fix2 회귀(QA r2 D1·D2·D3, 리뷰 P3-1). 레이아웃 수치는 jsdom이 못 재므로 CSS 구조로 고정. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { existsSync, readFileSync } from 'node:fs';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import type { SearchResult, SearchSort } from '../../src/data';
import { AppShell } from '../../src/features/layout/index.js';
import { SEARCH_COPY } from '../../src/features/search';
import { memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

const read = (p: string) => readFileSync(existsSync(p) ? p : `apps/web/${p}`, 'utf8');
const css = read('src/features/search/search.css');
const layoutCss = read('src/features/layout/layout.css');
/** 줄 첫머리에서 시작하는 규칙만(다른 셀렉터의 꼬리와 혼동 금지). */
const ruleOf = (text: string, selector: string) => {
  const at = text.indexOf(`\n${selector}`);
  return at < 0 ? '' : (text.slice(at + 1).split('}')[0] ?? '');
};

let hist: MemoryHistory = createMemoryHistory('/');
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

function setup(width: number, initial = '/') {
  installViewport(width);
  hist = createMemoryHistory(initial);
  const calls: { resolve: (r: SearchResult) => void }[] = [];
  const ds = memory();
  const user = userEvent.setup();
  render(
    <AppShell
      history={hist}
      dataSource={{ ...ds, search: (_q: string, _sort: SearchSort, _cursor: string | null) => new Promise<SearchResult>((resolve) => calls.push({ resolve })) }}
    />,
  );
  const input = () => screen.getByRole('combobox', { name: SEARCH_COPY.inputLabel });
  const answer = async (i: number, r: SearchResult) => act(async () => calls[i]!.resolve(r));
  return { user, input, answer };
}
const nav = () => document.querySelector('nav .sidebar-search-nav') as HTMLAnchorElement;

describe('QA r2 D1 (AC-36) 머리·본문 열 폭 일치 — 고전 스크롤바에서도 같은 거터', () => {
  it('본문 스크롤 영역은 scrollbar-gutter: stable(결과 유무와 무관하게 거터 예약)', () => {
    expect(ruleOf(css, '.search-page-body {')).toContain('scrollbar-gutter: stable');
  });

  it('머리는 overflow visible 그대로(드롭다운 클립 조상 0) + 같은 거터를 예약하는 ::after 쌍둥이(overflow hidden·scrollbar-gutter: stable·flex none), 열은 남은 폭', () => {
    const head = ruleOf(css, '.search-page-head {');
    expect(head).toContain('overflow: visible');
    expect(head).toContain('display: flex');
    const twin = ruleOf(css, '.search-page-head::after {');
    expect(twin).toContain("content: ''");
    expect(twin).toContain('overflow: hidden');
    expect(twin).toContain('scrollbar-gutter: stable');
    expect(twin).toContain('flex: none');
    const col = ruleOf(css, '.search-page-head > .search-page-col {');
    expect(col).toContain('flex: 1 1 auto');
    expect(col).toContain('min-width: 0');
  });
});

describe('QA r2 D2 429 대기 중 「다시 시도」 비활성 모양(§2-23-4 rate_limited)', () => {
  it('검색 오류 상태의 재시도 버튼 [aria-disabled=true] = 글자 --text-muted + 테두리 --border-subtle(검색 범위 셀렉터)', async () => {
    const r = ruleOf(css, ".search-results .error-state button[aria-disabled='true']");
    expect(r).toContain('color: var(--text-muted)');
    expect(r).toContain('border-color: var(--border-subtle)');
    const { user, input, answer } = setup(1280);
    await user.click(nav());
    await user.click(input());
    await user.keyboard('회의{Enter}');
    await answer(0, { ok: false, kind: 'rate_limited', retryAfter: 30 });
    const retry = screen.getByRole('button', { name: '다시 시도' });
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.matches(".search-results .error-state button[aria-disabled='true']")).toBe(true);
  });

  it('공용 ErrorState(layout.css)의 aria-disabled 모양은 바꾸지 않는다(다른 사용처 불변)', () => {
    expect(layoutCss).not.toMatch(/\.error-state button\[aria-disabled/);
  });
});

describe('search2-back compact 검색 「뒤로」 = 진입 직전 화면(replace, 포커스 처리 없는 화면·출처 없음 = 「공간」)', () => {
  it('SEARCH2-BACK-01 대화 X → Ctrl+K → 「뒤로」 = X, 포커스 작성기, 기록 push 0(/search 항목을 replace)', async () => {
    const { user } = setup(390);
    await user.click(screen.getByRole('button', { name: 'general' }));
    expect(hist.pathname()).toBe('/c/c1');
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    const before = hist.entries();
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname()).toBe('/c/c1');
    expect(hist.entries()).toEqual([...before.slice(0, -1), '/c/c1']);
    expect(screen.queryByRole('combobox', { name: SEARCH_COPY.inputLabel })).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-composer="main"] textarea'));
  });

  it('SEARCH2-BACK-03 공간 → 검색 내비 → 결과 → 카드 → 대화 → 「뒤로」(결과) → 머리 「뒤로」 = 「공간」(대화로 되돌아가지 않음)', async () => {
    const { user, input, answer } = setup(390);
    await user.click(nav());
    await user.click(input());
    await user.keyboard('회의{Enter}');
    await answer(0, {
      ok: true,
      value: {
        hits: [{ messageId: 'm1', conversationId: 'c1', seq: 1, threadRootId: null, authorId: 'u1', createdAt: '2026-12-13T00:00:00.000Z', body: '회의 m1', matches: [{ start: 0, length: 2 }] }],
        nextCursor: null,
        total: 1,
        totalCapped: false,
      },
    });
    const card = document.querySelector('a.search-card') as HTMLAnchorElement;
    expect(card).not.toBeNull();
    await user.click(card);
    expect(hist.pathname()).toBe('/c/c1');
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname()).toBe('/search');
    const before = hist.entries();
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname()).toBe('/');
    expect(hist.entries().length).toBe(before.length);
    expect(document.activeElement).toBe(nav());
  });

  it('SEARCH2-BACK-06 /settings/members → Ctrl+K → 「뒤로」 = 「공간」(포커스 처리 없는 화면 폴백), 포커스 BODY 아님(「검색」 내비)', async () => {
    const { user } = setup(390, '/settings/members');
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname()).toBe('/');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(nav());
  });

  it('SEARCH2-BACK-07 직접 /search 진입(출처 없음) → 「뒤로」 = / replace(push 아님), 포커스 「검색」 내비', async () => {
    const { user } = setup(390, '/search');
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.entries()).toEqual(['/']);
    expect(document.activeElement).toBe(nav());
  });
});

describe('QA r3 D1\' 머리 거터 쌍둥이 = 본문과 같은 scrollbar-width(정밀 포인터 thin 11px)', () => {
  it('.search-page-head::after는 scrollbar-width를 inherit — :where(*)가 가상 요소에 매칭되지 않아 auto(15px)로 남지 않게', () => {
    const after = ruleOf(css, '.search-page-head::after');
    expect(after).toContain('scrollbar-gutter: stable');
    expect(after).toContain('scrollbar-width: inherit');
    // 본문 쪽은 base.css :where(*) 규칙을 그대로 받는다 — 본문 규칙에 별도 scrollbar-width 선언이 없어야 inherit 대상(머리)과 같은 값이다.
    expect(ruleOf(css, '.search-page-body')).not.toContain('scrollbar-width');
    expect(ruleOf(css, '.search-page-head')).not.toContain('scrollbar-width');
  });
});
