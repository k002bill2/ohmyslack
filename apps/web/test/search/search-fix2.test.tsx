/** search-web-fix2 회귀(QA r2 D1·D2·D3, 리뷰 P3-1). 레이아웃 수치는 jsdom이 못 재므로 CSS 구조로 고정. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { existsSync, readFileSync } from 'node:fs';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { browserHistory, createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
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

describe('QA r2 D3 compact 검색 「뒤로」 = 앱 안 직전 화면', () => {
  it('대화 → Ctrl+K → /search → 「뒤로」 = 처음 대화(기록 push 0, history.back)', async () => {
    const { user } = setup(390);
    await user.click(screen.getByRole('button', { name: 'general' }));
    expect(hist.pathname()).toBe('/c/c1');
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    const before = hist.entries();
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname()).toBe('/c/c1');
    expect(hist.entries()).toEqual(before);
    expect(screen.queryByRole('combobox', { name: SEARCH_COPY.inputLabel })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '#general에 메시지 작성' }));
  });

  it('직접 /search 진입(앱 안 기록 없음) → 「뒤로」 = / replace(push 아님), 포커스 「검색」 내비', async () => {
    const { user } = setup(390, '/search');
    expect(hist.pathname()).toBe('/search');
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname()).toBe('/');
    expect(hist.entries()).toEqual(['/']);
    expect(document.activeElement).toBe(nav());
  });

  it('주 경로(AC-06): 「공간」 → 「검색」 내비 → 「뒤로」 = 「공간」, 포커스 「검색」 내비', async () => {
    const { user } = setup(390);
    await user.click(nav());
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname()).toBe('/');
    expect(document.activeElement).toBe(nav());
  });

  it('가장자리: compact 스레드 열린 대화(/c/c1?thread=m1) → Ctrl+K → 「뒤로」 = 같은 스레드 주소, 포커스 body 아님', async () => {
    const { user } = setup(390, '/c/c1?thread=m1');
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname() + (hist.search?.() ?? '')).toBe('/c/c1?thread=m1');
    expect(document.activeElement).not.toBe(document.body);
  });

  it('RouteHistory.back(): 메모리 = 직전 항목 있으면 true, 없으면 false(이동 0)', () => {
    const h = createMemoryHistory('/');
    expect(h.back()).toBe(false);
    h.push('/search');
    expect(h.back()).toBe(true);
    expect(h.pathname()).toBe('/');
  });

  it('browserHistory.back(): 앱이 push한 항목(replace 뒤에도 표식 유지)이면 true, 진입 항목이면 false', () => {
    history.replaceState(null, '', '/');
    expect(browserHistory.back?.()).toBe(false);
    browserHistory.push('/search');
    browserHistory.replace('/search');
    expect(browserHistory.back?.()).toBe(true);
  });
});
