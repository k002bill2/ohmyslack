/** CMP-44 메시지 검색 화면(UI_STATES §2-23-14 SEARCH-AC). 가짜 검색 함수로 요청 수·늦은 응답을 센다. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { existsSync, readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import { AppShell } from '../../src/features/layout/index.js';
import type { SearchHitEntry, SearchResult, SearchSort, Space } from '../../src/data';
import { createSearchSession, SEARCH_COPY, SearchResults } from '../../src/features/search';
import { MESSAGE_ANCHOR_COPY, SHORTCUT_ROWS } from '../../src/ui/copy.js';
import { ANCHOR_GRACE_MS } from '../../src/features/layout/message-anchor.js';
import { memory, T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

let hist: MemoryHistory = createMemoryHistory('/');
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

type Call = { q: string; sort: SearchSort; cursor: string | null; resolve: (r: SearchResult) => void };
const hit = (id: string, extra: Partial<SearchHitEntry> = {}): SearchHitEntry => ({
  messageId: id, conversationId: 'c1', seq: 1, threadRootId: null, authorId: 'u1', createdAt: T0, body: `회의 ${id}`, matches: [{ start: 0, length: 2 }], ...extra,
});
const page = (hits: SearchHitEntry[], extra: { nextCursor?: string | null; total?: number; totalCapped?: boolean } = {}): SearchResult => ({
  ok: true, value: { hits, nextCursor: extra.nextCursor ?? null, total: extra.total ?? hits.length, totalCapped: extra.totalCapped ?? false },
});

function setup(width = 1280, spaces?: Space[], initial = '/') {
  installViewport(width);
  hist = createMemoryHistory(initial);
  const calls: Call[] = [];
  const ds = spaces === undefined ? memory() : memory({ spaces });
  const user = userEvent.setup();
  render(<AppShell history={hist} dataSource={{ ...ds, search: (q: string, sort: SearchSort, cursor: string | null) => new Promise<SearchResult>((resolve) => calls.push({ q, sort, cursor, resolve })) }} />);
  const input = () => screen.getByRole('combobox', { name: SEARCH_COPY.inputLabel });
  const answer = async (i: number, r: SearchResult) => act(async () => calls[i]!.resolve(r));
  /** 「검색」 내비로 /search 페이지(입력이 페이지 머리에만 있다 — page-spec). 이미 페이지면 그대로. */
  const openPage = async () => {
    if (screen.queryByRole('combobox', { name: SEARCH_COPY.inputLabel }) === null) await user.click(nav());
  };
  const search = async (q: string) => {
    await openPage();
    await user.click(input());
    await user.keyboard(`${q}{Enter}`);
  };
  return { user, calls, input, answer, search, openPage };
}
const nav = () => document.querySelector('nav .sidebar-search-nav') as HTMLAnchorElement;
const h1 = () => screen.getByRole('heading', { level: 1, name: /검색/ });
const results = () => document.querySelector('.search-results') as HTMLElement;
const links = () => [...document.querySelectorAll<HTMLAnchorElement>('.search-link')];
const announced = (text: string) => [...document.querySelectorAll('[aria-live="polite"]')].some((el) => el.textContent === text);
const CSS_PATH = 'src/features/search/search.css';
const css = readFileSync(existsSync(CSS_PATH) ? CSS_PATH : `apps/web/${CSS_PATH}`, 'utf8');
const REFRESH_PATH = 'src/features/layout/refresh.css';
const refreshCss = readFileSync(existsSync(REFRESH_PATH) ? REFRESH_PATH : `apps/web/${REFRESH_PATH}`, 'utf8');
/** 줄 첫머리에서 시작하는 규칙(다른 셀렉터의 꼬리와 혼동 금지). */
const rule = (selector: string, text = css) => text.slice(text.indexOf(`\n${selector} {`) + 1).split('}')[0] ?? '';
const PAGE_INPUT = { spaces: [], titleOf: (s: Space) => s.name, onSearch: () => undefined, onPickSpace: () => undefined };

