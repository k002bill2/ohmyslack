/** CMP-45 2단계 진행 현황 레이어(UI_STATES §2-24-14–§2-24-20, STBOARD-AC-21–24·26–28·30). 참고 출처: 일반 관념(플로팅 진행 표시). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StatusBoard, StatusBoardItem } from '../../../../packages/shared/src/status-board.js';
import { createMemoryHistory } from '../../src/app/route.js';
import { toStatusBoardView } from '../../src/data/status-boards.js';
import { AppShell } from '../../src/features/layout/index.js';
import { Sidebar } from '../../src/features/sidebar/index.js';
import { STATUS_BOARD_ANNOUNCE_MIN_MS, StatusBoardLayer } from '../../src/features/status-board/index.js';
import { STATUS_BOARD_COPY } from '../../src/ui/copy.js';
import { installViewport } from '../helpers/viewport.js';
import { CONV, flush, setup } from '../sync/fake-server.js';
import { BOT_A, BOT_B } from './fixtures.js';

const settle = async () => {
  for (let i = 0; i < 12; i += 1) await act(async () => void (await flush()));
};
let stop: (() => void) | undefined;
afterEach(() => {
  cleanup();
  stop?.();
  stop = undefined;
  vi.useRealTimers();
});

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const item = (id: string, state: StatusBoardItem['state'], extra: Partial<StatusBoardItem> = {}): StatusBoardItem => ({
  id,
  state,
  group: '레인',
  label: `항목 ${id}`,
  link: { conversation_id: CONV },
  ...extra,
});
const fresh = (items: StatusBoardItem[], extra: Partial<StatusBoard> = {}): StatusBoard => ({
  bot_user_id: BOT_A,
  title: 'Jarvis 진행 현황',
  revision: 1,
  updated_at: ago(1),
  generated_at: ago(1),
  items,
  ...extra,
});
/** open 3 · alert 2 · done 1. */
const DEFAULT = () => [fresh([item('r1', 'running'), item('f1', 'failed'), item('a1', 'attention'), item('d1', 'done', { group: '최근 종결' })])];

async function boot(path = '/', width = 1280, boards: StatusBoard[] = DEFAULT()) {
  const h = setup();
  stop = () => h.ds.stop();
  let current = boards;
  h.server.on('GET /api/status-boards', () => ({ status: 200, body: { boards: current } }));
  await h.ds.resume();
  await settle();
  installViewport(width);
  const history = createMemoryHistory(path);
  const view = render(<AppShell dataSource={h.ds} history={history} />);
  await settle();
  let revision = 1;
  const push = async (board: StatusBoard | null, bot = BOT_A) => {
    revision += 1;
    const next = board === null ? null : { ...board, revision };
    current = next === null ? current.filter((b) => b.bot_user_id !== bot) : [...current.filter((b) => b.bot_user_id !== bot), next];
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: bot, board: next }));
    await settle();
  };
  return { h, history, view, push };
}
const layer = () => document.querySelector<HTMLElement>('nav.sidebar section.status-layer');
const toggle = () => document.querySelector<HTMLButtonElement>('.status-layer-toggle')!;
const viewAll = () => document.querySelector<HTMLAnchorElement>('.status-layer-viewall')!;
const action = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.status-layer-action')].find((b) => b.textContent === name)!;
const statusRow = () => document.querySelector<HTMLElement>('nav .sidebar-status');
const live = () => [...document.querySelectorAll('.app-shell > .visually-hidden[aria-live="polite"]')].map((el) => el.textContent).join('|');
const expand = async () => {
  fireEvent.click(toggle());
  await settle();
};

