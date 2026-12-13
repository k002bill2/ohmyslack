/** search3-web 화면: 필터 칩·팝오버·filtered_empty·invalid_filter·최근 검색어(UI_STATES §2-23-17–22). 가짜 검색 함수로 요청·필터를 센다. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { readFileSync, existsSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import type { Member, SearchFilterParams, SearchHitEntry, SearchResult, SearchSort, Space } from '../../src/data';
import { AppShell } from '../../src/features/layout/index.js';
import { createSearchSession, SEARCH_COPY, SearchResults } from '../../src/features/search';
import { memory, T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

let hist: MemoryHistory = createMemoryHistory('/');
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

type Call = { q: string; sort: SearchSort; cursor: string | null; filters: SearchFilterParams | undefined; resolve: (r: SearchResult) => void };
const hit = (id: string, extra: Partial<SearchHitEntry> = {}): SearchHitEntry => ({
  messageId: id, conversationId: 'c1', seq: 1, threadRootId: null, authorId: 'u2', createdAt: T0, body: `회의 ${id}`, matches: [{ start: 0, length: 2 }], ...extra,
});
const page = (hits: SearchHitEntry[], extra: { nextCursor?: string | null; total?: number } = {}): SearchResult => ({
  ok: true, value: { hits, nextCursor: extra.nextCursor ?? null, total: extra.total ?? hits.length, totalCapped: false },
});
const SPACES: Space[] = [
  { id: 'c1', kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
  { id: 'c3', kind: 'channel', name: '회의록-공유', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
  { id: 'd1', kind: 'dm', name: '홍길동', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
];
const MEMBERS: Member[] = [
  { id: 'u1', displayName: '나영', role: 'owner' },
  { id: 'u3', displayName: '다은', role: 'member' },
  { id: 'u4', displayName: '가람', role: 'member', kind: 'bot' },
];

function setup(width = 1280, opts: { members?: 'ok' | 'fail' } = {}) {
  installViewport(width);
  hist = createMemoryHistory('/');
  const calls: Call[] = [];
  const memberCalls: number[] = [];
  const ds = memory({ spaces: SPACES, account: { id: 'u1', displayName: '나영', role: 'owner' } });
  const user = userEvent.setup();
  render(
    <AppShell
      history={hist}
      dataSource={{
        ...ds,
        search: (q: string, sort: SearchSort, cursor: string | null, filters?: SearchFilterParams) => new Promise<SearchResult>((resolve) => calls.push({ q, sort, cursor, filters, resolve })),
        searchAuthor: (id: string) => ({ name: id === 'u2' ? '비활성 작성자' : '', bot: false }),
        listMembers: () => {
          memberCalls.push(1);
          return Promise.resolve(opts.members === 'fail' ? { ok: false as const, status: 'network' as const } : { ok: true as const, value: MEMBERS });
        },
      }}
    />,
  );
  const input = () => screen.getByRole('combobox', { name: SEARCH_COPY.inputLabel });
  const answer = async (i: number, r: SearchResult) => act(async () => calls[i]!.resolve(r));
  const openPage = async () => {
    if (screen.queryByRole('combobox', { name: SEARCH_COPY.inputLabel }) === null) await user.click(document.querySelector('nav .sidebar-search-nav') as HTMLElement);
  };
  const search = async (q: string) => {
    await openPage();
    await user.click(input());
    await user.clear(input());
    await user.keyboard(`${q}{Enter}`);
  };
  return { user, calls, memberCalls, input, answer, search, openPage };
}
const slot = () => document.querySelector('.search-filter-slot') as HTMLElement;
const chip = (name: RegExp | string) => within(slot()).getByRole('button', { name });
const triggers = () => [...slot().querySelectorAll<HTMLButtonElement>('.search-filter-trigger')];
const h1 = () => screen.getByRole('heading', { level: 1 });
const announced = (text: string) => [...document.querySelectorAll('[aria-live="polite"]')].some((el) => el.textContent === text);
const CSS_PATH = 'src/features/search/search.css';
const css = readFileSync(existsSync(CSS_PATH) ? CSS_PATH : `apps/web/${CSS_PATH}`, 'utf8');

describe('search3-web 필터 칩·팝오버(§2-23-17)', () => {
  it('SEARCH-AC-39 results: 필터 줄 = 요약 줄 첫 자식, 칩 3(대화·작성자·날짜) aria-haspopup=dialog·aria-expanded=false·aria-pressed 없음, Tab = 입력 → 칩 3 → 정렬 2 → 첫 카드', async () => {
    const { user, input, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    expect(document.querySelector('.search-summary')?.firstElementChild).toBe(slot());
    expect(triggers().map((t) => t.textContent)).toEqual([SEARCH_COPY.filterConversation, SEARCH_COPY.filterAuthor, SEARCH_COPY.filterDate]);
    for (const t of triggers()) {
      expect(t.getAttribute('aria-haspopup')).toBe('dialog');
      expect(t.getAttribute('aria-expanded')).toBe('false');
      expect(t.hasAttribute('aria-pressed')).toBe(false);
    }
    input().focus();
    for (const t of triggers()) {
      await user.tab();
      expect(document.activeElement).toBe(t);
    }
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: SEARCH_COPY.sortRelevance }));
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(document.querySelector('.search-link'));
  });

  it('SEARCH-AC-40 칩 Enter → 열림·dialog 이름·포커스 찾기 입력(날짜는 「오늘」 라디오), Esc → 닫힘·요청 0·포커스 칩', async () => {
    const { user, calls, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    chip(SEARCH_COPY.filterConversation).focus();
    await user.keyboard('{Enter}');
    const dialog = screen.getByRole('dialog', { name: SEARCH_COPY.pickConversation });
    expect(chip(SEARCH_COPY.filterConversation).getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(within(dialog).getByRole('combobox'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(chip(SEARCH_COPY.filterConversation));
    chip(SEARCH_COPY.filterDate).focus();
    await user.keyboard('{ArrowDown}');
    const dateDialog = screen.getByRole('dialog', { name: SEARCH_COPY.pickDate });
    expect(document.activeElement).toBe(within(dateDialog).getByRole('radio', { name: SEARCH_COPY.today }));
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(chip(SEARCH_COPY.filterDate));
    expect(calls).toHaveLength(1);
  });

  it('SEARCH-AC-41 대화: 「모든 대화」 → 사이드바 순서, 「회」 찾기 → 포함만, 일치 0 문구, Enter → 「대화: #회의록-공유」·해제 버튼·포커스 칩·conversation_id 1회(cursor 없음)', async () => {
    const { user, calls, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    await user.click(chip(SEARCH_COPY.filterConversation));
    const dialog = screen.getByRole('dialog', { name: SEARCH_COPY.pickConversation });
    const names = () => within(dialog).getAllByRole('option').map((o) => o.querySelector('.search-filter-option-label')?.textContent);
    expect(names()).toEqual([SEARCH_COPY.anyConversation, 'general', '회의록-공유', '홍길동']);
    await user.keyboard('zzz');
    expect(within(dialog).queryAllByRole('option')).toHaveLength(0);
    expect(within(dialog).getByRole('status').textContent).toBe(SEARCH_COPY.noConversation);
    await user.clear(within(dialog).getByRole('combobox'));
    await user.keyboard('회');
    expect(names()).toEqual([SEARCH_COPY.anyConversation, '회의록-공유']);
    expect(calls).toHaveLength(1);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    const active = chip(/^대화:/);
    expect(active.textContent).toBe(SEARCH_COPY.chipActive(SEARCH_COPY.filterConversation, '#회의록-공유'));
    expect(document.activeElement).toBe(active);
    expect(active.closest('.search-filter-chip')?.getAttribute('data-active')).toBe('true');
    expect(within(slot()).getByRole('button', { name: SEARCH_COPY.chipRemove(SEARCH_COPY.filterConversation) })).toBeTruthy();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ q: '회의', cursor: null, filters: { conversationId: 'c3' } });
  });

  it('SEARCH-AC-42 작성자: 「모든 작성자」·「나 (나영)」·이후 활성 멤버 ∪ 결과 작성자 가나다순(중복 0), 새 API 0, 선택 → author_id 1회', async () => {
    const { user, calls, memberCalls, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1'), hit('m2', { authorId: 'u3' })]));
    await user.click(chip(SEARCH_COPY.filterAuthor));
    const dialog = await screen.findByRole('dialog', { name: SEARCH_COPY.pickAuthor });
    await screen.findByText('다은');
    const names = within(dialog).getAllByRole('option').map((o) => o.querySelector('.search-filter-option-label')?.textContent);
    expect(names).toEqual([SEARCH_COPY.anyAuthor, SEARCH_COPY.me('나영'), '가람', '다은', '비활성 작성자']);
    expect(memberCalls).toHaveLength(1);
    await user.click(within(dialog).getByRole('option', { name: /다은/ }));
    expect(chip(/^작성자:/).textContent).toBe('작성자: 다은');
    expect(calls[1]!.filters).toEqual({ authorId: 'u3' });
  });

  it('SEARCH3-WEB-03 작성자 목록 실패 → listFailed + 「다시 시도」(재요청)', async () => {
    const { user, memberCalls, answer, search } = setup(1280, { members: 'fail' });
    await search('회의');
    await answer(0, page([hit('m1')]));
    await user.click(chip(SEARCH_COPY.filterAuthor));
    expect((await screen.findByText(SEARCH_COPY.listFailed)).closest('[role="status"]')).toBeTruthy();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '다시 시도' }));
    expect(memberCalls).toHaveLength(2);
  });

  it('SEARCH-AC-43 날짜: 화살표 이동 → 요청 0·열림, 직접 지정 오류 2종 요청 0, 「적용」 → after/before 1회·칩 라벨', async () => {
    const { user, calls, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    await user.click(chip(SEARCH_COPY.filterDate));
    const dialog = screen.getByRole('dialog', { name: SEARCH_COPY.pickDate });
    expect(within(dialog).getByRole('radiogroup')).toBeTruthy();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.click(within(dialog).getByRole('radio', { name: SEARCH_COPY.custom }));
    await user.click(within(dialog).getByRole('button', { name: SEARCH_COPY.apply }));
    expect(within(dialog).getByText(SEARCH_COPY.dateRequired)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(SEARCH_COPY.startDate), { target: { value: '2026-12-10' } });
    fireEvent.change(within(dialog).getByLabelText(SEARCH_COPY.endDate), { target: { value: '2026-12-01' } });
    await user.click(within(dialog).getByRole('button', { name: SEARCH_COPY.apply }));
    const err = within(dialog).getByText(SEARCH_COPY.dateOrder);
    expect(within(dialog).getByLabelText(SEARCH_COPY.startDate).getAttribute('aria-describedby')).toBe(err.id);
    expect(calls).toHaveLength(1);
    fireEvent.change(within(dialog).getByLabelText(SEARCH_COPY.startDate), { target: { value: '2026-12-01' } });
    fireEvent.change(within(dialog).getByLabelText(SEARCH_COPY.endDate), { target: { value: '2026-12-10' } });
    await user.click(within(dialog).getByRole('button', { name: SEARCH_COPY.apply }));
    expect(calls[1]!.filters).toEqual({ after: '2026-12-01', before: '2026-12-10' });
    expect(chip(/^날짜:/).textContent).toBe('날짜: 12월 1일–12월 10일');
    expect(document.activeElement).toBe(chip(/^날짜:/));
    await user.click(chip(/^날짜:/));
    await user.click(within(screen.getByRole('dialog')).getByRole('radio', { name: SEARCH_COPY.last7 }));
    await user.keyboard('{Enter}');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.filters?.after).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(chip(/^날짜:/).textContent).toBe('날짜: 최근 7일');
  });

  it('SEARCH-AC-44 idle 칩 선택 → 요청 0·칩 활성, 다음 Enter에 포함 · 팝오버 찾기 타자 요청 0 · 같은 값 재선택 0회 · aria-busy 동안 기존 행 유지', async () => {
    const { user, calls, answer, search, openPage } = setup();
    await openPage();
    expect(slot()).toBeTruthy();
    await user.click(chip(SEARCH_COPY.filterConversation));
    await user.keyboard('gen{ArrowDown}{Enter}');
    expect(calls).toHaveLength(0);
    expect(chip(/^대화:/).textContent).toBe('대화: #general');
    await search('회의');
    expect(calls[0]!.filters).toEqual({ conversationId: 'c1' });
    await answer(0, page([hit('m1')]));
    await user.click(chip(/^대화:/));
    await user.keyboard('gen{ArrowDown}{Enter}');
    expect(calls).toHaveLength(1);
    await user.click(chip(/^대화:/));
    await user.click(within(screen.getByRole('dialog')).getByRole('option', { name: /홍길동/ }));
    expect(calls).toHaveLength(2);
    expect(document.querySelector('.search-list')?.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelectorAll('.search-link')).toHaveLength(1);
  });

  it('SEARCH-AC-45 활성 칩: 트리거·해제 형제(button 중첩 0), 해제 → 팝오버 0·그 필터만 빠진 재요청·포커스 같은 칩, 「필터 모두 지우기」 → 필터 0·포커스 「대화」', async () => {
    const { user, calls, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    expect(within(slot()).queryByRole('button', { name: SEARCH_COPY.clearAll })).toBeNull();
    await user.click(chip(SEARCH_COPY.filterConversation));
    await user.keyboard('gen{ArrowDown}{Enter}');
    await answer(1, page([hit('m1')]));
    await user.click(chip(SEARCH_COPY.filterAuthor));
    await screen.findByText('다은');
    await user.click(within(screen.getByRole('dialog')).getByRole('option', { name: /다은/ }));
    await answer(2, page([hit('m1')]));
    expect(document.querySelector('button button')).toBeNull();
    await user.click(within(slot()).getByRole('button', { name: SEARCH_COPY.chipRemove(SEARCH_COPY.filterConversation) }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls[3]!.filters).toEqual({ authorId: 'u3' });
    expect(document.activeElement).toBe(chip(SEARCH_COPY.filterConversation));
    await answer(3, page([hit('m1')]));
    await user.click(within(slot()).getByRole('button', { name: SEARCH_COPY.clearAll }));
    expect(calls[4]!.filters).toEqual({});
    expect(document.activeElement).toBe(chip(SEARCH_COPY.filterConversation));
    expect(within(slot()).queryByRole('button', { name: SEARCH_COPY.clearAll })).toBeNull();
  });

  it('SEARCH-AC-46·48 filtered_empty: 본문에 활성 칩 라벨, 「필터 지우기」 → 필터 0 재요청·포커스 h1 · 필터 없는 0건 → 「필터」 낱말 0 · 낭독 G-250', async () => {
    const { user, calls, answer, search } = setup();
    await search('회의');
    await answer(0, page([]));
    expect(document.querySelector('.search-results')?.getAttribute('data-state')).toBe('empty');
    expect(document.querySelector('.search-results')?.textContent).not.toContain('필터');
    await user.click(chip(SEARCH_COPY.filterConversation));
    await user.keyboard('gen{ArrowDown}{Enter}');
    await answer(1, page([]));
    const body = document.querySelector('.search-results') as HTMLElement;
    expect(body.getAttribute('data-state')).toBe('filtered_empty');
    expect(body.textContent).toContain(SEARCH_COPY.filteredEmptyBody('대화: #general'));
    expect(announced(SEARCH_COPY.announceFilteredNone)).toBe(true);
    await user.click(within(body).getByRole('button', { name: SEARCH_COPY.clearFilters }));
    expect(calls[2]!.filters).toEqual({});
    expect(document.activeElement).toBe(h1());
    await search('회의');
    await answer(3, page([hit('m1')]));
    await user.click(chip(SEARCH_COPY.filterConversation));
    await user.keyboard('gen{ArrowDown}{Enter}');
    await answer(4, page([hit('m1'), hit('m2')]));
    expect(announced(SEARCH_COPY.announceFiltered(2))).toBe(true);
  });

  it('SEARCH-AC-47 400 invalid_filter → G-249 + role=alert, 「다시 시도」 0, 「필터 지우기」 → 재요청 1회', async () => {
    const { user, calls, answer, search } = setup();
    await user.click(document.querySelector('nav .sidebar-search-nav') as HTMLElement);
    await user.click(chip(SEARCH_COPY.filterConversation));
    await user.keyboard('gen{ArrowDown}{Enter}');
    await search('회의');
    await answer(0, { ok: false, kind: 'invalid_filter' });
    expect(screen.getByRole('alert').textContent).toContain(SEARCH_COPY.invalidFilter);
    expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
    await user.click(screen.getByRole('button', { name: SEARCH_COPY.clearFilters }));
    expect(calls).toHaveLength(2);
    expect(calls[1]!.filters).toEqual({});
  });

  it('SEARCH-AC-49 필터 2개 → 카드 → 대화 → 뒤로: 칩 라벨 그대로·요청 0, 다른 검색어 Enter → 필터 유지, 저장소·URL에 필터 값 0', async () => {
    const { user, calls, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    await user.click(chip(SEARCH_COPY.filterConversation));
    await user.keyboard('gen{ArrowDown}{Enter}');
    await answer(1, page([hit('m1')]));
    await user.click(chip(SEARCH_COPY.filterDate));
    await user.keyboard('{Enter}');
    await answer(2, page([hit('m1')]));
    const labels = triggers().map((t) => t.textContent);
    await user.click(document.querySelector('.search-link') as HTMLElement);
    expect(hist.pathname()).toBe('/c/c1');
    act(() => hist.back());
    expect(triggers().map((t) => t.textContent)).toEqual(labels);
    expect(calls).toHaveLength(3);
    await search('배포');
    expect(calls[3]!.filters).toMatchObject({ conversationId: 'c1' });
    expect(calls[3]!.filters?.after).toBeDefined();
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + hist.pathname() + (hist.search?.() ?? '');
    expect(stored).not.toContain('c1');
    expect(stored).not.toContain('배포');
  });

  it('SEARCH-AC-53 고른 대화를 나감 → 칩 「대화: 알 수 없는 대화」, 서버 0건 → filtered_empty', async () => {
    const { user, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    await user.click(chip(SEARCH_COPY.filterConversation));
    await user.click(within(screen.getByRole('dialog')).getByRole('option', { name: /회의록-공유/ }));
    await answer(1, page([]));
    cleanup();
    const session = createSearchSession({ search: () => Promise.resolve(page([])), announce: () => undefined });
    session.setFilters({ conversationId: 'gone', authorId: null, date: null });
    session.run('회의');
    await act(async () => undefined);
    render(<SearchResults session={session} spaces={SPACES} input={{ spaces: SPACES, titleOf: (s) => s.name, onSearch: () => undefined, onPickSpace: () => undefined }} onOpen={() => undefined} onFocusInput={() => undefined} />);
    expect(chip(/^대화:/).textContent).toBe(SEARCH_COPY.chipActive(SEARCH_COPY.filterConversation, SEARCH_COPY.unknownConversation));
    expect(document.querySelector('.search-results')?.getAttribute('data-state')).toBe('filtered_empty');
  });

  it('SEARCH3-WEB-04 CSS: 칩 줄 flex-basis 100%·줄바꿈(가로 스크롤 0), compact 칩·해제·팝오버 행 44px, 팝오버 compact 흐름 블록, 라디오 accent-color 토큰', () => {
    expect(css).toMatch(/\.search-filter-slot \{[^}]*flex-basis: 100%/);
    expect(css).toMatch(/\.search-filter-chips \{[^}]*flex-wrap: wrap/);
    expect(css).not.toMatch(/\.search-filter-[a-z-]+ \{[^}]*overflow-x: (auto|scroll)/);
    expect(css).toMatch(/\[data-layout='compact'\] \.search-filter-pop \{[^}]*position: static/);
    // 390 실측 회귀: 음수 좌우 여백이면 칩 줄 scrollWidth 367 > clientWidth 355(AC-50) — 폭 = 열 폭.
    expect(css).toMatch(/\[data-layout='compact'\] \.search-filter-pop \{[^}]*margin: var\(--space-2\) 0 0;/);
    expect(css).toMatch(/\[data-layout='compact'\] \.search-filter-clear \{[^}]*margin-block: -1px/);
    expect(css).toContain('accent-color: var(--accent-strong)');
  });
});

describe('search3-web 최근 검색어 드롭다운(§2-23-18)', () => {
  it('SEARCH-AC-55 최근 0 → 빈 입력 포커스 닫힘, 최근 ≥ 1 → 열림·그룹 라벨·옵션 이름 「최근 검색: q」·activedescendant 비움·Enter 요청 0, 글자 입력 → 1단계 드롭다운', async () => {
    const { user, calls, input, answer, search, openPage } = setup();
    await openPage();
    await user.click(input());
    expect(input().getAttribute('aria-expanded')).toBe('false');
    await search('회의');
    await answer(0, page([hit('m1')]));
    await search('배포');
    await answer(1, page([hit('m1')]));
    await user.clear(input());
    expect(input().getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox', { name: SEARCH_COPY.listboxLabel });
    expect(within(list).getByText(SEARCH_COPY.recentGroup)).toBeTruthy();
    expect(within(list).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([SEARCH_COPY.recentOption('배포'), SEARCH_COPY.recentOption('회의')]);
    expect(input().hasAttribute('aria-activedescendant')).toBe(false);
    await user.keyboard('{Enter}');
    expect(calls).toHaveLength(2);
    await user.keyboard('회');
    expect(screen.queryByText(SEARCH_COPY.recentGroup)).toBeNull();
    expect(screen.getAllByRole('option')[0]?.textContent).toContain(SEARCH_COPY.showResults('회'));
  });

  it('SEARCH-AC-56 ↓ → 첫 항목 활성, Enter → 입력 값·요청 1회(현재 필터)·포커스 h1·맨 앞으로, Delete → 삭제·다음 활성·입력 유지·요청 0, 마지막 삭제 → 닫힘', async () => {
    const { user, calls, input, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    await search('배포');
    await answer(1, page([hit('m1')]));
    await user.click(chip(SEARCH_COPY.filterConversation));
    await user.keyboard('gen{ArrowDown}{Enter}');
    await answer(2, page([hit('m1')]));
    await user.click(input());
    await user.clear(input());
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(input().getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]!.id);
    await user.keyboard('{Enter}');
    expect((input() as HTMLInputElement).value).toBe('회의');
    expect(calls[3]).toMatchObject({ q: '회의', filters: { conversationId: 'c1' } });
    expect(document.activeElement).toBe(h1());
    await answer(3, page([hit('m1')]));
    await user.click(input());
    await user.clear(input());
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([SEARCH_COPY.recentOption('회의'), SEARCH_COPY.recentOption('배포')]);
    await user.keyboard('{ArrowDown}{Delete}');
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([SEARCH_COPY.recentOption('배포')]);
    expect(input().getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0]!.id);
    expect(document.activeElement).toBe(input());
    await user.keyboard('{Shift>}{Delete}{/Shift}');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(calls).toHaveLength(4);
  });

  it('SEARCH-AC-57 × 포인터: pointerdown 기본 막음, 클릭 → 삭제·요청 0·열림 유지, ×는 aria-hidden·탭 정류장 아님, 옵션 aria-describedby 「Delete 키로 삭제」', async () => {
    const { user, calls, input, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    await search('배포');
    await answer(1, page([hit('m1')]));
    await user.clear(input());
    const opt = screen.getAllByRole('option')[0]!;
    const hint = document.getElementById(opt.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(SEARCH_COPY.recentDeleteHint);
    const x = opt.querySelector('.search-recent-remove') as HTMLElement;
    expect(x.getAttribute('aria-hidden')).toBe('true');
    expect(x.getAttribute('title')).toBe(SEARCH_COPY.recentRemove);
    expect(x.matches('button, [tabindex]')).toBe(false);
    expect(fireEvent.pointerDown(x)).toBe(false);
    await user.click(x);
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(input());
    expect(calls).toHaveLength(2);
    expect(css).toMatch(/\[data-layout='compact'\] \.search-recent-remove \{[^}]*44px/);
  });

  it('SEARCH-AC-54 길이 초과·대화 제안 선택 → 최근 추가 0, 저장소에 검색어 0', async () => {
    const { user, input, answer, search } = setup();
    await search('회의');
    await answer(0, page([hit('m1')]));
    await user.clear(input());
    await user.click(input());
    await user.keyboard('x'.repeat(101) + '{Enter}');
    await user.clear(input());
    await user.keyboard('gene{ArrowDown}{Enter}');
    await user.click(document.querySelector('nav .sidebar-search-nav') as HTMLElement);
    await user.clear(input());
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([SEARCH_COPY.recentOption('회의')]);
    expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).not.toContain('회의');
  });
});
