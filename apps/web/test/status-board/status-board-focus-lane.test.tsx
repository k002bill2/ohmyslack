/** SBFOCUS-W 진행 중 레인 「Orca에서 보기」(UI_STATES §2-24-24, TRD R3.51). 참고 출처: 일반 관념(목록 항목 동작 버튼). */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusBoardFocusOutcome, StatusBoardItem } from '../../../../packages/shared/src/status-board.js';
import { createMemoryHistory } from '../../src/app/route.js';
import type { ActionResult, Space, StatusBoardsSnapshot } from '../../src/data/index.js';
import { REQUEST_TIMEOUT_MS } from '../../src/data/api.js';
import { toStatusBoardView } from '../../src/data/status-boards.js';
import { AppShell } from '../../src/features/layout/index.js';
import { StatusBoardScreen, type StatusBoardScreenProps, type StatusDisplay } from '../../src/features/status-board/index.js';
import { ERROR_COPY, STATUS_BOARD_COPY as C } from '../../src/ui/copy.js';
import { installViewport, setCoarsePointer } from '../helpers/viewport.js';
import { CONV, U, flush, setup } from '../sync/fake-server.js';
import { cascaded, loadRules } from './css-cascade.js';
import { BOT_A, BOT_DM, NOW, board, minutesAgo } from './fixtures.js';

const ROOT = U(301);
const SPACES: readonly Space[] = [
  { id: CONV, kind: 'channel', name: '일반', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
  { id: BOT_DM, kind: 'dm', name: '봇', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0, bot: true, botUserId: BOT_A },
];
const link = { conversation_id: CONV, message_id: ROOT };
const lane = (id: string, extra: Partial<StatusBoardItem> = {}): StatusBoardItem => ({ id, state: 'running', group: '레인', label: `레인 ${id}`, link, focus: true, ...extra });
const request = (extra: Partial<StatusBoardItem> = {}): StatusBoardItem => ({ id: `%${ROOT}`, state: 'running', group: '요청', label: '요청 R', link, ...extra });
const viewOf = (items: StatusBoardItem[]): StatusBoardsSnapshot => ({ boards: [toStatusBoardView(board({ items, updated_at: minutesAgo(1) }))], error: null });

type Result = ActionResult<StatusBoardFocusOutcome>;
type FocusFn = NonNullable<StatusBoardScreenProps['onFocusLane']>;
const VIEWS: readonly StatusDisplay[] = ['stages', 'list'];
const done = (value: StatusBoardFocusOutcome): Result => ({ ok: true, value });

function renderScreen(items: StatusBoardItem[], extra: Partial<StatusBoardScreenProps> = {}) {
  const pending: ((r: Result) => void)[] = [];
  const onFocusLane = vi.fn<FocusFn>(() => new Promise((resolve) => pending.push(resolve)));
  const refresh = vi.fn(async () => undefined);
  const onOpen = vi.fn();
  let props: StatusBoardScreenProps = { view: viewOf(items), refresh, spaces: SPACES, onOpen, onFocusLane, display: 'stages', onDisplayChange: vi.fn(), ...extra };
  const view = render(<StatusBoardScreen {...props} />);
  const rerender = (next: Partial<StatusBoardScreenProps>) => {
    props = { ...props, ...next };
    view.rerender(<StatusBoardScreen {...props} />);
  };
  const answer = (i: number, r: Result) => act(async () => pending[i]!(r));
  return { ...view, rerender, answer, onFocusLane, refresh, onOpen };
}
const item = (id: string) => document.querySelector<HTMLElement>(`[data-status-item="${CSS.escape(id)}"]`)!;
const buttonOf = (id: string) => item(id).querySelector<HTMLButtonElement>('.status-row-focus');
const faceOf = (id: string) => buttonOf(id)!.querySelector('[data-active]')?.textContent;
const saidOf = (id: string) => buttonOf(id)!.parentElement!.querySelector(':scope > [role="status"]')!.textContent;
const buttons = () => document.querySelectorAll('.status-row-focus');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SBFOCUS-W-01 표시 조건', () => {
  it.each(VIEWS)('SBFOCUS-W-01 %s: focus: true인 running 레인만 1개 — focus 없음·다른 상태·요청 항목은 0개', (display) => {
    const others = (['queued', 'waiting', 'attention', 'failed', 'done'] as const).map((state) => lane(state, { state }));
    renderScreen([request({ focus: true }), lane('a'), lane('no', { focus: undefined }), ...others], { display });
    expect(buttonOf('a')).not.toBeNull();
    expect(buttons()).toHaveLength(1);
  });

  it.each(VIEWS)('SBFOCUS-W-01 %s: onFocusLane이 없는 면이면 버튼·낭독 줄 0', (display) => {
    renderScreen([lane('a')], { display, onFocusLane: undefined });
    expect(buttons()).toHaveLength(0);
    expect(item('a').querySelector('.status-stage-end, .status-row-end')).toBeNull();
  });
});

