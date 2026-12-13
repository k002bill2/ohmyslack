/** CMP-45 진행 현황 단일 낭독기(UI_STATES §2-24-7, STBOARD-AC-15·28). 참고 출처: 일반 관념(플로팅 진행 표시). */
import { renderHook } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STATUS_BOARD_ANNOUNCE_MIN_MS, useStatusBoardAnnouncer } from '../../src/features/status-board/index.js';
import { STATUS_BOARD_COPY } from '../../src/ui/copy.js';

const SRC = import.meta.glob('../../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function hook(open: number, active = true) {
  const announce = vi.fn();
  const view = renderHook(({ open: n, alert, on }: { open: number; alert: number; on: boolean }) => useStatusBoardAnnouncer({ open: n, alert }, announce, on), {
    initialProps: { open, alert: 0, on: active },
  });
  return { announce, set: (n: number, on = active, alert = 0) => view.rerender({ open: n, alert, on }) };
}
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('STBOARD-AC-15 낭독', () => {
  it('STBOARD-AC-15 미완료 3 → 4 → 5가 15초 안에 → 「미완료 작업 5개」 1회', () => {
    const { announce, set } = hook(3);
    set(4);
    wait(5_000);
    set(5);
    wait(STATUS_BOARD_ANNOUNCE_MIN_MS);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(STATUS_BOARD_COPY.announce(5));
  });

  it('STBOARD-AC-15 수가 같은 교체 → 0, 되돌아와 같은 값이면 0', () => {
    const { announce, set } = hook(3);
    set(3);
    wait(STATUS_BOARD_ANNOUNCE_MIN_MS);
    set(4);
    set(3);
    wait(STATUS_BOARD_ANNOUNCE_MIN_MS);
    expect(announce).toHaveBeenCalledTimes(0);
  });
});

describe('STBOARD-AC-28 단일 낭독기', () => {
  it('STBOARD-AC-28 꺼진 동안(접힘·다른 화면) 수 변화 → 0, 켜지는 순간 값도 0, 켠 뒤 변화만 1회', () => {
    const { announce, set } = hook(3, false);
    set(4, false);
    wait(STATUS_BOARD_ANNOUNCE_MIN_MS);
    expect(announce).toHaveBeenCalledTimes(0);
    set(4, true);
    wait(STATUS_BOARD_ANNOUNCE_MIN_MS);
    expect(announce).toHaveBeenCalledTimes(0);
    set(2, true, 1);
    wait(STATUS_BOARD_ANNOUNCE_MIN_MS);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(STATUS_BOARD_COPY.announceAlert(2, 1));
  });

  it('STBOARD-AC-28 켠 상태에서 묶는 중 꺼지면 예약 낭독 취소', () => {
    const { announce, set } = hook(3);
    set(5);
    set(5, false);
    wait(STATUS_BOARD_ANNOUNCE_MIN_MS);
    expect(announce).toHaveBeenCalledTimes(0);
  });

  it('STBOARD-AC-28 낭독기 호출은 AppShell 한 곳뿐(/status·레이어·사이드바 배지가 각자 낭독 0)', () => {
    const callers = Object.entries(SRC)
      .filter(([path, text]) => !path.endsWith('/announcer.ts') && /useStatusBoardAnnouncer\(/.test(text))
      .map(([path, text]) => [path.replace(/^.*\/src\//, 'src/'), (text.match(/useStatusBoardAnnouncer\(/g) ?? []).length] as const);
    expect(callers).toEqual([['src/features/layout/AppShell.tsx', 1]]);
  });
});
