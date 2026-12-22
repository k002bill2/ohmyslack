/** 진행 현황 「칸반」 보기(UI_STATES §2-24-23, STSTAGE-AC-01·03–07·09·11·12 + AC-08 CSS 계약 · STKANBAN-AC-01–06). 참고 출처: 일반 관념(칸반 보드·스윔레인). */
import { act, cleanup, fireEvent, isInaccessible, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from '../../src/app/route.js';
import { AppShell } from '../../src/features/layout/index.js';
import { StatusBoardScreen, STATUS_BOARD_TICK_MS, type StatusBoardScreenProps, type StatusDisplay, type StatusFocusKey } from '../../src/features/status-board/index.js';
import { stageOrder } from '../../src/features/status-board/stages.js';
import { toStatusBoardView } from '../../src/data/status-boards.js';
import type { Space, StatusBoardsSnapshot } from '../../src/data/index.js';
import type { StatusBoard, StatusBoardItem } from '../../../../packages/shared/src/status-board.js';
import { STATUS_BOARD_COPY } from '../../src/ui/copy.js';
import { CONV, flush, setup, U } from '../sync/fake-server.js';
import { installViewport } from '../helpers/viewport.js';
import { cascaded, loadRules } from './css-cascade.js';
import { BOT_A, BOT_DM, NOW, board, minutesAgo } from './fixtures.js';

const c = STATUS_BOARD_COPY;
const ROOT = U(301);
const ROOT2 = U(302);
const ROOT3 = U(303);
const space = (id: string, extra: Partial<Space> = {}): Space => ({ id, kind: 'channel', name: '일반', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0, ...extra });
const SPACES: readonly Space[] = [space(CONV), space(BOT_DM, { kind: 'dm', name: 'Jarvis', bot: true, botUserId: BOT_A })];
const link = (root: string | undefined = ROOT) => ({ conversation_id: CONV, ...(root === undefined ? {} : { message_id: root }) });
const request = (extra: Partial<StatusBoardItem> = {}): StatusBoardItem => ({ id: `%${ROOT}`, state: 'running', group: '요청', label: '요청 R', link: link(), ...extra });
const lane = (id: string, extra: Partial<StatusBoardItem> = {}): StatusBoardItem => ({ id, state: 'running', group: '레인', label: `레인 ${id}`, link: link(), ...extra });
const viewOf = (boards: StatusBoard[] | undefined, error: StatusBoardsSnapshot['error'] = null): StatusBoardsSnapshot => ({ boards: boards?.map(toStatusBoardView), error });

/** 기본 픽스처: %R 요청 + running·done·failed 레인, 종결된 요청(R2) 1, 미연결 1. */
const ITEMS: StatusBoardItem[] = [
  request({ detail: '#proj ▶️ 진행', copy: 'R-1' }),
  lane('run', { started_at: minutesAgo(21), detail: '⚠️ 확인 대기', copy: 'L-7' }),
  lane('done', { state: 'done', started_at: minutesAgo(62), ended_at: minutesAgo(47) }),
  lane('fail', { state: 'failed', started_at: minutesAgo(22), ended_at: minutesAgo(10), detail: '⚠️ 빌드 실패 · exit 1' }),
  lane('c1', { state: 'done', link: link(ROOT2), started_at: minutesAgo(80), ended_at: minutesAgo(70) }),
  { id: 'free', state: 'waiting', group: '기타', label: '미연결 레인', started_at: minutesAgo(5) },
];

function renderStages(boards: StatusBoard[] | undefined, extra: Partial<StatusBoardScreenProps> = {}) {
  const refresh = vi.fn(async () => undefined);
  const onOpen = vi.fn();
  let display: StatusDisplay = 'stages';
  const props = (): StatusBoardScreenProps => ({ view: viewOf(boards), refresh, spaces: SPACES, onOpen, display, onDisplayChange, ...extra });
  const onDisplayChange = (next: StatusDisplay) => {
    display = next;
    view.rerender(<StatusBoardScreen {...props()} />);
  };
  const view = render(<StatusBoardScreen {...props()} />);
  const rerender = (next: Partial<StatusBoardScreenProps>) => view.rerender(<StatusBoardScreen {...props()} {...next} />);
  return { ...view, rerender, refresh, onOpen };
}
const item = (id: string) => document.querySelector<HTMLElement>(`[data-status-item="${CSS.escape(id)}"]`)!;
const cellOf = (id: string) => item(id).closest('.status-stage-cell')!;
const describedText = (el: Element) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' · ');

