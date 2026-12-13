/** CMP-45 compact 대화 머리 칩(UI_STATES §2-24-21, STBOARD-AC-31–37·39·40). 참고 출처: 일반 관념(헤더 상태 칩). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StatusBoard } from '../../../../packages/shared/src/status-board.js';
import { createMemoryHistory } from '../../src/app/route.js';
import { AppShell } from '../../src/features/layout/index.js';
import { STATUS_BOARD_ANNOUNCE_MIN_MS } from '../../src/features/status-board/index.js';
import { STATUS_BOARD_COPY } from '../../src/ui/copy.js';
import { CONV, flush, setup } from '../sync/fake-server.js';
import { installViewport } from '../helpers/viewport.js';
import { board, minutesAgo } from './fixtures.js';

const settle = async () => {
  for (let i = 0; i < 12; i += 1) await act(async () => void (await flush()));
};
let stop: (() => void) | undefined;
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  stop?.();
  stop = undefined;
});

const CONV_PATH = `/c/${CONV}`;
type Reply = { readonly status: number; readonly body: unknown };

type Snap = ReturnType<ReturnType<typeof setup>['ds']['getSnapshot']>;
/** 계정 전환을 흉내 내는 스냅숏 덮어쓰기(search2-back-fix와 같은 방식). 초기 계정은 'ua'. */
function switchable(ds: ReturnType<typeof setup>['ds']) {
  let accountId = 'ua';
  let from: Snap | null = null;
  let cached: Snap | null = null;
  const listeners = new Set<() => void>();
  const getSnapshot = (): Snap => {
    const snap = ds.getSnapshot();
    if (from !== snap || cached === null) {
      from = snap;
      cached = { ...snap, account: { id: accountId, displayName: accountId, role: 'member' } };
    }
    return cached;
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    const off = ds.subscribe(l);
    return () => {
      listeners.delete(l);
      off();
    };
  };
  const switchTo = (id: string) =>
    act(() => {
      accountId = id;
      cached = null;
      listeners.forEach((l) => l());
    });
  return { dataSource: { ...ds, getSnapshot, subscribe }, switchTo };
}

async function boot(width: number, boards: readonly StatusBoard[] = [board()], path = CONV_PATH, reply?: () => Reply, withSwitch = false) {
  const h = setup();
  stop = () => h.ds.stop();
  h.server.on('GET /api/status-boards', () => reply?.() ?? { status: 200, body: { boards } });
  await h.ds.resume();
  await settle();
  installViewport(width);
  const history = createMemoryHistory(path);
  const sw = switchable(h.ds);
  render(<AppShell dataSource={withSwitch ? sw.dataSource : h.ds} history={history} />);
  await settle();
  return { h, history, switchTo: sw.switchTo };
}
const chip = () => document.querySelector<HTMLAnchorElement>('main.conversation-pane > .conversation-header a.conversation-status-chip');
const header = () => document.querySelector<HTMLElement>('main.conversation-pane > .conversation-header');
const liveText = () => [...document.querySelectorAll('.app-shell > .visually-hidden[aria-live="polite"]')].map((el) => el.textContent).join('|');
const nameOf = (el: Element) => el.querySelector('.visually-hidden')?.textContent;

