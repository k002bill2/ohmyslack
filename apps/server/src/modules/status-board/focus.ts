import { randomUUID } from 'node:crypto';
import { STATUS_BOARD_FOCUS_PENDING_MAX, STATUS_BOARD_FOCUS_WAIT_MS, STATUS_BOARD_FOCUS_WAITERS_MAX, type StatusBoardFocusOutcome, type StatusBoardFocusResultRequest } from '../../shared.js';

/**
 * 「Orca에서 보기」(focus) 대기 요청(정본: ADR-008 §8, TRD §3 focus 라우트·§5 상한). 수명 12초짜리 일회성 신호라 DB가 아니라 이 메모리 객체에만 둔다
 * (단일 프로세스 — 재시작하면 사라지고 사람이 다시 누른다). 모든 메서드는 동기 구간에서 판정·기록한다: 같은 항목 합류·상한·1회 claim에 경쟁이 없다.
 * 요청은 결과·만료·취소·종료 중 어느 경로로든 `finish` 하나로 끝나고, 그때 타이머와 Map 항목이 함께 없어진다.
 */
export type FocusResult = StatusBoardFocusResultRequest['outcome'];

/** busy = 봇당 대기 상한 초과(가장 오래된 요청이 만료될 때까지의 초) 또는 요청당 대기자 상한 초과(그 요청이 만료될 때까지의 초). */
export type FocusReply = { readonly kind: 'done'; readonly outcome: StatusBoardFocusOutcome } | { readonly kind: 'busy'; readonly retryAfterSeconds: number };

export interface FocusClaim {
  readonly requestId: string;
  readonly itemId: string;
  /** claim 순간의 남은 수명(정수 1~STATUS_BOARD_FOCUS_WAIT_MS). */
  readonly expiresInMs: number;
}

export interface FocusBroker {
  /** 결과를 기다린다. 같은 봇·항목이 대기 중이면 합류한다. signal = 이 사람의 연결이 응답 전에 끊김. */
  request(botUserId: string, itemId: string, signal: AbortSignal): Promise<FocusReply>;
  hasUnclaimed(botUserId: string): boolean;
  /** 그 봇의 만료되지 않은 미수거 요청 중 가장 오래된 1건. 한 요청은 한 번만 준다. */
  claim(botUserId: string): FocusClaim | null;
  /** claim된 자기 요청이고 만료 전인가. `settle`이 받아 줄 id인지 DB를 읽기 전에 거른다. */
  isClaimed(botUserId: string, requestId: string): boolean;
  /** claim된 자기 요청이면 결과로 끝내고 true. 모르는·남의·claim 안 한·만료·끝난 id는 false. */
  settle(botUserId: string, requestId: string, outcome: FocusResult): boolean;
  /** 대기를 모두 no_reply로 풀고 이후 요청은 기다리지 않는다(서버 종료). */
  close(): void;
  size(): number;
}

export interface FocusBrokerOptions {
  readonly clock?: () => number;
  /** 예약하고 취소 함수를 돌려준다. */
  readonly schedule?: (run: () => void, ms: number) => () => void;
  readonly createId?: () => string;
  /** 요청 1건이 결과로 끝날 때 1회(기다린 사람 수와 무관). 듣는 사람이 없어 버린 요청은 부르지 않는다. */
  readonly onSettled?: (outcome: StatusBoardFocusOutcome) => void;
}

interface Pending extends Omit<FocusClaim, 'expiresInMs'> {
  readonly botUserId: string;
  readonly expiresAt: number;
  readonly claimed: boolean;
  readonly waiters: ReadonlySet<(reply: FocusReply) => void>;
  readonly cancelTimer: () => void;
}

const NO_REPLY: FocusReply = Object.freeze({ kind: 'done', outcome: 'no_reply' });