describe('STSTAGE 화면(StatusBoardScreen display=stages)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('STSTAGE-AC-03 칸 배정: 요청 행 1개 = 요청·레인·완료·실패 칸, queued·waiting·attention → 레인 칸(시작 순), 빈 칸 「—」, 레인 0개 → 「레인 없음」', () => {
    renderStages([
      board({
        items: [
          request(),
          lane('q', { state: 'queued' }),
          lane('w', { state: 'waiting', started_at: minutesAgo(9) }),
          lane('a', { state: 'attention', started_at: minutesAgo(30) }),
          request({ id: `%${ROOT2}`, label: '요청 R2', link: link(ROOT2) }),
        ],
      }),
    ]);
    const rows = [...document.querySelectorAll('.status-stage-list > li')];
    expect(rows).toHaveLength(2);
    const ids = (row: Element, cell: string) => [...row.querySelectorAll(`.status-stage-cell.is-${cell} [data-status-item]`)].map((li) => li.getAttribute('data-status-item'));
    expect(ids(rows[0]!, 'intake')).toEqual([`%${ROOT}`]);
    expect(ids(rows[0]!, 'run')).toEqual(['a', 'w', 'q']);
    expect(rows[0]!.querySelector('.status-stage-cell.is-done .status-stage-none')!.textContent).toBe(c.stageEmptyCell);
    expect(rows[0]!.querySelector('.status-stage-cell.is-fail .status-stage-none')!.textContent).toBe(c.stageEmptyCell);
    expect(rows[1]!.querySelector('.status-stage-cell.is-run .status-stage-none')!.textContent).toBe(c.stageNoLanes);
    expect(rows[1]!.querySelector('.status-stage-cell.is-done .status-stage-none')!.textContent).toBe(c.stageEmptyCell);
    expect(rows[1]!.querySelector('.status-stage-cell.is-fail .status-stage-none')!.textContent).toBe(c.stageEmptyCell);
    expect(rows[0]!.closest('ul')!.className).toBe('status-stage-list');
    expect(document.querySelector('table')).toBeNull();
  });

  it('STSTAGE-AC-02 화면 묶기: %R 행 = 레인 1·완료 1·실패 1, 요청 없는 루트 → 「종결된 요청」 행(롤업 글리프), link 없는 레인 → 마지막 행 「요청 미연결」(머리 링크·번호 칩·data-status-item 0, h3 0)', () => {
    renderStages([board({ items: ITEMS })]);
    expect([...cellOf('run').querySelectorAll('[data-status-item]')].map((n) => n.getAttribute('data-status-item'))).toEqual(['run']);
    expect([...cellOf('done').querySelectorAll('[data-status-item]')].map((n) => n.getAttribute('data-status-item'))).toEqual(['done']);
    expect([...cellOf('fail').querySelectorAll('[data-status-item]')].map((n) => n.getAttribute('data-status-item'))).toEqual(['fail']);
    const closed = item(`closed:${ROOT2}`);
    expect(closed.querySelector('.status-row-label')!.textContent).toBe(c.stageClosedRequest);
    expect(closed.getAttribute('data-state')).toBe('done');
    expect(closed.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    const rows = [...document.querySelectorAll('.status-stage-list > li')];
    expect(rows.map((r) => r.getAttribute('data-stage-kind'))).toEqual(['open', 'closed', 'unlinked']);
    const row = rows.at(-1)!;
    const head = row.querySelector('.status-stage-cell.is-intake .status-stage-item')!;
    expect(head.querySelector('.status-stage-title')!.textContent).toBe(`${c.state.running}${c.stateSeparator}요청 미연결`);
    expect(head.querySelector('.status-stage-meta')!.textContent).toBe('레인 1개');
    expect(head.querySelector('.status-row-glyph.is-running svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(head.querySelectorAll('a, button, [tabindex]')).toHaveLength(0);
    expect([head.hasAttribute('data-status-item'), head.querySelectorAll('[data-status-item]').length]).toEqual([false, 0]);
    expect(cellOf('free').classList.contains('is-run')).toBe(true);
    expect(item('free').closest('.status-stage-row')).toBe(row);
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
  });

  it('STSTAGE-AC-04 메타 문구 6 state + 요청, 가짜 now TICK → 경과 갱신, fetch 0', async () => {
    const { refresh } = renderStages([
      board({
        items: [
          request({ started_at: minutesAgo(50) }),
          lane('r', { started_at: minutesAgo(21) }),
          lane('q', { state: 'queued' }),
          lane('w', { state: 'waiting', started_at: minutesAgo(75) }),
          lane('a', { state: 'attention', started_at: minutesAgo(3) }),
          lane('d', { state: 'done', started_at: minutesAgo(62), ended_at: minutesAgo(47) }),
          lane('f', { state: 'failed', started_at: minutesAgo(22), ended_at: minutesAgo(10) }),
          request({ id: `%${ROOT2}`, link: link(ROOT2) }),
          lane('x', { link: link(ROOT2), started_at: minutesAgo(44) }),
          { id: '%m9', state: 'queued', group: '요청', label: '빈 요청', link: link('m9') },
        ],
      }),
    ]);
    const meta = (id: string) => item(id).querySelector('.status-stage-meta')!.textContent;
    expect(meta('r')).toBe('오후 2:39 시작 · 21분 경과');
    expect(meta('q')).toBe('시작 전');
    expect(meta('w')).toBe('오후 1:45 시작 · 1시간 15분 경과');
    expect(meta('a')).toBe('오후 2:57 시작 · 3분 경과');
    expect(meta('d')).toBe('오후 1:58–2:13 · 15분');
    expect(meta('f')).toBe('오후 2:38–2:50 · 12분');
    expect(meta(`%${ROOT}`)).toBe('오후 2:10 접수 · 50분 경과');
    expect(meta(`%${ROOT2}`)).toBe('첫 레인 오후 2:16 기준');
    expect(meta('%m9')).toBe(c.startUnknown);
    await act(async () => void vi.advanceTimersByTime(STATUS_BOARD_TICK_MS));
    expect(meta('r')).toBe('오후 2:39 시작 · 22분 경과');
    expect(meta(`%${ROOT}`)).toBe('오후 2:10 접수 · 51분 경과');
    expect(meta('d')).toBe('오후 1:58–2:13 · 15분');
    expect(refresh).toHaveBeenCalledTimes(0);
  });

  it('STSTAGE-AC-05 접근: 링크 이름 「{상태}: {label}」, describedby = 메타 + detail(⚠️ 그대로), 각 칸 ul 이름 = 단계 이름', () => {
    renderStages([board({ items: ITEMS })]);
    // 이름 = 링크 내용(숨김 상태 이름 + label, aria-label 0). jsdom 이름 계산은 인라인 span 사이 공백을 잘라 textContent로 본다(Chrome 실측은 실렌더).
    const linkOf = (id: string) => within(item(id)).getByRole('link');
    expect(screen.getAllByRole('link').every((a) => !a.hasAttribute('aria-label'))).toBe(true);
    const fail = linkOf('fail');
    expect(fail.textContent).toBe('실패: 레인 fail');
    expect(describedText(fail)).toBe('오후 2:38–2:50 · 12분 · ⚠️ 빌드 실패 · exit 1');
    const req = linkOf(`%${ROOT}`);
    expect(req.textContent).toBe('진행 중: 요청 R');
    expect(describedText(req)).toBe('첫 레인 오후 1:58 기준 · #proj ▶️ 진행');
    expect(item(`%${ROOT}`).querySelector('.status-stage-detail')!.getAttribute('title')).toBe('#proj ▶️ 진행');
    expect(linkOf(`closed:${ROOT2}`).textContent).toBe('완료: 종결된 요청');
    const row = item(`%${ROOT}`).closest('.status-stage-row')!;
    expect(within(row as HTMLElement).getAllByRole('list').map((ul) => ul.getAttribute('aria-labelledby') && document.getElementById(ul.getAttribute('aria-labelledby')!)!.textContent)).toEqual([
      c.stageIntake,
      c.stageRunning,
      c.stageDone,
      c.stageFailed,
    ]);
    expect(within(row as HTMLElement).getByRole('list', { name: c.stageRunning })).toBeTruthy();
    expect(document.querySelector('.status-stage-head')!.getAttribute('aria-hidden')).toBe('true');
    expect(row.querySelectorAll('.status-stage-name')).toHaveLength(4);
  });

  it('STSTAGE-AC-06 stretched link: 칩·「확인」 클릭 → 이동 0, 링크(행) → 이동, 링크 대상 없는 항목 → a 0, 중첩 인터랙티브 0', () => {
    const onDismiss = vi.fn(async () => ({ ok: true as const, value: null }));
    const { onOpen } = renderStages(
      [board({ items: [...ITEMS, lane('gone', { link: { conversation_id: U(99), message_id: ROOT }, dismiss: true })] })],
      { onDismiss },
    );
    fireEvent.click(within(item('run')).getByRole('button', { name: c.copyLabel('L-7') }));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(within(item('gone')).getByRole('button', { name: c.dismissLabel('레인 gone') }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalledWith(BOT_A, 'gone');
    expect(item('gone').querySelector('a')).toBeNull();
    expect(item('free').querySelector('a')).toBeNull();
    fireEvent.click(within(item('run')).getByRole('link'));
    expect(onOpen).toHaveBeenCalledWith(`/c/${CONV}#message-${ROOT}`, expect.objectContaining({ botUserId: BOT_A, itemId: 'run' }));
    fireEvent.click(within(item(`closed:${ROOT2}`)).getByRole('link'));
    expect(onOpen).toHaveBeenLastCalledWith(`/c/${CONV}#message-${ROOT2}`, expect.objectContaining({ itemId: `closed:${ROOT2}` }));
    document.querySelectorAll('.status-stage-item a').forEach((a) => expect(a.querySelector('a, button')).toBeNull());
  });

  it('STSTAGE-AC-07 포커스: 같은 id 프레임(칸 이동 포함) → 그 링크, 항목 소멸 → STF3 다음 항목, 보기 전환 → 누른 버튼, 모두 ≠ body', () => {
    const { rerender } = renderStages([board({ items: ITEMS })]);
    const run = within(item('run')).getByRole('link');
    run.focus();
    rerender({ view: viewOf([board({ items: ITEMS.map((i) => (i.id === 'run' ? { ...i, label: '바뀜' } : i)) })]) });
    expect(document.activeElement).toBe(within(item('run')).getByRole('link'));
    rerender({ view: viewOf([board({ items: ITEMS.map((i) => (i.id === 'run' ? { ...i, state: 'done' as const, ended_at: minutesAgo(1) } : i)) })]) });
    expect(document.activeElement).toBe(within(item('run')).getByRole('link'));
    expect(cellOf('run').classList.contains('is-done')).toBe(true);
    // run은 완료 칸 마지막(시작 순) → 빠지면 STF3 다음 = 같은 행 실패 칸 「fail」.
    rerender({ view: viewOf([board({ items: ITEMS.filter((i) => i.id !== 'run') })]) });
    expect(document.activeElement).toBe(within(item('fail')).getByRole('link'));
    // fail은 그 행 마지막 칸의 마지막 → 빠지면 다음 행 「종결된 요청」(합성 키 closed:R2).
    rerender({ view: viewOf([board({ items: ITEMS.filter((i) => i.id !== 'run' && i.id !== 'fail') })]) });
    expect(document.activeElement).toBe(within(item(`closed:${ROOT2}`)).getByRole('link'));
    const list = screen.getByRole('button', { name: c.viewList });
    list.focus();
    fireEvent.click(list);
    expect(list.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(list);
    expect(document.querySelector('.status-stage')).toBeNull();
    expect(document.querySelector('.status-group')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('STSTAGE-AC-09 label·메타 글자: label = 목록 .status-row-label(--text-md, 줄 제한·말줄임 0, 120자 전체 텍스트), 메타·단계 이름 --text-xs', () => {
    const long = '가'.repeat(120);
    renderStages([board({ items: [request({ label: long }), lane('run', { started_at: minutesAgo(3) })] })]);
    const rules = loadRules();
    const label = item(`%${ROOT}`).querySelector('.status-row-label')!;
    expect(label.textContent).toBe(long);
    expect(label.getAttribute('title')).toBeNull();
    expect(cascaded(label, rules, 'font-size')).toBe('var(--text-md)');
    for (const prop of ['-webkit-line-clamp', 'line-clamp', 'text-overflow', 'white-space', 'max-block-size', 'max-height']) expect(cascaded(label, rules, prop)).toBeUndefined();
    expect(cascaded(label, rules, 'font-weight')).toBe('600');
    expect(cascaded(item('run').querySelector('.status-row-label')!, rules, 'font-size')).toBe('var(--text-md)');
    expect(cascaded(item('run').querySelector('.status-stage-meta')!, rules, 'font-size')).toBe('var(--text-xs)');
    const name = cellOf('run').querySelector('.status-stage-name')!;
    expect([cascaded(name, rules, 'font-size'), cascaded(name, rules, 'font-weight')]).toEqual(['var(--text-xs)', '600']);
    const head = document.querySelector('.status-stage-head')!;
    expect([cascaded(head, rules, 'font-size'), cascaded(head, rules, 'font-weight')]).toEqual(['var(--text-xs)', '600']);
  });

  it('STSTAGE-AC-08 CSS 계약: 카드 container query 쌓기(< 44rem) — 1열·단계 이름 보임·머리 숨김·항목 44, 넓은 배치 4열·이름 시각 숨김·항목 32, coarse 44, 전환 compact 44, stretched link 기준 = 항목', () => {
    renderStages([board({ items: ITEMS })]);
    const rules = loadRules();
    const stacked = { media: (m: string) => /stgstage/u.test(m) || !/pointer: coarse/u.test(m) };
    const wide = { media: (m: string) => !/stgstage|pointer: coarse/u.test(m) };
    const coarse = { media: (m: string) => !/stgstage/u.test(m) };
    expect(cascaded(document.querySelector('.status-stage')!, rules, 'container', wide)).toBe('stgstage / inline-size');
    const row = item(`%${ROOT}`).closest('.status-stage-row')!;
    const name = cellOf('run').querySelector('.status-stage-name')!;
    const head = document.querySelector('.status-stage-head')!;
    const runItem = item('run');
    expect(cascaded(row, rules, 'grid-template-columns', wide)).toBe('minmax(0, 1.2fr) repeat(3, minmax(0, 1fr))');
    expect(rules.some((r) => r.media.some((m) => /stgstage \(width < 44rem\)/u.test(m)))).toBe(true);
    expect([cascaded(name, rules, 'position', wide), cascaded(name, rules, 'clip-path', wide)]).toEqual(['absolute', 'inset(50%)']);
    expect(cascaded(runItem, rules, 'min-height', wide)).toBe('32px');
    expect(cascaded(row, rules, 'grid-template-columns', stacked)).toBe('minmax(0, 1fr)');
    expect([cascaded(name, rules, 'position', stacked), cascaded(name, rules, 'clip-path', stacked)]).toEqual(['static', 'none']);
    expect(cascaded(head, rules, 'display', stacked)).toBe('none');
    expect(cascaded(runItem, rules, 'min-height', stacked)).toBe('44px');
    for (const id of ['run', 'done', 'fail']) expect(cascaded(cellOf(id), rules, 'padding-inline-start', stacked)).toBe('1.5rem');
    expect(cascaded(runItem, rules, 'min-height', coarse)).toBe('44px');
    expect(cascaded(row, rules, 'position', wide)).toBeUndefined();
    expect(cascaded(runItem, rules, 'position', wide)).toBe('relative');
    const a = within(runItem).getByRole('link');
    expect(cascaded(a, rules, 'inset', { ...wide, pseudo: '::after' })).toBe('0');
    expect(cascaded(within(runItem).getByRole('button'), rules, 'z-index', wide)).toBe('1');
    const btn = screen.getByRole('button', { name: c.viewStages });
    document.documentElement.setAttribute('data-layout', 'compact');
    expect(cascaded(btn, rules, 'min-height', wide)).toBe('44px');
    document.documentElement.removeAttribute('data-layout');
    expect(cascaded(btn, rules, 'min-height', wide)).toBe('28px');
  });

  it('STSTAGE-AC-11 상태 공존: loading·failed·contract·no_boards → 전환 0, empty → 전환은 .status-view-bar(요약 줄 없음) + 종결 요청·완료 레인만', () => {
    const states: [StatusBoard[] | undefined, StatusBoardsSnapshot['error']][] = [
      [undefined, null],
      [undefined, { kind: 'failure', failure: { status: 'network' } }],
      [undefined, { kind: 'contract' }],
      [[], null],
    ];
    for (const [boards, error] of states) {
      renderStages(boards, { view: viewOf(boards, error) });
      expect(screen.queryByRole('group', { name: c.viewGroup })).toBeNull();
      cleanup();
    }
    renderStages([board({ items: [lane('d', { state: 'done', link: link(ROOT2), started_at: minutesAgo(9), ended_at: minutesAgo(2) })] })]);
    const bar = document.querySelector('.status-view-bar')!;
    expect(within(bar as HTMLElement).getByRole('group', { name: c.viewGroup })).toBeTruthy();
    expect(document.querySelector('.status-summary')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: c.emptyTitle })).toBeTruthy();
    expect(item(`closed:${ROOT2}`).getAttribute('data-state')).toBe('done');
    expect(cellOf('d').classList.contains('is-done')).toBe(true);
  });

  it('STSTAGE-AC-11 stale(갱신 끊김) → 끊김 줄 그대로, 단계 보기 경과 끝 = updated_at(시계가 가도 멈춤)', async () => {
    renderStages([board({ updated_at: minutesAgo(11), items: [request({ started_at: minutesAgo(50) }), lane('r', { started_at: minutesAgo(21) })] })]);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole('status').textContent).toContain(c.staleTitle);
    const meta = (id: string) => item(id).querySelector('.status-stage-meta')!.textContent;
    expect(meta('r')).toBe('오후 2:39 시작 · 10분 경과');
    expect(meta(`%${ROOT}`)).toBe('오후 2:10 접수 · 39분 경과');
    await act(async () => void vi.advanceTimersByTime(3 * STATUS_BOARD_TICK_MS));
    expect(meta('r')).toBe('오후 2:39 시작 · 10분 경과');
  });
});

describe('STKANBAN 칸반 4열(StatusBoardScreen display=stages)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const cells = (row: Element) => [...row.querySelectorAll(':scope > .status-stage-cell')];

  it('STKANBAN-AC-01 열 머리 4개 순서 「요청」 → 「레인」 → 「완료」 → 「실패」, 행마다 같은 순서의 칸 4개·단계 이름', () => {
    renderStages([board({ items: ITEMS })]);
    expect([c.stageIntake, c.stageRunning, c.stageDone, c.stageFailed]).toEqual(['요청', '레인', '완료', '실패']);
    expect([...document.querySelectorAll('.status-stage-head > span')].map((s) => s.textContent)).toEqual(['요청', '레인', '완료', '실패']);
    for (const row of document.querySelectorAll('.status-stage-row')) {
      expect(cells(row).map((cell) => cell.className)).toEqual(['status-stage-cell is-intake', expect.stringMatching(/^status-stage-cell is-run/u), expect.stringMatching(/^status-stage-cell is-done/u), expect.stringMatching(/^status-stage-cell is-fail/u)]);
      expect(cells(row).map((cell) => cell.querySelector('.status-stage-name')!.textContent)).toEqual(['요청', '레인', '완료', '실패']);
    }
  });

  it('STKANBAN-AC-02 같은 요청의 done → 완료 칸·failed(끝 시각 없음 포함) → 실패 칸, 한 행(스윔레인)', () => {
    renderStages([
      board({
        items: [
          request(),
          lane('d', { state: 'done', started_at: minutesAgo(40), ended_at: minutesAgo(30) }),
          lane('f', { state: 'failed', started_at: minutesAgo(20), ended_at: minutesAgo(15) }),
          lane('f0', { state: 'failed', started_at: minutesAgo(9) }),
          lane('r', { started_at: minutesAgo(3) }),
        ],
      }),
    ]);
    expect(document.querySelectorAll('.status-stage-row')).toHaveLength(1);
    const row = item(`%${ROOT}`).closest('.status-stage-row')!;
    for (const id of ['d', 'f', 'f0', 'r']) expect(item(id).closest('.status-stage-row')).toBe(row);
    const ids = (cell: string) => [...row.querySelectorAll(`.status-stage-cell.is-${cell} [data-status-item]`)].map((li) => li.getAttribute('data-status-item'));
    expect([ids('run'), ids('done'), ids('fail')]).toEqual([['r'], ['d'], ['f', 'f0']]);
    expect(within(cellOf('f') as HTMLElement).getByRole('list', { name: c.stageFailed })).toBeTruthy();
    expect(within(item('f')).getByRole('link').textContent).toBe(`${c.state.failed}${c.stateSeparator}레인 f`);
  });

  it('STKANBAN-AC-03 쌓기 배치: 빈 칸(「—」)은 단계 이름째 숨김, 「레인 없음」 칸은 보임, 넓은 배치는 숨기지 않음', () => {
    renderStages([board({ items: [request(), lane('r', { started_at: minutesAgo(3) }), request({ id: `%${ROOT2}`, label: '요청 R2', link: link(ROOT2) })] })]);
    const rules = loadRules();
    const stacked = { media: (m: string) => /stgstage/u.test(m) || !/pointer: coarse/u.test(m) };
    const wide = { media: (m: string) => !/stgstage|pointer: coarse/u.test(m) };
    const [first, second] = [...document.querySelectorAll('.status-stage-row')];
    const cell = (row: Element | undefined, stage: string) => row!.querySelector(`.status-stage-cell.is-${stage}`)!;
    expect([cell(first, 'done'), cell(first, 'fail'), cell(second, 'done'), cell(second, 'fail')].map((el) => el.classList.contains('is-empty'))).toEqual([true, true, true, true]);
    expect(cell(second, 'run').querySelector('.status-stage-none')!.textContent).toBe(c.stageNoLanes);
    expect([cell(first, 'run'), cell(second, 'run'), cell(first, 'intake')].map((el) => el.classList.contains('is-empty'))).toEqual([false, false, false]);
    expect(cascaded(cell(first, 'done'), rules, 'display', stacked)).toBe('none');
    expect(cascaded(cell(second, 'fail'), rules, 'display', stacked)).toBe('none');
    expect(cascaded(cell(second, 'run'), rules, 'display', stacked)).toBeUndefined();
    expect(cascaded(cell(first, 'run'), rules, 'display', stacked)).toBeUndefined();
    expect(cascaded(cell(first, 'done'), rules, 'display', wide)).toBeUndefined();
    expect(cell(first, 'done').querySelector('.status-stage-none')!.textContent).toBe(c.stageEmptyCell);
  });

  it('STKANBAN-AC-04 화면 항목 순서 = stageOrder(요청 → 레인 → 완료 → 실패 → 요청 미연결)', () => {
    renderStages([board({ items: ITEMS })]);
    const dom = [...document.querySelectorAll('[data-status-item]')].map((li) => li.getAttribute('data-status-item'));
    const order = stageOrder(toStatusBoardView(board({ items: ITEMS })).items);
    expect(dom).toEqual(order);
    expect(dom).toEqual([`%${ROOT}`, 'run', 'done', 'fail', `closed:${ROOT2}`, 'c1', 'free']);
  });

  it('STKANBAN-AC-04 요청 미연결 running·done·failed 혼합 → 화면 순서 = stageOrder(레인 → 완료 → 실패), 머리 글리프 롤업·「레인 {n}개」', () => {
    const free = (id: string, extra: Partial<StatusBoardItem>): StatusBoardItem => ({ id, state: 'running', group: '기타', label: `레인 ${id}`, ...extra });
    const items = [
      free('u-fail', { state: 'failed', started_at: minutesAgo(90), ended_at: minutesAgo(80) }),
      free('u-done', { state: 'done', started_at: minutesAgo(70), ended_at: minutesAgo(60) }),
      free('u-run2', { started_at: minutesAgo(5) }),
      request(),
      free('u-run1', { started_at: minutesAgo(20) }),
    ];
    renderStages([board({ items })]);
    const dom = [...document.querySelectorAll('[data-status-item]')].map((li) => li.getAttribute('data-status-item'));
    expect(dom).toEqual([`%${ROOT}`, 'u-run1', 'u-run2', 'u-done', 'u-fail']);
    expect(dom).toEqual(stageOrder(toStatusBoardView(board({ items })).items));
    expect(['u-run1', 'u-done', 'u-fail'].map((id) => cellOf(id).className)).toEqual(['status-stage-cell is-run', 'status-stage-cell is-done', 'status-stage-cell is-fail']);
    const row = item('u-run1').closest<HTMLElement>('.status-stage-row')!;
    expect(within(row).getAllByRole('list').map((ul) => document.getElementById(ul.getAttribute('aria-labelledby')!)!.textContent)).toEqual(['요청', '레인', '완료', '실패']);
    expect(row.querySelector('.is-intake .status-stage-title')!.textContent).toBe(`${c.state.failed}${c.stateSeparator}${c.stageUnlinked}`);
    expect(row.querySelector('.is-intake .status-stage-meta')!.textContent).toBe(c.stageLaneCount(4));
  });

  it('STKANBAN-AC-04 포커스(STF3): 미연결 레인 소멸 → 화면 순서의 다음 미연결 레인(칸을 넘어도 됨), 행 머리로 가지 않음', () => {
    const free = (id: string, extra: Partial<StatusBoardItem>): StatusBoardItem => ({ id, state: 'running', group: '기타', label: `레인 ${id}`, link: { conversation_id: CONV }, ...extra });
    const items = [free('u-run', { started_at: minutesAgo(5) }), free('u-fail', { state: 'failed', started_at: minutesAgo(90) }), free('u-done', { state: 'done', started_at: minutesAgo(70) })];
    const { rerender } = renderStages([board({ items })]);
    within(item('u-run')).getByRole('link').focus();
    rerender({ view: viewOf([board({ items: items.filter((i) => i.id !== 'u-run') })]) });
    expect(document.activeElement).toBe(within(item('u-done')).getByRole('link'));
  });

  it('STSTAGE-AC-02 요청 0개 + 미연결 레인만 있는 상태판 → 열 머리 4개와 「요청 미연결」 행 1개', () => {
    renderStages([board({ items: [{ id: 'free', state: 'running', group: '기타', label: '미연결 레인', started_at: minutesAgo(5) }] })]);
    expect([...document.querySelectorAll('.status-stage-head > span')].map((s) => s.textContent)).toEqual(['요청', '레인', '완료', '실패']);
    expect([...document.querySelectorAll('.status-stage-list > li')].map((r) => r.getAttribute('data-stage-kind'))).toEqual(['unlinked']);
    expect(cellOf('free').classList.contains('is-run')).toBe(true);
  });

  it('STSTAGE-AC-08 여백: 행 위아래·좌우 --space-2, 열 머리 좌우도 같음, 쌓기 배치 단계 이름 ↔ 레인 목록 --space-1(요청 칸·넓은 배치는 없음)', () => {
    renderStages([board({ items: ITEMS })]);
    const rules = loadRules();
    const wide = { media: (m: string) => !/stgstage|pointer: coarse/u.test(m) };
    const stacked = { media: (m: string) => /stgstage/u.test(m) || !/pointer: coarse/u.test(m) };
    for (const row of document.querySelectorAll('.status-stage-row')) {
      expect([cascaded(row, rules, 'padding-block', wide), cascaded(row, rules, 'padding-inline', wide)]).toEqual(['var(--space-2)', 'var(--space-2)']);
    }
    expect(cascaded(document.querySelector('.status-stage-head')!, rules, 'padding-inline', wide)).toBe('var(--space-2)');
    for (const id of ['run', 'done', 'fail', 'free']) {
      const ul = cellOf(id).querySelector('ul')!;
      expect([cascaded(ul, rules, 'margin-block-start', stacked), cascaded(ul, rules, 'margin-block-start', wide)]).toEqual(['var(--space-1)', undefined]);
    }
    expect(cascaded(cellOf(`%${ROOT}`).querySelector('ul')!, rules, 'margin-block-start', stacked)).toBeUndefined();
  });

  it('STKANBAN-AC-05 레인 카드 CSS 캐스케이드: 레인 항목 = 표면 --bg-elevated + 1px --border-subtle + --radius-md + 여백 --space-2, 카드 간격 --space-2, 요청 항목은 카드 아님', () => {
    renderStages([board({ items: ITEMS })]);
    const rules = loadRules();
    const wide = { media: (m: string) => !/stgstage|pointer: coarse/u.test(m) };
    const stacked = { media: (m: string) => /stgstage/u.test(m) || !/pointer: coarse/u.test(m) };
    for (const ctx of [wide, stacked]) {
      for (const id of ['run', 'done', 'fail', 'free']) {
        const el = item(id);
        expect([cascaded(el, rules, 'border', ctx), cascaded(el, rules, 'padding', ctx), cascaded(el, rules, 'border-radius', ctx), cascaded(el, rules, 'background', ctx)]).toEqual([
          '1px solid var(--border-subtle)',
          'var(--space-2)',
          'var(--radius-md)',
          'var(--bg-elevated)',
        ]);
      }
      expect(cascaded(cellOf('run').querySelector('ul')!, rules, 'row-gap', ctx)).toBe('var(--space-2)');
    }
    const req = item(`%${ROOT}`);
    expect([cascaded(req, rules, 'border', wide), cascaded(req, rules, 'background', wide)]).toEqual([undefined, undefined]);
    expect(cascaded(item('run'), rules, 'background', { ...wide, hover: [within(item('run')).getByRole('link')] })).toBe('var(--bg-hover)');
    expect(item('fail').querySelector('.status-row-glyph.is-failed svg')).not.toBeNull();
  });

  it('STKANBAN-AC-06 보기 전환 버튼 이름 「칸반」(그룹 「보기」: 「목록」·「칸반」)', () => {
    renderStages([board({ items: ITEMS })]);
    expect(c.viewStages).toBe('칸반');
    const group = screen.getByRole('group', { name: c.viewGroup });
    expect(within(group).getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['목록', 'false'],
      ['칸반', 'true'],
    ]);
  });
});

describe('STSTAGE 셸(AppShell 메모리 보기 상태)', () => {
  const settle = async () => {
    for (let i = 0; i < 12; i += 1) await act(async () => void (await flush()));
  };
  let stop: (() => void) | undefined;
  afterEach(() => {
    cleanup();
    stop?.();
    stop = undefined;
    vi.restoreAllMocks();
  });
  async function boot(path: string, width: number) {
    const h = setup();
    stop = () => h.ds.stop();
    h.server.on('GET /api/status-boards', () => ({ status: 200, body: { boards: [board({ items: [request(), lane('r1', { started_at: minutesAgo(4) })] })] } }));
    await h.ds.resume();
    await settle();
    installViewport(width);
    const history = createMemoryHistory(path);
    const view = render(<AppShell dataSource={h.ds} history={history} />);
    await settle();
    return { h, history, view };
  }
  const pressed = () => screen.getByRole('group', { name: c.viewGroup }).querySelector('[aria-pressed="true"]')!.textContent;

  it('STSTAGE-AC-01 상태판 ≥ 1 → 보기 전환 2버튼, 기본 「단계」 pressed, 「목록」 → 기존 목록 화면 + 포커스 = 그 버튼', async () => {
    await boot('/status', 1280);
    const group = screen.getByRole('group', { name: c.viewGroup });
    expect(within(group).getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      [c.viewList, 'false'],
      [c.viewStages, 'true'],
    ]);
    expect(group.closest('.status-view-bar')!.querySelector('.status-summary')).not.toBeNull();
    expect(document.querySelector('.status-stage')).not.toBeNull();
    const list = within(group).getByRole('button', { name: c.viewList });
    list.focus();
    fireEvent.click(list);
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: c.viewList }));
    expect(pressed()).toBe(c.viewList);
    expect(document.querySelector('.status-stage')).toBeNull();
    expect(document.querySelector('.status-group [data-status-item="r1"]')).not.toBeNull();
  });

  it('STSTAGE-AC-12 단계 → 행 → 대화 → 「뒤로」 → 단계 유지 + 연 항목 포커스, 새로고침(재마운트) → 단계, storage 쓰기 0', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { history, view, h } = await boot('/status', 390);
    expect(pressed()).toBe(c.viewStages);
    fireEvent.click(within(item('r1')).getByRole('link'));
    await settle();
    expect(history.pathname()).toBe(`/c/${CONV}`);
    fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
    await settle();
    expect(history.pathname()).toBe('/status');
    expect(pressed()).toBe(c.viewStages);
    expect(document.activeElement).toBe(within(item('r1')).getByRole('link'));
    fireEvent.click(screen.getByRole('button', { name: c.viewList }));
    await settle();
    expect(pressed()).toBe(c.viewList);
    view.unmount();
    render(<AppShell dataSource={h.ds} history={createMemoryHistory('/status')} />);
    await settle();
    expect(pressed()).toBe(c.viewStages);
    expect(setItem.mock.calls.filter(([k]) => !/checkpoint|split/u.test(String(k)))).toEqual([]);
  });
});

