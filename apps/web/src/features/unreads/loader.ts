import type { ActionResult, Message } from '../../data/index.js';
import { UNREADS_CONCURRENCY } from './constants.js';

type Fetch = (conversationId: string, afterSeq: number) => Promise<ActionResult<readonly Message[]>>;

export interface UnreadLoader {
  /** 그 대화의 안 읽은 원문 조회. 같은 대화의 진행 중 요청은 공유하고, 동시 요청은 상한 이하로 줄 세운다. */
  load(conversationId: string, afterSeq: number): Promise<ActionResult<readonly Message[]>>;
}

/** 그룹 요청 큐(UI_STATES §2-17-6): 동시 `limit`개 이하, 같은 대화 중복 요청 0(진행 중 요청 공유). */
export function createUnreadLoader(fetch: Fetch, limit: number = UNREADS_CONCURRENCY): UnreadLoader {
  const inFlight = new Map<string, Promise<ActionResult<readonly Message[]>>>();
  const waiting: (() => void)[] = [];
  let running = 0;
  const acquire = (): Promise<void> => {
    if (running < limit) {
      running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiting.push(resolve));
  };
  const release = () => {
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next();
  };
  return {
    load(conversationId, afterSeq) {
      const shared = inFlight.get(conversationId);
      if (shared !== undefined) return shared;
      const run = (async (): Promise<ActionResult<readonly Message[]>> => {
        await acquire();
        try {
          return await fetch(conversationId, afterSeq);
        } catch {
          return { ok: false, status: 'network' };
        } finally {
          release();
          inFlight.delete(conversationId);
        }
      })();
      inFlight.set(conversationId, run);
      return run;
    },
  };
}
