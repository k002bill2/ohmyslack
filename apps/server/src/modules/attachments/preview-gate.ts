import {
  PREVIEW_CONCURRENCY,
  PREVIEW_DEADLINE_MS,
  PREVIEW_KILL_GRACE_MS,
  PREVIEW_QUEUE_MAX,
  PREVIEW_QUEUE_MAX_PER_USER,
  PREVIEW_QUEUE_WAIT_MAX_MS,
  PREVIEW_TIMEOUT_MEMO_MS,
  PREVIEW_UNAVAILABLE_MEMO_MS,
} from '../../shared.js';

/**
 * 미리보기 변환 게이트(정본: TRD §6-1-2 (3) 동시성·마감·기억 규칙 R3.20, SEC F-03·D-01). 메모리 상태(단일 프로세스).
 * 작업은 요청과 독립이고 첨부 ID(key)로 하나만 존재한다 — 같은 첨부 요청은 기존 작업에 합류한다(사용자당 상한에 세지 않음).
 * STT `createSttGate`는 대기 상한·합류·사용자당 상한·기억이 없어 추출하지 않고 따로 둔다(STT 회귀 0).
 */
/** 'unavailable' = docker를 띄우지 못함 — 게이트 전체를 PREVIEW_UNAVAILABLE_MEMO_MS 동안 기억한다(첨부별이 아님: docker 불가는 전역 상태). */
export type JobOutcome = 'done' | 'timeout' | 'unavailable';
/** signal = 실행 마감(슬롯 획득부터 deadlineMs). 작업은 결과 저장까지 마친 뒤 resolve한다(그 전까지 key는 pending). */
export type PreviewJob = (signal: AbortSignal) => Promise<JobOutcome>;
export type SubmitResult = 'accepted' | 'joined' | 'busy';

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface PreviewGateOptions {
  readonly concurrency?: number;
  readonly queueMax?: number;
  readonly perUserMax?: number;
  readonly queueWaitMaxMs?: number;
  readonly deadlineMs?: number;
  readonly killGraceMs?: number;
  readonly timeoutMemoMs?: number;
  readonly unavailableMemoMs?: number;
  readonly now?: () => number;
  readonly timers?: Timers;
}

export interface PreviewGate {
  /** 'pending' = 대기·실행 중 작업 있음, 'timeout' = 실행 마감 기억 중(504), 'unavailable' = docker 불가 기억 중(503), undefined = 없음. */
  state(key: string): 'pending' | 'timeout' | 'unavailable' | undefined;
  submit(key: string, userId: string, job: PreviewJob): SubmitResult;
  /**
   * 지금까지 끝난(실행 후 결과 저장까지 마친) 작업 수 — 단조 증가. 호출자가 비동기 캐시 읽기 전후로 비교해, 그 사이 작업이 끝났으면
   * 읽은 「캐시 없음」이 낡았을 수 있음을 안다(같은 첨부 두 번 변환 방지, FR-OPS-10).
   */
  settledCount(): number;
  /** 실행 중 작업에 마감 신호를 보내고 대기 작업을 버린 뒤, 실행 중 작업이 끝날 때까지(2차 마감 상한) 기다린다(서버 종료). */
  close(): Promise<void>;
}

interface Entry {
  readonly key: string;
  readonly owner: string;
  readonly createdAt: number;
  readonly job: PreviewJob;
  waitTimer?: unknown;
  finished?: Promise<void>;
  abort?: AbortController;
}

