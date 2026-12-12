/** search-web-fix1 회귀(QA D1–D4, 리뷰 P3-2). 레이아웃 수치는 jsdom이 못 재므로 CSS 구조·인라인 좌표로 고정. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { existsSync, readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchHitEntry, SearchResult } from '../../src/data';
import { createSearchSession, SEARCH_COPY, SearchBox, SearchResults } from '../../src/features/search';

afterEach(() => cleanup());

const read = (p: string) => readFileSync(existsSync(p) ? p : `apps/web/${p}`, 'utf8');
const css = read('src/features/search/search.css');
const refresh = read('src/features/layout/refresh.css');
/** 줄 첫머리에서 시작하는 규칙만(다른 셀렉터의 꼬리와 혼동 금지). */
const ruleOf = (text: string, selector: string) => text.slice(text.indexOf(`\n${selector} {`) + 1).split('}')[0] ?? '';

function box(variant: 'sidebar' | 'compact', onSearch = vi.fn()) {
  const session = createSearchSession({ search: () => new Promise<SearchResult>(() => undefined), announce: () => undefined });
  render(<SearchBox session={session} spaces={[]} titleOf={(s) => s.name} onSearch={onSearch} onPickSpace={() => undefined} variant={variant} />);
  const input = screen.getByRole('combobox', { name: SEARCH_COPY.inputLabel });
  return { session, input, onSearch };
}

describe('QA D1 펼친 사이드바 검색 행 fine 32px — 키캡 한 줄', () => {
  it('키캡 .sidebar-jump-keys는 줄바꿈 0·줄지 않음, 입력은 남는 폭만(flex 1 1 0)', () => {
    const keys = ruleOf(refresh, '.sidebar-jump-keys');
    expect(keys).toContain('white-space: nowrap');
    expect(keys).toContain('flex: none');
    expect(ruleOf(css, '.search-input')).toContain('flex: 1 1 0');
    expect(ruleOf(css, '.search-input')).toContain('min-width: 0');
  });
});

describe('QA D2 compact 옵션 행 총 44px', () => {
  it('compact 옵션은 border-bottom 대신 inset 구분선(높이에 더하지 않음)', () => {
    const r = ruleOf(css, ".search-dropdown[data-variant='compact'] .search-option");
    expect(r).toContain('min-height: 44px');
    expect(r).not.toContain('border-bottom');
    expect(r).toContain('box-shadow: inset 0 -1px 0 var(--border-subtle)');
  });
});

describe('QA D3 compact 드롭다운 — 입력 아래 전체 폭, blur면 닫힘', () => {
  it('compact 목록은 테두리 상자(.sidebar-search) 밖 바로 다음 형제 — 본문 흐름(static), 입력과 같은 폭', async () => {
    expect(ruleOf(css, ".search-dropdown[data-variant='compact']")).toContain('position: static');
    const user = userEvent.setup();
    const { input } = box('compact');
    await user.click(input);
    await user.keyboard('회의');
    const list = screen.getByRole('listbox');
    const wrap = input.closest('.sidebar-search');
    expect(wrap?.contains(list)).toBe(false);
    expect(wrap?.nextElementSibling).toBe(list);
    expect(input.getAttribute('aria-controls')).toBe(list.id);
  });

  it('compact: 입력 중 열림 → blur 뒤 닫힘·aria-expanded=false', async () => {
    const user = userEvent.setup();
    const { input } = box('compact');
    await user.click(input);
    await user.keyboard('회의');
    expect(screen.getByRole('listbox')).toBeTruthy();
    act(() => input.blur());
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('compact: 포커스 없이 값만 있으면(결과 → 뒤로 복귀) 닫혀 있음', () => {
    const { session, input } = box('compact');
    act(() => session.setDraft('회의'));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('compact: 옵션 클릭(mousedown → click)은 blur 없이 선택된다', async () => {
    const user = userEvent.setup();
    const { input, onSearch } = box('compact');
    await user.click(input);
    await user.keyboard('회의');
    await user.click(screen.getAllByRole('option')[0]!);
    expect(onSearch).toHaveBeenCalledWith('회의');
    expect(document.activeElement).toBe(input);
  });
});

describe('QA D4 펼친 사이드바 드롭다운 — 사이드바 overflow 밖(position: fixed)', () => {
  const rect = (left: number, bottom: number) => ({ left, right: left + 240, top: bottom - 32, bottom, width: 240, height: 32, x: left, y: bottom - 32, toJSON: () => ({}) }) as DOMRect;

  // 사이드바 scrollWidth ≤ clientWidth는 jsdom이 0/0이라 직접 못 잰다 → fixed 구조 + 좌표 테스트로 대체(실측은 delta QA).
  it('CSS: sidebar 변형 드롭다운은 position: fixed', () => {
    expect(ruleOf(css, ".sidebar-search[data-variant='sidebar'] .search-dropdown")).toContain('position: fixed');
  });

  it('열릴 때 입력 상자 좌표로 left·top, 폭 = min(360, innerWidth − left − 8), resize·스크롤 때 다시 계산', async () => {
    const user = userEvent.setup();
    const { input } = box('sidebar');
    const wrap = input.closest('.sidebar-search') as HTMLElement;
    let r = rect(8, 100);
    wrap.getBoundingClientRect = () => r;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    await user.click(input);
    await user.keyboard('회의');
    const list = screen.getByRole('listbox');
    expect(list.style.left).toBe('8px');
    expect(list.style.top).toBe('100px');
    expect(list.style.width).toBe('360px');
    r = rect(20, 140);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 300 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(list.style.left).toBe('20px');
    expect(list.style.top).toBe('140px');
    expect(list.style.width).toBe('272px');
    r = rect(20, 90);
    act(() => {
      document.dispatchEvent(new Event('scroll'));
    });
    expect(list.style.top).toBe('90px');
    expect(input.getAttribute('aria-controls')).toBe(list.id);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(input);
  });
});

describe('리뷰 P3-2 작성자 이름은 렌더 때 해석', () => {
  it('응답 뒤 이름 목록이 와도 같은 세션 행이 새 이름으로 다시 그려진다(재요청 0)', async () => {
    const hit = { messageId: 'm1', conversationId: 'c1', seq: 1, threadRootId: null, authorId: 'u1', createdAt: '2026-12-13T00:00:00.000Z', body: '회의 m1', matches: [{ start: 0, length: 2 }] } as SearchHitEntry;
    const search = vi.fn(() => Promise.resolve<SearchResult>({ ok: true, value: { hits: [hit], nextCursor: null, total: 1, totalCapped: false } }));
    const session = createSearchSession({ search, announce: () => undefined });
    await act(async () => session.run('회의'));
    const props = { session, spaces: [], compact: false, onOpen: () => undefined, onFocusInput: () => undefined };
    const view = render(<SearchResults {...props} authorOf={() => ({ name: '알 수 없는 사용자', bot: false })} />);
    expect(document.querySelector('.search-author')?.textContent).toBe('알 수 없는 사용자');
    view.rerender(<SearchResults {...props} authorOf={(id) => ({ name: id === 'u1' ? '홍길동' : '?', bot: true })} />);
    expect(document.querySelector('.search-author')?.textContent).toContain('홍길동');
    expect(search).toHaveBeenCalledTimes(1);
  });
});
