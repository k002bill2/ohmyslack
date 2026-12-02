import { STT_CONCURRENCY, STT_QUEUE_MAX } from './config.js';

/** 전역 실행 게이트: 동시 실행 concurrency, 대기열 queueMax. 가득이면 run이 undefined(호출자가 503 `stt_busy`). 메모리 상태(단일 프로세스). */
export interface SttGate {
  run<T>(job: () => Promise<T>): Promise<T> | undefined;
}

export function createSttGate(concurrency: number = STT_CONCURRENCY, queueMax: number = STT_QUEUE_MAX): SttGate {
  let running = 0;
  const waiting: (() => void)[] = [];
  const release = (): void => {
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next();
  };
  return {
    run(job) {
      if (running < concurrency) {
        running += 1;
        return job().finally(release);
      }
      if (waiting.length >= queueMax) return undefined;
      return new Promise<void>((resolve) => waiting.push(resolve)).then(job).finally(release);
    },
  };
}
