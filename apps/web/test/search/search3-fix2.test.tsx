/** search3-fix2: 검색 대기(429) 중 필터 변경 막기(「더 보기」 429 포함, 리뷰 P2-1). 참고 출처: 일반 관념(메신저 메시지 검색). */
import { readFileSync, existsSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchFilterParams, SearchHitEntry, SearchResult, SearchSort, Space } from '../../src/data';
import { createSearchSession, SEARCH_COPY, SearchResults } from '../../src/features/search';
import { T0 } from '../helpers/fixtures.js';

type Call = { q: string; sort: SearchSort; cursor: string | null; filters: SearchFilterParams | undefined; resolve: (r: SearchResult) => void };
const hit = (id: string): SearchHitEntry => ({
  messageId: id, conversationId: 'c1', seq: 1, threadRootId: null, authorId: 'u2', createdAt: T0, body: `회의 ${id}`, matches: [{ start: 0, length: 2 }],
});
const SPACES: Space[] = [
  { id: 'c1', kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
  { id: 'c3', kind: 'channel', name: 'random', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T03:00:00.000Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function setup() {
  const calls: Call[] = [];
  const session = createSearchSession({
    search: (q, sort, cursor, filters) => new Promise<SearchResult>((resolve) => calls.push({ q, sort, cursor, filters, resolve })),
    announce: () => undefined,
  });
  render(
    <SearchResults
      session={session}
      spaces={SPACES}
      input={{ spaces: SPACES, titleOf: (s) => `#${s.name}`, onSearch: () => undefined, onPickSpace: () => undefined }}
      onOpen={() => undefined}
      onFocusInput={() => undefined}
    />,
  );
  const answer = async (i: number, r: SearchResult) => act(async () => calls[i]!.resolve(r));
  return { calls, session, answer };
}
const slot = () => document.querySelector('.search-filter-slot') as HTMLElement;
const KEY_INDEX = { 대화: 0, 작성자: 1, 날짜: 2 } as const;
const trigger = (name: keyof typeof KEY_INDEX) => slot().querySelectorAll<HTMLButtonElement>('.search-filter-trigger')[KEY_INDEX[name]]!;
const notice = () => slot().querySelector('[aria-live="polite"]');

describe('search3-fix2 「더 보기」 429 대기 중 필터 변경 불가(리뷰 P2-1, UI_STATES §2-23 rate_limited + 필터 변경)', () => {
  it('SEARCH3-FIX2-01 「더 보기」 429 → 칩·×·「필터 모두 지우기」·팝오버 옵션 aria-disabled, 시도 → 요청 0·칩 값 불변·G-235 1회 안내 → Retry-After 경과 → 칩 변경 → 새 필터로 첫 페이지 1회', async () => {
    const { calls, session, answer } = setup();
    act(() => session.setFilters({ conversationId: 'c1', authorId: null, date: null }));
    act(() => session.run('회의'));
    await answer(0, { ok: true, value: { hits: [hit('m1')], nextCursor: 'p2', total: 2, totalCapped: false } });
    expect(notice()?.textContent).toBe('');

    // 「더 보기」 요청 중 대화 팝오버를 열어 둔 채 429를 받는다.
    fireEvent.click(screen.getByRole('button', { name: SEARCH_COPY.more }));
    expect(calls).toHaveLength(2);
    fireEvent.click(trigger('대화'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    await answer(1, { ok: false, kind: 'rate_limited', retryAfter: 30 });

    for (const o of within(screen.getByRole('dialog')).getAllByRole('option')) expect(o.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('option', { name: /random/ }));
    expect(session.get().filters.conversationId).toBe('c1');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(notice()?.textContent).toBe(SEARCH_COPY.rateLimited(30));
    fireEvent.click(trigger('대화'));
    expect(screen.queryByRole('dialog')).toBeNull();

    const chips = [trigger('대화'), trigger('작성자'), trigger('날짜')];
    const remove = within(slot()).getByRole('button', { name: SEARCH_COPY.chipRemove(SEARCH_COPY.filterConversation) });
    const clearAll = within(slot()).getByRole('button', { name: SEARCH_COPY.clearAll });
    for (const b of [...chips, remove, clearAll]) expect(b.getAttribute('aria-disabled')).toBe('true');
    act(() => vi.advanceTimersByTime(5_000));
    fireEvent.click(trigger('작성자'));
    fireEvent.keyDown(trigger('날짜'), { key: 'ArrowDown' });
    fireEvent.click(remove);
    fireEvent.click(clearAll);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toHaveLength(2);
    expect(session.get().filters).toEqual({ conversationId: 'c1', authorId: null, date: null });
    // 1회 안내: 같은 대기 동안 다시 시도해도 문장을 바꾸지 않는다.
    expect(notice()?.textContent).toBe(SEARCH_COPY.rateLimited(30));

    act(() => vi.advanceTimersByTime(25_000));
    for (const b of [trigger('대화'), remove, clearAll]) expect(b.hasAttribute('aria-disabled')).toBe(false);
    expect(notice()?.textContent).toBe('');
    fireEvent.click(remove);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.cursor).toBeNull();
    expect(calls[2]!.filters).toEqual({});
    expect(session.get().filters.conversationId).toBeNull();
  });

  it('SEARCH4-P3-01 첫 페이지 429(rate_limited 화면) → 칩·날짜 「적용」 aria-disabled, 클릭 → 요청 0·필터 불변·포커스 BODY 아님 → 30초 뒤 날짜 적용 → 새 필터로 첫 페이지 1회', async () => {
    const { calls, session, answer } = setup();
    act(() => session.run('회의'));
    // 첫 페이지 요청 중 날짜 팝오버를 열어 둔 채 429를 받는다.
    fireEvent.click(trigger('날짜'));
    const dialog = screen.getByRole('dialog');
    await answer(0, { ok: false, kind: 'rate_limited', retryAfter: 30 });
    expect(document.querySelector('.search-results')?.getAttribute('data-state')).toBe('rate_limited');

    for (const b of [trigger('대화'), trigger('작성자'), trigger('날짜')]) expect(b.getAttribute('aria-disabled')).toBe('true');
    const apply = within(dialog).getByRole('button', { name: SEARCH_COPY.apply });
    expect(apply.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(apply);
    fireEvent.click(trigger('대화'));
    expect(calls).toHaveLength(1);
    expect(session.get().filters).toEqual({ conversationId: null, authorId: null, date: null });
    expect(document.activeElement).not.toBe(document.body);
    expect(notice()?.textContent).toBe(SEARCH_COPY.rateLimited(30));

    act(() => vi.advanceTimersByTime(30_000));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: SEARCH_COPY.apply }).hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: SEARCH_COPY.apply }));
    expect(calls).toHaveLength(2);
    expect(calls[1]!.cursor).toBeNull();
    expect(calls[1]!.filters).toEqual({ after: '2026-12-13', before: '2026-12-13' });
    expect(session.get().filters.date).toEqual({ preset: 'today' });
  });
});

const CSS_PATH = 'src/features/search/search.css';
const css = readFileSync(existsSync(CSS_PATH) ? CSS_PATH : `apps/web/${CSS_PATH}`, 'utf8');

describe('search3-fix2 대화 필터 긴 채널 이름 꼬리표 한 줄(QA P3)', () => {
  it('SEARCH3-FIX2-02 팝오버 옵션 꼬리표 「채널」·「DM」 = flex-shrink 0 + nowrap, 이름만 min-width 0 말줄임', () => {
    expect(css).toMatch(/\.search-filter-option \.search-option-kind \{[^}]*flex-shrink: 0;[^}]*white-space: nowrap;/);
    expect(css).toMatch(/\.search-filter-option-label \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis;/);
  });
});
