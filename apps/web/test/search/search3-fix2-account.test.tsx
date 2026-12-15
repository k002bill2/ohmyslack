/** search3-fix2: 작성자 필터 목록이 계정 전환(같은 소스의 /api/me 재확인으로 account id가 바뀜) 뒤 남지 않음(리뷰 확인 필요). 참고 출처: 일반 관념(메신저 메시지 검색). */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryHistory } from '../../src/app/route.js';
import type { DataSource, Member, SearchResult, Snapshot, Space } from '../../src/data';
import { AppShell } from '../../src/features/layout/index.js';
import { SEARCH_COPY } from '../../src/features/search';
import { memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** 스냅숏의 account만 바꿔 끼우는 데이터 소스(셸은 마운트 유지 — 다른 탭 로그인 뒤 복귀 절차 흉내). */
function switchable(base: DataSource) {
  let account: NonNullable<Snapshot['account']> | null = null;
  let from: Snapshot | null = null;
  let cached: Snapshot | null = null;
  const listeners = new Set<() => void>();
  const getSnapshot = (): Snapshot => {
    const snap = base.getSnapshot();
    if (account === null) return snap;
    if (from !== snap || cached === null) {
      from = snap;
      cached = { ...snap, account };
    }
    return cached satisfies Snapshot;
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    const off = base.subscribe(listener);
    return () => {
      listeners.delete(listener);
      off();
    };
  };
  const switchTo = (next: NonNullable<Snapshot['account']>) => {
    account = next;
    cached = null;
    listeners.forEach((l) => l());
  };
  return { getSnapshot, subscribe, switchTo, current: () => getSnapshot().account };
}

const SPACES: Space[] = [{ id: 'c1', kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 }];
const MEMBERS: Readonly<Record<string, Member[]>> = {
  ua: [{ id: 'ua', displayName: '에이', role: 'owner' }, { id: 'ux', displayName: '옛동료', role: 'member' }],
  ub: [{ id: 'ub', displayName: '비', role: 'member' }, { id: 'uy', displayName: '새동료', role: 'member' }],
};

describe('search3-fix2 작성자 목록 계정 전환(리뷰 확인 필요)', () => {
  it('SEARCH3-FIX2-03 작성자 팝오버로 목록을 불러온 뒤 계정 전환 → 다시 열면 새 계정으로 다시 불러옴, 옛 계정 이름 0', async () => {
    installViewport(1280);
    const ds = memory({ spaces: SPACES, account: { id: 'ua', displayName: '에이', role: 'owner' } });
    const store = switchable(ds);
    const memberCalls: string[] = [];
    const user = userEvent.setup();
    render(
      <AppShell
        history={createMemoryHistory('/')}
        dataSource={{
          ...ds,
          getSnapshot: store.getSnapshot,
          subscribe: store.subscribe,
          search: () => new Promise<SearchResult>(() => undefined),
          searchAuthor: () => ({ name: '', bot: false }),
          listMembers: () => {
            const id = store.current()?.id ?? '';
            memberCalls.push(id);
            return Promise.resolve({ ok: true as const, value: MEMBERS[id] ?? [] });
          },
        }}
      />,
    );
    await user.click(document.querySelector('nav .sidebar-search-nav') as HTMLElement);
    const slot = () => document.querySelector('.search-filter-slot') as HTMLElement;
    const author = () => slot().querySelectorAll<HTMLButtonElement>('.search-filter-trigger')[1]!;
    await user.click(author());
    expect(memberCalls).toEqual(['ua']);
    expect(within(screen.getByRole('dialog', { name: SEARCH_COPY.pickAuthor })).getByRole('option', { name: /옛동료/ })).toBeTruthy();
    await user.keyboard('{Escape}');

    expect(document.activeElement).toBe(author());
    await act(async () => store.switchTo({ id: 'ub', displayName: '비', role: 'member' }));
    expect(document.querySelector('.search-filter-slot')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(author());
    await user.click(author());
    expect(memberCalls).toEqual(['ua', 'ub']);
    const dialog = screen.getByRole('dialog', { name: SEARCH_COPY.pickAuthor });
    expect(within(dialog).queryByRole('option', { name: /옛동료/ })).toBeNull();
    expect(within(dialog).getByRole('option', { name: /새동료/ })).toBeTruthy();
  });

  it('SEARCH4-P3-02 작성자 팝오버 찾기 입력에 포커스가 있을 때 계정 전환 → 팝오버 닫힘·포커스는 작성자 칩(BODY 아님), 다시 열면 새 계정 목록', async () => {
    installViewport(1280);
    const ds = memory({ spaces: SPACES, account: { id: 'ua', displayName: '에이', role: 'owner' } });
    const store = switchable(ds);
    const memberCalls: string[] = [];
    const user = userEvent.setup();
    render(
      <AppShell
        history={createMemoryHistory('/')}
        dataSource={{
          ...ds,
          getSnapshot: store.getSnapshot,
          subscribe: store.subscribe,
          search: () => new Promise<SearchResult>(() => undefined),
          searchAuthor: () => ({ name: '', bot: false }),
          listMembers: () => {
            const id = store.current()?.id ?? '';
            memberCalls.push(id);
            return Promise.resolve({ ok: true as const, value: MEMBERS[id] ?? [] });
          },
        }}
      />,
    );
    await user.click(document.querySelector('nav .sidebar-search-nav') as HTMLElement);
    const slot = () => document.querySelector('.search-filter-slot') as HTMLElement;
    const author = () => slot().querySelectorAll<HTMLButtonElement>('.search-filter-trigger')[1]!;
    await user.click(author());
    const dialog = screen.getByRole('dialog', { name: SEARCH_COPY.pickAuthor });
    expect(dialog.contains(document.activeElement)).toBe(true);

    await act(async () => store.switchTo({ id: 'ub', displayName: '비', role: 'member' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(author());
    await user.click(author());
    expect(memberCalls).toEqual(['ua', 'ub']);
    expect(within(screen.getByRole('dialog', { name: SEARCH_COPY.pickAuthor })).queryByRole('option', { name: /옛동료/ })).toBeNull();
  });

  it('SEARCH4-P3-03 이전 계정 작성자 목록 응답이 계정 전환 뒤 늦게 와도 새 계정 목록을 덮지 않음(REVIEW 3.13)', async () => {
    installViewport(1280);
    const ds = memory({ spaces: SPACES, account: { id: 'ua', displayName: '에이', role: 'owner' } });
    const store = switchable(ds);
    const pending: Array<() => void> = [];
    const user = userEvent.setup();
    render(
      <AppShell
        history={createMemoryHistory('/')}
        dataSource={{
          ...ds,
          getSnapshot: store.getSnapshot,
          subscribe: store.subscribe,
          search: () => new Promise<SearchResult>(() => undefined),
          searchAuthor: () => ({ name: '', bot: false }),
          listMembers: () => {
            const id = store.current()?.id ?? '';
            if (id !== 'ua') return Promise.resolve({ ok: true as const, value: MEMBERS[id] ?? [] });
            return new Promise((resolve) => pending.push(() => resolve({ ok: true as const, value: MEMBERS.ua ?? [] })));
          },
        }}
      />,
    );
    await user.click(document.querySelector('nav .sidebar-search-nav') as HTMLElement);
    const author = () => (document.querySelector('.search-filter-slot') as HTMLElement).querySelectorAll<HTMLButtonElement>('.search-filter-trigger')[1]!;
    await user.click(author());
    expect(pending).toHaveLength(1);
    await act(async () => store.switchTo({ id: 'ub', displayName: '비', role: 'member' }));
    await user.click(author());
    await act(async () => pending[0]!());
    const dialog = screen.getByRole('dialog', { name: SEARCH_COPY.pickAuthor });
    expect(within(dialog).queryByRole('option', { name: /옛동료/ })).toBeNull();
    expect(within(dialog).getByRole('option', { name: /새동료/ })).toBeTruthy();
  });

  it.each([
    ['대화', 0, SEARCH_COPY.pickConversation],
    ['날짜', 2, SEARCH_COPY.pickDate],
  ])('SEARCH4-FIX-S4-02 %s 팝오버에 입력한 채 계정 전환 → 열린 dialog 0개, 포커스는 해당 칩', async (_label, chipIndex, title) => {
    installViewport(1280);
    const ds = memory({ spaces: SPACES, account: { id: 'ua', displayName: '에이', role: 'owner' } });
    const store = switchable(ds);
    const user = userEvent.setup();
    render(
      <AppShell
        history={createMemoryHistory('/')}
        dataSource={{
          ...ds,
          getSnapshot: store.getSnapshot,
          subscribe: store.subscribe,
          search: () => new Promise<SearchResult>(() => undefined),
          searchAuthor: () => ({ name: '', bot: false }),
          listMembers: () => Promise.resolve({ ok: true as const, value: [] }),
        }}
      />,
    );
    await user.click(document.querySelector('nav .sidebar-search-nav') as HTMLElement);
    const chip = () => (document.querySelector('.search-filter-slot') as HTMLElement).querySelectorAll<HTMLButtonElement>('.search-filter-trigger')[chipIndex]!;
    await user.click(chip());
    const dialog = screen.getByRole('dialog', { name: title });
    const input = dialog.querySelector('input') as HTMLInputElement;
    input.focus();
    expect(dialog.contains(document.activeElement)).toBe(true);

    await act(async () => store.switchTo({ id: 'ub', displayName: '비', role: 'member' }));
    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
    expect(document.activeElement).toBe(chip());
  });
});
