import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPreviewGate, type JobOutcome, type PreviewJob } from '../../src/modules/attachments/preview-gate.js';
import {
  PREVIEW_DEADLINE_MS,
  PREVIEW_KILL_GRACE_MS,
  PREVIEW_QUEUE_MAX,
  PREVIEW_QUEUE_MAX_PER_USER,
  PREVIEW_QUEUE_WAIT_MAX_MS,
  PREVIEW_TIMEOUT_MEMO_MS,
  PREVIEW_UNAVAILABLE_MEMO_MS,
} from '../../src/shared.js';

/** T-09(가짜 시계): 대기 상한·실행 마감·2차 마감·기억·사용자당 상한·합류. 값은 shared 상수(정본 복제 금지). */
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** 직접 끝내는 작업: resolve()로 결과를 정한다. 마감 신호를 받으면 무시(docker kill 무응답 흉내)할 수 있다. */
function controlled(ignoreAbort = false): { job: PreviewJob; done: (o?: JobOutcome) => void; started: () => boolean; signal: () => AbortSignal | undefined } {
  let resolve: (o: JobOutcome) => void = () => undefined;
  let signal: AbortSignal | undefined;
  return {
    job: (s) => {
      signal = s;
      return new Promise((r) => {
        resolve = r;
        if (!ignoreAbort) s.addEventListener('abort', () => r('timeout'), { once: true });
      });
    },
    done: (o = 'done') => resolve(o),
    started: () => signal !== undefined,
    signal: () => signal,
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe('preview gate(T-09)', () => {
  it('상수: 대기 상한 = 대기열 × (실행 마감 + 2차 마감) = 275초', () => {
    expect(PREVIEW_QUEUE_WAIT_MAX_MS).toBe(PREVIEW_QUEUE_MAX * (PREVIEW_DEADLINE_MS + PREVIEW_KILL_GRACE_MS));
    expect(PREVIEW_QUEUE_WAIT_MAX_MS).toBe(275_000);
  });

  it('사용자당 상한 초과 busy(다른 사용자는 accepted), 같은 첨부는 joined이고 세지 않는다', () => {
    const gate = createPreviewGate();
    expect(gate.submit('k1', 'u1', controlled().job)).toBe('accepted');
    expect(gate.submit('k2', 'u1', controlled().job)).toBe('accepted');
    expect(gate.submit('k1', 'u1', controlled().job)).toBe('joined');
    expect(gate.submit('k1', 'u2', controlled().job)).toBe('joined');
    expect(gate.submit('k3', 'u1', controlled().job)).toBe('busy');
    expect(PREVIEW_QUEUE_MAX_PER_USER).toBe(2);
    expect(gate.submit('k3', 'u2', controlled().job)).toBe('accepted');
    expect(gate.state('k3')).toBe('pending');
  });

  it('실행 1 + 대기열 5가 차면 busy', () => {
    const gate = createPreviewGate();
    for (let i = 0; i < 1 + PREVIEW_QUEUE_MAX; i += 1) expect(gate.submit(`k${i}`, `u${i}`, controlled().job)).toBe('accepted');
    expect(gate.submit('kx', 'ux', controlled().job)).toBe('busy');
  });

  it('대기 상한 초과는 실행 없이 종료하고 기억하지 않는다(다음 요청은 새 작업), 경계(같은 시각)는 실행한다', async () => {
    // 실행 중 작업이 대기 상한보다 오래 슬롯을 쥐는 상황(실행 마감을 늘려 재현).
    const gate = createPreviewGate({ deadlineMs: 2 * PREVIEW_QUEUE_WAIT_MAX_MS });
    const first = controlled(true);
    gate.submit('run', 'u0', first.job);
    const late = controlled();
    gate.submit('late', 'u1', late.job);
    await vi.advanceTimersByTimeAsync(PREVIEW_QUEUE_WAIT_MAX_MS + 1);
    expect(late.started()).toBe(false);
    expect(gate.state('late')).toBeUndefined();
    expect(gate.submit('late', 'u1', controlled().job)).toBe('accepted');

    const g2 = createPreviewGate({ deadlineMs: 10 * PREVIEW_QUEUE_WAIT_MAX_MS, killGraceMs: 0 });
    const holder = controlled();
    g2.submit('h', 'u0', holder.job);
    const edge = controlled();
    g2.submit('e', 'u1', edge.job);
    await vi.advanceTimersByTimeAsync(PREVIEW_QUEUE_WAIT_MAX_MS);
    holder.done();
    await flush();
    expect(edge.started()).toBe(true);
  });

  it('실행 마감이면 신호를 보내고 timeout을 10분 기억(504) — 지나면 잊는다', async () => {
    const gate = createPreviewGate();
    const job = controlled();
    gate.submit('k', 'u', job.job);
    await vi.advanceTimersByTimeAsync(PREVIEW_DEADLINE_MS - 1);
    expect(job.signal()?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(job.signal()?.aborted).toBe(true);
    await flush();
    expect(gate.state('k')).toBe('timeout');
    await vi.advanceTimersByTimeAsync(PREVIEW_TIMEOUT_MEMO_MS - 1);
    expect(gate.state('k')).toBe('timeout');
    await vi.advanceTimersByTimeAsync(1);
    expect(gate.state('k')).toBeUndefined();
  });

  it('docker kill이 끝나지 않아도(마감 신호 무시) 실행 마감 + 2차 마감에 슬롯을 반환하고 다음 작업이 돈다', async () => {
    const gate = createPreviewGate();
    const hung = controlled(true);
    gate.submit('hung', 'u0', hung.job);
    const next = controlled();
    gate.submit('next', 'u1', next.job);
    await vi.advanceTimersByTimeAsync(PREVIEW_DEADLINE_MS + PREVIEW_KILL_GRACE_MS - 1);
    expect(next.started()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(next.started()).toBe(true);
    expect(gate.state('hung')).toBe('timeout');
    // 늦게 끝난 작업의 완료는 무시된다(슬롯 이중 반환 0).
    hung.done('done');
    await flush();
    expect(gate.submit('third', 'u2', controlled().job)).toBe('accepted');
    expect(gate.submit('fourth', 'u3', controlled().job)).toBe('accepted');
  });

  it('정상 종료는 기억 0, 작업 예외도 슬롯을 반환한다, close는 실행 중 작업에 신호를 보내고 기다린다', async () => {
    const gate = createPreviewGate();
    const ok = controlled();
    gate.submit('ok', 'u', ok.job);
    ok.done();
    await flush();
    expect(gate.state('ok')).toBeUndefined();
    gate.submit('boom', 'u', async () => {
      throw new Error('x');
    });
    await flush();
    expect(gate.state('boom')).toBeUndefined();
    const running = controlled();
    gate.submit('r', 'u', running.job);
    const waiting = controlled();
    gate.submit('w', 'u2', waiting.job);
    await gate.close();
    expect(running.signal()?.aborted).toBe(true);
    expect(waiting.started()).toBe(false);
    expect(gate.submit('after', 'u3', controlled().job)).toBe('busy');
  });

  it('docker 불가(unavailable) 결과는 게이트 전체를 짧게 기억한다: 그동안 모든 첨부 state=unavailable·대기 작업은 실행 없이 버린다(review P3-2)', async () => {
    const gate = createPreviewGate();
    const first = controlled();
    const queued = controlled();
    expect(PREVIEW_UNAVAILABLE_MEMO_MS).toBe(30_000);
    expect(gate.submit('k1', 'u1', first.job)).toBe('accepted');
    expect(gate.submit('k2', 'u2', queued.job)).toBe('accepted');
    first.done('unavailable');
    await flush();
    expect(queued.started()).toBe(false);
    expect(gate.state('k1')).toBe('unavailable');
    expect(gate.state('k2')).toBe('unavailable');
    expect(gate.state('other')).toBe('unavailable');
    vi.advanceTimersByTime(PREVIEW_UNAVAILABLE_MEMO_MS - 1);
    expect(gate.state('other')).toBe('unavailable');
    vi.advanceTimersByTime(1);
    expect(gate.state('other')).toBeUndefined();
    expect(gate.state('k2')).toBeUndefined();
    const next = controlled();
    expect(gate.submit('k2', 'u2', next.job)).toBe('accepted');
    expect(next.started()).toBe(true);
  });
});
