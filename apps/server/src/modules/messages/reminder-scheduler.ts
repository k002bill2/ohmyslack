import { REMINDER_CLAIM_BATCH, REMINDER_LATE_PUSH_MAX_MS } from '../../shared.js';
import type { ReminderStore } from './store.js';

/** 발송할 메시지 식별자(push payload에 그대로 실린다 — 본문 없음). */
export interface ReminderDelivery {
  readonly id: string;
  readonly conversationId: string;
  readonly threadRootId: string | null;
  readonly fromBot: boolean;
  /** 예정 시각(발송 직전 ⑤ 재판정용). */
  readonly remindAt: Date;
  /** 선점 시각(= 선점한 행의 fired_at). */
  readonly claimedAt: Date;
}

export interface ReminderSchedulerDeps {
  readonly store: ReminderStore;
  /** 서버 서비스 시계(UTC ms). 테스트는 가짜 시계를 준다. */
  readonly clock: () => number;
  /** 발송(커밋 후). 운영은 push 서비스 notifyReminder — 예약만 하고 즉시 돌아온다. push 비활성이어도 선점·fired_at 기록은 한다. */
  readonly notify: (userId: string, message: ReminderDelivery) => void;
}

export interface ReminderScheduler {
  /**
   * 스캔 1회: 기한 도래 행을 선점(커밋)하고, 행마다 발송 판정 ①–⑤를 다시 확인해 통과한 것만 notify한다. 선점한 행 수를 돌려준다.
   * signal(정지 신호)이 오면 남은 행의 판정·notify 없이 끝낸다 — notify는 판정 뒤 신호를 확인한 다음에만 한다.
   */
  runOnce(signal?: AbortSignal): Promise<number>;
}

/**
 * 나중에 알림 스케줄러(TRD §6-4). DB가 정본 — 메모리 타이머는 스캔 주기일 뿐 알림마다 타이머를 두지 않는다.
 * 선점 뒤 프로세스가 죽거나·정지 신호로 스캔이 멈추거나·전송이 실패하면 그 알림은 푸시 없이 「지난 알림」으로 남는다(최대 1회, 재시도 0).
 */
export function createReminderScheduler(deps: ReminderSchedulerDeps): ReminderScheduler {
  const { store, clock, notify } = deps;
  return {
    async runOnce(signal) {
      const aborted = (): boolean => signal?.aborted === true;
      const claimedAt = new Date(clock());
      const claimed = await store.claimDue(claimedAt, REMINDER_CLAIM_BATCH);
      for (const row of claimed) {
        if (aborted()) break;
        const target = await store.deliverable(row, claimedAt, new Date(clock()), REMINDER_LATE_PUSH_MAX_MS);
        if (aborted()) break;
        if (target !== undefined) notify(row.userId, { id: row.messageId, ...target, remindAt: row.remindAt, claimedAt });
      }
      return claimed.length;
    },
  };
}

/**
 * 주기 스캔(첨부 보존 타이머와 같은 모양): 기동 즉시 1회 + intervalMs마다, running 플래그로 겹침 0, unref.
 * 실행 중 예외(예: 마이그레이션 전 42P01)는 onError로만 넘기고 타이머는 유지한다.
 * 반환한 함수로 멈춘다(shutdown): 새 스캔을 막고 진행 중 스캔에 정지 신호를 보내(남은 행 판정·notify 0) 그 스캔이 끝나면 resolve — 그 뒤에
 * push drain·pool 종료를 해야 선점한 알림의 발송 작업이 drain 밖에서 생기지 않는다. 대기 상한 ≈ 진행 중 쿼리 1개(statement_timeout, 저장소).
 */
export function startReminderTimer(scheduler: ReminderScheduler, intervalMs: number, onError: (error: unknown) => void): () => Promise<void> {
  let inFlight: Promise<void> | undefined;
  const stopping = new AbortController();
  const tick = (): void => {
    if (stopping.signal.aborted || inFlight !== undefined) return;
    inFlight = scheduler
      .runOnce(stopping.signal)
      .then(() => undefined, onError)
      .finally(() => {
        inFlight = undefined;
      });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  tick();
  return async () => {
    stopping.abort();
    clearInterval(timer);
    await inFlight;
  };
}
