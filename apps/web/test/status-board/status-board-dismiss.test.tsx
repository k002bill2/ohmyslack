/** SBD-AC-07 진행 현황 항목 「확인」(dismiss) — 웹(stbd-design ★B §4·§5, 계약 §4). 참고 출처: 자체 설계(stbd-dismiss 계약, stbd-design ★B). */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusBoard, StatusBoardItem } from '../../../../packages/shared/src/status-board.js';
import type { ActionResult, Space, StatusBoardsSnapshot } from '../../src/data/index.js';
import { toStatusBoardView } from '../../src/data/status-boards.js';
import { StatusBoardScreen, type StatusBoardScreenProps } from '../../src/features/status-board/index.js';
import { ERROR_COPY, RETRY_LABEL, STATUS_BOARD_COPY } from '../../src/ui/copy.js';
import { CONV, U } from '../sync/fake-server.js';
import { BOT_A, BOT_DM, NOW, minutesAgo } from './fixtures.js';

const MID = U(301);
const SPACES: readonly Space[] = [
  { id: CONV, kind: 'channel', name: '일반', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
  { id: BOT_DM, kind: 'dm', name: '봇', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0, bot: true, botUserId: BOT_A },
];

/** 계약 §5 모양: id = fail:<run_id>, dismiss: true, copy = #<4자>. */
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
const linked = { link: { conversation_id: CONV, message_id: MID } } as const;
const boardOf = (items: StatusBoardItem[]): StatusBoard => ({
  bot_user_id: BOT_A,
  title: '봇 진행 현황',
  revision: 1,
  updated_at: minutesAgo(1),
  generated_at: minutesAgo(1),
  items,
});
const viewOf = (items: StatusBoardItem[]): StatusBoardsSnapshot => ({ boards: [toStatusBoardView(boardOf(items))], error: null });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

type DismissFn = NonNullable<StatusBoardScreenProps['onDismiss']>;
function renderScreen(items: StatusBoardItem[], extra: Partial<StatusBoardScreenProps> = {}, dismissable = true) {
  const pending: ReturnType<typeof deferred<ActionResult<null>>>[] = [];
  const onDismiss = vi.fn<DismissFn>(() => {
    const d = deferred<ActionResult<null>>();
    pending.push(d);
    return d.promise;
  });
  const refresh = vi.fn(async () => undefined);
  const onOpen = vi.fn();
  const props: StatusBoardScreenProps = { view: viewOf(items), refresh, spaces: SPACES, onOpen, ...(dismissable ? { onDismiss } : {}), ...extra };
  const view = render(<StatusBoardScreen {...props} />);
  const rerender = (next: Partial<StatusBoardScreenProps>) => view.rerender(<StatusBoardScreen {...props} {...next} />);
  return { ...view, rerender, onDismiss, pending, refresh, onOpen };
}
const flushAsync = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};
const row = (id: string) => document.querySelector<HTMLElement>(`[data-status-item="${CSS.escape(id)}"]`)!;
const dismissOf = (id: string) => row(id).querySelector<HTMLButtonElement>('.status-row-dismiss');
const activeFace = (b: HTMLElement) => b.querySelector('[data-active]')?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SBD-AC-07a 버튼 렌더 조건', () => {
  it('SBD-AC-07a dismiss: true 항목만 .status-row-dismiss 1개, dismiss 없는 항목 0개', () => {
    renderScreen([fail('5de7aaaa'), fail('8f3abbbb', { dismiss: undefined }), { id: 'run1', state: 'running', group: '레인', label: '진행' }]);
    expect(row('fail:5de7aaaa').querySelectorAll('.status-row-dismiss')).toHaveLength(1);
    expect(row('fail:8f3abbbb').querySelectorAll('.status-row-dismiss')).toHaveLength(0);
    expect(row('run1').querySelectorAll('.status-row-dismiss')).toHaveLength(0);
    expect(document.querySelectorAll('.status-row-dismiss')).toHaveLength(1);
    expect(dismissOf('fail:5de7aaaa')!.closest('.status-row-time')?.classList.contains('status-row-end')).toBe(true);
    expect(row('fail:8f3abbbb').querySelector('.status-row-end')).toBeNull();
  });

  it('SBD-AC-07a onDismiss가 없는 면(레이어와 같은 조건)이면 dismiss: true여도 버튼 0개', () => {
    renderScreen([fail('5de7aaaa')], {}, false);
    expect(document.querySelectorAll('.status-row-dismiss')).toHaveLength(0);
    expect(document.querySelector('.status-row-end')).toBeNull();
  });
});