describe('CMP-44 「검색」 내비·검색 페이지 입력·드롭다운(§2-23-1·2, page-spec)', () => {
  it('SEARCH-AC-01 펼친 사이드바: 「이동…」·전환기·사이드바 안 combobox 0, .sidebar-actions 첫 대화형 요소 = a[href=/search] 「검색」(단축키, /search에서 aria-current), 페이지 입력 = search landmark 안 combobox(maxlength 없음)', async () => {
    const { user, input } = setup(1280);
    expect(document.querySelector('.sidebar-jump')).toBeNull();
    expect(screen.queryByText('이동…')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('nav [role="combobox"]')).toBeNull();
    const first = document.querySelector('.sidebar-actions')?.querySelector('input, button, a');
    expect(first?.matches('a[href="/search"]')).toBe(true);
    expect(first?.textContent).toBe(SEARCH_COPY.openButton);
    expect(first?.getAttribute('aria-keyshortcuts')).toBe('Control+K Meta+K');
    expect(first?.hasAttribute('aria-current')).toBe(false);
    await user.click(first as HTMLElement);
    expect(hist.pathname()).toBe('/search');
    expect(nav().getAttribute('aria-current')).toBe('page');
    expect(input().matches('input[type="search"]')).toBe(true);
    expect(input().getAttribute('aria-keyshortcuts')).toBe('Control+K Meta+K');
    expect(input().hasAttribute('maxlength')).toBe(false);
    expect(input().closest('[role="search"]')?.closest('main')).not.toBeNull();
    expect(screen.getAllByRole('search')).toHaveLength(1);
  });

  it('SEARCH-AC-02 SEARCH-AC-03 (QA 측정 대체) 구조: 「검색」 내비 = .sidebar-saved 치수, 페이지 입력 40/44px·테두리 --border·면 --bg-app, 키캡 0(kbd에 K·.search-keys·.sidebar-jump-keys 없음)·aria-keyshortcuts 유지', async () => {
    expect(rule('.search-box')).toContain('min-height: 40px');
    expect(rule('.search-box')).toContain('border: 1px solid var(--border)');
    expect(rule('.search-box')).toContain('background: var(--bg-app)');
    expect(rule("[data-layout='compact'] .search-box")).toContain('min-height: 44px');
    expect(css).not.toContain('.search-keys');
    expect(css).not.toContain('.sidebar-jump-keys');
    expect(refreshCss).not.toContain('.sidebar-jump-keys');
    const { user, input } = setup(1280);
    expect(nav().classList.contains('sidebar-saved')).toBe(true);
    const noKeycap = () => {
      expect(document.querySelectorAll('.search-keys, .sidebar-jump-keys')).toHaveLength(0);
      expect([...document.querySelectorAll('kbd')].filter((k) => k.textContent?.includes('K'))).toHaveLength(0);
    };
    noKeycap();
    await user.click(nav());
    await user.keyboard('회의');
    noKeycap();
    expect(input().getAttribute('aria-keyshortcuts')).toBe('Control+K Meta+K');
    expect(nav().getAttribute('aria-keyshortcuts')).toBe('Control+K Meta+K');
  });

  it('SEARCH-AC-04 대화에서 Ctrl+K(body·작성기) → /search push 1회·입력 포커스·전체 선택·드롭다운 열림, /search에서 다시 Ctrl+K → 경로·기록 변화 0, 모달 열림·조합 중 → 변화 0', async () => {
    const { user, input, openPage } = setup(1280);
    await openPage();
    await user.click(input());
    await user.keyboard('abc');
    const general = () => screen.getByRole('button', { name: 'general' });
    const composer = () => screen.getByRole('textbox', { name: '#general에 메시지 작성' });
    for (const from of [() => (document.activeElement as HTMLElement).blur(), () => composer().focus()]) {
      await user.click(general());
      expect(hist.pathname()).toBe('/c/c1');
      const before = hist.entries().length;
      from();
      await user.keyboard('{Control>}k{/Control}');
      expect(hist.pathname()).toBe('/search');
      expect(hist.entries().length).toBe(before + 1);
      expect(document.activeElement).toBe(input());
      expect([(input() as HTMLInputElement).selectionStart, (input() as HTMLInputElement).selectionEnd]).toEqual([0, 3]);
      expect(input().getAttribute('aria-expanded')).toBe('true');
    }
    const entries = hist.entries().length;
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    expect(hist.entries().length).toBe(entries);
    expect([(input() as HTMLInputElement).selectionStart, (input() as HTMLInputElement).selectionEnd]).toEqual([0, 3]);
    await user.click(general());
    composer().focus();
    fireEvent.keyDown(document.activeElement as Element, { key: 'k', ctrlKey: true, isComposing: true, keyCode: 229 });
    expect(document.activeElement).toBe(composer());
    expect(hist.pathname()).toBe('/c/c1');
    await user.keyboard('{Control>}/{/Control}');
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/c/c1');
  });

  it('SEARCH-AC-05 접힌 사이드바: 「검색」 링크 아이콘(이름·title 「검색」) → /search·페이지 입력 포커스, .search-popover 0', async () => {
    const { user, input } = setup(1280);
    await user.click(screen.getByRole('button', { name: '사이드바 접기' }));
    expect(screen.queryByRole('combobox')).toBeNull();
    const link = screen.getByRole('link', { name: SEARCH_COPY.openButton });
    expect(link).toBe(nav());
    expect(link.getAttribute('title')).toBe(SEARCH_COPY.openButton);
    expect(rule(".sidebar[data-collapsed='true'] .sidebar-saved", refreshCss)).toContain('min-width: 40px');
    await user.click(link);
    expect(hist.pathname()).toBe('/search');
    expect(document.activeElement).toBe(input());
    expect(nav().getAttribute('aria-current')).toBe('page');
    expect(document.querySelector('.search-popover')).toBeNull();
    await user.keyboard('ge{Escape}{Escape}{Escape}');
    expect(document.activeElement).toBe(input());
    expect(hist.pathname()).toBe('/search');
  });

  it('SEARCH-AC-06 compact 390: 「공간」 머리 검색 아이콘 0, 내비 행 「검색」 → /search·입력 포커스, 「뒤로」가 입력 왼쪽 같은 줄, Ctrl+K → 전체 선택, 「뒤로」 → 「공간」·포커스 「검색」 내비 행', async () => {
    const { user, input } = setup(390);
    expect(within(document.querySelector('.sidebar-header') as HTMLElement).queryByRole('button', { name: SEARCH_COPY.openButton })).toBeNull();
    expect(rule("[data-layout='compact'] .sidebar-saved", refreshCss)).toContain('min-height: 44px');
    await user.click(nav());
    expect(hist.pathname()).toBe('/search');
    expect(document.activeElement).toBe(input());
    const back = screen.getByRole('button', { name: '뒤로' });
    expect(back.parentElement).toBe(input().closest('.search-box')?.parentElement);
    expect(back.compareDocumentPosition(input()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.keyboard('회의');
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Control>}k{/Control}');
    expect(document.activeElement).toBe(input());
    expect((input() as HTMLInputElement).selectionEnd).toBe(2);
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(document.activeElement).toBe(nav());
  });

  it('SEARCH-AC-07 공백만 → 닫힘·옵션 0, 「회의」 → 옵션 0 = showResults, 활성 기본', async () => {
    const { user, input, openPage } = setup(1280);
    await openPage();
    await user.click(input());
    await user.keyboard('  ');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    await user.clear(input());
    await user.keyboard('회의');
    const [first] = screen.getAllByRole('option');
    expect(first?.textContent).toContain(SEARCH_COPY.showResults('회의'));
    expect(input().getAttribute('aria-activedescendant')).toBe(first?.id);
  });

  it('SEARCH-AC-08 대화 제안: 일치 7개 → 사이드바 순서 앞 5개 + 「채널」/「DM」, 일치 0 → 그룹 라벨 0·옵션 1개', async () => {
    const sp = (id: string, kind: 'channel' | 'dm', name: string): Space => ({ id, kind, name, unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 });
    const spaces = [sp('d1', 'dm', 'ann'), sp('c1', 'channel', 'a1'), sp('c2', 'channel', 'a2'), sp('d2', 'dm', 'bab'), sp('c3', 'channel', 'a3'), sp('c4', 'channel', 'a4'), sp('c5', 'channel', 'a5')];
    const { user, input, openPage } = setup(1280, spaces);
    await openPage();
    await user.click(input());
    await user.keyboard('a');
    const opts = screen.getAllByRole('option');
    expect(opts.slice(1).map((o) => o.textContent)).toEqual(['a1채널', 'a2채널', 'a3채널', 'a4채널', 'a5채널']);
    expect(screen.getByText(SEARCH_COPY.suggestionsGroup, { selector: '[role="presentation"]' })).toBeTruthy();
    await user.keyboard('zzz');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.queryByText(SEARCH_COPY.suggestionsGroup, { selector: '[role="presentation"]' })).toBeNull();
  });

  it('SEARCH-AC-09 ↓ 2회 → 옵션 2, 끝에서 ↓ 변화 0, 대화 Enter → 작성기·입력 비움·검색 요청 0·기록 수 변화 0(/search replace ★D13)', async () => {
    const { user, input, calls, openPage } = setup(1280);
    await openPage();
    const entries = hist.entries().length;
    await user.click(input());
    await user.keyboard('e{ArrowDown}{ArrowDown}');
    const opts = screen.getAllByRole('option');
    expect(input().getAttribute('aria-activedescendant')).toBe(opts[2]?.id);
    await user.keyboard('{ArrowDown}');
    expect(input().getAttribute('aria-activedescendant')).toBe(opts[2]?.id);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '#dev에 메시지 작성' }));
    expect(hist.pathname()).toBe('/c/c2');
    expect(hist.entries().length).toBe(entries);
    expect(hist.entries()).not.toContain('/search');
    expect(calls).toHaveLength(0);
    await user.click(nav());
    expect((input() as HTMLInputElement).value).toBe('');
  });

  it('SEARCH-AC-10 옵션 0 Enter → 검색 1회(q·relevance·cursor 없음), 경로 /search(검색어 URL·history.state에 없음), 포커스 h1', async () => {
    const { calls, search } = setup(1280);
    await search('회의');
    expect(calls.map(({ q, sort, cursor }) => ({ q, sort, cursor }))).toEqual([{ q: '회의', sort: 'relevance', cursor: null }]);
    expect(hist.pathname() + (hist.search?.() ?? '') + (hist.hash?.() ?? '')).toBe('/search');
    expect(hist.entries().some((e) => e.includes('회의') || e.includes('%'))).toBe(false);
    expect(document.activeElement).toBe(h1());
    expect(results().dataset['state']).toBe('loading');
  });

  it('SEARCH-AC-11 IME: 조합 중 Enter 요청 0, compositionend 직후 Enter 요청 0, 그 뒤 Enter 요청 1', async () => {
    const { user, input, calls, openPage } = setup(1280);
    await openPage();
    await user.click(input());
    await user.keyboard('회의');
    fireEvent.compositionStart(input());
    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 229, isComposing: true });
    fireEvent.compositionEnd(input());
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(calls).toHaveLength(0);
    fireEvent.keyUp(input(), { key: 'Enter' });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(calls).toHaveLength(1);
  });

  it('SEARCH-AC-12 Esc(열림) → 닫힘·값 유지, 다시 Esc → 값 비움, 포커스 입력 유지, 옵션 클릭은 blur 없이 Enter와 같음', async () => {
    const { user, input, calls, openPage } = setup(1280);
    await openPage();
    await user.click(input());
    await user.keyboard('회의{Escape}');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect((input() as HTMLInputElement).value).toBe('회의');
    await user.keyboard('{Escape}');
    expect((input() as HTMLInputElement).value).toBe('');
    expect(document.activeElement).toBe(input());
    await user.keyboard('회의');
    const option = screen.getAllByRole('option')[0] as HTMLElement;
    expect(fireEvent.pointerDown(option)).toBe(false);
    expect(fireEvent.mouseDown(option)).toBe(false);
    fireEvent.click(option);
    expect(calls).toHaveLength(1);
  });

  it('SEARCH-AC-13 입력하는 동안(Enter 전) 검색 요청 0', async () => {
    const { user, input, calls, openPage } = setup(1280);
    await openPage();
    await user.click(input());
    await user.keyboard('회의록 공유 일정{ArrowDown}{ArrowUp}');
    expect(calls).toHaveLength(0);
  });
});

