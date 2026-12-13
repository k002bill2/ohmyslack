/** search-web-fix1 회귀(QA D2·D3, 리뷰 P3-2 — D1 키캡·D4 사이드바 fixed 드롭다운은 page-spec에서 구조째 사라져 SEARCH-AC-03·31·32로 대체). 레이아웃 수치는 jsdom이 못 재므로 CSS 구조로 고정. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { existsSync, readFileSync } from 'node:fs';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchHitEntry, SearchResult } from '../../src/data';
import { createSearchSession, SEARCH_COPY, SearchBox, SearchResults } from '../../src/features/search';

afterEach(() => cleanup());

const read = (p: string) => readFileSync(existsSync(p) ? p : `apps/web/${p}`, 'utf8');
const css = read('src/features/search/search.css');
/** 줄 첫머리에서 시작하는 규칙만(다른 셀렉터의 꼬리와 혼동 금지). */
const ruleOf = (text: string, selector: string) => text.slice(text.indexOf(`\n${selector} {`) + 1).split('}')[0] ?? '';

/** compact 셸 안의 페이지 입력(드롭다운 배치는 `[data-layout='compact']` CSS로만 갈린다 — page-spec 변형 1개). */
function box(onSearch = vi.fn()) {
  const session = createSearchSession({ search: () => new Promise<SearchResult>(() => undefined), announce: () => undefined });
  render(
    <div data-layout="compact">
      <SearchBox session={session} spaces={[]} titleOf={(s) => s.name} onSearch={onSearch} onPickSpace={() => undefined} />
    </div>,
  );
  const input = screen.getByRole('combobox', { name: SEARCH_COPY.inputLabel });
  return { session, input, onSearch };
}

describe('QA D2 compact 옵션 행 총 44px', () => {
  it('compact 옵션은 border-bottom 대신 inset 구분선(높이에 더하지 않음)', () => {
    const r = ruleOf(css, "[data-layout='compact'] .search-option");
    expect(r).toContain('min-height: 44px');
    expect(r).toContain('box-sizing: border-box');
    expect(r).not.toContain('border-bottom');
    expect(r).toContain('box-shadow: inset 0 -1px 0 var(--border-subtle)');
  });
});

describe('QA D3 compact 드롭다운 — 입력 아래 전체 폭, blur면 닫힘', () => {
  it('compact 목록은 입력 행(.search-field-row, 「뒤로」+입력) 밖 바로 다음 블록 — 본문 흐름(static), 화면 전체 폭', async () => {
    expect(ruleOf(css, "[data-layout='compact'] .search-dropdown")).toContain('position: static');
    expect(ruleOf(css, "[data-layout='compact'] .search-dropdown")).toContain('margin: var(--space-2) calc(-1 * var(--space-3)) 0');
    const user = userEvent.setup();
    const { input } = box();
    await user.click(input);
    await user.keyboard('회의');
    const list = screen.getByRole('listbox');
    const row = input.closest('.search-field-row');
    expect(row?.contains(list)).toBe(false);
    expect(row?.nextElementSibling).toBe(list);
    expect(input.getAttribute('aria-controls')).toBe(list.id);
  });

  it('compact: 입력 중 열림 → blur 뒤 닫힘·aria-expanded=false', async () => {
    const user = userEvent.setup();
    const { input } = box();
    await user.click(input);
    await user.keyboard('회의');
    expect(screen.getByRole('listbox')).toBeTruthy();
    act(() => input.blur());
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('compact: 포커스 없이 값만 있으면(결과 → 뒤로 복귀) 닫혀 있음', () => {
    const { session, input } = box();
    act(() => session.setDraft('회의'));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('compact: 옵션 클릭(mousedown → click)은 blur 없이 선택된다', async () => {
    const user = userEvent.setup();
    const { input, onSearch } = box();
    await user.click(input);
    await user.keyboard('회의');
    await user.click(screen.getAllByRole('option')[0]!);
    expect(onSearch).toHaveBeenCalledWith('회의');
    expect(document.activeElement).toBe(input);
  });
});

describe('리뷰 P3-2 작성자 이름은 렌더 때 해석', () => {
  it('응답 뒤 이름 목록이 와도 같은 세션 행이 새 이름으로 다시 그려진다(재요청 0)', async () => {
    const hit = { messageId: 'm1', conversationId: 'c1', seq: 1, threadRootId: null, authorId: 'u1', createdAt: '2026-12-13T00:00:00.000Z', body: '회의 m1', matches: [{ start: 0, length: 2 }] } as SearchHitEntry;
    const search = vi.fn(() => Promise.resolve<SearchResult>({ ok: true, value: { hits: [hit], nextCursor: null, total: 1, totalCapped: false } }));
    const session = createSearchSession({ search, announce: () => undefined });
    await act(async () => session.run('회의'));
    const input = { spaces: [], titleOf: (s: { name: string }) => s.name, onSearch: () => undefined, onPickSpace: () => undefined };
    const props = { session, spaces: [], input, onOpen: () => undefined, onFocusInput: () => undefined };
    const view = render(<SearchResults {...props} authorOf={() => ({ name: '알 수 없는 사용자', bot: false })} />);
    expect(document.querySelector('.search-author')?.textContent).toBe('알 수 없는 사용자');
    view.rerender(<SearchResults {...props} authorOf={(id) => ({ name: id === 'u1' ? '홍길동' : '?', bot: true })} />);
    expect(document.querySelector('.search-author')?.textContent).toContain('홍길동');
    expect(search).toHaveBeenCalledTimes(1);
  });
});