describe('STBOARD-AC-21 자리·접힘 텍스트', () => {
  it('STBOARD-AC-21 펼친 사이드바 + open 3·alert 2 → .sidebar 안 section.status-layer 1개(이름 G-265), 공간 목록 뒤·.sidebar-account 앞, 「진행 3 · 실패 2」, aria-expanded=false', async () => {
    await boot();
    const nav = document.querySelector<HTMLElement>('nav.sidebar')!;
    expect(nav.querySelectorAll('section.status-layer')).toHaveLength(1);
    const el = layer()!;
    expect(el.getAttribute('aria-label')).toBe(STATUS_BOARD_COPY.regionLabel);
    const kids = [...nav.children];
    const list = nav.querySelector(':scope > .space-sections, :scope > .space-list, :scope > .empty-state')!;
    expect(kids.indexOf(el)).toBeGreaterThan(kids.indexOf(list));
    expect(el.nextElementSibling?.classList.contains('sidebar-account')).toBe(true);
    expect(toggle().textContent).toBe(STATUS_BOARD_COPY.pillAlert(3, 2));
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(el.dataset['state']).toBe('collapsed');
  });

  it('STBOARD-AC-21 alert 0 → 「진행 3」', async () => {
    await boot('/', 1280, [fresh([item('r1', 'running'), item('q1', 'queued'), item('w1', 'waiting')])]);
    expect(toggle().textContent).toBe(STATUS_BOARD_COPY.pill(3));
  });
});

describe('STBOARD-AC-22 렌더 0 조건', () => {
  it('STBOARD-AC-22 open 0 · 상태판 0개 → 레이어 0', async () => {
    const { view } = await boot('/', 1280, [fresh([item('d1', 'done')])]);
    expect(layer()).toBeNull();
    view.unmount();
    stop?.();
    await boot('/', 1280, []);
    expect(layer()).toBeNull();
  });

  it('STBOARD-AC-22 로딩(첫 응답 전) · 첫 로드 실패 → 렌더 0', () => {
    const props = { refresh: async () => undefined, spaces: [], expanded: false, onExpandedChange: () => undefined, onHide: () => undefined, onViewAll: () => undefined, onOpen: () => undefined };
    const a = render(<StatusBoardLayer {...props} view={{ boards: undefined, error: null }} />);
    expect(a.container.innerHTML).toBe('');
    a.rerender(<StatusBoardLayer {...props} view={{ boards: undefined, error: { kind: 'failure', failure: { status: 'network' } } }} />);
    expect(a.container.innerHTML).toBe('');
    a.rerender(<StatusBoardLayer {...props} view={{ boards: DEFAULT().map(toStatusBoardView), error: null }} />);
    expect(a.container.querySelector('section.status-layer')).not.toBeNull();
  });

  it('STBOARD-AC-22 경로 /status → 레이어 0, compact(390) → 레이어 0', async () => {
    const { view } = await boot('/status');
    expect(statusRow()).not.toBeNull();
    expect(layer()).toBeNull();
    view.unmount();
    stop?.();
    await boot('/', 390);
    expect(statusRow()).not.toBeNull();
    expect(document.querySelector('section.status-layer')).toBeNull();
  });

  it('STBOARD-AC-22 레일(data-collapsed=true) → 슬롯 렌더 0, 펼친 사이드바만 렌더', () => {
    const slot = <section className="status-layer" aria-label="x" />;
    const base = { spaces: [], selectedId: null, onSelect: () => undefined, statusLayer: slot };
    const a = render(<Sidebar {...base} collapsed />);
    expect(a.container.querySelector('nav')!.getAttribute('data-collapsed')).toBe('true');
    expect(a.container.querySelector('section.status-layer')).toBeNull();
    a.rerender(<Sidebar {...base} collapsed={false} />);
    expect(a.container.querySelector('section.status-layer')).not.toBeNull();
  });
});