describe('STBOARD-AC-31–37 compact 대화 머리 칩', () => {
  it('STBOARD-AC-31 390 대화 화면: 머리 마지막 자식 = 칩(href /status), alert ≥ 1 → .is-alert + 「!」 접두, 접근 이름 = 사이드바 행 문장', async () => {
    await boot(390);
    const el = chip();
    expect(el).not.toBeNull();
    expect(header()!.lastElementChild).toBe(el);
    expect(el!.getAttribute('href')).toBe('/status');
    expect(el!.classList.contains('is-alert')).toBe(true);
    const count = el!.querySelector('.conversation-status-count')!;
    expect(count.getAttribute('aria-hidden')).toBe('true');
    expect(count.textContent).toBe(`${STATUS_BOARD_COPY.alertMark}2`);
    expect(el!.querySelector('svg[data-icon="activity"]')).not.toBeNull();
    expect(nameOf(el!)).toBe(`${STATUS_BOARD_COPY.title}, ${STATUS_BOARD_COPY.badgeLabelAlert(2, 1)}`);
  });

  it('STBOARD-AC-32 alert = 0 → 기본 변형(「!」 0), 접근 이름 「진행 현황, 미완료 n개」', async () => {
    await boot(390, [board({ items: [{ id: 'r1', state: 'running', group: '레인', label: '진행 행', started_at: minutesAgo(2) }] })]);
    const el = chip()!;
    expect(el.classList.contains('is-alert')).toBe(false);
    expect(el.querySelector('.conversation-status-count')!.textContent).toBe('1');
    expect(nameOf(el)).toBe(`${STATUS_BOARD_COPY.title}, ${STATUS_BOARD_COPY.badgeLabel(1)}`);
  });

  it('STBOARD-AC-33 칩 0: 상태판 0개 · 미완료 0(완료만) · 첫 로드 실패', async () => {
    await boot(390, []);
    expect(header()).not.toBeNull();
    expect(chip()).toBeNull();
    cleanup();
    stop?.();
    await boot(390, [board({ items: [{ id: 'd1', state: 'done', group: '최근 종결', label: '끝', ended_at: minutesAgo(1) }] })]);
    expect(chip()).toBeNull();
    cleanup();
    stop?.();
    await boot(390, [board()], CONV_PATH, () => ({ status: 503, body: { error: 'unavailable' } }));
    expect(header()).not.toBeNull();
    expect(chip()).toBeNull();
  });

  it('STBOARD-AC-34 넓은 화면(900·1280) 칩 0 — 레이어·사이드바 행 그대로', async () => {
    await boot(1280);
    expect(chip()).toBeNull();
    expect(document.querySelector('section.status-layer')).not.toBeNull();
    cleanup();
    stop?.();
    await boot(900);
    expect(chip()).toBeNull();
    expect(document.querySelector('section.status-layer')).not.toBeNull();
  });

  it('STBOARD-AC-35 칩 누름 → /status(h1 포커스, 칩 0), 시스템 뒤로 → 원래 대화 + 칩 다시', async () => {
    const { history } = await boot(390);
    fireEvent.click(chip()!);
    await settle();
    expect(history.pathname()).toBe('/status');
    expect(chip()).toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');
    expect(document.activeElement?.textContent).toBe(STATUS_BOARD_COPY.title);
    await act(async () => history.back());
    await settle();
    expect(history.pathname()).toBe(CONV_PATH);
    expect(chip()).not.toBeNull();
  });

  it('STBOARD-AC-36 /status 직접 진입(390) → 대화 머리 칩 0', async () => {
    await boot(390, [board()], '/status');
    expect(chip()).toBeNull();
    expect(document.querySelector('.conversation-status-chip')).toBeNull();
  });

  it('STBOARD-AC-37 실시간 프레임 → 수·접근 이름 갱신, live 영역 낭독 0, open 0 → 칩 제거', async () => {
    const { h } = await boot(390);
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    const before = liveText();
    const elapse = async () => act(async () => void vi.advanceTimersByTime(STATUS_BOARD_ANNOUNCE_MIN_MS + 1));
    const next = board({
      revision: 2,
      items: [
        { id: 'r1', state: 'running', group: '레인', label: 'a', started_at: minutesAgo(1) },
        { id: 'r3', state: 'queued', group: '레인', label: 'b' },
        { id: 'r4', state: 'waiting', group: '레인', label: 'c' },
      ],
    });
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: next.bot_user_id, board: next }));
    await settle();
    const el = chip()!;
    expect(el.classList.contains('is-alert')).toBe(false);
    expect(el.querySelector('.conversation-status-count')!.textContent).toBe('3');
    expect(nameOf(el)).toBe(`${STATUS_BOARD_COPY.title}, ${STATUS_BOARD_COPY.badgeLabel(3)}`);
    await elapse();
    expect(liveText()).toBe(before);
    const done = board({ revision: 3, items: [{ id: 'd1', state: 'done', group: '최근 종결', label: '끝', ended_at: minutesAgo(0) }] });
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: done.bot_user_id, board: done }));
    await settle();
    expect(chip()).toBeNull();
    await elapse();
    expect(liveText()).toBe(before);
  });

  it('STBOARD-AC-39 칩 → /status → 머리 「뒤로」 버튼 → 원래 대화(replace), 포커스 body 아님. /status 행으로 대화를 거치면 출처 기억 해제 → 「공간」', async () => {
    const linked = [board({ items: [{ id: 'r1', state: 'running', group: '레인', label: '링크 행', link: { conversation_id: CONV } }] })];
    const { history } = await boot(390, linked);
    fireEvent.click(chip()!);
    await settle();
    expect(history.pathname()).toBe('/status');
    const entries = history.entries().length;
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(history.pathname()).toBe(CONV_PATH);
    expect(history.entries().length).toBe(entries);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).not.toBeNull();
    expect(chip()).not.toBeNull();
    fireEvent.click(chip()!);
    await settle();
    fireEvent.click(document.querySelector<HTMLAnchorElement>('[data-status-item="r1"] a')!);
    await settle();
    expect(history.pathname()).toBe(CONV_PATH);
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(history.pathname()).toBe('/status');
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(history.pathname()).toBe('/');
  });

  it('STBOARD-AC-39 계정 전환 뒤 /status 「뒤로」 = 이전 계정의 출처 대화가 아니라 「공간」', async () => {
    const { history, switchTo } = await boot(390, [board()], CONV_PATH, undefined, true);
    fireEvent.click(chip()!);
    await settle();
    expect(history.pathname()).toBe('/status');
    await switchTo('ub');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(history.pathname()).toBe('/');
  });

  it('STBOARD-AC-39 칩 → /status 다음 출처 대화 삭제 → 「뒤로」 → 경로 / + 「진행 현황」 행 포커스', async () => {
    const { h, history } = await boot(390);
    fireEvent.click(chip()!);
    await settle();
    expect(history.pathname()).toBe('/status');
    await act(async () => h.server.socket.push({ type: 'conversation.deleted', conversation_id: CONV }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(history.pathname()).toBe('/');
    const row = document.querySelector('nav .sidebar-status');
    expect(row).not.toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('STBOARD-AC-40 칩에 포커스 중 open → 0 → 칩 제거, 포커스 = 같은 머리 안 컨트롤(body 아님)', async () => {
    const { h } = await boot(390);
    act(() => chip()!.focus());
    expect(document.activeElement).toBe(chip());
    const done = board({ revision: 2, items: [{ id: 'd1', state: 'done', group: '최근 종결', label: '끝', ended_at: minutesAgo(0) }] });
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: done.bot_user_id, board: done }));
    await settle();
    expect(chip()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(header()!.contains(document.activeElement)).toBe(true);
  });
});
