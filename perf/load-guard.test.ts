import { describe, expect, it } from 'vitest';
import { abortMessage, awaitQuietHost, judge, loadGuardConfig, roundLoad, type GuardDeps, type LoadGuardConfig } from './load-guard.ts';

const base: LoadGuardConfig = { maxLoad: 8, waitS: 600, intervalS: 15, quietSamples: 3, disabled: false };

/** 가짜 시계: sleep이 시계만 앞당긴다(실제 대기 없음). loads를 차례로 돌려주고 끝나면 마지막 값을 반복한다. */
function fakeDeps(loads: readonly number[], lateMs = 0): GuardDeps & { sleeps: number[]; sampleTimesS: number[]; samples: () => number } {
  let t = 0;
  let i = 0;
  const sleeps: number[] = [];
  const sampleTimesS: number[] = [];
  return {
    sleeps,
    sampleTimesS,
    samples: () => i,
    loadavg: () => {
      const v = loads[Math.min(i, loads.length - 1)] ?? 0;
      i += 1;
      sampleTimesS.push(t / 1000);
      return [v, v, v];
    },
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms + lateMs; // lateMs: sleep이 요청보다 늦게 끝나는 지연
    },
  };
}

describe('perf load guard', () => {
  it('기본 임계값은 floor(코어 × 0.8), 대기 600초, env로 바꾸고 0이면 끈다', () => {
    expect(loadGuardConfig({}, 10)).toMatchObject({ maxLoad: 8, waitS: 600, intervalS: 15, quietSamples: 3, disabled: false });
    expect(loadGuardConfig({}, 1).maxLoad).toBe(1);
    expect(loadGuardConfig({ PERF_MAX_LOAD: '4.5', PERF_LOAD_WAIT_S: '60', PERF_LOAD_GUARD: '0' }, 10)).toMatchObject({ maxLoad: 4.5, waitS: 60, disabled: true });
    expect(() => loadGuardConfig({ PERF_MAX_LOAD: 'abc' }, 10)).toThrow('PERF_MAX_LOAD');
  });

  it('judge: 연속 3회 조용하면 진행, 대기 시간을 넘기면 중단, 그 외 대기', () => {
    expect(judge({ quietStreak: 3, elapsedS: 30 }, base)).toBe('proceed');
    expect(judge({ quietStreak: 2, elapsedS: 30 }, base)).toBe('wait');
    expect(judge({ quietStreak: 0, elapsedS: 600 }, base)).toBe('abort');
    expect(judge({ quietStreak: 0, elapsedS: 9999 }, { ...base, disabled: true })).toBe('proceed');
    // 상한 안의 표본만 근거: 상한 이후 표본은 조용해도 abort
    expect(judge({ quietStreak: 3, elapsedS: 600 }, base)).toBe('proceed');
    expect(judge({ quietStreak: 3, elapsedS: 601 }, base)).toBe('abort');
  });

  it('조용한 호스트는 15초 간격 3회 확인 후 진행한다', async () => {
    const deps = fakeDeps([2, 2, 2]);
    await expect(awaitQuietHost(base, deps)).resolves.toEqual({ kind: 'proceed', waitedS: 30 });
    expect(deps.sleeps).toEqual([15_000, 15_000]);
  });

  it('바쁘다가 조용해지면 연속 3회를 다시 세고 진행한다(중간 반등은 초기화)', async () => {
    const deps = fakeDeps([20, 5, 5, 12, 5, 5, 5]);
    await expect(awaitQuietHost(base, deps)).resolves.toEqual({ kind: 'proceed', waitedS: 90 });
    expect(deps.samples()).toBe(7);
  });

  it('대기 시간 안에 조용해지지 않으면 측정하지 않고 한국어 메시지로 중단한다', async () => {
    const deps = fakeDeps([13.456]);
    const out = await awaitQuietHost({ ...base, waitS: 60 }, deps);
    expect(out).toMatchObject({ kind: 'abort', load1: 13.456, waitedS: 60 });
    expect(out.kind === 'abort' ? out.message : '').toContain('호스트 부하 13.46가 임계값 8를 60초 동안 넘어 측정하지 않았습니다');
    expect(deps.sleeps).toHaveLength(4);
  });

  it('Codex 예시: waitS=20, 부하 계속 조용 → 마지막 표본이 상한(20초) 시점, sleep 합 ≤ 20', async () => {
    const deps = fakeDeps([2]);
    const out = await awaitQuietHost({ ...base, waitS: 20 }, deps);
    expect(out).toEqual({ kind: 'proceed', waitedS: 20 });
    expect(deps.sleeps).toEqual([15_000, 5_000]);
    expect(deps.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(20_000);
  });

  it('상한 도달 시 조용 표본이 부족하면 abort, waitedS == waitS', async () => {
    const deps = fakeDeps([2, 20]);
    const out = await awaitQuietHost({ ...base, waitS: 20 }, deps);
    expect(out).toMatchObject({ kind: 'abort', waitedS: 20 });
    expect(deps.sleeps).toEqual([15_000, 5_000]);
  });

  it('Codex 지연 예시: waitS=20, sleep이 3초 늦음, 계속 조용 → 표본 [0,18,23], 상한 밖 표본은 근거 아님 → abort(실측 waitedS)', async () => {
    const deps = fakeDeps([2], 3_000);
    const out = await awaitQuietHost({ ...base, waitS: 20 }, deps);
    expect(deps.sampleTimesS).toEqual([0, 18, 23]);
    expect(out.kind).toBe('abort');
    expect(out.waitedS).toBe(23);
  });

  it('지연 0·계속 조용 → 상한 전에 proceed, 상한 안에서 마지막 표본이 정확히 waitS면 proceed(waitedS == waitS)', async () => {
    const early = fakeDeps([2]);
    await expect(awaitQuietHost(base, early)).resolves.toEqual({ kind: 'proceed', waitedS: 30 });
    const exact = fakeDeps([20, 20, 2, 2, 2]);
    const out = await awaitQuietHost({ ...base, waitS: 60, intervalS: 15 }, exact);
    expect(exact.sampleTimesS).toEqual([0, 15, 30, 45, 60]);
    expect(out).toEqual({ kind: 'proceed', waitedS: 60 });
  });

  it('지연이 커도 0ms sleep으로 반복하지 않고 표본 수가 유한하다', async () => {
    const deps = fakeDeps([20], 40_000);
    const out = await awaitQuietHost({ ...base, waitS: 20 }, deps);
    expect(out.kind).toBe('abort');
    expect(deps.samples()).toBeLessThanOrEqual(3);
    expect(deps.sleeps.every((ms) => ms > 0)).toBe(true);
  });

  it('waitS=0이면 표본 1회로 판정한다', async () => {
    const quiet = fakeDeps([2]);
    expect((await awaitQuietHost({ ...base, waitS: 0, quietSamples: 1 }, quiet)).kind).toBe('proceed');
    const busy = fakeDeps([20]);
    await expect(awaitQuietHost({ ...base, waitS: 0 }, busy)).resolves.toMatchObject({ kind: 'abort', waitedS: 0 });
    expect(busy.samples()).toBe(1);
    expect(busy.sleeps).toEqual([]);
  });

  it('PERF_LOAD_GUARD=0이면 loadavg를 보지 않고 즉시 진행한다', async () => {
    const deps = fakeDeps([99]);
    await expect(awaitQuietHost({ ...base, disabled: true }, deps)).resolves.toEqual({ kind: 'proceed', waitedS: 0 });
    expect(deps.samples()).toBe(0);
  });

  it('roundLoad·abortMessage 형식', () => {
    expect(roundLoad([1.23456, 2.005, 3.999, 7])).toEqual([1.23, 2.01, 4]);
    expect(abortMessage(9, 8, 600)).toMatch(/^호스트 부하 9.00가 임계값 8를 600초 동안 넘어 측정하지 않았습니다/);
  });
});
