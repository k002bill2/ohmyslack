import { describe, expect, it } from 'vitest';
import { startReminderTimer, type ReminderScheduler } from '../../src/modules/messages/index.js';

/** FR-MSG-16 / TRD §6-4: 정상 종료는 진행 중 스캔이 끝날 때까지 기다린다(스캔 정지·완료 대기 → push drain → pool 종료). 참고 출처: 일반 관념. */
const ticks = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

describe('나중에 알림 주기 스캔 정지', () => {
  it('스캔 도중 stop → 스캔이 끝날 때까지 resolve 안 됨, 스캔의 발송은 stop 완료 전에 끝나고 이후 스캔 0', async () => {
    const events: string[] = [];
    let release: () => void = () => undefined;
    let runs = 0;
    const scheduler: ReminderScheduler = {
      async runOnce() {
        runs += 1;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        events.push('notify');
        return 1;
      },
    };
    const stop = startReminderTimer(scheduler, 5, () => events.push('error'));
    expect(runs).toBe(1);
    const stopped = stop().then(() => events.push('stopped'));
    await ticks(5);
    expect(events).toEqual([]);
    release();
    await stopped;
    expect(events).toEqual(['notify', 'stopped']);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(runs).toBe(1);
  });

  it('진행 중 스캔이 실패해도 stop은 resolve하고 오류는 onError로만 간다', async () => {
    const errors: unknown[] = [];
    const scheduler: ReminderScheduler = { runOnce: () => Promise.reject(new Error('42P01')) };
    const stop = startReminderTimer(scheduler, 3_600_000, (error) => errors.push(error));
    await expect(stop()).resolves.toBeUndefined();
    expect(errors).toHaveLength(1);
  });
});
