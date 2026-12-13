/** s2-fix: compact 검색 머리 「뒤로」 — 작성기 없는·나간 출처, 터치 포커스, 스레드 원문 삭제, 계정 전환. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import type { DataSource, SearchResult, SearchSort, Snapshot } from '../../src/data';
import { AppShell } from '../../src/features/layout/index.js';
import { memory, seed } from '../helpers/fixtures.js';
import { installViewport, setCoarsePointer } from '../helpers/viewport.js';

let hist: MemoryHistory = createMemoryHistory('/');
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** 스냅숏을 바꿔 끼울 수 있는 데이터 소스(다른 기기 나가기·원문 삭제·계정 전환 흉내). */
function patchable(base: DataSource) {
  let patchFn: ((s: Snapshot) => Snapshot) | null = null;
  let from: Snapshot | null = null;
  let cached: Snapshot | null = null;
  const listeners = new Set<() => void>();
  const getSnapshot = (): Snapshot => {
    const snap = base.getSnapshot();
    if (patchFn === null) return snap;
    if (from !== snap || cached === null) {
      from = snap;
      cached = patchFn(snap);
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
  const patch = (fn: (s: Snapshot) => Snapshot) => {
    patchFn = fn;
    cached = null;
    listeners.forEach((l) => l());
  };
  return { getSnapshot, subscribe, patch };
}

function setup(initial: string, overrides: Partial<Snapshot> = {}, options: { readonly touch?: boolean } = {}) {
  installViewport(390);
  if (options.touch === true) setCoarsePointer(true);
  hist = createMemoryHistory(initial);
  const ds = memory(overrides);
  const store = patchable(ds);
  const user = userEvent.setup();
  render(
    <AppShell
      history={hist}
      dataSource={{
        ...ds,
        getSnapshot: store.getSnapshot,
        subscribe: store.subscribe,
        search: (_q: string, _sort: SearchSort, _cursor: string | null) => new Promise<SearchResult>(() => undefined),
      }}
    />,
  );
  return { user, patch: (fn: (s: Snapshot) => Snapshot) => act(() => store.patch(fn)) };
}
const nav = () => document.querySelector('nav .sidebar-search-nav') as HTMLAnchorElement;
const back = () => screen.getByRole('button', { name: '뒤로' });
const composer = () => document.querySelector('[data-composer="main"] textarea');
const ctrlK = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  expect(hist.pathname()).toBe('/search');
};

describe('s2-fix compact 검색 「뒤로」 출처 보강', () => {
  it('SEARCH2-BACK-12 작성기 없는 locked DM 출처 → 「뒤로」 = 그 DM, 포커스 작성기 안내(BODY 아님)', async () => {
    const spaces = seed().spaces.map((s) => (s.id === 'd1' ? { ...s, peerInactiveName: '홍길동' } : s));
    const { user } = setup('/c/d1', { spaces });
    expect(composer()).toBeNull();
    await ctrlK(user);
    await user.click(back());
    expect(hist.pathname()).toBe('/c/d1');
    expect(document.activeElement).toBe(document.querySelector('main.conversation-pane > .composer-notice'));
  });

  it('SEARCH2-BACK-12 이 기기에서 나간 채널(left) 출처 → 「뒤로」 = 공간 폴백, 포커스 「검색」 내비', async () => {
    const spaces = seed().spaces.map((s) => (s.id === 'c1' ? { ...s, left: true } : s));
    const { user } = setup('/c/c1', { spaces });
    await ctrlK(user);
    await user.click(back());
    expect(hist.pathname()).toBe('/');
    expect(document.activeElement).toBe(nav());
  });

  it('SEARCH2-BACK-12 「뒤로」로 돌아간 대화가 목록에서 사라짐(다른 기기 나가기 늦은 반영) → 「찾을 수 없음」 화면, 포커스 BODY 아님', async () => {
    const { user, patch } = setup('/c/c1');
    await ctrlK(user);
    await user.click(back());
    expect(hist.pathname()).toBe('/c/c1');
    expect(document.activeElement).toBe(composer());
    await patch((s) => ({ ...s, spaces: s.spaces.filter((x) => x.id !== 'c1') }));
    expect(document.querySelector('.left-channel-notice')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.querySelector('main.conversation-pane')?.contains(document.activeElement)).toBe(true);
  });

  it('SEARCH2-BACK-13 터치 우선 기기: 대화 X → Ctrl+K → 「뒤로」 = X, 포커스 대화 제목(F4 터치 규칙, 가상 키보드 방지)', async () => {
    const { user } = setup('/c/c1', {}, { touch: true });
    await ctrlK(user);
    await user.click(back());
    expect(hist.pathname()).toBe('/c/c1');
    expect(document.activeElement).toBe(document.querySelector('h1.conversation-title'));
  });

  it('SEARCH2-BACK-14 스레드 출처의 원문이 검색 중 삭제 → 「뒤로」 = X?thread=, 패널 없음, 포커스 작성기(BODY 아님)', async () => {
    const { user, patch } = setup('/c/c1?thread=m1');
    await ctrlK(user);
    await patch((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== 'm1' && m.rootId !== 'm1') }));
    await user.click(back());
    expect(hist.entries().at(-1)).toBe('/c/c1?thread=m1');
    expect(document.querySelector('.thread-panel')).toBeNull();
    expect(document.activeElement).toBe(composer());
  });

  it('SEARCH2-BACK-14 스레드 출처가 그대로면 포커스는 스레드 패널 안(F4가 덮어쓰지 않음)', async () => {
    const { user } = setup('/c/c1?thread=m1');
    await ctrlK(user);
    await user.click(back());
    expect(document.querySelector('.thread-panel')?.contains(document.activeElement)).toBe(true);
  });

  it('SEARCH2-BACK-15 계정 전환 뒤 「뒤로」는 이전 계정의 출처를 쓰지 않음 → 공간', async () => {
    const { user, patch } = setup('/c/c1', { account: { id: 'ua', displayName: 'A', role: 'owner' } });
    await ctrlK(user);
    await patch((s) => ({ ...s, account: { id: 'ub', displayName: 'B', role: 'member' } }));
    await user.click(back());
    expect(hist.pathname()).toBe('/');
    expect(document.activeElement).toBe(nav());
  });

  it('SEARCH2-BACK-16 열린 대화가 catch-up 중에 목록에서 사라짐 → catch-up 끝나 「찾을 수 없음」이 그려진 뒤 포커스 그 화면(BODY 아님)', async () => {
    const { user, patch } = setup('/c/c1');
    await ctrlK(user);
    await user.click(back());
    expect(document.activeElement).toBe(composer());
    await patch((s) => ({ ...s, connection: 'catching-up', spaces: s.spaces.filter((x) => x.id !== 'c1') }));
    expect(document.querySelector('.left-channel-notice')).toBeNull();
    expect(document.activeElement).toBe(document.body);
    await patch((s) => ({ ...s, spaces: s.spaces.filter((x) => x.id !== 'c1') }));
    expect(document.querySelector('.left-channel-notice')).not.toBeNull();
    expect(document.querySelector('main.conversation-pane')?.contains(document.activeElement)).toBe(true);
  });
});