const realTimers: Timers = {
  set: (fn, ms) => {
    const handle = setTimeout(fn, ms);
    handle.unref();
    return handle;
  },
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

export function createPreviewGate(options: PreviewGateOptions = {}): PreviewGate {
  const concurrency = options.concurrency ?? PREVIEW_CONCURRENCY;
  const queueMax = options.queueMax ?? PREVIEW_QUEUE_MAX;
  const perUserMax = options.perUserMax ?? PREVIEW_QUEUE_MAX_PER_USER;
  const waitMax = options.queueWaitMaxMs ?? PREVIEW_QUEUE_WAIT_MAX_MS;
  const deadlineMs = options.deadlineMs ?? PREVIEW_DEADLINE_MS;
  const graceMs = options.killGraceMs ?? PREVIEW_KILL_GRACE_MS;
  const memoMs = options.timeoutMemoMs ?? PREVIEW_TIMEOUT_MEMO_MS;
  const unavailableMemoMs = options.unavailableMemoMs ?? PREVIEW_UNAVAILABLE_MEMO_MS;
  const now = options.now ?? Date.now;
  const timers = options.timers ?? realTimers;

  const jobs = new Map<string, Entry>();
  const waiting: Entry[] = [];
  const memo = new Map<string, number>();
  let running = 0;
  let settledJobs = 0;
  let closed = false;
  let unavailableUntil = Number.NEGATIVE_INFINITY;
  const dockerDown = (): boolean => now() < unavailableUntil;

  const ownedBy = (userId: string): number => [...jobs.values()].filter((e) => e.owner === userId).length;

  const pump = (): void => {
    while (!closed && running < concurrency && waiting.length > 0) {
      const next = waiting.shift();
      if (next !== undefined) start(next);
    }
  };

  const drop = (entry: Entry): void => {
    const index = waiting.indexOf(entry);
    if (index !== -1) waiting.splice(index, 1);
    if (jobs.get(entry.key) === entry) jobs.delete(entry.key);
  };

  function start(entry: Entry): void {
    if (entry.waitTimer !== undefined) timers.clear(entry.waitTimer);
    // 판정 = 「슬롯 획득 시각 ≤ 생성 + 대기 상한」(같으면 실행). 넘었으면 실행 없이 종료, 기억 0. docker 불가 기억 중이면 실행 없이 버린다.
    if (now() > entry.createdAt + waitMax || dockerDown()) {
      drop(entry);
      return;
    }
    running += 1;
    const abort = new AbortController();
    entry.abort = abort;
    let settled = false;
    let resolveFinished: () => void = () => undefined;
    entry.finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    const finish = (outcome: JobOutcome): void => {
      if (settled) return;
      settled = true;
      timers.clear(deadline);
      timers.clear(backstop);
      // 실행 마감으로 끝난 작업만 기억한다(대기 상한 초과·일반 실패는 기억 0).
      if (outcome === 'timeout') memo.set(entry.key, now() + memoMs);
      if (outcome === 'unavailable') unavailableUntil = now() + unavailableMemoMs;
      settledJobs += 1;
      if (jobs.get(entry.key) === entry) jobs.delete(entry.key);
      running -= 1;
      resolveFinished();
      pump();
    };
    const deadline = timers.set(() => abort.abort(), deadlineMs);
    // 2차 마감: `docker kill`이 끝나지 않아도 실행 마감 + grace에 슬롯을 반환한다.
    const backstop = timers.set(() => finish('timeout'), deadlineMs + graceMs);
    entry
      .job(abort.signal)
      .then((outcome) => finish(abort.signal.aborted ? 'timeout' : outcome))
      .catch(() => finish(abort.signal.aborted ? 'timeout' : 'done'));
  }

  return {
    state(key) {
      if (jobs.has(key)) return 'pending';
      const until = memo.get(key);
      if (until !== undefined && now() < until) return 'timeout';
      if (until !== undefined) memo.delete(key);
      return dockerDown() ? 'unavailable' : undefined;
    },
    submit(key, userId, job) {
      if (closed) return 'busy';
      if (jobs.has(key)) return 'joined';
      if (ownedBy(userId) >= perUserMax) return 'busy';
      const entry: Entry = { key, owner: userId, createdAt: now(), job };
      if (running < concurrency) {
        jobs.set(key, entry);
        start(entry);
        return 'accepted';
      }
      if (waiting.length >= queueMax) return 'busy';
      jobs.set(key, entry);
      waiting.push(entry);
      entry.waitTimer = timers.set(() => drop(entry), waitMax + 1);
      return 'accepted';
    },
    settledCount: () => settledJobs,
    async close() {
      closed = true;
      for (const entry of waiting.splice(0)) {
        if (entry.waitTimer !== undefined) timers.clear(entry.waitTimer);
        if (jobs.get(entry.key) === entry) jobs.delete(entry.key);
      }
      const active = [...jobs.values()];
      for (const entry of active) entry.abort?.abort();
      await Promise.all(active.map((entry) => entry.finished));
    },
  };
}