describe('STFIX1 교차 리뷰 수정(UI_STATES §2-24-23 · stgantt-fix1)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const wide = { media: (m: string) => !/stgstage|pointer: coarse/u.test(m) };
  const stacked = { media: (m: string) => /stgstage/u.test(m) || !/pointer: coarse/u.test(m) };

  it('STFIX1-P2-1 항목 있는 칸의 단계 이름 = aria-hidden(접근 트리 밖) · 칸 ul 이름은 그대로, 빈 칸 이름은 aria-hidden 0', () => {
    renderStages([board({ items: [request(), lane('r', { started_at: minutesAgo(3) })] })]);
    const row = item(`%${ROOT}`).closest('.status-stage-row') as HTMLElement;
    const nameOf = (stage: string) => row.querySelector<HTMLElement>(`.status-stage-cell.is-${stage} .status-stage-name`)!;
    expect(['intake', 'run', 'done', 'fail'].map((s) => nameOf(s).getAttribute('aria-hidden'))).toEqual(['true', 'true', null, null]);
    expect(['intake', 'run', 'done', 'fail'].map((s) => isInaccessible(nameOf(s)))).toEqual([true, true, false, false]);
    expect(within(row).getByRole('list', { name: c.stageIntake })).toBeTruthy();
    expect(within(row).getByRole('list', { name: c.stageRunning })).toBeTruthy();
    expect(within(row).getAllByRole('list')).toHaveLength(2);
  });

  describe('STFIX1-P2-2 칸반 STF2(뒤로 복귀, stageOrder 기준 다음 → 이전 → h2)', () => {
    /** stageOrder: %R, run, done, fail, closed:R2, c1, closed:R3, c3, free(링크 없음). */
    const BEFORE: StatusBoardItem[] = [
      request(),
      lane('run', { started_at: minutesAgo(21) }),
      lane('done', { state: 'done', started_at: minutesAgo(62), ended_at: minutesAgo(47) }),
      lane('fail', { state: 'failed', started_at: minutesAgo(22), ended_at: minutesAgo(10) }),
      lane('c1', { state: 'done', link: link(ROOT2), started_at: minutesAgo(80), ended_at: minutesAgo(70) }),
      lane('c3', { state: 'done', link: link(ROOT3), started_at: minutesAgo(90), ended_at: minutesAgo(85) }),
      { id: 'free', state: 'waiting', group: '기타', label: '미연결 레인', started_at: minutesAgo(5) },
    ];
    const without = (...ids: string[]) => BEFORE.filter((i) => !ids.includes(i.id));
    const linkOf = (id: string) => within(item(id)).getByRole('link');
    function openThenBack(itemId: string, back: StatusBoardItem[]): StatusFocusKey {
      const { onOpen } = renderStages([board({ items: BEFORE })]);
      fireEvent.click(linkOf(itemId));
      const key = onOpen.mock.calls[0]![1] as StatusFocusKey;
      cleanup();
      renderStages([board({ items: back })], { restoreFocus: key });
      return key;
    }

    it('STFIX1-P2-2 연 항목이 남아 있으면 그 링크', () => {
      openThenBack('done', BEFORE);
      expect(document.activeElement).toBe(linkOf('done'));
    });

    it('STFIX1-P2-2 레인 소멸 → stageOrder 다음 링크(다른 칸이어도)', () => {
      openThenBack('run', without('run'));
      expect(document.activeElement).toBe(linkOf('done'));
      expect(document.activeElement).not.toBe(document.body);
    });

    it('STFIX1-P2-2 종결된 요청(closed:{root}) 소멸 → 다음 링크(다음 종결된 요청)', () => {
      openThenBack(`closed:${ROOT2}`, without('c1'));
      expect(document.querySelector(`[data-status-item="closed:${ROOT2}"]`)).toBeNull();
      expect(document.activeElement).toBe(linkOf(`closed:${ROOT3}`));
    });

    it('STFIX1-P2-2 마지막 링크 항목 소멸 → 이전 링크(링크 없는 항목 건너뜀)', () => {
      openThenBack('c3', without('c3'));
      expect(document.activeElement).toBe(linkOf('c1'));
    });

    it('STFIX1-P2-2 링크 항목 전부 소멸 → 상태판 h2(≠ body)', () => {
      openThenBack('run', BEFORE.filter((i) => i.id === 'free'));
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Jarvis 진행 현황' }));
      expect(document.activeElement).not.toBe(document.body);
    });
  });

  it('STFIX1-P2-3 레인 카드 「확인」 = 2열 유지 + end 2행(grid-column 2·시작 정렬·margin-top --space-2 — stgantt-fix2), 요청 항목도 같은 2행(stgantt-fix2)', () => {
    const onDismiss = vi.fn(async () => ({ ok: true as const, value: null }));
    renderStages([board({ items: [request({ dismiss: true }), lane('f', { state: 'failed', dismiss: true, copy: 'ABCDEFGHIJKLMNOP', started_at: minutesAgo(9) })] })], { onDismiss });
    const rules = loadRules();
    const f = item('f');
    const end = f.querySelector('.status-stage-end')!;
    for (const ctx of [wide, stacked]) {
      expect(cascaded(f, rules, 'grid-template-columns', ctx)).toBe('1rem minmax(0, 1fr)');
      expect([cascaded(end, rules, 'grid-column', ctx), cascaded(end, rules, 'justify-self', ctx), cascaded(end, rules, 'margin-top', ctx)]).toEqual(['2', 'start', 'var(--space-2)']);
    }
    const req = item(`%${ROOT}`);
    expect(req.querySelector('.status-stage-end')).not.toBeNull();
    expect(cascaded(req, rules, 'grid-template-columns', wide)).toBe('1rem minmax(0, 1fr)');
    expect(cascaded(req.querySelector('.status-stage-end')!, rules, 'grid-column', wide)).toBe('2');
  });

  it('STFIX1-P3-1 레인 카드 번호 칩 면 = --bg-app(카드 --bg-elevated와 구분), hover --bg-hover-strong, 요청 항목 칩은 기존 --bg-elevated', () => {
    renderStages([board({ items: [request({ copy: 'R-1' }), lane('run', { started_at: minutesAgo(3), copy: 'L-7' })] })]);
    const rules = loadRules();
    const chip = within(item('run')).getByRole('button', { name: c.copyLabel('L-7') });
    expect(cascaded(chip, rules, 'background', wide)).toBe('var(--bg-app)');
    expect(cascaded(chip, rules, 'background', { ...wide, hover: [chip] })).toBe('var(--bg-hover-strong)');
    expect(cascaded(item('run'), rules, 'background', wide)).toBe('var(--bg-elevated)');
    const reqChip = within(item(`%${ROOT}`)).getByRole('button', { name: c.copyLabel('R-1') });
    expect(cascaded(reqChip, rules, 'background', wide)).toBe('var(--bg-elevated)');
  });

  it('STFIX1-P2-3b 레인 카드 번호 칩은 본문 열 폭을 넘지 않음(max-inline-size 100% · 줄바꿈 허용), 요청 항목 칩도 같은 상한(stgantt-fix2)', () => {
    renderStages([board({ items: [request({ copy: 'MMMMMMMMMMMMMMMM' }), lane('f', { state: 'failed', copy: 'WWWWWWWWWWWWWWWW', started_at: minutesAgo(9) })] })]);
    const rules = loadRules();
    const chip = within(item('f')).getByRole('button', { name: c.copyLabel('WWWWWWWWWWWWWWWW') });
    for (const ctx of [wide, stacked]) {
      expect([cascaded(chip, rules, 'max-inline-size', ctx), cascaded(chip, rules, 'white-space', ctx), cascaded(chip, rules, 'overflow-wrap', ctx)]).toEqual(['100%', 'normal', 'anywhere']);
      for (const face of chip.querySelectorAll('.status-row-copy-face')) expect(cascaded(face, rules, 'min-inline-size', ctx)).toBe('0');
    }
    const reqChip = within(item(`%${ROOT}`)).getByRole('button', { name: c.copyLabel('MMMMMMMMMMMMMMMM') });
    expect([cascaded(reqChip, rules, 'max-inline-size', wide), cascaded(reqChip, rules, 'white-space', wide)]).toEqual(['100%', 'normal']);
  });

  describe('STFIX1-P3-2 칸반 항목 404 dismiss → 포커스 같은 항목 링크 → 번호 칩 → 상태판 h2(≠ body)', () => {
    type Pending = { resolve: (r: { ok: false; status: 404 }) => void };
    function renderDismiss(items: StatusBoardItem[]) {
      const pending: Pending[] = [];
      const onDismiss = vi.fn(() => new Promise<{ ok: false; status: 404 }>((resolve) => pending.push({ resolve })));
      const view = renderStages([board({ items })], { onDismiss });
      return { ...view, pending };
    }
    async function dismiss404(id: string, pending: Pending[]) {
      const button = within(item(id)).getByRole('button', { name: new RegExp(c.dismissLabel('').trim() + '$', 'u') });
      button.focus();
      fireEvent.click(button);
      await act(async () => pending[0]!.resolve({ ok: false, status: 404 }));
      expect(item(id).querySelector('.status-row-dismiss')).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
    }

    it('STFIX1-P3-2 링크 있는 레인 → 같은 항목 링크, refresh 1회', async () => {
      const { pending, refresh } = renderDismiss([request(), lane('f', { state: 'failed', dismiss: true, copy: 'F-1', started_at: minutesAgo(9) })]);
      await dismiss404('f', pending);
      expect(document.activeElement).toBe(within(item('f')).getByRole('link'));
      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('STFIX1-P3-2 링크 없는 레인(번호 칩 있음) → 같은 항목 번호 칩', async () => {
      const { pending } = renderDismiss([request(), lane('f', { state: 'failed', dismiss: true, copy: 'F-1', link: { conversation_id: U(99), message_id: ROOT } })]);
      expect(item('f').querySelector('a')).toBeNull();
      await dismiss404('f', pending);
      expect(document.activeElement).toBe(within(item('f')).getByRole('button', { name: c.copyLabel('F-1') }));
    });

    it('STFIX1-P3-2 링크·번호 칩 모두 없음 → 상태판 h2', async () => {
      const { pending } = renderDismiss([request(), lane('f', { state: 'failed', dismiss: true, link: { conversation_id: U(99), message_id: ROOT } })]);
      await dismiss404('f', pending);
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Jarvis 진행 현황' }));
    });
  });
});

describe('STFIX2 재리뷰·QA2 수정(UI_STATES §2-24-23 · stgantt-fix2)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  });
  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute('data-layout');
    vi.useRealTimers();
  });
  const wide = { media: (m: string) => !/stgstage|pointer: coarse/u.test(m) };
  const stacked = { media: (m: string) => /stgstage/u.test(m) || !/pointer: coarse/u.test(m) };
  const coarse = { media: (m: string) => !/stgstage/u.test(m) };
  const rem = 16;
  const SPACE: Readonly<Record<string, number>> = { 'var(--space-1)': 4, 'var(--space-2)': 8, 'var(--space-4)': 16 };
  /** 'a b' 축약 inset/margin의 세로 값(px). */
  const blockPx = (v: string | undefined) => Number.parseFloat((v ?? '').split(' ')[0] ?? '');
  /** 칩 아래 끝 ~ 「확인」 위 끝 시각 간격 − (칩 ::after 아래 확장 + 「확인」 ::after 위 확장). > 0 이면 두 히트 영역이 겹치지 않는다. */
  function hitClearance(it: HTMLElement, rules: ReturnType<typeof loadRules>, ctx: { media: (m: string) => boolean }) {
    const chip = it.querySelector('.status-row-copy')!;
    const btn = it.querySelector('.status-row-dismiss')!;
    const end = it.querySelector('.status-stage-end')!;
    const margin = SPACE[cascaded(end, rules, 'margin-top', ctx) ?? ''];
    const overhang = -blockPx(cascaded(chip, rules, 'margin', ctx));
    const chipExt = -blockPx(cascaded(chip, rules, 'inset', { ...ctx, pseudo: '::after' }));
    const btnExt = -blockPx(cascaded(btn, rules, 'inset', { ...ctx, pseudo: '::after' }));
    expect([margin, overhang, chipExt, btnExt].every(Number.isFinite)).toBe(true);
    return (margin ?? 0) - overhang - chipExt - btnExt;
  }

  it('STFIX2-P2-1 레인·요청 「확인」 위 여백 = 정밀 --space-2, compact·coarse --space-4 → 칩·「확인」 ::after 히트 영역 겹침 0', () => {
    const onDismiss = vi.fn(async () => ({ ok: true as const, value: null }));
    renderStages([board({ items: [request({ dismiss: true, copy: 'R-1' }), lane('f', { state: 'failed', dismiss: true, copy: 'F-1', started_at: minutesAgo(9) })] })], { onDismiss });
    const rules = loadRules();
    for (const id of ['f', `%${ROOT}`]) {
      const it = item(id);
      const end = it.querySelector('.status-stage-end')!;
      expect(cascaded(end, rules, 'margin-top', wide)).toBe('var(--space-2)');
      expect(cascaded(end, rules, 'margin-top', coarse)).toBe('var(--space-4)');
      expect(hitClearance(it, rules, wide)).toBeGreaterThan(0);
      expect(hitClearance(it, rules, coarse)).toBeGreaterThan(0);
      document.documentElement.setAttribute('data-layout', 'compact');
      expect(cascaded(end, rules, 'margin-top', stacked)).toBe('var(--space-4)');
      expect(hitClearance(it, rules, stacked)).toBeGreaterThan(0);
      document.documentElement.removeAttribute('data-layout');
    }
    expect(rem * 0.5).toBe(SPACE['var(--space-2)']);
  });

  it('STFIX2-P3-1 요청 항목도 칩 상한·줄바꿈(본문 열 100%) + 「확인」 2행(2열 유지·grid-column 2), 목록 행·하단 레이어 칩은 한 줄 그대로', () => {
    const onDismiss = vi.fn(async () => ({ ok: true as const, value: null }));
    renderStages([board({ items: [request({ dismiss: true, copy: 'MMMMMMMMMMMMMMMM' }), lane('f', { state: 'failed', copy: 'WWWWWWWWWWWWWWWW', started_at: minutesAgo(9) })] })], { onDismiss });
    const rules = loadRules();
    const req = item(`%${ROOT}`);
    const chip = within(req).getByRole('button', { name: c.copyLabel('MMMMMMMMMMMMMMMM') });
    const end = req.querySelector('.status-stage-end')!;
    for (const ctx of [wide, stacked]) {
      expect([cascaded(chip, rules, 'max-inline-size', ctx), cascaded(chip, rules, 'white-space', ctx), cascaded(chip, rules, 'overflow-wrap', ctx)]).toEqual(['100%', 'normal', 'anywhere']);
      for (const face of chip.querySelectorAll('.status-row-copy-face')) expect(cascaded(face, rules, 'min-inline-size', ctx)).toBe('0');
      expect(cascaded(req, rules, 'grid-template-columns', ctx)).toBe('1rem minmax(0, 1fr)');
      expect([cascaded(end, rules, 'grid-column', ctx), cascaded(end, rules, 'justify-self', ctx)]).toEqual(['2', 'start']);
    }
    expect(cascaded(chip, rules, 'background', wide)).toBe('var(--bg-elevated)');
    const host = document.createElement('div');
    host.innerHTML = '<div class="status-row"><button class="status-row-copy"><span class="status-row-copy-face"></span></button></div><div class="status-layer"><button class="status-row-copy"><span class="status-row-copy-face"></span></button></div>';
    document.body.append(host);
    for (const other of host.querySelectorAll('.status-row-copy')) {
      expect([cascaded(other, rules, 'max-inline-size', wide), cascaded(other, rules, 'white-space', wide)]).toEqual([undefined, 'nowrap']);
      expect(cascaded(other.querySelector('.status-row-copy-face')!, rules, 'min-inline-size', wide)).toBeUndefined();
    }
    host.remove();
  });

  it('STFIX2-QA-P2-1 넓은 배치 숨긴 단계 이름의 포함 블록 = 칸(.status-stage-cell position: relative) — 본문 스크롤 영역 밖 문서 높이에 더해지지 않음', () => {
    renderStages([board({ items: ITEMS })]);
    const rules = loadRules();
    const cell = cellOf('run');
    expect(cascaded(cell, rules, 'position', wide)).toBe('relative');
    expect(cascaded(cell, rules, 'position', stacked)).toBe('relative');
    expect(cascaded(cell.querySelector('.status-stage-name')!, rules, 'position', wide)).toBe('absolute');
  });
});
