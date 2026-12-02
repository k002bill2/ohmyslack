import { STT_CONCURRENCY, STT_QUEUE_MAX } from './config.js';

/**
 * 전역 실행 게이트: 동시 실행 concurrency, 대기열 queueMax. 가득이면 run이 undefined(호출자가 503 `stt_busy`). 메모리 상태(단일 프로세스).
 * signal이 대기 중에 중단되면(요청 전체 기한 경과) job을 실행하지 않고 대기열에서 빼며 signal.reason으로 거부한다.
 * 이미 중단된 signal은 실행·대기 어느 경로든 슬롯·대기열 자리를 쓰지 않고 즉시 거부한다(지난 abort 이벤트는 다시 오지 않는다).
 */
export interface SttGate {
  run<T>(job: () => Promise<T>, signal?: AbortSignal): Promise<T> | undefined;
}

export function createSttGate(concurrency: number = STT_CONCURRENCY, queueMax: number = STT_QUEUE_MAX): SttGate {
  let running = 0;
  const waiting: (() => void)[] = [];
  const release = (): void => {
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next();
  };
  const wait = (signal: AbortSignal | undefined): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const onAbort = (): void => {
        const index = waiting.indexOf(start);
        if (index !== -1) waiting.splice(index, 1);
        reject(signal?.reason);
      };
      const start = (): void => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      waiting.push(start);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  return {
    run(job, signal) {
      if (signal?.aborted === true) return Promise.reject(signal.reason);
      if (running < concurrency) {
        running += 1;
        return job().finally(release);
      }
      if (waiting.length >= queueMax) return undefined;
      // 대기 중 중단이면 슬롯을 받은 적이 없으므로 release하지 않는다.
      return wait(signal).then(() => job().finally(release));
    },
  };
}