describe('CMP-44 결과 화면(§2-23-3·4)', () => {
  it('SEARCH-AC-14 2xx total=42 → 「42건」·낭독 1회, total_capped → 「1,000건 이상」·announceCapped', async () => {
    const { answer, search } = setup(1280);
    await search('회의');
    await answer(0, page([hit('m1')], { total: 42 }));
    expect(screen.getByText(SEARCH_COPY.count(42))).toBeTruthy();
    expect(announced(SEARCH_COPY.announce(42))).toBe(true);
    await search('{Control>}a{/Control}일정');
    await answer(1, page([hit('m2')], { total: 1000, totalCapped: true }));
    expect(screen.getByText('1,000건 이상')).toBeTruthy();
    expect(announced(SEARCH_COPY.announceCapped())).toBe(true);
  });

  it('SEARCH-AC-15 카드 = 링크 1개, href(답글이면 ?thread=), 메타 한 줄 DOM 순서 작성자 → 「채널 · 이름」/「DM · 이름」(답글 「스레드 답글」) → <time datetime>, 대화 표기가 먼저 줄고 시각은 줄지 않음', async () => {
    const { answer, search } = setup(1280);
    await search('회의');
    await answer(0, page([hit('m1'), hit('r1', { threadRootId: 'm1' }), hit('m9', { conversationId: 'd1' })]));
    const rows = [...document.querySelectorAll('.search-item')];
    expect(rows.map((r) => r.querySelectorAll('a, button').length)).toEqual([1, 1, 1]);
    expect(links().map((a) => a.getAttribute('href'))).toEqual(['/c/c1#message-m1', '/c/c1?thread=m1#message-r1', '/c/d1#message-m9']);
    const meta = (a: HTMLAnchorElement | undefined) => [...(a?.querySelector('.search-meta')?.children ?? [])].map((el) => el.className);
    expect(meta(links()[0])).toEqual(['search-author', 'search-where', 'search-time']);
    expect(links()[0]?.querySelector('.search-where')?.textContent).toBe('채널 · general');
    expect(links()[1]?.querySelector('.search-where')?.textContent).toBe('채널 · general · 스레드 답글');
    expect(links()[2]?.querySelector('.search-where')?.textContent).toBe('DM · 홍길동');
    expect(links()[0]?.querySelector('time')?.getAttribute('datetime')).toBe(T0);
    expect(links().every((a) => a.classList.contains('search-card'))).toBe(true);
    expect(rule('.search-meta')).toContain('white-space: nowrap');
    expect(rule('.search-where')).toContain('flex: 1 1 0');
    expect(rule('.search-where')).toContain('text-overflow: ellipsis');
    expect(rule('.search-time')).toContain('flex: none');
  });

  it('SEARCH-AC-16 강조: mark 1개 textContent 「회의」(텍스트 노드 분할), 120자 뒤 일치 → 「…」로 시작, mark 토큰(600·--warning-bg·--warning-text 막대)', async () => {
    const { answer, search } = setup(1280);
    await search('회의');
    const long = `${'가나다 '.repeat(30)}회의 끝`;
    await answer(0, page([hit('m1', { body: '가나다 회의 라', matches: [{ start: 4, length: 2 }] }), hit('m2', { body: long, matches: [{ start: long.indexOf('회의'), length: 2 }] })]));
    const [first, second] = [...document.querySelectorAll<HTMLElement>('.search-body')];
    expect([...first!.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['회의']);
    expect([...first!.childNodes].map((n) => n.nodeType)).toEqual([Node.TEXT_NODE, Node.ELEMENT_NODE, Node.TEXT_NODE]);
    expect(second!.textContent?.startsWith(SEARCH_COPY.ellipsis)).toBe(true);
    expect(second!.querySelector('mark')?.textContent).toBe('회의');
    expect(rule('.search-mark')).toContain('font-weight: 600');
    expect(rule('.search-mark')).toContain('background: var(--warning-bg)');
    expect(rule('.search-mark')).toContain('box-shadow: inset 0 -2px 0 var(--warning-text)');
  });

  it('SEARCH-AC-17 (QA 측정 대체) 구조: 본문 3줄 clamp(-webkit-line-clamp 3 + max-block-size 폴백)', () => {
    expect(rule('.search-body')).toContain('-webkit-line-clamp: 3');
    expect(rule('.search-body')).toContain('max-block-size: calc(3 * var(--leading-body) * 1em)');
  });

  it('SEARCH-AC-18 「최신순」 → sort=newest 첫 페이지 1회·aria-pressed·포커스 유지, 같은 버튼 요청 0, 늦은 이전 정렬 응답 무시', async () => {
    const { user, calls, answer, search } = setup(1280);
    await search('회의');
    await answer(0, page([hit('r-1')]));
    const newest = screen.getByRole('button', { name: SEARCH_COPY.sortNewest });
    await user.click(newest);
    expect(calls[1]).toMatchObject({ q: '회의', sort: 'newest', cursor: null });
    expect(newest.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(newest);
    await user.click(newest);
    expect(calls).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: SEARCH_COPY.sortRelevance }));
    expect(calls[2]).toMatchObject({ sort: 'relevance' });
    await answer(2, page([hit('rel-2')]));
    await answer(1, page([hit('late-newest')]));
    expect(links().map((a) => a.closest('li')?.getAttribute('data-search-id'))).toEqual(['rel-2']);
  });

  it('SEARCH-AC-19 「더 보기」(next_cursor c1) → cursor=c1 1회, 덧붙음, 요약 수 불변, 포커스 새 첫 행, next_cursor=null → 버튼 0', async () => {
    const { user, calls, answer, search } = setup(1280);
    await search('회의');
    await answer(0, page([hit('m1')], { nextCursor: 'c1', total: 2 }));
    await user.click(screen.getByRole('button', { name: SEARCH_COPY.more }));
    expect(calls[1]).toMatchObject({ q: '회의', sort: 'relevance', cursor: 'c1' });
    await answer(1, page([hit('m2')], { total: 99 }));
    expect(links()).toHaveLength(2);
    expect(screen.getByText(SEARCH_COPY.count(2))).toBeTruthy();
    expect(document.activeElement).toBe(links()[1]);
    expect(screen.queryByRole('button', { name: SEARCH_COPY.more })).toBeNull();
  });

  it('SEARCH-AC-20 SEARCH-RACE-c compact: 결과 → 대화 → 「뒤로」 → 요청 0, 같은 행·정렬, 포커스 연 행', async () => {
    const { user, calls, answer, input } = setup(390);
    await user.click(nav());
    await user.click(input());
    await user.keyboard('회의{Enter}');
    await answer(0, page([hit('m1'), hit('m2')]));
    await user.click(links()[1]!);
    expect(hist.pathname()).toBe('/c/c1');
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname()).toBe('/search');
    expect(calls).toHaveLength(1);
    expect(links()).toHaveLength(2);
    expect(document.activeElement).toBe(links()[1]);
  });

  it('SEARCH-AC-21 0건 → G-234·「검색 칸으로 이동」(입력 포커스), 400 → invalid alert·「다시 시도」 0, 실패 → failed·「다시 시도」(요청 +1, 포커스 h1)', async () => {
    const { user, calls, answer, search, input } = setup(1280);
    await search('없음');
    await answer(0, page([]));
    expect(results().dataset['state']).toBe('empty');
    expect(screen.getByRole('heading', { level: 2, name: SEARCH_COPY.emptyTitle('없음') })).toBeTruthy();
    expect(announced(SEARCH_COPY.announceNone)).toBe(true);
    await user.click(screen.getByRole('button', { name: SEARCH_COPY.focusInput }));
    expect(document.activeElement).toBe(input());
    await user.keyboard('{Enter}');
    await answer(1, { ok: false, kind: 'invalid' });
    expect(screen.getByRole('alert').textContent).toContain(SEARCH_COPY.invalid);
    expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
    await user.click(input());
    await user.keyboard('{Enter}');
    await answer(2, { ok: false, kind: 'failed', cause: 'network' });
    expect(screen.getByRole('alert').textContent).toContain(SEARCH_COPY.failed('서버에 연결하지 못했습니다.'));
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(calls).toHaveLength(4);
    expect(document.activeElement).toBe(h1());
  });

  it('SEARCH-AC-22 429 Retry-After 30 → rateLimited(30)·「다시 시도」 aria-disabled(요청 0), 없음 → rateLimitedNoWait', async () => {
    const { user, calls, answer, search } = setup(1280);
    await search('회의');
    await answer(0, { ok: false, kind: 'rate_limited', retryAfter: 30 });
    expect(results().dataset['state']).toBe('rate_limited');
    expect(screen.getByRole('alert').textContent).toContain(SEARCH_COPY.rateLimited(30));
    const retry = screen.getByRole('button', { name: '다시 시도' });
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    await user.click(retry);
    expect(calls).toHaveLength(1);
  });

  it('SEARCH-AC-23 계약 위반 → G-235 contract, 결과 행 0', async () => {
    const { answer, search } = setup(1280);
    await search('회의');
    await answer(0, { ok: false, kind: 'contract' });
    expect(screen.getByRole('alert').textContent).toContain(SEARCH_COPY.contract);
    expect(links()).toHaveLength(0);
  });

  it('SEARCH-AC-24 대화 목록에 없는 conversation_id → 「알 수 없는 대화」·정상 href, 목록 도착 후 이름(요청 0)', async () => {
    const calls: unknown[] = [];
    const session = createSearchSession({ search: () => { calls.push(1); return Promise.resolve(page([hit('m1', { conversationId: 'zz' })])); }, announce: () => undefined });
    session.run('회의');
    await act(async () => undefined);
    const props = { session, input: PAGE_INPUT, onOpen: () => undefined, onFocusInput: () => undefined };
    const view = render(<SearchResults {...props} spaces={[]} />);
    expect(links()[0]?.textContent).toContain(SEARCH_COPY.unknownConversation);
    expect(links()[0]?.getAttribute('href')).toBe('/c/zz#message-m1');
    view.rerender(<SearchResults {...props} spaces={[{ id: 'zz', kind: 'channel', name: '새채널', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 }]} />);
    expect(links()[0]?.textContent).toContain('채널 · 새채널');
    expect(calls).toHaveLength(1);
  });

  it('SEARCH-AC-25 삭제된 대상 행 열기 → 대화 화면 notFound 안내, 「뒤로」 → 그 행 그대로', async () => {
    const { user, calls, answer, input } = setup(390);
    await user.click(nav());
    await user.click(input());
    await user.keyboard('회의{Enter}');
    const GONE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    await answer(0, page([hit(GONE), hit('m2')]));
    await user.click(links()[0]!);
    await act(() => new Promise((r) => setTimeout(r, ANCHOR_GRACE_MS + 100)));
    expect(hist.pathname()).toBe('/c/c1');
    expect(screen.getByText(MESSAGE_ANCHOR_COPY.notFound)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(links().map((a) => a.closest('li')?.getAttribute('data-search-id'))).toEqual([GONE, 'm2']);
    expect(document.activeElement).toBe(links()[0]);
    expect(calls).toHaveLength(1);
  });

  it('SEARCH-AC-26 새로고침으로 /search 진입 → idle(G-237 본문·버튼 0·포커스 페이지 입력)·요청 0, 검색 뒤 브라우저 저장소에 검색어 0', async () => {
    const { calls, answer, search, input } = setup(1280, undefined, '/search');
    expect(results().dataset['state']).toBe('idle');
    expect(screen.getByRole('heading', { level: 2, name: SEARCH_COPY.idleTitle })).toBeTruthy();
    expect(screen.getByText(SEARCH_COPY.idleBody)).toBeTruthy();
    expect(SEARCH_COPY.idleBody).toBe('위 검색 칸에 낱말을 넣고 Enter를 누르면 여기에 결과가 나옵니다');
    expect(results().querySelectorAll('button')).toHaveLength(0);
    expect(document.activeElement).toBe(input());
    expect(calls).toHaveLength(0);
    await search('비밀검색어');
    await answer(0, page([hit('m1')]));
    const stored = [...Array(localStorage.length).keys()].map((i) => localStorage.getItem(localStorage.key(i) ?? '') ?? '').join('') +
      [...Array(sessionStorage.length).keys()].map((i) => sessionStorage.getItem(sessionStorage.key(i) ?? '') ?? '').join('');
    expect(stored.includes('비밀검색어')).toBe(false);
  });

  it('SEARCH-AC-27 SEARCH-AC-28 (QA 측정 대체) 구조: 드롭다운 폭 = 입력 폭(inset-inline 0)·compact 흐름 44px·정렬 세그먼트 --border·새 토큰 없음(var만)', () => {
    expect(rule('.search-dropdown')).toContain('position: absolute');
    expect(rule('.search-dropdown')).toContain('inset-inline: 0');
    expect(rule('.search-dropdown')).not.toContain('width:');
    expect(rule('.search-sort')).toContain('border: 1px solid var(--border)');
    expect(css).toContain("[data-layout='compact'] .search-sort-button,\n[data-layout='compact'] .search-more-button {\n  min-height: 44px;");
    expect(css.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi)).toBeNull();
  });

  it('SEARCH-AC-29 전이(SF3·SF6·SF7·SF8·SF9) 뒤 activeElement ≠ body', async () => {
    const { user, answer, search, input } = setup(1280);
    await search('회의');
    expect(document.activeElement).not.toBe(document.body);
    await answer(0, { ok: false, kind: 'failed', cause: 'server' });
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(document.activeElement).not.toBe(document.body);
    await answer(1, page([hit('m1')], { nextCursor: 'c1' }));
    await user.click(screen.getByRole('button', { name: SEARCH_COPY.sortNewest }));
    expect(document.activeElement).not.toBe(document.body);
    await answer(2, page([hit('m1')], { nextCursor: 'c1' }));
    await user.click(screen.getByRole('button', { name: SEARCH_COPY.more }));
    await answer(3, page([hit('m1')], { nextCursor: null }));
    expect(document.activeElement).not.toBe(document.body);
    await user.keyboard('{Control>}k{/Control}');
    expect(document.activeElement).toBe(input());
  });

  it('SEARCH-AC-30 Ctrl/⌘+/ 안내 Dialog의 Ctrl/⌘+K 줄 = G-236', async () => {
    const { user } = setup(1280);
    expect(SHORTCUT_ROWS.find((r) => r.keys === 'Ctrl/⌘+K')?.action).toBe(SEARCH_COPY.shortcut);
    await user.keyboard('{Control>}/{/Control}');
    expect(within(screen.getByRole('dialog', { name: '키보드 단축키' })).getByText(SEARCH_COPY.shortcut)).toBeTruthy();
  });
});