describe('SBFOCUS-W-02 자리·이름', () => {
  it.each(VIEWS)('SBFOCUS-W-02 %s: 링크 밖 형제, 눌러도 이동 0, 탭 순서 = 링크 → 번호 칩 → Orca → 확인', (display) => {
    const { onFocusLane, onOpen } = renderScreen([lane('a', { copy: 'L-1', dismiss: true })], { display, onDismiss: vi.fn() });
    const button = buttonOf('a')!;
    expect(button.closest('a')).toBeNull();
    expect(button.getAttribute('type')).toBe('button');
    expect(button.closest('.status-stage-end, .status-row-end')).not.toBeNull();
    const order = [...item('a').querySelectorAll('a[href], button')].map((el) => el.classList[0]);
    expect(order).toEqual(['status-row-link', 'status-row-copy', 'status-row-focus', 'status-row-dismiss']);
    const url = window.location.href;
    fireEvent.click(button);
    expect(onOpen).not.toHaveBeenCalled();
    expect(window.location.href).toBe(url);
    expect(onFocusLane).toHaveBeenCalledExactlyOnceWith(BOT_A, 'a');
    fireEvent.click(item('a').querySelector('.status-row-link')!);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('SBFOCUS-W-02 여섯 글자를 겹쳐 두고 하나만 보임, 접근 이름 = title = 「{label} {보이는 글자}」, 실패는 「, 다시 시도」', async () => {
    const { answer } = renderScreen([lane('a')]);
    const faces = [...buttonOf('a')!.querySelectorAll('.status-row-focus-face')];
    expect(faces.map((f) => f.textContent)).toEqual(['Orca에서 보기', '여는 중…', 'Mac에서 열림', '세션 종료됨', 'Mac 응답 없음', '요청 실패']);
    faces.forEach((f) => expect(f.getAttribute('aria-hidden')).toBe('true'));
    const expectName = (name: string) => {
      expect(buttonOf('a')!.getAttribute('aria-label')).toBe(name);
      expect(buttonOf('a')!.title).toBe(name);
      expect(buttonOf('a')!.querySelectorAll('[data-active]')).toHaveLength(1);
    };
    expectName('레인 a Orca에서 보기');
    fireEvent.click(buttonOf('a')!);
    expectName('레인 a 여는 중…');
    await answer(0, done('no_reply'));
    expectName('레인 a Mac 응답 없음, 다시 시도');
  });
});

describe('SBFOCUS-W-03 결과 매핑', () => {
  const unsent = (cause: string) => `요청을 보내지 못했습니다. ${cause}`;
  const CASES: readonly [string, Result, string, string, boolean, number][] = [
    ['opened', done('opened'), C.focusDone, '집 Mac의 Orca에서 열었습니다', true, 0],
    ['ended', done('ended'), C.focusEnded, '이미 종료된 세션이라 열 수 없습니다', false, 0],
    ['no_reply', done('no_reply'), C.focusNoReply, '집 Mac이 응답하지 않습니다. 다시 시도해 주세요', true, 0],
    ['failed', done('failed'), C.focusFailed, '집 Mac에서 열지 못했습니다. 다시 시도해 주세요', true, 0],
    ['404', { ok: false, status: 404 }, C.focusEnded, '이미 종료된 세션이라 열 수 없습니다', false, 1],
    ['429', { ok: false, status: 429 }, C.focusFailed, unsent(ERROR_COPY.rateLimited), true, 0],
    ['500', { ok: false, status: 500 }, C.focusFailed, unsent(ERROR_COPY.server), true, 0],
    ['network', { ok: false, status: 'network' }, C.focusFailed, '결과를 확인하지 못했습니다. 다시 시도해 주세요', true, 0],
    ['시간 초과·형식 오류', { ok: false, status: 'network', timedOut: true }, C.focusFailed, '결과를 확인하지 못했습니다. 다시 시도해 주세요', true, 0],
  ];
  it.each(CASES)('SBFOCUS-W-03 %s', async (_name, result, face, said, again, refreshes) => {
    const { answer, onFocusLane, refresh } = renderScreen([lane('a')]);
    const button = buttonOf('a')!;
    button.focus();
    fireEvent.click(button);
    expect(faceOf('a')).toBe(C.focusPending);
    expect(saidOf('a')).toBe('');
    await answer(0, result);
    expect(faceOf('a')).toBe(face);
    // 낭독 1회: 이 문구를 가진 live 영역은 하나뿐이다.
    expect([...document.querySelectorAll('[role="status"]')].filter((el) => el.textContent === said)).toHaveLength(1);
    expect(refresh).toHaveBeenCalledTimes(refreshes);
    expect(document.activeElement).toBe(button);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe(again ? null : 'true');
    if (face === C.focusFailed) expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent).toBe(said);
    // 자동 재시도 0, 다시 누르기만 새 요청.
    await act(async () => void vi.advanceTimersByTime(3_000));
    expect(onFocusLane).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(onFocusLane).toHaveBeenCalledTimes(again ? 2 : 1);
  });

  it('SBFOCUS-W-03 핸들러 reject·동기 throw도 「요청 실패」로 끝나 대기가 풀린다', async () => {
    const onFocusLane = vi.fn<FocusFn>().mockRejectedValueOnce(new Error('boom')).mockImplementationOnce(() => {
      throw new Error('sync');
    });
    renderScreen([lane('a')], { onFocusLane });
    for (const n of [1, 2]) {
      await act(async () => void fireEvent.click(buttonOf('a')!));
      expect(onFocusLane).toHaveBeenCalledTimes(n);
      expect(faceOf('a')).toBe(C.focusFailed);
    }
  });
});

describe('SBFOCUS-W-04 대기·경합·타이머', () => {
  it('SBFOCUS-W-04 pending 중 다시 눌러도 요청 1건, 다른 레인은 독립으로 진행', async () => {
    const { answer, onFocusLane } = renderScreen([lane('a'), lane('b')]);
    fireEvent.click(buttonOf('a')!);
    fireEvent.click(buttonOf('a')!);
    expect(buttonOf('a')!.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(buttonOf('b')!);
    expect(onFocusLane.mock.calls.map((c) => c[1])).toEqual(['a', 'b']);
    await answer(1, done('no_reply'));
    expect([faceOf('a'), faceOf('b')]).toEqual([C.focusPending, C.focusNoReply]);
    await answer(0, done('opened'));
    expect([faceOf('a'), faceOf('b')]).toEqual([C.focusDone, C.focusNoReply]);
  });

  it('SBFOCUS-W-04 다시 그려지기 전에 두 번 눌러도 레인마다 요청 1건, 실패 뒤에는 다시 눌러 요청한다', async () => {
    const { answer, onFocusLane } = renderScreen([lane('a'), lane('b')]);
    const [a, b] = [buttonOf('a')!, buttonOf('b')!];
    // 한 act 안이라 두 번째 누름은 아직 idle로 그려진 버튼에서 난다.
    act(() => [a, a, b, b].forEach((button) => button.click()));
    expect(onFocusLane.mock.calls.map((call) => call[1])).toEqual(['a', 'b']);
    await answer(0, { ok: false, status: 500 });
    act(() => [a, a].forEach((button) => button.click()));
    expect(onFocusLane.mock.calls.map((call) => call[1])).toEqual(['a', 'b', 'a']);
    expect(faceOf('a')).toBe(C.focusPending);
  });

  it('SBFOCUS-W-04 focus가 꺼졌다 켜지면 idle, 다시 누른 뒤 도착한 이전 응답은 새 상태를 덮지 않는다', async () => {
    const { answer, rerender, refresh } = renderScreen([lane('a')]);
    fireEvent.click(buttonOf('a')!);
    rerender({ view: viewOf([lane('a', { focus: undefined })]) });
    expect(buttons()).toHaveLength(0);
    rerender({ view: viewOf([lane('a')]) });
    expect(faceOf('a')).toBe(C.focusLane);
    fireEvent.click(buttonOf('a')!);
    await answer(0, { ok: false, status: 404 });
    expect(faceOf('a')).toBe(C.focusPending);
    expect(refresh).not.toHaveBeenCalled();
    await answer(1, done('opened'));
    expect(faceOf('a')).toBe(C.focusDone);
  });

  it('SBFOCUS-W-04 focus가 꺼졌다 켜진 뒤(다시 누르기 전) 도착한 이전 응답도 버린다', async () => {
    const { answer, rerender } = renderScreen([lane('a')]);
    fireEvent.click(buttonOf('a')!);
    rerender({ view: viewOf([]) });
    rerender({ view: viewOf([lane('a')]) });
    await answer(0, done('opened'));
    expect(faceOf('a')).toBe(C.focusLane);
  });

  it('SBFOCUS-W-04 「세션 종료됨」도 focus가 꺼졌다 켜지면 idle', async () => {
    const { answer, rerender } = renderScreen([lane('a')]);
    fireEvent.click(buttonOf('a')!);
    await answer(0, done('ended'));
    rerender({ view: viewOf([lane('a', { state: 'done' })]) });
    rerender({ view: viewOf([lane('a')]) });
    expect(faceOf('a')).toBe(C.focusLane);
  });

  it('SBFOCUS-W-04 성공은 정확히 4초 뒤 idle이고 그때 낭독 줄은 빈다', async () => {
    const { answer } = renderScreen([lane('a')]);
    fireEvent.click(buttonOf('a')!);
    await answer(0, done('opened'));
    await act(async () => void vi.advanceTimersByTime(3_999));
    expect(faceOf('a')).toBe(C.focusDone);
    await act(async () => void vi.advanceTimersByTime(1));
    expect(faceOf('a')).toBe(C.focusLane);
    expect(saidOf('a')).toBe('');
  });

  it('SBFOCUS-W-04 성공 표시 중 다시 누르면 이전 4초 타이머가 새 상태를 지우지 않는다', async () => {
    const { answer } = renderScreen([lane('a')]);
    fireEvent.click(buttonOf('a')!);
    await answer(0, done('opened'));
    await act(async () => void vi.advanceTimersByTime(2_000));
    fireEvent.click(buttonOf('a')!);
    await act(async () => void vi.advanceTimersByTime(2_500));
    expect(faceOf('a')).toBe(C.focusPending);
    await answer(1, done('opened'));
    await act(async () => void vi.advanceTimersByTime(3_999));
    expect(faceOf('a')).toBe(C.focusDone);
  });

  it('SBFOCUS-W-04 칸반↔목록을 바꿔도 대기와 결과가 남는다', async () => {
    const { answer, rerender } = renderScreen([lane('a')]);
    fireEvent.click(buttonOf('a')!);
    rerender({ display: 'list' });
    expect(faceOf('a')).toBe(C.focusPending);
    await answer(0, done('no_reply'));
    rerender({ display: 'stages' });
    expect(faceOf('a')).toBe(C.focusNoReply);
  });

  it('SBFOCUS-W-04 화면을 떠나면 늦은 404도 갱신·재조회 0, 성공 타이머도 남지 않는다', async () => {
    /** 레인 a는 대기, b는 결과를 받은 채 떠난 뒤 남은 타이머 수(버튼과 무관한 기준값은 no_reply로 잰다). */
    const leave = async (outcome: StatusBoardFocusOutcome) => {
      vi.clearAllTimers();
      const view = renderScreen([lane('a'), lane('b')]);
      fireEvent.click(buttonOf('a')!);
      fireEvent.click(buttonOf('b')!);
      await view.answer(1, done(outcome));
      view.unmount();
      return { view, left: vi.getTimerCount() };
    };
    const base = await leave('no_reply');
    const { view: first, left } = await leave('opened');
    expect(left).toBe(base.left);
    const before = first.refresh.mock.calls.length;
    await first.answer(0, { ok: false, status: 404 });
    expect(first.refresh).toHaveBeenCalledTimes(before);
    renderScreen([lane('a')]);
    expect(faceOf('a')).toBe(C.focusLane);
  });
});

describe('SBFOCUS-W-05 포커스', () => {
  it.each(VIEWS)('SBFOCUS-W-05 %s: 포커스된 버튼이 사라지면(레인 완료) 같은 항목 링크로', (display) => {
    const { rerender } = renderScreen([lane('z'), lane('a')], { display });
    buttonOf('a')!.focus();
    rerender({ view: viewOf([lane('z'), lane('a', { state: 'done' })]) });
    expect(document.activeElement).toBe(item('a').querySelector('.status-row-link'));
  });
});

describe('SBFOCUS-W-06 CSS', () => {
  const rules = loadRules();
  const wide = { media: (m: string) => !/stgstage|pointer: coarse/u.test(m) };
  it('SBFOCUS-W-06 글자는 한 칸에 겹치고(폭 고정) 보이는 것만 visible, 높이 28, 링크 위(z-index 1)', () => {
    renderScreen([lane('a')]);
    const button = buttonOf('a')!;
    expect(cascaded(button, rules, 'block-size', wide)).toBe('28px');
    expect(cascaded(button, rules, 'z-index', wide)).toBe('1');
    expect(cascaded(button, rules, 'background', wide)).toBe('var(--bg-app)');
    const [active, hidden] = [...button.querySelectorAll('.status-row-focus-face')];
    expect(cascaded(hidden!, rules, 'grid-area', wide)).toBe('1 / 1');
    expect(cascaded(active!, rules, 'visibility', wide)).toBe('visible');
    expect(cascaded(hidden!, rules, 'visibility', wide)).toBe('hidden');
  });
});

describe('SBFOCUS-W-07 AppShell·데이터 계층', () => {
  const settle = async () => {
    for (let i = 0; i < 12; i += 1) await act(async () => void (await flush()));
  };
  let stop: (() => void) | undefined;
  beforeEach(() => vi.useRealTimers());
  afterEach(() => {
    cleanup();
    stop?.();
    stop = undefined;
  });
  async function source(h = setup()) {
    stop = () => h.ds.stop();
    const fresh = new Date().toISOString();
    h.server.on('GET /api/status-boards', () => ({ status: 200, body: { boards: [board({ items: [lane('a')], updated_at: fresh, generated_at: fresh })] } }));
    await h.ds.resume();
    await settle();
    return h;
  }
  async function shell(path: string, width = 1280, coarse = false) {
    const h = await source();
    installViewport(width);
    setCoarsePointer(coarse);
    render(<AppShell dataSource={h.ds} history={createMemoryHistory(path)} />);
    await settle();
    return h;
  }
  const PATH = `/api/status-boards/${BOT_A}/focus`;

  it('SBFOCUS-W-07 focusStatusItem → POST { item_id } + X-CSRF-Token, 응답은 shared 스키마로 검증', async () => {
    const h = await source();
    let seen: unknown = null;
    h.server.on(`POST ${PATH}`, (_url, init) => {
      seen = { body: JSON.parse(String(init?.body)), csrf: new Headers(init?.headers).get('X-CSRF-Token') };
      return { status: 200, body: { outcome: 'opened' } };
    });
    expect(await h.ds.focusStatusItem!(BOT_A, 'a')).toEqual({ ok: true, value: 'opened' });
    expect(seen).toEqual({ body: { item_id: 'a' }, csrf: 'csrf-1' });
    h.server.on(`POST ${PATH}`, () => ({ status: 200, body: { outcome: 'weird' } }));
    expect(await h.ds.focusStatusItem!(BOT_A, 'a')).toEqual({ ok: false, status: 'network', timedOut: true });
    for (const status of [404, 429]) {
      h.server.on(`POST ${PATH}`, () => ({ status }));
      expect(await h.ds.focusStatusItem!(BOT_A, 'a')).toMatchObject({ ok: false, status });
    }
  });

  it('SBFOCUS-W-07 /status(1280)에서 누르면 POST 1회 → 「Mac에서 열림」', async () => {
    const h = await shell('/status');
    h.server.on(`POST ${PATH}`, () => ({ status: 200, body: { outcome: 'opened' } }));
    fireEvent.click(buttonOf('a')!);
    await settle();
    expect(h.server.log.filter((l) => l.startsWith(`POST ${PATH}`))).toHaveLength(1);
    expect(faceOf('a')).toBe(C.focusDone);
  });

  it.each([
    ['연결 끊김·차단', null],
    ['HTML 200', '<!doctype html><title>proxy</title>'],
    ['빈 본문 200', ''],
    ['잘린 JSON 200', '{"outcome":"ope'],
    ['계약과 다른 JSON 200', '{"outcome":"weird"}'],
    ['시간 초과', 'hang'],
  ] as const)('SBFOCUS-W-07 %s → 「결과를 확인하지 못했습니다」', async (_name, raw) => {
    // FakeServer는 본문을 JSON.stringify하므로 원문 응답은 fetch를 가로채 만든다.
    const h: ReturnType<typeof setup> = setup({
      fetch: (input, init) => {
        if (input !== PATH) return h.server.fetch(input, init);
        if (raw === null) return Promise.reject(new TypeError('Failed to fetch'));
        if (raw === 'hang') return new Promise<Response>(() => undefined);
        return Promise.resolve(new Response(raw, { status: 200 }));
      },
    });
    await source(h);
    installViewport(1280);
    setCoarsePointer(false);
    render(<AppShell dataSource={h.ds} history={createMemoryHistory('/status')} />);
    await settle();
    if (raw === 'hang') vi.useFakeTimers();
    fireEvent.click(buttonOf('a')!);
    if (raw === 'hang') await act(async () => void (await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)));
    else await settle();
    expect(faceOf('a')).toBe(C.focusFailed);
    expect(saidOf('a')).toBe('결과를 확인하지 못했습니다. 다시 시도해 주세요');
  });

  it.each([
    ['compact 390', 390, false],
    ['터치 우선 1280', 1280, true],
  ] as const)('SBFOCUS-W-07 %s: /status에 항목은 있고 버튼은 DOM에 없다', async (_name, width, coarse) => {
    await shell('/status', width, coarse);
    expect(item('a')).not.toBeNull();
    expect(buttons()).toHaveLength(0);
  });

  it('SBFOCUS-W-07 사이드바 레이어(펼침)에는 버튼 0개', async () => {
    await shell('/');
    fireEvent.click(document.querySelector('.status-layer-toggle')!);
    await settle();
    expect(document.querySelector('section.status-layer [data-status-item="a"]')).not.toBeNull();
    expect(buttons()).toHaveLength(0);
  });

  it('SBFOCUS-W-07 서버 대기 상한(12초)은 웹 요청 제한 시간보다 짧다', async () => {
    const { STATUS_BOARD_FOCUS_WAIT_MS } = await import('../../../../packages/shared/src/status-board.js');
    expect(STATUS_BOARD_FOCUS_WAIT_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
  });
});