describe('STBOARD-AC-23 펼침·닫힘', () => {
  it('STBOARD-AC-23 펼치기 → aria-expanded=true, 포커스 「전체 보기」, 패널 = 미완료만 + 링크 규칙(AC-09), 패널 = 버튼 다음 형제', async () => {
    await boot();
    await expand();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(viewAll());
    const panel = document.getElementById(toggle().getAttribute('aria-controls')!)!;
    expect(toggle().nextElementSibling).toBe(panel);
    const ids = [...panel.querySelectorAll<HTMLElement>('[data-status-item]')].map((r) => r.dataset['statusItem']);
    expect(ids).toEqual(['r1', 'f1', 'a1']);
    expect(panel.querySelector('[data-status-item="r1"] a')!.getAttribute('href')).toBe(`/c/${CONV}`);
  });

  it('STBOARD-AC-23 Esc → 접힘 + 포커스 접힘 버튼, 「접기」 → 같음', async () => {
    await boot();
    await expand();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await settle();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle());
    await expand();
    fireEvent.click(action(STATUS_BOARD_COPY.collapse));
    await settle();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle());
  });

  it('STBOARD-AC-23 바깥 클릭 → 접힘(포커스 이동 0)', async () => {
    await boot();
    await expand();
    const outside = document.querySelector<HTMLElement>('nav .sidebar-unreads, nav .sidebar-search-nav')!;
    outside.focus();
    fireEvent.pointerDown(outside);
    await settle();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(outside);
  });

  it('STBOARD-AC-23 「전체 보기」 → /status + 레이어 0 + 포커스 h1', async () => {
    const { history } = await boot();
    await expand();
    fireEvent.click(viewAll());
    await settle();
    expect(history.pathname()).toBe('/status');
    expect(layer()).toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');
    expect(document.activeElement?.textContent).toBe(STATUS_BOARD_COPY.title);
  });

  it('STBOARD-AC-23 패널 행 링크 → 대화로 이동 + 접힘(포커스 = 접힘 버튼, body 아님)', async () => {
    const { history } = await boot('/saved');
    await expand();
    fireEvent.click(document.querySelector<HTMLAnchorElement>('.status-layer-panel [data-status-item="r1"] a')!);
    await settle();
    expect(history.pathname()).toBe(`/c/${CONV}`);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('STBOARD-AC-24 이 세션에서 숨기기', () => {
  it('STBOARD-AC-24 숨기기 → 레이어 0 + 포커스 「진행 현황」 행, alert 2 → 3 숨김 유지, 0 → 1 다시 collapsed, 새로 마운트 → 보임, 저장소 0', async () => {
    const { push, view } = await boot();
    await expand();
    fireEvent.click(action(STATUS_BOARD_COPY.hideSession));
    await settle();
    expect(layer()).toBeNull();
    expect(document.activeElement).toBe(statusRow());
    await push(fresh([item('r1', 'running'), item('f1', 'failed'), item('f2', 'failed'), item('a1', 'attention')]));
    expect(layer()).toBeNull();
    await push(fresh([item('r1', 'running')]));
    expect(layer()).toBeNull();
    await push(fresh([item('r1', 'running'), item('f1', 'failed')]));
    expect(layer()).not.toBeNull();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle());
    await settle();
    fireEvent.click(action(STATUS_BOARD_COPY.hideSession));
    await settle();
    expect(layer()).toBeNull();
    view.unmount();
    stop?.();
    await boot();
    expect(layer()).not.toBeNull();
    const stored = [...Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)), ...Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i))];
    expect(stored.filter((k) => k !== null && /status|layer/i.test(k))).toEqual([]);
  });
});

