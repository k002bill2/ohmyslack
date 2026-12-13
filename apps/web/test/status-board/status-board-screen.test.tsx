/** CMP-45 「진행 현황」 화면(UI_STATES §2-24-3–§2-24-7, STBOARD-AC-06–12·14·15). 참고 출처: 일반 관념(사이드바 상태 목록). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatusBoardScreen, STATUS_BOARD_TICK_MS, STATUS_BOARD_ANNOUNCE_MIN_MS, type StatusBoardScreenProps } from '../../src/features/status-board/index.js';
import { toStatusBoardView } from '../../src/data/status-boards.js';
import type { Space, StatusBoardsSnapshot } from '../../src/data/index.js';
import { STATUS_BOARD_STALE_MS, type StatusBoard, type StatusBoardItem } from '../../../../packages/shared/src/status-board.js';
import { ERROR_COPY, MESSAGE_ANCHOR_COPY, STATUS_BOARD_COPY } from '../../src/ui/copy.js';
import { CONV, U } from '../sync/fake-server.js';
import { BOT_A, BOT_B, BOT_DM, NOW, board, minutesAgo } from './fixtures.js';

const OTHER = U(11);
const MID = U(301);
const space = (id: string, extra: Partial<Space> = {}): Space => ({ id, kind: 'channel', name: '일반', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0, ...extra });
const SPACES: readonly Space[] = [space(CONV), space(OTHER, { left: true }), space(BOT_DM, { kind: 'dm', name: 'Jarvis', bot: true, botUserId: BOT_A })];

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

const viewOf = (boards: StatusBoard[] | undefined, error: StatusBoardsSnapshot['error'] = null): StatusBoardsSnapshot => ({ boards: boards?.map(toStatusBoardView), error });

function renderScreen(boards: StatusBoard[] | undefined, extra: Partial<StatusBoardScreenProps> = {}) {
  const refresh = vi.fn(async () => undefined);
  const announce = vi.fn();
  const onOpen = vi.fn();
  const props: StatusBoardScreenProps = { view: viewOf(boards), refresh, spaces: SPACES, announce, onOpen, ...extra };
  const view = render(<StatusBoardScreen {...props} />);
  const rerender = (next: Partial<StatusBoardScreenProps>) => view.rerender(<StatusBoardScreen {...props} {...next} />);
  return { ...view, rerender, refresh: (extra.refresh as typeof refresh | undefined) ?? refresh, announce, onOpen };
}
const flushAsync = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};
const linked = (id: string, extra: Partial<StatusBoardItem> = {}): StatusBoardItem => ({ id, state: 'running', group: '레인', label: `항목 ${id}`, link: { conversation_id: CONV, message_id: MID }, ...extra });

describe('STBOARD-AC-06 구조·순서', () => {
  it('STBOARD-AC-06 h1, 상태판 section + h2 = title(한국어 정렬), group h3 = 첫 등장 순서, 행 = items 순서', () => {
    renderScreen([
      board({ bot_user_id: BOT_A, title: '하늘 봇', items: [{ id: 'x1', state: 'done', group: '최근 종결', label: 'a' }, { id: 'x2', state: 'running', group: '레인', label: 'b' }, { id: 'x3', state: 'queued', group: '최근 종결', label: 'c' }] }),
      board({ bot_user_id: BOT_B, title: '가람 봇' }),
    ]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(STATUS_BOARD_COPY.title);
    const sections = screen.getAllByRole('region');
    expect(sections.map((s) => within(s).getByRole('heading', { level: 2 }).textContent)).toEqual(['가람 봇', '하늘 봇']);
    expect(within(sections[1]!).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['최근 종결', '레인']);
    expect([...sections[1]!.querySelectorAll('[data-status-item]')].map((li) => li.getAttribute('data-status-item'))).toEqual(['x1', 'x3', 'x2']);
  });
});

describe('STBOARD-AC-07 행', () => {
  it('STBOARD-AC-07 글리프 data-icon 6종 서로 다름·aria-hidden, 숨김 상태 이름, label·detail은 텍스트 노드 그대로', () => {
    const states = ['running', 'queued', 'waiting', 'failed', 'attention', 'done'] as const;
    renderScreen([
      board({
        items: [
          ...states.map((state, i) => ({ id: `s${i}`, state, group: 'g', label: `l${i}` })),
          { id: 'raw', state: 'running', group: 'g', label: '<b>x</b> **x** https://example.com', detail: '<i>d</i>' },
        ],
      }),
    ]);
    const rows = [...document.querySelectorAll('[data-status-item]')];
    const icons = states.map((_, i) => rows[i]!.querySelector('svg')!);
    expect(new Set(icons.map((s) => s.getAttribute('data-icon'))).size).toBe(6);
    icons.forEach((s) => expect(s.getAttribute('aria-hidden')).toBe('true'));
    states.forEach((state, i) => expect(rows[i]!.querySelector('.visually-hidden')!.textContent).toBe(`${STATUS_BOARD_COPY.state[state]}${STATUS_BOARD_COPY.stateSeparator}`));
    const raw = rows[6]!;
    const label = raw.querySelector('.status-row-label')!;
    expect(label.textContent).toBe('<b>x</b> **x** https://example.com');
    expect(label.children).toHaveLength(0);
    expect(raw.querySelector('.status-row-detail')!.children).toHaveLength(0);
    expect(raw.querySelector('a')).toBeNull();
  });
});

describe('STBOARD-AC-08 시각', () => {
  it('STBOARD-AC-08 12분 → 「12분 경과」, 75분 → 「1시간 15분 경과」, 미래 → 「방금 시작」, done 오늘 → 「오후 2:42 종료」, 없음 → 빈 칸', () => {
    renderScreen([
      board({
        items: [
          { id: 'a', state: 'running', group: 'g', label: 'a', started_at: minutesAgo(12) },
          { id: 'b', state: 'waiting', group: 'g', label: 'b', started_at: minutesAgo(75) },
          { id: 'c', state: 'queued', group: 'g', label: 'c', started_at: minutesAgo(-5) },
          { id: 'd', state: 'done', group: 'g', label: 'd', ended_at: '2026-12-13T05:42:00Z' },
          { id: 'e', state: 'done', group: 'g', label: 'e' },
          { id: 'f', state: 'done', group: 'g', label: 'f', ended_at: '2026-12-12T05:42:00Z' },
        ],
      }),
    ]);
    const time = (id: string) => document.querySelector(`[data-status-item="${id}"] .status-row-time`)!;
    expect(time('a').textContent).toBe('12분 경과');
    expect(time('a').querySelector('time')!.getAttribute('datetime')).toBe(minutesAgo(12));
    expect(time('b').textContent).toBe('1시간 15분 경과');
    expect(time('c').textContent).toBe(STATUS_BOARD_COPY.elapsedJustNow);
    expect(time('d').textContent).toBe('오후 2:42 종료');
    expect(time('e').textContent).toBe('');
    expect(time('f').textContent).toBe('12월 12일 오후 2:42 종료');
  });
});

describe('STBOARD-AC-09 링크', () => {
  it('STBOARD-AC-09 목록에 있고 나가지 않은 대화만 a[href], mid 없으면 /c/:id, 나감·목록 밖·link 없음 → a 0·tabindex 0·aria-disabled 0', () => {
    const { onOpen } = renderScreen([
      board({
        items: [
          linked('m'),
          linked('c', { link: { conversation_id: CONV } }),
          linked('left', { link: { conversation_id: OTHER } }),
          linked('gone', { link: { conversation_id: U(99) } }),
          { id: 'none', state: 'running', group: '레인', label: 'none' },
        ],
      }),
    ]);
    const row = (id: string) => document.querySelector(`[data-status-item="${id}"]`)!;
    expect(row('m').querySelector('a')!.getAttribute('href')).toBe(`/c/${CONV}#message-${MID}`);
    expect(row('c').querySelector('a')!.getAttribute('href')).toBe(`/c/${CONV}`);
    for (const id of ['left', 'gone', 'none']) {
      expect(row(id).querySelector('a')).toBeNull();
      expect(row(id).querySelector('[tabindex]')).toBeNull();
      expect(row(id).querySelector('[aria-disabled]')).toBeNull();
    }
    fireEvent.click(row('m').querySelector('a')!);
    expect(onOpen).toHaveBeenCalledWith(`/c/${CONV}#message-${MID}`, { botUserId: BOT_A, itemId: 'm' });
    expect(MESSAGE_ANCHOR_COPY.notFound).toBeTruthy();
  });
});

describe('STBOARD-AC-10 상태', () => {
  it('STBOARD-AC-10 미완료 0 → G-259 + 완료 group 그대로, 요약 줄 없음', () => {
    renderScreen([board({ items: [{ id: 'd', state: 'done', group: '최근 종결', label: '끝' }] })]);
    expect(screen.getByRole('heading', { level: 2, name: STATUS_BOARD_COPY.emptyTitle })).toBeTruthy();
    expect(screen.getByText(STATUS_BOARD_COPY.emptyBody)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3, name: '최근 종결' })).toBeTruthy();
    expect(document.querySelector('.status-summary')).toBeNull();
    expect(document.querySelector('.status-board')!.getAttribute('data-state')).toBe('empty');
  });

  it('STBOARD-AC-10 {boards: []} → G-260, 버튼 0', () => {
    renderScreen([]);
    expect(screen.getByRole('heading', { level: 2, name: STATUS_BOARD_COPY.noBoardsTitle })).toBeTruthy();
    expect(screen.getByText(STATUS_BOARD_COPY.noBoardsBody)).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('STBOARD-AC-10 첫 GET 네트워크 실패 → loadFailed + role=alert + 「다시 시도」(GET +1, 포커스 h1)', () => {
    const { refresh } = renderScreen(undefined, { view: viewOf(undefined, { kind: 'failure', failure: { status: 'network' } }) });
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(STATUS_BOARD_COPY.loadFailed(ERROR_COPY.network));
    fireEvent.click(within(alert).getByRole('button'));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('STBOARD-AC-10 데이터 뒤 재동기화 실패 → 데이터 유지 + refreshFailed role=status', () => {
    renderScreen(undefined, { view: viewOf([board()], { kind: 'failure', failure: { status: 503 } }) });
    expect(screen.getByRole('status').textContent).toContain(STATUS_BOARD_COPY.refreshFailed(ERROR_COPY.server));
    expect(document.querySelectorAll('[data-status-item]')).toHaveLength(3);
  });

  it('STBOARD-AC-10 계약 위반 → contract, 행 0개 / 로딩 → Skeleton + aria-busy', () => {
    renderScreen(undefined, { view: viewOf(undefined, { kind: 'contract' }) });
    expect(screen.getByRole('alert').textContent).toContain(STATUS_BOARD_COPY.contract);
    expect(document.querySelectorAll('[data-status-item]')).toHaveLength(0);
    cleanup();
    renderScreen(undefined);
    expect(document.querySelector('.status-board-body')!.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelector('.skeleton')).not.toBeNull();
  });

  it('STBOARD-AC-10 머리 요약 줄: 「미완료 n · 실패·확인 필요 m」', () => {
    renderScreen([board()]);
    expect(document.querySelector('.status-summary')!.textContent).toBe(STATUS_BOARD_COPY.summaryAlert(2, 1));
  });
});

describe('STBOARD-AC-11 갱신 끊김', () => {
  it('STBOARD-AC-11 updated_at 11분 전 → 확인 GET 정확히 1회 → 응답도 11분 전이면 끊김 줄 + 항목 유지, 표시 시계 9번 → GET 추가 0, STALE_MS 경과 → 재확인 1회', async () => {
    const { refresh } = renderScreen([board({ updated_at: minutesAgo(11) })]);
    expect(refresh).toHaveBeenCalledTimes(1);
    await flushAsync();
    const line = screen.getByRole('status');
    expect(line.textContent).toContain(STATUS_BOARD_COPY.staleTitle);
    expect(line.textContent).toContain(STATUS_BOARD_COPY.staleBody(11));
    expect(within(line).getByRole('link', { name: STATUS_BOARD_COPY.openBotDm }).getAttribute('href')).toBe(`/c/${BOT_DM}`);
    expect(document.querySelectorAll('[data-status-item]')).toHaveLength(3);
    for (let i = 0; i < 9; i += 1) await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_TICK_MS));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toContain(STATUS_BOARD_COPY.staleBody(11));
    await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_STALE_MS - 9 * STATUS_BOARD_TICK_MS));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('STBOARD-AC-11 확인 GET 응답이 1분 전이면 끊김 줄 0 · 끊김 확정 뒤 봇 복구(재확인 응답 1분 전) → 줄 제거', async () => {
    let resolve: (() => void) | undefined;
    const refresh = vi.fn(() => new Promise<undefined>((r) => (resolve = () => r(undefined))));
    const { rerender } = renderScreen([board({ updated_at: minutesAgo(11) })], { refresh });
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender({ view: viewOf([board({ updated_at: minutesAgo(1) })]) });
    await act(async () => resolve!());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('STBOARD-AC-11 visibilitychange 보임 → GET 1회, 숨은 탭에서는 타이머 0', async () => {
    const { refresh } = renderScreen([board()]);
    expect(refresh).toHaveBeenCalledTimes(0);
    hidden = true;
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await act(async () => void vi.advanceTimersByTime(3 * STATUS_BOARD_TICK_MS));
    expect(document.querySelector('.status-board-updated')!.textContent).toBe(STATUS_BOARD_COPY.updatedMinutes(3));
    hidden = false;
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('STBOARD-AC-12 표시 시계', () => {
  it('STBOARD-AC-12 TICK마다 「n분 전 갱신」 재계산, 그동안 fetch 0', async () => {
    const { refresh } = renderScreen([board()]);
    const updated = () => document.querySelector('.status-board-updated')!.textContent;
    expect(updated()).toBe(STATUS_BOARD_COPY.updatedMinutes(3));
    await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_TICK_MS));
    expect(updated()).toBe(STATUS_BOARD_COPY.updatedMinutes(4));
    expect(refresh).toHaveBeenCalledTimes(0);
  });

  it('STBOARD-AC-12 화면이 닫히면(언마운트) 타이머 0', () => {
    const live = new Set<unknown>();
    const set = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout').mockImplementation((id) => void live.delete(id));
    const { unmount } = renderScreen([board()]);
    set.mock.results.forEach((r) => live.add(r.value));
    expect(live.size).toBeGreaterThan(0);
    unmount();
    expect(live.size).toBe(0);
    set.mockRestore();
    clear.mockRestore();
  });
});

describe('STBOARD-AC-14 포커스 유지', () => {
  const three = (items: StatusBoardItem[] = [linked('r1'), linked('r2'), linked('r3')]) => [board({ items })];
  const link = (id: string) => document.querySelector<HTMLElement>(`[data-status-item="${id}"] a`);

  it('STBOARD-AC-14 같은 r2가 든 프레임 → 같은 DOM 요소 유지, r2가 빠지면 다음 링크 행 → 없으면 이전 → 상태판 h2', () => {
    const { rerender } = renderScreen(three());
    const r2 = link('r2')!;
    r2.focus();
    rerender({ view: viewOf(three([linked('r1'), linked('r2', { label: '바뀜' }), linked('r3')])) });
    expect(document.activeElement).toBe(r2);
    rerender({ view: viewOf(three([linked('r1'), linked('r3')])) });
    expect(document.activeElement).toBe(link('r3'));
    rerender({ view: viewOf(three([linked('r1')])) });
    expect(document.activeElement).toBe(link('r1'));
    rerender({ view: viewOf(three([{ id: 'x', state: 'running', group: '레인', label: 'x' }])) });
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('STBOARD-AC-14 r2가 「레인」 → 「최근 종결」로 옮긴 프레임 → 새 위치의 r2 링크', () => {
    const { rerender } = renderScreen(three());
    link('r2')!.focus();
    rerender({ view: viewOf(three([linked('r1'), linked('r3'), linked('r2', { group: '최근 종결', state: 'done' })])) });
    expect(document.activeElement).toBe(link('r2'));
    expect(link('r2')!.closest('.status-group')!.querySelector('h3')!.textContent).toBe('최근 종결');
  });

  it('STBOARD-AC-14 상태판 삭제 → 다음 상태판 h2 → 없으면 h1', () => {
    const second = board({ bot_user_id: BOT_B, title: '하늘 봇', items: [linked('b1')] });
    const { rerender } = renderScreen([board({ items: [linked('r1')] }), second]);
    link('r1')!.focus();
    rerender({ view: viewOf([second]) });
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: '하늘 봇' }));
    link('b1')!.focus();
    rerender({ view: viewOf([]) });
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: STATUS_BOARD_COPY.noBoardsTitle }));
  });

  it('STBOARD-AC-14 STF1 열면 h1, STF2 뒤로 돌아오면 방금 연 행 링크', () => {
    renderScreen(three());
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    cleanup();
    renderScreen(three(), { restoreFocus: { botUserId: BOT_A, itemId: 'r3' } });
    expect(document.activeElement).toBe(link('r3'));
  });
});

describe('STBOARD-AC-15 낭독', () => {
  const open = (n: number, label = 'x') => [board({ items: Array.from({ length: n }, (_, i) => ({ id: `o${i}`, state: 'running' as const, group: 'g', label })) })];

  it('STBOARD-AC-15 미완료 3 → 4 → 5가 15초 안에 → 「미완료 작업 5개」 1회', async () => {
    const { rerender, announce } = renderScreen(open(3));
    rerender({ view: viewOf(open(4)) });
    await act(async () => void vi.advanceTimersByTime(5_000));
    rerender({ view: viewOf(open(5)) });
    await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_ANNOUNCE_MIN_MS));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(STATUS_BOARD_COPY.announce(5));
  });

  it('STBOARD-AC-15 수가 같은 교체(label만 바뀜) → 0, 되돌아와 같은 값이면 0', async () => {
    const { rerender, announce } = renderScreen(open(3));
    rerender({ view: viewOf(open(3, '바뀐 label')) });
    await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_ANNOUNCE_MIN_MS));
    rerender({ view: viewOf(open(4)) });
    rerender({ view: viewOf(open(3)) });
    await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_ANNOUNCE_MIN_MS));
    expect(announce).toHaveBeenCalledTimes(0);
  });
});