function scheduleTimeout(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

export function createFocusBroker(options: FocusBrokerOptions = {}): FocusBroker {
  const clock = options.clock ?? Date.now;
  const schedule = options.schedule ?? scheduleTimeout;
  const createId = options.createId ?? randomUUID;
  /** requestId → 요청. 삽입 순서 = 오래된 순서(항목 갱신은 순서를 바꾸지 않는다). */
  const pending = new Map<string, Pending>();
  let closed = false;

  const ofBot = (botUserId: string): Pending[] => [...pending.values()].filter((p) => p.botUserId === botUserId);
  const finish = (requestId: string, reply: FocusReply): void => {
    const entry = pending.get(requestId);
    if (entry === undefined) return;
    pending.delete(requestId);
    entry.cancelTimer();
    for (const resolve of entry.waiters) resolve(reply);
  };
  const settleAs = (requestId: string, outcome: StatusBoardFocusOutcome): void => {
    finish(requestId, { kind: 'done', outcome });
    options.onSettled?.(outcome);
  };
  /** 타이머가 늦게 돌아도 만료된 요청이 claim·결과로 이어지지 않게 시계로 한 번 더 거른다. 거른 시각을 돌려준다. */
  const sweep = (): number => {
    const now = clock();
    for (const p of pending.values()) if (p.expiresAt <= now) settleAs(p.requestId, 'no_reply');
    return now;
  };
  const busyUntil = (entry: Pending): FocusReply => ({ kind: 'busy', retryAfterSeconds: Math.max(1, Math.ceil((entry.expiresAt - clock()) / 1000)) });
  const add = (botUserId: string, itemId: string): Pending => {
    const requestId = createId();
    const cancelTimer = schedule(() => settleAs(requestId, 'no_reply'), STATUS_BOARD_FOCUS_WAIT_MS);
    return { requestId, botUserId, itemId, expiresAt: clock() + STATUS_BOARD_FOCUS_WAIT_MS, claimed: false, waiters: new Set(), cancelTimer };
  };
  const isClaimed = (botUserId: string, requestId: string): boolean => {
    sweep();
    const entry = pending.get(requestId);
    return entry !== undefined && entry.botUserId === botUserId && entry.claimed;
  };
  const leave = (requestId: string, resolve: (reply: FocusReply) => void): void => {
    const entry = pending.get(requestId);
    if (entry === undefined) return;
    const waiters = new Set([...entry.waiters].filter((w) => w !== resolve));
    pending.set(requestId, { ...entry, waiters });
    resolve(NO_REPLY);
    // claim된 요청은 Mac이 이미 실행 중이라 결과를 받을 때까지 둔다. 미수거면 나중에 갑자기 탭이 바뀌지 않게 버린다.
    if (waiters.size === 0 && !entry.claimed) finish(requestId, NO_REPLY);
  };

  return {
    request(botUserId, itemId, signal) {
      if (closed || signal.aborted) return Promise.resolve(NO_REPLY);
      sweep();
      const mine = ofBot(botUserId);
      const joined = mine.find((p) => p.itemId === itemId);
      const oldest = mine[0];
      if (joined === undefined && oldest !== undefined && mine.length >= STATUS_BOARD_FOCUS_PENDING_MAX) {
        return Promise.resolve(busyUntil(oldest));
      }
      if (joined !== undefined && joined.waiters.size >= STATUS_BOARD_FOCUS_WAITERS_MAX) return Promise.resolve(busyUntil(joined));
      const entry = joined ?? add(botUserId, itemId);
      return new Promise((resolve) => {
        pending.set(entry.requestId, { ...entry, waiters: new Set([...entry.waiters, resolve]) });
        signal.addEventListener('abort', () => leave(entry.requestId, resolve), { once: true });
      });
    },
    hasUnclaimed(botUserId) {
      sweep();
      return ofBot(botUserId).some((p) => !p.claimed);
    },
    claim(botUserId) {
      const now = sweep();
      const next = ofBot(botUserId).find((p) => !p.claimed);
      if (next === undefined) return null;
      pending.set(next.requestId, { ...next, claimed: true });
      // 거른 시각으로 계산하므로 1 이상이다. 시계가 뒤로 가도 수명 상한을 넘기지 않는다(응답 스키마 1~상한).
      return { requestId: next.requestId, itemId: next.itemId, expiresInMs: Math.min(STATUS_BOARD_FOCUS_WAIT_MS, next.expiresAt - now) };
    },
    isClaimed,
    settle(botUserId, requestId, outcome) {
      if (!isClaimed(botUserId, requestId)) return false;
      settleAs(requestId, outcome);
      return true;
    },
    close() {
      closed = true;
      for (const requestId of [...pending.keys()]) settleAs(requestId, 'no_reply');
    },
    size: () => pending.size,
  };
}