describe('STBOARD-AC-26 Tab 순서', () => {
  it('STBOARD-AC-26 공간 목록 마지막 → 접힘 버튼 → 「전체 보기」 → 「접기」 → 「이 세션에서 숨기기」 → 패널 링크 행 → 계정 영역', async () => {
    await boot();
    await expand();
    const nav = document.querySelector<HTMLElement>('nav.sidebar')!;
    const order = [...nav.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')].filter((el) => el.tabIndex >= 0);
    const at = (el: Element | null) => order.indexOf(el as HTMLElement);
    const lastSpace = [...nav.querySelectorAll<HTMLElement>('[data-space-id]')].pop()!;
    const firstRow = document.querySelector('.status-layer-panel .status-row-link');
    const account = nav.querySelector('.sidebar-account button, .sidebar-account a');
    const seq = [lastSpace, toggle(), viewAll(), action(STATUS_BOARD_COPY.collapse), action(STATUS_BOARD_COPY.hideSession), firstRow, account].map(at);
    expect(seq.every((n) => n >= 0)).toBe(true);
    expect([...seq].sort((a, b) => a - b)).toEqual(seq);
    expect(seq[1]).toBe(seq[0]! + 1);
  });
});

describe('STBOARD-AC-27 all_done·삭제·STF3 포커스', () => {
  it('STBOARD-AC-27 접힘 버튼 포커스 중 open → 0 → 레이어 제거, 포커스 「진행 현황」 행', async () => {
    const { push } = await boot();
    toggle().focus();
    await push(fresh([item('d1', 'done')]));
    expect(layer()).toBeNull();
    expect(statusRow()).not.toBeNull();
    expect(document.activeElement).toBe(statusRow());
  });

  it('STBOARD-AC-27 펼친 패널 안 포커스 중 마지막 상태판 null → 레이어·행 동시 제거, 포커스 「새 글」(없으면 「검색」), 「미완료 작업 없음」 1회', async () => {
    const { push } = await boot();
    await expand();
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await push(null);
    expect(layer()).toBeNull();
    expect(statusRow()).toBeNull();
    const fallback = document.querySelector('nav .sidebar-unreads') ?? document.querySelector('nav .sidebar-search-nav');
    expect(fallback).not.toBeNull();
    expect(document.activeElement).toBe(fallback);
    await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_ANNOUNCE_MIN_MS));
    expect(live()).toBe(STATUS_BOARD_COPY.announceNone);
  });

  it('STBOARD-AC-27 펼친 패널에서 포커스 행이 빠진 프레임 → 다음 링크 행 → 이전 → 「전체 보기」', async () => {
    const { push } = await boot('/', 1280, [fresh([item('r1', 'running'), item('r2', 'running'), item('r3', 'running')])]);
    await expand();
    const link = (id: string) => document.querySelector<HTMLElement>(`.status-layer-panel [data-status-item="${id}"] a`);
    link('r2')!.focus();
    await push(fresh([item('r1', 'running'), item('r3', 'running')]));
    expect(document.activeElement).toBe(link('r3'));
    await push(fresh([item('r1', 'running'), item('x', 'running', { link: undefined })]));
    expect(document.activeElement).toBe(link('r1'));
    await push(fresh([item('x', 'running', { link: undefined })]));
    expect(document.activeElement).toBe(viewAll());
  });
});

describe('STBOARD-AC-28 낭독(셸)', () => {
  it('STBOARD-AC-28 접힘에서 수 변화 → live 0, 펼침 + /status 아님 → 15초 묶음 1회', async () => {
    const { push } = await boot();
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await push(fresh([item('r1', 'running'), item('r2', 'running')]));
    await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_ANNOUNCE_MIN_MS));
    expect(live()).not.toContain('미완료');
    await expand();
    await push(fresh([item('r1', 'running'), item('r2', 'running'), item('f1', 'failed')]));
    await push(fresh([item('r1', 'running'), item('r2', 'running'), item('f1', 'failed'), item('r4', 'running')]));
    await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_ANNOUNCE_MIN_MS));
    expect(live()).toBe(STATUS_BOARD_COPY.announceAlert(4, 1));
  });
});

describe('STBOARD-AC-30 끊김 표시', () => {
  it('STBOARD-AC-30 상태판 끊김(확인 GET 뒤에도) → 접힘 버튼 끝 경고 글리프 + 숨김 텍스트 G-257, 둘째 상태판 있으면 패널에 상태판 제목', async () => {
    await boot('/', 1280, [fresh([item('r1', 'running')], { updated_at: ago(11) }), fresh([item('r9', 'running')], { bot_user_id: BOT_B, title: '가람 봇' })]);
    const glyph = toggle().querySelector('.status-layer-stale [data-icon="triangle-alert"]');
    expect(glyph?.getAttribute('aria-hidden')).toBe('true');
    expect(toggle().querySelector('.status-layer-stale .visually-hidden')?.textContent).toContain(STATUS_BOARD_COPY.staleTitle);
    expect(layer()!.dataset['stale']).toBe('true');
    await expand();
    expect([...document.querySelectorAll('.status-layer-board-title')].map((h) => h.textContent)).toEqual(['가람 봇', 'Jarvis 진행 현황']);
    expect(document.querySelector('.status-layer-panel .status-stale[role="status"]')).not.toBeNull();
  });
});

