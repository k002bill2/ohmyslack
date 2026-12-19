/** SBD-AC-07 진행 현황 「확인」(dismiss) 데이터 계층·면 배선(계약 §3-1·§4, stbd-design ★B §6). 참고 출처: 자체 설계(stbd-dismiss 계약, stbd-design ★B). */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StatusBoard, StatusBoardItem } from '../../../../packages/shared/src/status-board.js';
import { createMemoryHistory } from '../../src/app/route.js';
import { createStatusBoardState } from '../../src/data/status-boards.js';
import { AppShell } from '../../src/features/layout/index.js';
import { installViewport } from '../helpers/viewport.js';
import { flush, setup } from '../sync/fake-server.js';
import { BOT_A } from './fixtures.js';

const settle = async () => {
  for (let i = 0; i < 12; i += 1) await act(async () => void (await flush()));
};
let stop: (() => void) | undefined;
afterEach(() => {
  cleanup();
  stop?.();
  stop = undefined;
});

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const fail = (run: string, extra: Partial<StatusBoardItem> = {}): StatusBoardItem => ({
  id: `fail:${run}`,
  state: 'failed',
  group: '실패 · 미확인',
  label: `실패 ${run.slice(0, 4)}`,
  detail: '빌드 실패: 타입 검사 오류',
  copy: `#${run.slice(0, 4)}`,
  dismiss: true,
  ...extra,
});
const boardOf = (items: StatusBoardItem[], revision = 1): StatusBoard => ({
  bot_user_id: BOT_A,
  title: '봇 진행 현황',
  revision,
  updated_at: ago(1),
  generated_at: ago(1),
  items,
});
const ITEMS = () => [fail('5de7aaaa'), fail('8f3abbbb'), { id: 'run1', state: 'running', group: '레인', label: '진행 중 항목' } satisfies StatusBoardItem];
const itemIds = (boards: readonly { readonly items: readonly { readonly id: string }[] }[] | undefined) => boards?.flatMap((b) => b.items.map((i) => i.id));

async function bootSource(items = ITEMS()) {
  const h = setup();
  stop = () => h.ds.stop();
  let current: StatusBoard[] = [boardOf(items)];
  h.server.on('GET /api/status-boards', () => ({ status: 200, body: { boards: current } }));
  await h.ds.resume();
  await settle();
  await h.ds.refreshStatusBoards?.();
  return { h, setBoards: (b: StatusBoard[]) => (current = b) };
}

