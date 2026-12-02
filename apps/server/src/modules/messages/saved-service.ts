import { HttpError } from '../../http/errors.js';
import { SAVED_MAX_PER_USER, SAVED_PAGE_LIMIT_DEFAULT, SAVED_WRITES_PER_MINUTE } from '../../shared.js';
import type { MessageEvents } from './events.js';
import type { SavedEntry, SavedResult, SavedStore } from './store.js';

export interface SavedOutcome {
  readonly messageId: string;
  readonly saved: boolean;
  readonly savedAt: Date | null;
}

export interface SavedPage {
  readonly items: readonly SavedEntry[];
  /** 다음 페이지가 있으면 마지막 항목(키셋 위치), 없으면 undefined. */
  readonly last?: SavedEntry;
}

/** 저장된 항목(FR-MSG-12). 접근 판정은 호출자의 messageGuard('read')가 먼저 하고, 저장소가 트랜잭션 안에서 다시 확인한다. */
export interface SavedService {
  write(userId: string, messageId: string, op: 'save' | 'unsave'): Promise<SavedOutcome>;
  list(userId: string, after: { readonly savedAtMicros: string; readonly messageId: string } | undefined, limit: number | undefined): Promise<SavedPage>;
  ids(userId: string): Promise<readonly string[]>;
}

export interface SavedServiceDeps {
  readonly store: SavedStore;
  readonly events: MessageEvents;
  readonly clock: () => number;
}

/** 이벤트는 store가 commit하고 돌아온 **뒤**에만, 실제 변화가 있을 때만 발행한다(B3). */
export function createSavedService(deps: SavedServiceDeps): SavedService {
  const { store, events, clock } = deps;
  const windows = new Map<string, number[]>();
  /**
   * 사람 계정별 저장 쓰기 상한(TRD §5, 메모리 60초 창, 버킷 saved — 반응과 분리). 검사·기록은 같은 동기 구간.
   * 저장소가 존재·접근 판정을 통과한 뒤 부른다(판정 404 → 상한 429 → 저장 상한 409). 한도 안이면 기록하고 true.
   */
  const take = (userId: string): boolean => {
    const at = clock();
    const recent = (windows.get(userId) ?? []).filter((t) => at - t < 60_000);
    const admitted = recent.length < SAVED_WRITES_PER_MINUTE;
    windows.set(userId, admitted ? [...recent, at] : recent);
    return admitted;
  };
  const settle = (userId: string, messageId: string, saved: boolean, result: SavedResult): SavedOutcome => {
    // 존재 은폐: 404는 한도와 무관하고 버킷도 소비하지 않는다 — 가드 단계 404(없는 UUID)는 소비할 수 없어,
    // 삭제 메시지 404만 소비하면 그 비대칭(뒤이은 429)이 존재 신호가 된다(CWE-203).
    if (result.kind === 'not_found') throw new HttpError(404, 'not_found');
    if (result.kind === 'rate_limited') throw new HttpError(429, 'rate_limited');
    if (result.kind === 'limit') throw new HttpError(409, 'saved_limit');
    if (result.kind === 'changed') events.saved({ userId, messageId, saved, savedAt: result.savedAt });
    return { messageId, saved, savedAt: result.savedAt };
  };

  return {
    async write(userId, messageId, op) {
      const w = { userId, messageId, at: new Date(clock()), admit: () => take(userId) };
      return op === 'save' ? settle(userId, messageId, true, await store.save(w)) : settle(userId, messageId, false, await store.unsave(w));
    },
    async list(userId, after, limit) {
      const size = limit ?? SAVED_PAGE_LIMIT_DEFAULT;
      const rows = await store.list(userId, { ...(after === undefined ? {} : { after }), limit: size + 1 });
      const items = rows.slice(0, size);
      const last = rows.length > size ? items.at(-1) : undefined;
      return last === undefined ? { items } : { items, last };
    },
    ids: (userId) => store.ids(userId, SAVED_MAX_PER_USER),
  };
}