describe('번호 칩 — 사이드바 레이어', () => {
  const chipOf = (id: string) => document.querySelector<HTMLElement>(`.status-layer-panel [data-status-item="${id}"] .status-row-copy`);
  const linkOf = (id: string) => document.querySelector<HTMLElement>(`.status-layer-panel [data-status-item="${id}"] .status-row-link`);

  it('SB-COPY-22 링크 행 칩에 포커스 중 그 항목이 다른 group으로 옮겨 재마운트 → 그 항목 링크(body 0)', async () => {
    const { push } = await boot('/', 1280, [fresh([item('r1', 'running', { copy: '#r1' }), item('r2', 'running')])]);
    await expand();
    chipOf('r1')!.focus();
    await push(fresh([item('r1', 'running', { copy: '#r1', group: '대기' }), item('r2', 'running')]));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(linkOf('r1'));
  });

  it('SB-COPY-23 비링크 행 칩 포커스 → group 이동 재마운트 → 같은 칩, 삭제 → 다음 포커스 가능 행', async () => {
    const plainItem = (id: string, extra: Partial<StatusBoardItem> = {}) => item(id, 'running', { link: undefined, copy: `#${id}`, ...extra });
    const { push } = await boot('/', 1280, [fresh([item('r1', 'running'), plainItem('r2'), plainItem('r3'), item('r4', 'running')])]);
    await expand();
    chipOf('r2')!.focus();
    await push(fresh([item('r1', 'running'), plainItem('r2', { group: '대기' }), plainItem('r3'), item('r4', 'running')]));
    expect(document.activeElement).toBe(chipOf('r2'));
    await push(fresh([item('r1', 'running'), plainItem('r3'), item('r4', 'running')]));
    expect(document.activeElement).toBe(chipOf('r3'));
  });


  it('SB-COPY-16 레이어 폭에서도 같은 행 칩: 긴 detail이어도 칩은 detail 밖 flex 형제(flex:none)라 말줄임에 잘리지 않는다, 칩 클릭 → 복사만·레이어 열림 유지·이동 0', async () => {
    const long = '긴 상세 '.repeat(40).slice(0, 200);
    const { history } = await boot('/', 1280, [fresh([item('r1', 'running', { detail: long, copy: '%cd6a' })])]);
    fireEvent.click(toggle());
    await settle();
    const panel = document.querySelector('.status-layer-panel')!;
    const chip = [...panel.querySelectorAll<HTMLButtonElement>('.status-row-copy')].find((b) => b.getAttribute('aria-label') === STATUS_BOARD_COPY.copyLabel('%cd6a'))!;
    expect(chip).toBeTruthy();
    expect(chip.closest('.status-row-detail')).toBeNull();
    expect(chip.previousElementSibling?.classList.contains('status-row-detail')).toBe(true);
    expect(chip.closest('a')).toBeNull();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const before = history.pathname();
    fireEvent.pointerDown(chip);
    fireEvent.click(chip);
    await settle();
    expect(writeText).toHaveBeenCalledWith('%cd6a');
    expect(history.pathname()).toBe(before);
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.status-layer-panel')).not.toBeNull();
    const css = readFileSync(resolve(__dirname, '../../src/features/status-board/status-board.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const layerRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => (m[1] ?? '').includes('.status-layer') && /status-row-(copy|sub)/.test(m[1] ?? ''));
    layerRules.forEach((m) => expect(m[2]).not.toMatch(/flex|overflow|display/));
  });
});
