import type { ActionResult, Message, UnreadPage } from '../../data/index.js';
import { UNREADS_CONCURRENCY, UNREADS_GROUP_LIMIT, UNREADS_MAX_PAGES } from './constants.js';

type FetchPage = (conversationId: string, afterSeq: number) => Promise<ActionResult<UnreadPage>>;

/** 한 그룹 조회 결과: 보일 원문(오래된 순)과 거르기 전 마지막 페이지 상태. */
export interface UnreadBatch {
  readonly messages: readonly Message[];
  readonly hasMore: boolean;
  readonly lastRawSeq: number;
}

/** 시작 전에 취소된 요청(화면 해제·대화 제외). */
export interface UnreadCancelled {
  readonly ok: false;
  readonly cancelled: true;
}

export type UnreadLoadResult = ActionResult<UnreadBatch> | UnreadCancelled;

export interface UnreadLoader {
  /** 그 대화의 안 읽은 원문 조회. 같은 대화의 진행 중 요청은 공유하고, 동시 요청은 상한 이하로 줄 세운다. */
  load(conversationId: string, afterSeq: number): Promise<UnreadLoadResult>;
  /** 그 대화 요청이 큐에 있거나 진행 중인가(다른 화면 수명이 시작한 요청 포함). */
  isLoading(conversationId: string): boolean;
  /** 아직 시작하지 않은 대기 요청 중 `match`를 취소한다(시작한 요청은 끝까지 간다). 취소한 대화 id를 돌려준다. */
  cancel(match: (conversationId: string) => boolean): readonly string[];
}

const CANCELLED: UnreadCancelled = Object.freeze({ ok: false, cancelled: true });

/** 거르기 전 페이지를 이어 받는다 — 보일 원문이 그룹 상한만큼 모이거나 페이지가 끝나거나 상한 페이지까지(Codex r1 P2-3). */
async function fetchGroup(fetch: FetchPage, conversationId: string, afterSeq: number): Promise<ActionResult<UnreadBatch>> {
  let messages: readonly Message[] = [];
  let cursor = afterSeq;
  let hasMore = false;
  for (let page = 0; page < UNREADS_MAX_PAGES; page += 1) {
    const result = await fetch(conversationId, cursor);
    if (!result.ok) return result;
    messages = [...messages, ...result.value.messages];
    hasMore = result.value.hasMore;
    const advanced = result.value.lastRawSeq > cursor;
    cursor = Math.max(cursor, result.value.lastRawSeq);
    if (!hasMore || !advanced || messages.length >= UNREADS_GROUP_LIMIT) break;
  }
  return { ok: true, value: { messages, hasMore, lastRawSeq: cursor } };
}

/**
 * 그룹 요청 큐(UI_STATES §2-18-6): 동시 `limit`개 이하, 같은 대화 중복 요청 0(진행 중 요청 공유).
 * 데이터 소스 수명(로그인 세션)에 하나 — 화면을 다시 열어도 같은 큐를 써서 상한·중복 0이 전역으로 성립한다(Codex r1 P2-5).
 */
export function createUnreadLoader(fetch: FetchPage, limit: number = UNREADS_CONCURRENCY): UnreadLoader {
  const inFlight = new Map<string, Promise<UnreadLoadResult>>();
  /** 진행 중 요청의 소유 토큰 — 취소 뒤 같은 대화로 새로 시작한 요청을 끝난 옛 요청이 지우지 않게. */
  const owners = new Map<string, object>();
  let waiting: readonly { readonly id: string; readonly go: (start: boolean) => void }[] = [];
  let running = 0;
  const acquire = (id: string): Promise<boolean> => {
    if (running < limit) {
      running += 1;
      return Promise.resolve(true);
    }
    return new Promise((go) => (waiting = [...waiting, { id, go }]));
  };
  const release = () => {
    const [next, ...rest] = waiting;
    waiting = rest;
    if (next === undefined) running -= 1;
    else next.go(true);
  };
  return {
    load(conversationId, afterSeq) {
      const shared = inFlight.get(conversationId);
      if (shared !== undefined) return shared;
      const token = {};
      const run = (async (): Promise<UnreadLoadResult> => {
        if (!(await acquire(conversationId))) return CANCELLED;
        try {
          return await fetchGroup(fetch, conversationId, afterSeq);
        } catch {
          return { ok: false, status: 'network' };
        } finally {
          release();
          if (owners.get(conversationId) === token) {
            owners.delete(conversationId);
            inFlight.delete(conversationId);
          }
        }
      })();
      owners.set(conversationId, token);
      inFlight.set(conversationId, run);
      return run;
    },
    isLoading: (conversationId) => inFlight.has(conversationId),
    cancel(match) {
      const dropped = waiting.filter((w) => match(w.id));
      if (dropped.length === 0) return [];
      waiting = waiting.filter((w) => !match(w.id));
      for (const w of dropped) {
        inFlight.delete(w.id);
        owners.delete(w.id);
        w.go(false);
      }
      return dropped.map((w) => w.id);
    },
  };
}
