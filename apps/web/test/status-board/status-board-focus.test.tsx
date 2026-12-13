/** STF2 뒤로 돌아온 포커스(UI_STATES §2-24-6, STBOARD-AC-14). 참고 출처: 일반 관념(목록 → 상세 → 목록 포커스 복귀). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatusBoardScreen, type StatusBoardScreenProps, type StatusFocusKey } from '../../src/features/status-board/index.js';
import { toStatusBoardView } from '../../src/data/status-boards.js';
import type { Space, StatusBoardsSnapshot } from '../../src/data/index.js';
import type { StatusBoard, StatusBoardItem } from '../../../../packages/shared/src/status-board.js';
import { CONV } from '../sync/fake-server.js';
import { BOT_A, BOT_B, NOW, board } from './fixtures.js';

const SPACES: readonly Space[] = [{ id: CONV, kind: 'channel', name: '일반', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 }];

let hidden = false;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const viewOf = (boards: StatusBoard[]): StatusBoardsSnapshot => ({ boards: boards.map(toStatusBoardView), error: null });

function renderScreen(boards: StatusBoard[], extra: Partial<StatusBoardScreenProps> = {}) {
  const onOpen = vi.fn();
  const props: StatusBoardScreenProps = { view: viewOf(boards), refresh: vi.fn(async () => undefined), spaces: SPACES, onOpen, ...extra };
  render(<StatusBoardScreen {...props} />);
  return { onOpen };
}
const linked = (id: string, extra: Partial<StatusBoardItem> = {}): StatusBoardItem => ({ id, state: 'running', group: '레인', label: `항목 ${id}`, link: { conversation_id: CONV }, ...extra });
const plain = (id: string, extra: Partial<StatusBoardItem> = {}): StatusBoardItem => ({ id, state: 'running', group: '레인', label: `항목 ${id}`, ...extra });
const link = (id: string, bot = BOT_A) => document.querySelector<HTMLElement>(`[data-status-bot="${bot}"][data-status-item="${id}"] a`);
const h2Of = (title: string) => screen.getByRole('heading', { level: 2, name: title });

/** 열 때 화면: 「레인」 r1·r2·r3(링크) + 「최근 종결」 d1(링크). */
const opened = () => [board({ items: [linked('r1'), linked('r2'), linked('r3'), linked('d1', { group: '최근 종결', state: 'done' })] })];

/** 실제 클릭으로 연 키(열 때 group·순서 기억)를 받아 화면을 닫고 `back` 상태판으로 다시 연다. */
function openThenBack(itemId: string, back: StatusBoard[], before: StatusBoard[] = opened()): StatusFocusKey {
  const { onOpen } = renderScreen(before);
  fireEvent.click(link(itemId)!);
  const key = onOpen.mock.calls[0]![1] as StatusFocusKey;
  cleanup();
  renderScreen(back, { restoreFocus: key });
  return key;
}

describe('STBOARD-AC-14 STF2 뒤로 돌아온 포커스', () => {
  it('STBOARD-AC-14 STF2 연 행이 남아 있으면 그 링크(키 = {botUserId, itemId} + 열 때 group)', () => {
    const key = openThenBack('r2', opened());
    expect(key).toEqual(expect.objectContaining({ botUserId: BOT_A, itemId: 'r2' }));
    expect(document.activeElement).toBe(link('r2'));
  });

  it('STBOARD-AC-14 STF2 연 행이 사라짐 → 같은 group의 다음 링크 행(비링크 건너뜀)', () => {
    const before = [board({ items: [linked('r1'), linked('r2'), plain('r3'), linked('r4'), linked('d1', { group: '최근 종결', state: 'done' })] })];
    openThenBack('r2', [board({ items: [linked('r1'), plain('r3'), linked('r4'), linked('d1', { group: '최근 종결', state: 'done' })] })], before);
    expect(document.activeElement).toBe(link('r4'));
  });

  it('STBOARD-AC-14 STF2 다음 행이 다른 group으로 옮김 → 건너뛰고 같은 group의 이전 링크 행', () => {
    openThenBack('r2', [board({ items: [linked('r1'), linked('r3', { group: '최근 종결', state: 'done' }), linked('d1', { group: '최근 종결', state: 'done' })] })]);
    expect(document.activeElement).toBe(link('r1'));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('STBOARD-AC-14 STF2 다음 행 없음 → 이전 링크 행', () => {
    openThenBack('r3', [board({ items: [linked('r1'), linked('r2'), linked('d1', { group: '최근 종결', state: 'done' })] })]);
    expect(document.activeElement).toBe(link('r2'));
  });

  it('STBOARD-AC-14 STF2 그 group에 링크 행이 남지 않음 → 상태판 h2(다른 group 링크로 가지 않음)', () => {
    openThenBack('r2', [board({ items: [plain('r1'), linked('d1', { group: '최근 종결', state: 'done' })] })]);
    expect(document.activeElement).toBe(h2Of('Jarvis 진행 현황'));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('STBOARD-AC-14 STF2 열 때 기억이 없는 키(직접 만든 키)·연 행 없음 → 상태판 h2', () => {
    renderScreen([board({ items: [linked('r1'), linked('r3')] })], { restoreFocus: { botUserId: BOT_A, itemId: 'r2' } });
    expect(document.activeElement).toBe(h2Of('Jarvis 진행 현황'));
  });

  it('STBOARD-AC-14 STF2 상태판이 사라짐(다른 상태판은 있음) → h1', () => {
    const other = board({ bot_user_id: BOT_B, title: '하늘 봇', items: [linked('r1')] });
    openThenBack('r2', [other], [...opened(), other]);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(document.activeElement).not.toBe(document.body);
  });
});
