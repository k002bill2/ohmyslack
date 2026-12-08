import { describe, expect, it } from 'vitest';
import { createReminderScheduler, startReminderTimer, type ReminderScheduler, type ReminderStore } from '../../src/modules/messages/index.js';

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

  it('스캔 중 stop → 판정 중인 행은 발송하지 않고 다음 행 판정·notify 0, stop resolve(늦은 notify 0)', async () => {
    const notified: string[] = [];
    const judged: string[] = [];
    let releaseFirst: (value: { conversationId: string; threadRootId: null; fromBot: boolean }) => void = () => undefined;
    const row = (messageId: string) => ({ userId: 'u', messageId, remindAt: new Date(0) });
    const store = {
      claimDue: () => Promise.resolve([row('m1'), row('m2')]),
      deliverable: (claimed: { messageId: string }) => {
        judged.push(claimed.messageId);
        // m1은 판정 도중 stop을 맞고, m2는 영원히 정착하지 않는다(잠금에 막힌 쿼리 모사).
        return claimed.messageId === 'm1'
          ? new Promise((resolve) => {
              releaseFirst = resolve;
            })
          : new Promise(() => undefined);
      },
    } as unknown as ReminderStore;
    const s = createReminderScheduler({ store, clock: () => 0, notify: (_userId, message) => notified.push(message.id) });
    const stop = startReminderTimer(s, 3_600_000, () => undefined);
    await ticks(5);
    expect(judged).toEqual(['m1']);
    const stopped = stop().then(() => 'stopped' as const);
    releaseFirst({ conversationId: 'c', threadRootId: null, fromBot: false });
    const hang = new Promise<'hang'>((resolve) => setTimeout(() => resolve('hang'), 500));
    expect(await Promise.race([stopped, hang])).toBe('stopped');
    expect(judged).toEqual(['m1']);
    expect(notified).toEqual([]);
  });

  it('판정 쿼리가 거부되면(statement_timeout 모사 57014) stop은 resolve하고 오류는 onError, notify 0', async () => {
    const notified: string[] = [];
    const errors: unknown[] = [];
    let reject: (error: Error) => void = () => undefined;
    const store = {
      claimDue: () => Promise.resolve([{ userId: 'u', messageId: 'm1', remindAt: new Date(0) }]),
      deliverable: () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    } as unknown as ReminderStore;
    const s = createReminderScheduler({ store, clock: () => 0, notify: (_userId, message) => notified.push(message.id) });
    const stop = startReminderTimer(s, 3_600_000, (error) => errors.push(error));
    await ticks(5);
    const stopped = stop().then(() => 'stopped' as const);
    reject(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
    const hang = new Promise<'hang'>((resolve) => setTimeout(() => resolve('hang'), 500));
    expect(await Promise.race([stopped, hang])).toBe('stopped');
    expect(errors).toHaveLength(1);
    expect(notified).toEqual([]);
  });

  it('runOnce(signal): 이미 정지 신호가 오면 선점한 행의 판정·notify 0(선점 수는 돌려준다)', async () => {
    const judged: string[] = [];
    const store = {
      claimDue: () => Promise.resolve([{ userId: 'u', messageId: 'm1', remindAt: new Date(0) }]),
      deliverable: (claimed: { messageId: string }) => {
        judged.push(claimed.messageId);
        return Promise.resolve({ conversationId: 'c', threadRootId: null, fromBot: false });
      },
    } as unknown as ReminderStore;
    const notified: string[] = [];
    const s = createReminderScheduler({ store, clock: () => 0, notify: (_userId, message) => notified.push(message.id) });
    expect(await s.runOnce(AbortSignal.abort())).toBe(1);
    expect(judged).toEqual([]);
    expect(notified).toEqual([]);
    expect(await s.runOnce()).toBe(1);
    expect(notified).toEqual(['m1']);
  });
});
