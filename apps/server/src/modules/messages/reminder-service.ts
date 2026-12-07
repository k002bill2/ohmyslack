import { HttpError } from '../../http/errors.js';
import { REMINDER_MAX_AHEAD_MS, REMINDER_MAX_PER_USER, REMINDER_MIN_LEAD_MS, REMINDER_WRITES_PER_MINUTE } from '../../shared.js';
import type { ReminderEntry, ReminderResult, ReminderStore } from './store.js';

export interface ReminderOutcome {
  readonly messageId: string;
  readonly remindAt: Date | null;
  readonly firedAt: Date | null;
}

/** 나중에 알림(FR-MSG-16). 접근 판정은 호출자의 messageGuard('read')가 먼저 하고, 저장소가 트랜잭션 안에서 다시 확인한다. */
export interface ReminderService {
  /** remindAt이 있으면 걸기·바꾸기(PUT), null이면 지우기(DELETE). */
  write(userId: string, messageId: string, remindAt: Date | null): Promise<ReminderOutcome>;
  list(userId: string): Promise<readonly ReminderEntry[]>;
}

export interface ReminderServiceDeps {
  readonly store: ReminderStore;
  readonly clock: () => number;
}

/** 서버 시각 기준 시각 범위(TRD §5): +REMINDER_MIN_LEAD_MS 이상·+REMINDER_MAX_AHEAD_MS 이하(경계 포함). */
export function reminderInRange(remindAt: Date, now: number): boolean {
  const lead = remindAt.getTime() - now;
  return lead >= REMINDER_MIN_LEAD_MS && lead <= REMINDER_MAX_AHEAD_MS;
}

/**
 * 개인 상태라 이벤트(WS 프레임)를 내지 않는다 — 다른 기기는 시작·재연결·목록 열 때 GET /api/reminders로 수렴한다(TRD R3.17).
 */
export function createReminderService(deps: ReminderServiceDeps): ReminderService {
  const { store, clock } = deps;
  const windows = new Map<string, number[]>();
  /** 사람 계정별 알림 쓰기 상한(TRD §5, 메모리 60초 창, 버킷 reminder — 반응·저장·끄기와 분리). 검사·기록은 같은 동기 구간. */
  const take = (userId: string): boolean => {
    const at = clock();
    const recent = (windows.get(userId) ?? []).filter((t) => at - t < 60_000);
    const admitted = recent.length < REMINDER_WRITES_PER_MINUTE;
    windows.set(userId, admitted ? [...recent, at] : recent);
    return admitted;
  };
  const settle = (messageId: string, result: ReminderResult): ReminderOutcome => {
    // 존재 은폐: 404·400은 버킷을 소비하지 않는다(saved·thread_mutes와 같은 근거, CWE-203).
    if (result.kind === 'not_found') throw new HttpError(404, 'not_found');
    if (result.kind === 'invalid_time') throw new HttpError(400, 'invalid_reminder_time');
    if (result.kind === 'rate_limited') throw new HttpError(429, 'rate_limited');
    if (result.kind === 'limit') throw new HttpError(409, 'reminder_limit');
    return { messageId, remindAt: result.remindAt, firedAt: result.firedAt };
  };

  return {
    async write(userId, messageId, remindAt) {
      const now = clock();
      const w = { userId, messageId, at: new Date(now), admit: () => take(userId) };
      if (remindAt === null) return settle(messageId, await store.clear(w));
      return settle(messageId, await store.set({ ...w, remindAt, inRange: reminderInRange(remindAt, now) }));
    },
    list: (userId) => store.list(userId, REMINDER_MAX_PER_USER),
  };
}
