/** search2-back: compact 검색 머리 「뒤로」 = 진입 직전 화면(replace, history.back 금지). 01·03·06·07은 search-fix2.test.tsx. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import type { DataSource, SearchResult, SearchSort, Snapshot } from '../../src/data';
import { AppShell } from '../../src/features/layout/index.js';
import { SEARCH_COPY } from '../../src/features/search';
import { memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

let hist: MemoryHistory = createMemoryHistory('/');
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** 목록에서 대화 하나를 지울 수 있는 데이터 소스(삭제·탈퇴로 목록에서 사라짐 흉내). */
function removable(base: DataSource) {
  let gone: string | null = null;
  let from: Snapshot | null = null;
  let cached: Snapshot | null = null;
  const listeners = new Set<() => void>();
  const getSnapshot = (): Snapshot => {
    const snap = base.getSnapshot();
    if (gone === null) return snap;
    if (from !== snap || cached === null) {
      from = snap;
      cached = { ...snap, spaces: snap.spaces.filter((s) => s.id !== gone) };
    }
    return cached;
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    const off = base.subscribe(listener);
    return () => {
      listeners.delete(listener);
      off();
    };
  };
  const remove = (id: string) => {
    gone = id;
    listeners.forEach((l) => l());
  };
  return { getSnapshot, subscribe, remove };
}

function setup(width: number, initial = '/', withRemoval = false) {
  installViewport(width);
  hist = createMemoryHistory(initial);
  const calls: { resolve: (r: SearchResult) => void }[] = [];
  const ds = memory();
  const store = removable(ds);
  const user = userEvent.setup();
  render(
    <AppShell
      history={hist}
      dataSource={{
        ...ds,
        ...(withRemoval ? { getSnapshot: store.getSnapshot, subscribe: store.subscribe } : {}),
        search: (_q: string, _sort: SearchSort, _cursor: string | null) => new Promise<SearchResult>((resolve) => calls.push({ resolve })),
      }}
    />,
  );
  const input = () => screen.getByRole('combobox', { name: SEARCH_COPY.inputLabel });
  const answer = async (i: number, r: SearchResult) => act(async () => calls[i]!.resolve(r));
  return { user, input, answer, remove: (id: string) => act(() => store.remove(id)) };
}
const nav = () => document.querySelector('nav .sidebar-search-nav') as HTMLAnchorElement;
const back = () => screen.getByRole('button', { name: '뒤로' });
const composer = () => document.querySelector('[data-composer="main"] textarea');
const hitIn = (conversationId: string, messageId: string): SearchResult => ({
  ok: true,
  value: {
    hits: [{ messageId, conversationId, seq: 1, threadRootId: null, authorId: 'u1', createdAt: '2026-12-13T00:00:00.000Z', body: `회의 ${messageId}`, matches: [{ start: 0, length: 2 }] }],
    nextCursor: null,
    total: 1,
    totalCapped: false,
  },
});

describe('search2-back compact 검색 머리 「뒤로」 = 진입 직전 화면', () => {
  it('SEARCH2-BACK-02 공간 → 「검색」 내비 → 「뒤로」 = 공간(/ replace), 포커스 「검색」 내비', async () => {
    const { user } = setup(390);
    await user.click(nav());
    expect(hist.pathname()).toBe('/search');
    const before = hist.entries();
    await user.click(back());
    expect(hist.pathname()).toBe('/');
    expect(hist.entries()).toEqual([...before.slice(0, -1), '/']);
    expect(document.activeElement).toBe(nav());
  });

  it('SEARCH2-BACK-04 대화 X → Ctrl+K → 검색 → 카드(Y) → 대화 「뒤로」(결과) → 머리 「뒤로」 = X(Y 아님), 포커스 작성기', async () => {
    const { user, input, answer } = setup(390);
    await user.click(screen.getByRole('button', { name: 'general' }));
    expect(hist.pathname()).toBe('/c/c1');
    await user.keyboard('{Control>}k{/Control}');
    await user.click(input());
    await user.keyboard('회의{Enter}');
    await answer(0, hitIn('c2', 'm3'));
    await user.click(document.querySelector('a.search-card') as HTMLAnchorElement);
    expect(hist.pathname()).toBe('/c/c2');
    await user.click(back());
    expect(hist.pathname()).toBe('/search');
    const before = hist.entries();
    await user.click(back());
    expect(hist.pathname()).toBe('/c/c1');
    expect(hist.entries()).toEqual([...before.slice(0, -1), '/c/c1']);
    expect(document.activeElement).toBe(composer());
  });

  it('SEARCH2-BACK-05 저장된 항목 → Ctrl+K → 「뒤로」 = 저장된 항목(/saved replace), 포커스 h1', async () => {
    const { user } = setup(390, '/saved');
    expect(document.querySelector('h1.saved-title')).not.toBeNull();
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    const before = hist.entries();
    await user.click(back());
    expect(hist.pathname()).toBe('/saved');
    expect(hist.entries()).toEqual([...before.slice(0, -1), '/saved']);
    expect(document.activeElement).toBe(document.querySelector('h1.saved-title'));
  });

  it('SEARCH2-BACK-08 출처 대화가 삭제·탈퇴로 목록에서 사라짐 → 「뒤로」 = 공간, 포커스 「검색」 내비', async () => {
    const { user, remove } = setup(390, '/', true);
    await user.click(screen.getByRole('button', { name: 'general' }));
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    await remove('c1');
    await user.click(back());
    expect(hist.pathname()).toBe('/');
    expect(document.activeElement).toBe(nav());
  });

  it('SEARCH2-BACK-09 /search에서 Ctrl+K 반복 → 출처 불변(「뒤로」 = 처음 출처 X)', async () => {
    const { user } = setup(390);
    await user.click(screen.getByRole('button', { name: 'general' }));
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    const entries = hist.entries();
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.entries()).toEqual(entries);
    await user.click(back());
    expect(hist.pathname()).toBe('/c/c1');
    expect(document.activeElement).toBe(composer());
  });

  it('SEARCH2-BACK-11 (보강) 스레드 열린 대화 X → Ctrl+K → 「뒤로」 = X?thread= replace, 스레드 패널 다시 열림', async () => {
    const { user } = setup(390, '/c/c1?thread=m1');
    expect(document.querySelector('.thread-panel, [data-composer="thread"]')).not.toBeNull();
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    const before = hist.entries();
    await user.click(back());
    expect(hist.entries()).toEqual([...before.slice(0, -1), '/c/c1?thread=m1']);
    expect(document.querySelector('[data-composer="thread"]')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('SEARCH2-BACK-10 wide(1280): 검색 머리 「뒤로」 없음 — 영향 0', async () => {
    const { user } = setup(1280);
    await user.click(screen.getByRole('button', { name: 'general' }));
    await user.keyboard('{Control>}k{/Control}');
    expect(hist.pathname()).toBe('/search');
    expect(document.querySelector('.search-back')).toBeNull();
    expect(screen.queryByRole('button', { name: '뒤로' })).toBeNull();
  });
});