describe('SBD-AC-07 데이터 계층(http-source · store)', () => {
  it('SBD-AC-07 GET 항목의 dismiss: true를 화면 값 dismiss로 옮김(없으면 키 없음)', async () => {
    const { h } = await bootSource([fail('5de7aaaa'), fail('8f3abbbb', { dismiss: undefined })]);
    const items = h.ds.getSnapshot().statusBoards?.boards?.[0]?.items ?? [];
    expect(items[0]?.dismiss).toBe(true);
    expect('dismiss' in (items[1] ?? {})).toBe(false);
  });

  it('SBD-AC-07 dismissStatusItem → POST /api/status-boards/:bot/dismiss { item_id } + X-CSRF-Token, 204면 프레임 전에도 행 제거', async () => {
    const { h } = await bootSource();
    let seen: { body: unknown; csrf: string | null } | null = null;
    h.server.on(`POST /api/status-boards/${BOT_A}/dismiss`, (_url, init) => {
      seen = { body: JSON.parse(String(init?.body)), csrf: new Headers(init?.headers).get('X-CSRF-Token') };
      return { status: 204 };
    });
    const result = await h.ds.dismissStatusItem!(BOT_A, 'fail:5de7aaaa');
    expect(result).toEqual({ ok: true, value: null });
    expect(seen).toEqual({ body: { item_id: 'fail:5de7aaaa' }, csrf: 'csrf-1' });
    expect(itemIds(h.ds.getSnapshot().statusBoards?.boards)).toEqual(['fail:8f3abbbb', 'run1']);
  });

  it('SBD-AC-07 404·5xx·네트워크는 실패 분류 그대로 돌려주고 목록은 그대로(재조회는 화면이 1회)', async () => {
    const { h } = await bootSource();
    h.server.on(`POST /api/status-boards/${BOT_A}/dismiss`, () => ({ status: 404, body: { error: { code: 'not_found', message: 'x' } } }));
    expect(await h.ds.dismissStatusItem!(BOT_A, 'fail:5de7aaaa')).toMatchObject({ ok: false, status: 404 });
    h.server.on(`POST /api/status-boards/${BOT_A}/dismiss`, () => ({ status: 503 }));
    expect(await h.ds.dismissStatusItem!(BOT_A, 'fail:5de7aaaa')).toMatchObject({ ok: false, status: 503 });
    h.server.on(`POST /api/status-boards/${BOT_A}/dismiss`, () => 'network');
    expect(await h.ds.dismissStatusItem!(BOT_A, 'fail:5de7aaaa')).toMatchObject({ ok: false, status: 'network' });
    expect(itemIds(h.ds.getSnapshot().statusBoards?.boards)).toEqual(['fail:5de7aaaa', 'fail:8f3abbbb', 'run1']);
  });

  it('SBD-AC-07 204 뒤 서버 프레임(revision+1)은 그대로 적용', async () => {
    const { h } = await bootSource();
    h.server.on(`POST /api/status-boards/${BOT_A}/dismiss`, () => ({ status: 204 }));
    await h.ds.dismissStatusItem!(BOT_A, 'fail:5de7aaaa');
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: BOT_A, board: boardOf([fail('8f3abbbb')], 2) }));
    await settle();
    expect(itemIds(h.ds.getSnapshot().statusBoards?.boards)).toEqual(['fail:8f3abbbb']);
  });

  it('SBD-AC-07 store.removeItem: 제거 전에 시작된 GET 응답(제거 전 스냅샷)은 그 봇 항목을 되살리지 못함(REVIEW 3.13)', async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    const state = createStatusBoardState({
      fetchList: () => new Promise((res) => resolvers.push(res)),
      failureOf: () => ({ status: 'network' }),
      onChange: vi.fn(),
    });
    const first = state.refresh();
    resolvers[0]!({ boards: [boardOf(ITEMS())] });
    await first;
    const stale = state.refresh();
    state.removeItem(BOT_A, 'fail:5de7aaaa');
    expect(itemIds(state.snapshot().boards)).toEqual(['fail:8f3abbbb', 'run1']);
    resolvers[1]!({ boards: [boardOf(ITEMS())] });
    await stale;
    expect(itemIds(state.snapshot().boards)).toEqual(['fail:8f3abbbb', 'run1']);
    state.applyFrame(BOT_A, boardOf([fail('8f3abbbb')], 2));
    expect(itemIds(state.snapshot().boards)).toEqual(['fail:8f3abbbb']);
  });
});

describe('SBD-AC-07a 면 배선(AppShell)', () => {
  async function boot(path: string, width = 1280) {
    const h = setup();
    stop = () => h.ds.stop();
    h.server.on('GET /api/status-boards', () => ({ status: 200, body: { boards: [boardOf(ITEMS())] } }));
    await h.ds.resume();
    await settle();
    installViewport(width);
    render(<AppShell dataSource={h.ds} history={createMemoryHistory(path)} />);
    await settle();
    return h;
  }

  it('SBD-AC-07a /status 화면 = dismiss 항목마다 버튼 1개, 누르면 POST 1회 → 행 제거', async () => {
    const h = await boot('/status');
    expect(document.querySelectorAll('.status-board .status-row-dismiss')).toHaveLength(2);
    h.server.on(`POST /api/status-boards/${BOT_A}/dismiss`, () => ({ status: 204 }));
    fireEvent.click(document.querySelector('[data-status-item="fail:5de7aaaa"] .status-row-dismiss')!);
    await settle();
    expect(h.server.log.filter((l) => l.startsWith('POST /api/status-boards/'))).toHaveLength(1);
    expect(document.querySelector('[data-status-item="fail:5de7aaaa"]')).toBeNull();
    expect(document.querySelectorAll('.status-board .status-row-dismiss')).toHaveLength(1);
  });

  it('SBD-AC-07a 사이드바 레이어(펼침) = 버튼 0개(★B 레이어에는 없음)', async () => {
    await boot('/');
    fireEvent.click(document.querySelector<HTMLButtonElement>('.status-layer-toggle')!);
    await settle();
    expect(document.querySelectorAll('section.status-layer [data-status-item]').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('.status-row-dismiss')).toHaveLength(0);
  });

  it('SBD-AC-07a compact(390) 머리 칩 면 = 버튼 0개', async () => {
    await boot('/', 390);
    expect(document.querySelectorAll('.status-row-dismiss')).toHaveLength(0);
  });
});