describe('SBD-AC-07b 행 링크와 분리', () => {
  it('SBD-AC-07b 버튼은 링크 밖 형제(a button 0개), 버튼 클릭 → onOpen 0 · 요청 1, 링크 클릭 → 이동', () => {
    const { onDismiss, onOpen } = renderScreen([fail('5de7aaaa', linked)]);
    expect(document.querySelectorAll('a button')).toHaveLength(0);
    const button = dismissOf('fail:5de7aaaa')!;
    expect(button.closest('.status-row-link')).toBeNull();
    expect(button.getAttribute('type')).toBe('button');
    fireEvent.click(button);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith(BOT_A, 'fail:5de7aaaa');
    fireEvent.click(row('fail:5de7aaaa').querySelector('.status-row-link')!);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('SBD-AC-07f 대기·성공', () => {
  it('SBD-AC-07f 클릭 → 「확인 중…」 + aria-disabled=true, 대기 중 두 번째 클릭은 요청 수 1 유지', async () => {
    const { onDismiss } = renderScreen([fail('5de7aaaa')]);
    const button = dismissOf('fail:5de7aaaa')!;
    expect(activeFace(button)).toBe(STATUS_BOARD_COPY.dismiss);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(button);
    expect(activeFace(button)).toBe(STATUS_BOARD_COPY.dismissPending);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    fireEvent.click(button);
    await flushAsync();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('SBD-AC-07f 세 글자(확인·확인 중…·다시 시도)를 한 칸에 겹쳐 둠(폭 고정), 보이는 것만 data-active', () => {
    renderScreen([fail('5de7aaaa')]);
    const faces = [...dismissOf('fail:5de7aaaa')!.querySelectorAll('.status-row-dismiss-face')];
    expect(faces.map((f) => f.textContent)).toEqual([STATUS_BOARD_COPY.dismiss, STATUS_BOARD_COPY.dismissPending, RETRY_LABEL]);
    faces.forEach((f) => expect(f.getAttribute('aria-hidden')).toBe('true'));
    expect(faces.filter((f) => f.hasAttribute('data-active'))).toHaveLength(1);
  });

  it('SBD-AC-07f 204 → 행 제거 뒤 포커스 = 다음 행 링크(다음 행 「확인」 아님, body 아님)', async () => {
    const items = [fail('5de7aaaa', linked), fail('8f3abbbb', linked)];
    const { pending, rerender } = renderScreen(items);
    const button = dismissOf('fail:5de7aaaa')!;
    button.focus();
    fireEvent.click(button);
    await act(async () => pending[0]!.resolve({ ok: true, value: null }));
    rerender({ view: viewOf(items.slice(1)) });
    await flushAsync();
    expect(document.querySelector('[data-status-item="fail:5de7aaaa"]')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(row('fail:8f3abbbb').querySelector('.status-row-link'));
  });

  it('SBD-AC-07f 비링크 행 204 → 다음 행 번호 칩(칩 → 이전 → h2 순서), 마지막 행이면 이전 행', async () => {
    const items = [fail('5de7aaaa'), fail('8f3abbbb')];
    const { pending, rerender } = renderScreen(items);
    const last = dismissOf('fail:8f3abbbb')!;
    last.focus();
    fireEvent.click(last);
    await act(async () => pending[0]!.resolve({ ok: true, value: null }));
    rerender({ view: viewOf(items.slice(0, 1)) });
    await flushAsync();
    expect(document.activeElement).toBe(row('fail:5de7aaaa').querySelector('.status-row-copy'));
  });

  it('SBD-AC-07f 대기 중 행이 사라지면(다른 프레임) 늦은 결과는 무시 — 오류 줄·재조회 0', async () => {
    const items = [fail('5de7aaaa'), fail('8f3abbbb')];
    const { pending, rerender, refresh } = renderScreen(items);
    fireEvent.click(dismissOf('fail:5de7aaaa')!);
    rerender({ view: viewOf(items.slice(1)) });
    await act(async () => pending[0]!.resolve({ ok: false, status: 404 }));
    expect(refresh).not.toHaveBeenCalled();
    expect(document.querySelectorAll('.status-row-note:not(:empty)')).toHaveLength(0);
  });
});

describe('SBD-AC-07g 실패·404', () => {
  it('SBD-AC-07g 실패 → 행 유지 + 「확인하지 못했습니다. {원인}」(role=status) + 「다시 시도」, 누르면 재요청', async () => {
    const { pending, onDismiss } = renderScreen([fail('5de7aaaa')]);
    const button = dismissOf('fail:5de7aaaa')!;
    button.focus();
    fireEvent.click(button);
    await act(async () => pending[0]!.resolve({ ok: false, status: 'network' }));
    const note = row('fail:5de7aaaa').querySelector<HTMLElement>('.status-row-note')!;
    expect(note.textContent).toBe(STATUS_BOARD_COPY.dismissFailed(ERROR_COPY.network));
    expect(note.getAttribute('role')).toBe('status');
    expect(note.classList.contains('is-error')).toBe(true);
    expect(note.closest('.status-row-main')).not.toBeNull();
    expect(activeFace(button)).toBe(RETRY_LABEL);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(button.getAttribute('aria-describedby')).toBe(note.id);
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(onDismiss).toHaveBeenCalledTimes(2);
    expect(activeFace(button)).toBe(STATUS_BOARD_COPY.dismissPending);
  });

  it('SBD-AC-07g 5xx·429·시간 초과는 ERROR_COPY 원인으로', async () => {
    const { pending } = renderScreen([fail('5de7aaaa')]);
    const button = dismissOf('fail:5de7aaaa')!;
    const note = () => row('fail:5de7aaaa').querySelector('.status-row-note')!.textContent;
    const cases: [ActionResult<null>, string][] = [
      [{ ok: false, status: 503 }, ERROR_COPY.server],
      [{ ok: false, status: 429 }, ERROR_COPY.rateLimited],
      [{ ok: false, status: 'network', timedOut: true }, ERROR_COPY.timeout],
    ];
    for (const [i, [result, cause]] of cases.entries()) {
      fireEvent.click(button);
      await act(async () => pending[i]!.resolve(result));
      expect(note()).toBe(STATUS_BOARD_COPY.dismissFailed(cause));
    }
  });

  it('SBD-AC-07g 404 → 「이미 정리된 항목입니다」 + 버튼 숨김 + refresh 1회, 포커스는 같은 항목 링크로(body 아님)', async () => {
    const { pending, refresh } = renderScreen([fail('5de7aaaa', linked)]);
    const button = dismissOf('fail:5de7aaaa')!;
    button.focus();
    fireEvent.click(button);
    await act(async () => pending[0]!.resolve({ ok: false, status: 404 }));
    const note = row('fail:5de7aaaa').querySelector<HTMLElement>('.status-row-note')!;
    expect(note.textContent).toBe(STATUS_BOARD_COPY.dismissGone);
    expect(note.getAttribute('role')).toBe('status');
    expect(note.classList.contains('is-error')).toBe(false);
    expect(dismissOf('fail:5de7aaaa')).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(row('fail:5de7aaaa').querySelector('.status-row-link'));
  });

  it('SBD-AC-07g 404 · 링크 없는 행 → 포커스는 같은 항목 번호 칩', async () => {
    const { pending } = renderScreen([fail('5de7aaaa')]);
    const button = dismissOf('fail:5de7aaaa')!;
    button.focus();
    fireEvent.click(button);
    await act(async () => pending[0]!.resolve({ ok: false, status: 404 }));
    expect(document.activeElement).toBe(row('fail:5de7aaaa').querySelector('.status-row-copy'));
  });
});

describe('SBD-AC-07i 키보드·접근 이름', () => {
  it('SBD-AC-07i 탭 순서 = 행 링크 → 번호 칩 → 확인, 접근 이름 「{label} 확인」 = title, 실패 「{label} 확인 다시 시도」', async () => {
    const { pending } = renderScreen([fail('5de7aaaa', linked)]);
    const r = row('fail:5de7aaaa');
    const order = [...r.querySelectorAll<HTMLElement>('a[href], button')].map((el) => el.className.split(' ')[0]);
    expect(order).toEqual(['status-row-link', 'status-row-copy', 'status-row-dismiss']);
    const button = dismissOf('fail:5de7aaaa')!;
    expect(button.getAttribute('aria-label')).toBe(STATUS_BOARD_COPY.dismissLabel('실패 5de7'));
    expect(button.getAttribute('aria-label')).toBe('실패 5de7 확인');
    expect(button.getAttribute('title')).toBe(button.getAttribute('aria-label'));
    fireEvent.click(button);
    await act(async () => pending[0]!.resolve({ ok: false, status: 500 }));
    expect(button.getAttribute('aria-label')).toBe('실패 5de7 확인 다시 시도');
    expect(button.getAttribute('aria-label')).toBe(STATUS_BOARD_COPY.dismissRetryLabel('실패 5de7'));
  });
});

describe('SBD-AC-07f stbd-fix2 교차 리뷰 반영', () => {
  /** link·copy 없는 dismiss 전용 행(계약 §2 — 상태 제한 없음). */
  const bare = (id: string): StatusBoardItem => ({ id, state: 'failed', group: '실패 · 미확인', label: `단독 ${id}`, dismiss: true });

  it('SBD-AC-07f link·copy 없는 dismiss 행 204 → 다음 행 링크(상태판 h2로 건너뛰지 않음)', async () => {
    const items = [bare('solo'), fail('8f3abbbb', linked)];
    const { pending, rerender } = renderScreen(items);
    const button = dismissOf('solo')!;
    button.focus();
    fireEvent.click(button);
    await act(async () => pending[0]!.resolve({ ok: true, value: null }));
    rerender({ view: viewOf(items.slice(1)) });
    await flushAsync();
    expect(document.activeElement).toBe(row('fail:8f3abbbb').querySelector('.status-row-link'));
  });

  it('SBD-AC-07f link·copy 없는 마지막 dismiss 행 204 → 이전 행 번호 칩', async () => {
    const items = [fail('5de7aaaa'), bare('solo')];
    const { pending, rerender } = renderScreen(items);
    const button = dismissOf('solo')!;
    button.focus();
    fireEvent.click(button);
    await act(async () => pending[0]!.resolve({ ok: true, value: null }));
    rerender({ view: viewOf(items.slice(0, 1)) });
    await flushAsync();
    expect(document.activeElement).toBe(row('fail:5de7aaaa').querySelector('.status-row-copy'));
  });

  it('SBD-AC-07g onDismiss reject → 「다시 시도」로 복귀(대기 잠금 해제), 다시 누르면 재요청', async () => {
    const onDismiss = vi.fn<DismissFn>(() => Promise.reject(new Error('boom')));
    renderScreen([fail('5de7aaaa')], { onDismiss });
    const button = dismissOf('fail:5de7aaaa')!;
    fireEvent.click(button);
    await flushAsync();
    expect(activeFace(button)).toBe(RETRY_LABEL);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(row('fail:5de7aaaa').querySelector('.status-row-note')!.textContent).toBe(STATUS_BOARD_COPY.dismissFailed(ERROR_COPY.network));
    fireEvent.click(button);
    await flushAsync();
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it('SBD-AC-07g onDismiss 동기 throw도 「다시 시도」로 수렴', async () => {
    const onDismiss = vi.fn<DismissFn>(() => {
      throw new Error('sync boom');
    });
    renderScreen([fail('5de7aaaa')], { onDismiss });
    const button = dismissOf('fail:5de7aaaa')!;
    fireEvent.click(button);
    await flushAsync();
    expect(activeFace(button)).toBe(RETRY_LABEL);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
  });

  it('SBD-AC-07g 대기 중 dismiss 꺼짐 → 요청 중단(늦은 404 무시·재조회 0), 다시 켜지면 「확인」 버튼', async () => {
    const items = [fail('5de7aaaa')];
    const { pending, rerender, refresh } = renderScreen(items);
    fireEvent.click(dismissOf('fail:5de7aaaa')!);
    rerender({ view: viewOf([fail('5de7aaaa', { dismiss: undefined })]) });
    expect(dismissOf('fail:5de7aaaa')).toBeNull();
    await act(async () => pending[0]!.resolve({ ok: false, status: 404 }));
    expect(refresh).not.toHaveBeenCalled();
    rerender({ view: viewOf(items) });
    await flushAsync();
    const button = dismissOf('fail:5de7aaaa')!;
    expect(button).not.toBeNull();
    expect(activeFace(button)).toBe(STATUS_BOARD_COPY.dismiss);
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(row('fail:5de7aaaa').querySelector('.status-row-note')!.textContent).toBe('');
  });

  it('SBD-AC-07g 404(정리됨) 뒤 dismiss 꺼졌다 다시 켜지면 「이미 정리된」이 남지 않고 버튼이 다시 보임', async () => {
    const items = [fail('5de7aaaa')];
    const { pending, rerender } = renderScreen(items);
    fireEvent.click(dismissOf('fail:5de7aaaa')!);
    await act(async () => pending[0]!.resolve({ ok: false, status: 404 }));
    expect(dismissOf('fail:5de7aaaa')).toBeNull();
    rerender({ view: viewOf([fail('5de7aaaa', { dismiss: undefined })]) });
    rerender({ view: viewOf(items) });
    const button = dismissOf('fail:5de7aaaa');
    expect(button).not.toBeNull();
    expect(activeFace(button!)).toBe(STATUS_BOARD_COPY.dismiss);
    expect(row('fail:5de7aaaa').querySelector('.status-row-note')!.textContent).toBe('');
  });
});
