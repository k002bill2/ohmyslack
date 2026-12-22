/** compact 하단 바(셸) 테스트 공용: 다섯 화면이 모두 열리는 메모리 셸 + 기록 호출 기록. 참고 출처: 일반 관념. */
import { act, render } from '@testing-library/react';
import { createMemoryHistory, type RouteHistory } from '../../src/app/route.js';
import type { Account, DataSource, Snapshot } from '../../src/data';
import { toStatusBoardView } from '../../src/data/status-boards.js';
import { AppShell } from '../../src/features/layout/index.js';
import { seed, memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';
import { board } from '../status-board/fixtures.js';

export const HREFS = ['/search', '/saved', '/unreads', '/reminders', '/status'];
export const $ = <E extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<E>(selector);
export const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
export const bar = () => $('.app-shell > nav.tab-bar');
export const tab = (href: string) => $<HTMLAnchorElement>(`.app-shell > nav.tab-bar a[href="${href}"]`)!;
export const active = () => document.activeElement?.getAttribute('href') ?? document.activeElement?.tagName;
export const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => undefined);
};

export interface Boot {
  readonly path?: string;
  readonly width?: number;
  readonly boards?: boolean;
  readonly snapshot?: Partial<Snapshot>;
  readonly source?: Partial<DataSource>;
}

export async function boot({ path = '/', width = 390, boards = true, snapshot = {}, source = {} }: Boot = {}) {
  installViewport(width);
  const base = memory({
    account: { id: 'u1', displayName: '오너', role: 'owner' } as Account,
    reminderEntries: [],
    statusBoards: { boards: boards ? [toStatusBoardView(board())] : [], error: null },
    ...snapshot,
  });
  let over: Partial<Snapshot> = {};
  let from: Snapshot | null = null;
  let cached: Snapshot = seed();
  const listeners = new Set<() => void>();
  const ok = { ok: true, value: null } as const;
  const ds: DataSource = {
    ...base,
    getSnapshot: () => {
      const snap = base.getSnapshot();
      if (from !== snap) {
        from = snap;
        cached = { ...snap, ...over };
      }
      return cached;
    },
    subscribe: (l) => {
      listeners.add(l);
      const off = base.subscribe(l);
      return () => {
        listeners.delete(l);
        off();
      };
    },
    setReminder: () => Promise.resolve(ok),
    clearReminder: () => Promise.resolve(ok),
    refreshReminders: () => Promise.resolve(ok),
    refreshStatusBoards: () => Promise.resolve(),
    discoverChannels: () => Promise.resolve({ ok: true, value: [] }),
    joinChannel: () => Promise.resolve({ ok: true, value: 'c1' }),
    listMembers: () => Promise.resolve({ ok: true, value: [] }),
    startDm: () => Promise.resolve({ ok: true, value: 'd1' }),
    createChannel: () => Promise.resolve({ ok: true, value: 'c1' }),
    ...source,
  };
  const memoryHistory = createMemoryHistory(path);
  const calls: string[] = [];
  const history: RouteHistory = {
    ...memoryHistory,
    push: (p) => {
      calls.push(`push ${p}`);
      memoryHistory.push(p);
    },
    replace: (p) => {
      calls.push(`replace ${p}`);
      memoryHistory.replace(p);
    },
  };
  const view = render(<AppShell dataSource={ds} history={history} />);
  await settle();
  calls.length = 0;
  return {
    calls,
    path: () => memoryHistory.pathname(),
    entries: () => memoryHistory.entries(),
    unmount: view.unmount,
    systemBack: async () => {
      act(() => memoryHistory.back());
      await settle();
    },
    /** 서버 데이터가 바뀐 것처럼 스냅숏을 덮어쓴다. */
    patch: async (next: Partial<Snapshot>) => {
      over = { ...over, ...next };
      from = null;
      act(() => listeners.forEach((l) => l()));
      await settle();
    },
  };
}