describe('CMP-44 검색 전용 페이지(§2-23 page-spec 신규 AC)', () => {
  it('SEARCH-AC-31 SEARCH-AC-32 (QA 측정 대체) 구조: 드롭다운은 main 안 .search-page-head(overflow visible·z-index)의 .search-field 기준 absolute — nav·overflow 조상 밖으로 나가지 않음, 사이드바 fixed 좌표 계산 0', async () => {
    expect(rule('.search-page-head')).toContain('overflow: visible');
    expect(rule('.search-page-head')).toContain('z-index');
    expect(rule('.search-field')).toContain('position: relative');
    expect(css).not.toContain('position: fixed');
    const { user, input, openPage } = setup(1280);
    await openPage();
    await user.click(input());
    await user.keyboard('회의');
    const list = screen.getByRole('listbox');
    expect(list.closest('nav')).toBeNull();
    expect(list.closest('.search-field')).toBe(input().closest('.search-field'));
    expect(list.closest('.search-page-body')).toBeNull();
    expect(list.closest('main')).not.toBeNull();
    expect(list.style.length).toBe(0);
  });

  it('SEARCH-AC-33 compact 390: 드롭다운은 입력 행 아래 블록(같은 줄 아님), 옵션 44px 구분선 inset, blur → 닫힘, 결과 → 카드 → 「뒤로」 복귀 → 닫힘', async () => {
    const { user, input, answer } = setup(390);
    await user.click(nav());
    await user.keyboard('회의');
    const list = screen.getByRole('listbox');
    const row = input().closest('.search-field-row') as HTMLElement;
    expect(row.contains(list)).toBe(false);
    expect(row.nextElementSibling).toBe(list);
    expect(rule("[data-layout='compact'] .search-option")).toContain('min-height: 44px');
    act(() => input().blur());
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    await user.click(input());
    await user.keyboard('{Enter}');
    await answer(0, page([hit('m1')]));
    await user.click(links()[0]!);
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(hist.pathname()).toBe('/search');
    expect(document.activeElement).toBe(links()[0]);
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('SEARCH-AC-34 대화 → Ctrl+K → 대화 제안 Enter → 새 대화 → 「뒤로」 = 처음 대화, 대화 → Ctrl+K → 검색 Enter → 「뒤로」 = 처음 대화', async () => {
    const { user, input } = setup(1280);
    await user.click(screen.getByRole('button', { name: 'general' }));
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('dev{ArrowDown}{Enter}');
    expect(hist.pathname()).toBe('/c/c2');
    act(() => hist.back());
    expect(hist.pathname()).toBe('/c/c1');
    expect(screen.getByRole('textbox', { name: '#general에 메시지 작성' })).toBeTruthy();
    await user.keyboard('{Control>}k{/Control}');
    expect(document.activeElement).toBe(input());
    await user.keyboard('{Control>}a{/Control}회의{Enter}');
    expect(hist.pathname()).toBe('/search');
    act(() => hist.back());
    expect(hist.pathname()).toBe('/c/c1');
    expect(screen.queryByRole('combobox', { name: SEARCH_COPY.inputLabel })).toBeNull();
  });

  it('SEARCH-AC-35 (SEARCH-AC-39 개정, 2단계 필터 칩) /search Tab 순서: 페이지 입력 → 필터 칩 3 → 「관련도순」 → 「최신순」 → 첫 카드', async () => {
    const { user, input, answer, search } = setup(1280);
    await search('회의');
    await answer(0, page([hit('m1'), hit('m2')]));
    const slot = document.querySelector('.search-filter-slot') as HTMLElement;
    expect(slot.getAttribute('data-slot')).toBe('filters');
    const chips = [...slot.querySelectorAll<HTMLElement>('.search-filter-trigger')];
    expect(chips).toHaveLength(3);
    input().focus();
    for (const chip of chips) {
      await user.tab();
      expect(document.activeElement).toBe(chip);
    }
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: SEARCH_COPY.sortRelevance }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: SEARCH_COPY.sortNewest }));
    await user.tab();
    expect(document.activeElement).toBe(links()[0]);
  });

  it('SEARCH-AC-36 (QA 측정 대체) 구조: 페이지 열 48rem(+좌우 패딩)·compact 패딩 12, 머리(입력·h1·요약)는 본문 스크롤 컨테이너 밖', async () => {
    expect(rule('.search-page-col')).toContain('max-inline-size: calc(48rem + 2 * var(--space-6))');
    expect(rule('.search-page-col')).toContain('padding-inline: var(--space-6)');
    expect(rule("[data-layout='compact'] .search-page-col")).toContain('padding-inline: var(--space-3)');
    expect(rule('.search-page-body')).toContain('overflow-y: auto');
    const { answer, search, input } = setup(1280);
    await search('회의');
    await answer(0, page([hit('m1')]));
    const scroller = results();
    expect(scroller.classList.contains('search-page-body')).toBe(true);
    for (const el of [input(), h1(), document.querySelector('.search-summary')]) expect(scroller.contains(el)).toBe(false);
    expect(scroller.contains(links()[0]!)).toBe(true);
  });

  it('SEARCH-AC-37 /search 진입 → 「검색」 aria-current="page", 저장된 항목·새 글·나중에 알림은 aria-current 없음, 스레드 패널 DOM 0', async () => {
    const { user, openPage } = setup(1280);
    await user.click(screen.getByRole('button', { name: 'general' }));
    await openPage();
    expect(nav().getAttribute('aria-current')).toBe('page');
    expect([...document.querySelectorAll('nav .sidebar-saved[aria-current]')]).toEqual([nav()]);
    expect(document.querySelector('[data-thread="open"]')).toBeNull();
    expect(document.querySelector('.thread-panel')).toBeNull();
  });

  it('SEARCH-AC-38 (QA 측정 대체) 긴 작성자·대화 이름: 메타 한 줄 구조(nowrap), 작성자 폭 ≤ 50%·말줄임·title = 전체 이름, 시각 줄지 않음', async () => {
    expect(rule('.search-author')).toContain('max-inline-size: 50%');
    expect(rule('.search-author')).toContain('min-width: 0');
    expect(rule('.search-author-name')).toContain('text-overflow: ellipsis');
    expect(rule('.search-time')).toContain('flex: none');
    const longName = '가'.repeat(64);
    const session = createSearchSession({ search: () => Promise.resolve(page([hit('m1', { conversationId: 'zz' })])), announce: () => undefined });
    session.run('회의');
    await act(async () => undefined);
    render(
      <SearchResults
        session={session}
        input={PAGE_INPUT}
        spaces={[{ id: 'zz', kind: 'channel', name: '나'.repeat(80), unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 }]}
        authorOf={() => ({ name: longName, bot: false })}
        onOpen={() => undefined}
        onFocusInput={() => undefined}
      />,
    );
    const author = document.querySelector('.search-author') as HTMLElement;
    expect(author.getAttribute('title')).toBe(longName);
    expect(author.textContent).toBe(longName);
    expect(author.nextElementSibling?.textContent).toBe(`채널 · ${'나'.repeat(80)}`);
  });
});
