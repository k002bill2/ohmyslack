/** 이전 페이지 자동 이어 받기 간격(LOAD_OLDER_AUTO_GAP_MS, setTimeout·Date.now)을 가짜 시계로 결정적으로 진행한다 — 실시간·CPU 경합에 의존하지 않는다. */
import { act } from '@testing-library/react';
import { vi } from 'vitest';

export const useGapClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

const GAP_STEP_MS = 100;
const MAX_STEPS = 200;

/** done()이 참이 될 때까지 가짜 시계를 GAP_STEP_MS씩 진행(act 안). 상한을 넘으면 멈춰 호출부 단언이 실패를 드러낸다. */
export async function advanceUntil(done: () => boolean) {
  for (let i = 0; i < MAX_STEPS && !done(); i += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GAP_STEP_MS);
    });
  }
}

/** DOM이 없는 데이터 계약 테스트용(act 없음). */
export async function advanceDataUntil(done: () => boolean) {
  for (let i = 0; i < MAX_STEPS && !done(); i += 1) await vi.advanceTimersByTimeAsync(GAP_STEP_MS);
}

/** 가짜 시계에서 promise가 끝날 때까지 진행하고 그 결과를 돌려준다. */
export async function finish<T>(p: Promise<T> | undefined): Promise<T | undefined> {
  let done = false;
  void p?.then(
    () => (done = true),
    () => (done = true),
  );
  await advanceDataUntil(() => done);
  return p;
}
