import { HttpError } from '../../http/errors.js';
import { THREAD_MUTE_MAX_PER_USER, THREAD_MUTE_WRITES_PER_MINUTE } from '../../shared.js';
import type { ThreadMuteResult, ThreadMuteStore } from './store.js';

export interface ThreadMuteOutcome {
  readonly rootId: string;
  readonly muted: boolean;
  readonly mutedAt: Date | null;
}

/** 스레드 알림 끄기(FR-MSG-15). 접근 판정은 호출자의 messageGuard('read')가 먼저 하고, 저장소가 트랜잭션 안에서 다시 확인한다. */
export interface ThreadMuteService {
  write(userId: string, rootId: string, op: 'mute' | 'unmute'): Promise<ThreadMuteOutcome>;
  mutedRootIds(userId: string): Promise<readonly string[]>;
}

export interface ThreadMuteServiceDeps {
  readonly store: ThreadMuteStore;
  readonly clock: () => number;
}

/**
 * 개인 상태라 이벤트(WS 프레임)를 내지 않는다 — 다른 기기는 시작·재연결·목록 재조회 때 GET /api/threads/muted로 수렴한다(TRD R3.16).
 */
export function createThreadMuteService(deps: ThreadMuteServiceDeps): ThreadMuteService {
  const { store, clock } = deps;
  const windows = new Map<string, number[]>();
  /** 사람 계정별 끄기 쓰기 상한(TRD §5, 메모리 60초 창, 버킷 thread_mute — 반응·저장과 분리). 검사·기록은 같은 동기 구간. */
  const take = (userId: string): boolean => {
    const at = clock();
    const recent = (windows.get(userId) ?? []).filter((t) => at - t < 60_000);
    const admitted = recent.length < THREAD_MUTE_WRITES_PER_MINUTE;
    windows.set(userId, admitted ? [...recent, at] : recent);
    return admitted;
  };
  const settle = (rootId: string, muted: boolean, result: ThreadMuteResult): ThreadMuteOutcome => {
    // 존재 은폐: 404는 버킷을 소비하지 않는다(saved와 같은 근거, CWE-203).
    if (result.kind === 'not_found') throw new HttpError(404, 'not_found');
    if (result.kind === 'not_root') throw new HttpError(400, 'invalid_request');
    if (result.kind === 'rate_limited') throw new HttpError(429, 'rate_limited');
    if (result.kind === 'limit') throw new HttpError(409, 'thread_mute_limit');
    return { rootId, muted, mutedAt: result.mutedAt };
  };

  return {
    async write(userId, rootId, op) {
      const w = { userId, rootId, at: new Date(clock()), admit: () => take(userId) };
      return op === 'mute' ? settle(rootId, true, await store.mute(w)) : settle(rootId, false, await store.unmute(w));
    },
    mutedRootIds: (userId) => store.mutedRootIds(userId, THREAD_MUTE_MAX_PER_USER),
  };
}
