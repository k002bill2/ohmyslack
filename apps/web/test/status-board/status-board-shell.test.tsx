/** CMP-45 진행 현황 셸 통합(HTTP/WS → 스냅샷 → AppShell, STBOARD-AC-01·13·16). 참고 출처: 일반 관념(사이드바 상태 목록). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory } from '../../src/app/route.js';
import { AppShell } from '../../src/features/layout/index.js';
import { STATUS_BOARD_COPY } from '../../src/ui/copy.js';
import { CONV, flush, setup } from '../sync/fake-server.js';
import { installViewport } from '../helpers/viewport.js';
import { BOT_B, board } from './fixtures.js';

const settle = async () => {
  for (let i = 0; i < 12; i += 1) await act(async () => void (await flush()));
};
let stop: (() => void) | undefined;
afterEach(() => {
  cleanup();
  stop?.();
  stop = undefined;
});

async function boot(path: string, width: number, boards = [board({ items: [{ id: 'r1', state: 'running', group: '레인', label: '링크 행', link: { conversation_id: CONV } }] })]) {
  const h = setup();
  stop = () => h.ds.stop();
  let gets = 0;
  let current = boards;
  h.server.on('GET /api/status-boards', () => {
    gets += 1;
    return { status: 200, body: { boards: current } };
  });
  await h.ds.resume();
  await settle();
  installViewport(width);
  const history = createMemoryHistory(path);
  render(<AppShell dataSource={h.ds} history={history} />);
  await settle();
  return { h, history, gets: () => gets, setServer: (next: typeof boards) => void (current = next) };
}
const statusLink = () => document.querySelector<HTMLAnchorElement>('nav a[href="/status"]');

describe('STBOARD-AC-01·13 셸', () => {
  it('STBOARD-AC-01 /status 진입: 사이드바 링크 aria-current=page, h1 포커스, 사이드바에서 누르면 /status', async () => {
    const { history } = await boot('/', 1280);
    fireEvent.click(statusLink()!);
    await settle();
    expect(history.pathname()).toBe('/status');
    expect(statusLink()!.getAttribute('aria-current')).toBe('page');
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: STATUS_BOARD_COPY.title }));
  });

  it('STBOARD-AC-13 board:null(마지막) → 사이드바 링크 0 + 화면 G-260, 새 봇 프레임 → 정렬 자리에 추가·링크 다시 나타남', async () => {
    const { h, setServer } = await boot('/status', 1280);
    expect(statusLink()).not.toBeNull();
    setServer([]);
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: board().bot_user_id, board: null }));
    await settle();
    expect(statusLink()).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: STATUS_BOARD_COPY.noBoardsTitle })).toBeTruthy();
    setServer([board({ bot_user_id: BOT_B, title: '가람 봇' })]);
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: BOT_B, board: board({ bot_user_id: BOT_B, title: '가람 봇' }) }));
    await settle();
    expect(statusLink()).not.toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: '가람 봇' })).toBeTruthy();
  });

  it('STBOARD-AC-13 재연결 resume → GET 1회 추가', async () => {
    const { h, gets } = await boot('/status', 1280);
    const before = gets();
    expect(before).toBeGreaterThanOrEqual(1);
    await act(async () => h.server.socket.serverClose());
    await act(async () => void (await h.ds.resume()));
    await settle();
    expect(gets()).toBe(before + 1);
  });
});

describe('STBOARD-AC-16 compact 「뒤로」', () => {
  it('STBOARD-AC-16 390 /status 「뒤로」 → / (replace, 기록 수 그대로), 포커스 = 「진행 현황」 행', async () => {
    const { history } = await boot('/status', 390);
    const before = history.entries().length;
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(history.pathname()).toBe('/');
    expect(history.entries().length).toBe(before);
    expect(document.activeElement).toBe(statusLink());
  });

  it('STBOARD-AC-16 행 → 대화 → 대화 「뒤로」 → /status + 연 행 포커스', async () => {
    const { history } = await boot('/status', 390);
    fireEvent.click(document.querySelector<HTMLAnchorElement>('[data-status-item="r1"] a')!);
    await settle();
    expect(history.pathname()).toBe(`/c/${CONV}`);
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(history.pathname()).toBe('/status');
    expect(document.activeElement).toBe(document.querySelector('[data-status-item="r1"] a'));
  });

  it('STBOARD-AC-16 진입 뒤 상태판 0개 → 「뒤로」 포커스 = 「새 글」 행', async () => {
    const { h, setServer } = await boot('/status', 390);
    setServer([]);
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: board().bot_user_id, board: null }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(document.activeElement?.getAttribute('href')).toBe('/unreads');
  });
});
