/**
 * perf:latency 호스트 부하 가드. 1분 load avg가 임계값 아래로 연속 확인될 때만 측정을 시작한다.
 * 다른 세션의 테스트가 돌 때(load 13–32) p95가 수천 ms로 튀어 10분을 버리고서야 실패를 아는 일을 막는다.
 * 판정(judge)은 순수 함수이고, 대기 루프(awaitQuietHost)는 시계·loadavg·sleep을 주입받는다.
 */

export interface LoadGuardConfig {
  /** 1분 load avg 임계값(이 값 미만이어야 조용한 것으로 본다). */
  readonly maxLoad: number;
  /** 조용해지기를 기다리는 최대 시간(초). */
  readonly waitS: number;
  /** 다시 확인하는 간격(초). */
  readonly intervalS: number;
  /** 진행에 필요한 연속 조용 표본 수. */
  readonly quietSamples: number;
  readonly disabled: boolean;
}

export type Verdict = 'proceed' | 'wait' | 'abort';

export interface GuardState {
  readonly quietStreak: number;
  readonly elapsedS: number;
}

const DEFAULT_WAIT_S = 600;
const INTERVAL_S = 15;
const QUIET_SAMPLES = 3;

function positive(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name}는 0 이상의 숫자여야 합니다(받은 값: ${raw})`);
  return n;
}

/** env: PERF_MAX_LOAD(기본 floor(코어 수 × 0.8), 최소 1) · PERF_LOAD_WAIT_S(기본 600) · PERF_LOAD_GUARD=0이면 끔. */
export function loadGuardConfig(env: Readonly<Record<string, string | undefined>>, cpuCount: number): LoadGuardConfig {
  return {
    maxLoad: positive(env['PERF_MAX_LOAD'], Math.max(1, Math.floor(cpuCount * 0.8)), 'PERF_MAX_LOAD'),
    waitS: positive(env['PERF_LOAD_WAIT_S'], DEFAULT_WAIT_S, 'PERF_LOAD_WAIT_S'),
    intervalS: INTERVAL_S,
    quietSamples: QUIET_SAMPLES,
    disabled: env['PERF_LOAD_GUARD'] === '0',
  };
}

/** 표본 하나를 반영한 다음 상태. */
export function nextState(state: GuardState, load1: number, config: LoadGuardConfig, elapsedS: number): GuardState {
  return { quietStreak: load1 < config.maxLoad ? state.quietStreak + 1 : 0, elapsedS };
}

/** 진행: 연속 조용 표본이 충분 · 중단: 대기 시간을 다 씀 · 그 외 대기. 끄면 항상 진행. */
export function judge(state: GuardState, config: LoadGuardConfig): Verdict {
  if (config.disabled || state.quietStreak >= config.quietSamples) return 'proceed';
  if (state.elapsedS >= config.waitS) return 'abort';
  return 'wait';
}

export interface GuardDeps {
  /** os.loadavg() 형태 [1, 5, 15]분. */
  readonly loadavg: () => readonly number[];
  /** 밀리초 단조 시계. */
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly log?: (line: string) => void;
}

export type GuardOutcome =
  | { readonly kind: 'proceed'; readonly waitedS: number }
  | { readonly kind: 'abort'; readonly load1: number; readonly waitedS: number; readonly message: string };

export function abortMessage(load1: number, maxLoad: number, waitS: number): string {
  return `호스트 부하 ${load1.toFixed(2)}가 임계값 ${maxLoad}를 ${waitS}초 동안 넘어 측정하지 않았습니다. 다른 무거운 작업이 끝난 뒤 다시 실행하세요(PERF_MAX_LOAD·PERF_LOAD_WAIT_S로 조정, PERF_LOAD_GUARD=0이면 가드 끔).`;
}

/** 조용해질 때까지 intervalS 간격으로 확인한다(마지막 표본은 상한 waitS 시점). 대기 시간 안에 조용해지지 않으면 abort를 돌려준다(throw하지 않음). */
export async function awaitQuietHost(config: LoadGuardConfig, deps: GuardDeps): Promise<GuardOutcome> {
  if (config.disabled) return { kind: 'proceed', waitedS: 0 };
  const start = deps.now();
  let state: GuardState = { quietStreak: 0, elapsedS: 0 };
  for (;;) {
    const load1 = deps.loadavg()[0] ?? 0;
    // 시계 오차로 상한을 넘겨도 상한 시점의 마지막 표본으로 본다(상한 초과 상태에서 판정하지 않음).
    const elapsedS = Math.min((deps.now() - start) / 1000, config.waitS);
    state = nextState(state, load1, config, elapsedS);
    const verdict = judge(state, config);
    deps.log?.(`부하 가드: load1=${load1.toFixed(2)} 임계값=${config.maxLoad} 연속 조용=${state.quietStreak}/${config.quietSamples} 경과=${Math.round(elapsedS)}s → ${verdict}`);
    if (verdict === 'proceed') return { kind: 'proceed', waitedS: Math.round(elapsedS) };
    if (verdict === 'abort') return { kind: 'abort', load1, waitedS: Math.round(elapsedS), message: abortMessage(load1, config.maxLoad, config.waitS) };
    // 마지막 표본이 정확히 상한(waitS)에 오도록 남은 시간으로 sleep을 제한한다.
    await deps.sleep(Math.min(config.intervalS, config.waitS - elapsedS) * 1000);
  }
}

/** 결과 JSON용 [1,5,15]분 load avg(소수 2자리). */
export function roundLoad(load: readonly number[]): number[] {
  return load.slice(0, 3).map((v) => Math.round(v * 100) / 100);
}
