import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFocusBroker, type FocusBroker, type FocusReply } from '../../src/modules/status-board/focus.js';
import { STATUS_BOARD_FOCUS_PENDING_MAX, STATUS_BOARD_FOCUS_RESULTS, STATUS_BOARD_FOCUS_WAIT_MS } from '../../src/shared.js';

/** 「Orca에서 보기」 대기 메모리 객체(ADR-008 §8). 가짜 시계 — 실제 12초를 기다리지 않는다. */
const BOT = 'bot-1';
const OTHER = 'bot-2';

let broker: FocusBroker;
let settled: string[];
const open = (): AbortSignal => new AbortController().signal;
const ask = (itemId: string, signal: AbortSignal = open(), botUserId = BOT): Promise<FocusReply> => broker.request(botUserId, itemId, signal);
const done = (outcome: string) => ({ kind: 'done', outcome });

beforeEach(() => {
  vi.useFakeTimers();
  settled = [];
  broker = createFocusBroker({ onSettled: (outcome) => settled.push(outcome) });
});

afterEach(() => {
  vi.useRealTimers();
});

/** 어느 경로로 끝나도 남는 것이 없다: Map 항목 0·타이머 0. */
function expectEmpty(): void {
  expect([broker.size(), vi.getTimerCount()]).toEqual([0, 0]);
}

describe('focus 대기', () => {
  it('SBFOCUS-AC-01 opened·ended·failed가 기다리던 요청의 결과가 되고 남는 타이머·항목 0', async () => {
    for (const outcome of STATUS_BOARD_FOCUS_RESULTS) {
      const waiting = ask('run-1');
      const claim = broker.claim(BOT);
      expect(claim?.itemId).toBe('run-1');
      expect(broker.settle(BOT, claim?.requestId ?? '', outcome)).toBe(true);
      expect(await waiting).toEqual(done(outcome));
      expectEmpty();
    }
    expect(settled).toEqual([...STATUS_BOARD_FOCUS_RESULTS]);
  });

  it('SBFOCUS-AC-02 claim이 없어도, claim 뒤 결과가 없어도 정확히 12초에 no_reply', async () => {
    for (const claimed of [false, true]) {
      let reply: FocusReply | undefined;
      void ask('run-1').then((r) => (reply = r));
      if (claimed) expect(broker.claim(BOT)).not.toBeNull();
      await vi.advanceTimersByTimeAsync(STATUS_BOARD_FOCUS_WAIT_MS - 1);
      expect(reply).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(reply).toEqual(done('no_reply'));
      expectEmpty();
    }
  });

  it('SBFOCUS-AC-03 타이머가 늦어도 시계로 만료된 요청은 claim·settle되지 않는다', async () => {
    let now = 0;
    broker = createFocusBroker({ clock: () => now, schedule: () => () => undefined });
    const unclaimed = ask('run-1');
    now = STATUS_BOARD_FOCUS_WAIT_MS;
    expect(broker.claim(BOT)).toBeNull();
    expect(await unclaimed).toEqual(done('no_reply'));
    const waiting = ask('run-2');
    const claim = broker.claim(BOT);
    now += STATUS_BOARD_FOCUS_WAIT_MS;
    expect(broker.settle(BOT, claim?.requestId ?? '', 'opened')).toBe(false);
    expect(await waiting).toEqual(done('no_reply'));
    expect(broker.size()).toBe(0);
  });

  it('SBFOCUS-AC-03 claim은 그 순간의 남은 수명을 준다(1~12000ms, 시계가 뒤로 가도 상한을 넘지 않음)', () => {
    let now = 0;
    broker = createFocusBroker({ clock: () => now, schedule: () => () => undefined });
    const remaining = (elapsed: number): number | undefined => {
      const from = now;
      void ask(`run-${elapsed}`);
      now = from + elapsed;
      return broker.claim(BOT)?.expiresInMs;
    };
    expect([remaining(0), remaining(10_000), remaining(STATUS_BOARD_FOCUS_WAIT_MS - 1), remaining(-5_000)]).toEqual([12_000, 2_000, 1, 12_000]);
  });

  it('SBFOCUS-AC-03 claim 도중 시계가 만료 시각을 지나도 남은 수명 0을 주지 않는다', () => {
    const ticks = [0, 0, STATUS_BOARD_FOCUS_WAIT_MS - 1];
    broker = createFocusBroker({ clock: () => ticks.shift() ?? STATUS_BOARD_FOCUS_WAIT_MS, schedule: () => () => undefined });
    void ask('run-1');
    expect(broker.claim(BOT)?.expiresInMs).toBe(1);
  });

  it('SBFOCUS-AC-06 같은 항목은 요청 1건을 함께 기다리고, claim은 오래된 것부터 한 번씩만', async () => {
    const first = [ask('run-1'), ask('run-1')];
    const second = ask('run-2');
    expect(broker.size()).toBe(2);
    const a = broker.claim(BOT);
    const b = broker.claim(BOT);
    expect([a?.itemId, b?.itemId, broker.claim(BOT)]).toEqual(['run-1', 'run-2', null]);
    // claim된 뒤에 합류해도 같은 결과를 받는다.
    const late = ask('run-1');
    expect(broker.claim(BOT)).toBeNull();
    expect(broker.settle(BOT, a?.requestId ?? '', 'opened')).toBe(true);
    expect(await Promise.all([...first, late])).toEqual([done('opened'), done('opened'), done('opened')]);
    expect(broker.settle(BOT, a?.requestId ?? '', 'opened')).toBe(false);
    expect(broker.settle(BOT, b?.requestId ?? '', 'ended')).toBe(true);
    expect(await second).toEqual(done('ended'));
    expect(settled).toEqual(['opened', 'ended']);
    expectEmpty();
  });

  it('SBFOCUS-AC-07 기다리는 사람이 모두 끊긴 미수거 요청만 버린다', async () => {
    const [x, y, z] = [new AbortController(), new AbortController(), new AbortController()];
    void ask('run-1', x.signal);
    void ask('run-1', y.signal);
    x.abort();
    expect(broker.size()).toBe(1);
    y.abort();
    expect(broker.claim(BOT)).toBeNull();
    expectEmpty();
    // 등록 전에 이미 끊긴 요청은 만들지 않는다.
    await ask('run-1', x.signal);
    expectEmpty();
    // claim된 뒤 끊기면 Mac이 이미 실행 중이므로 결과를 받을 때까지 둔다.
    void ask('run-3', z.signal);
    const claim = broker.claim(BOT);
    z.abort();
    expect(broker.settle(BOT, claim?.requestId ?? '', 'opened')).toBe(true);
    expectEmpty();
    expect(settled).toEqual(['opened']);
  });

  it('SBFOCUS-AC-08 봇당 대기 8건, 9번째는 busy + 가장 오래된 만료까지 초(합류는 세지 않음, 봇끼리 독립)', async () => {
    for (let i = 0; i < STATUS_BOARD_FOCUS_PENDING_MAX; i += 1) void ask(`run-${i}`);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(broker.claim(BOT)).not.toBeNull();
    expect(await ask('run-9')).toEqual({ kind: 'busy', retryAfterSeconds: 10 });
    void ask('run-3');
    void ask('run-9', open(), OTHER);
    expect(broker.size()).toBe(STATUS_BOARD_FOCUS_PENDING_MAX + 1);
    broker.close();
    expectEmpty();
  });

  it('SBFOCUS-AC-08 한 요청을 기다리는 사람은 8명까지, 9번째 합류는 busy + 그 요청의 만료까지 초(한 명이 떠나면 다시 합류)', async () => {
    void ask('older');
    await vi.advanceTimersByTimeAsync(4_000);
    const leaver = new AbortController();
    const first = [ask('run-1', leaver.signal), ...Array.from({ length: 7 }, () => ask('run-1'))];
    await vi.advanceTimersByTimeAsync(2_500);
    expect(await Promise.race([ask('run-1'), Promise.resolve('waiting')])).toEqual({ kind: 'busy', retryAfterSeconds: 10 });
    leaver.abort();
    const rejoined = ask('run-1');
    broker.claim(BOT);
    const claim = broker.claim(BOT);
    expect(broker.settle(BOT, claim?.requestId ?? '', 'opened')).toBe(true);
    expect(await Promise.all([...first.slice(1), rejoined])).toEqual(Array.from({ length: 8 }, () => done('opened')));
    broker.close();
    expectEmpty();
  });

  it('SBFOCUS-AC-09 다른 봇은 남의 요청을 claim·settle할 수 없고, claim 안 한 요청은 settle되지 않는다', async () => {
    const id = '22222222-2222-4222-8222-222222222222';
    broker = createFocusBroker({ createId: () => id });
    const waiting = ask('run-1');
    expect([broker.hasUnclaimed(OTHER), broker.claim(OTHER), broker.hasUnclaimed(BOT)]).toEqual([false, null, true]);
    expect(broker.settle(BOT, id, 'opened')).toBe(false);
    const claim = broker.claim(BOT);
    expect(claim).toEqual({ requestId: id, itemId: 'run-1', expiresInMs: STATUS_BOARD_FOCUS_WAIT_MS });
    expect(broker.settle(OTHER, claim?.requestId ?? '', 'failed')).toBe(false);
    expect(broker.settle(BOT, '11111111-1111-4111-8111-111111111111', 'failed')).toBe(false);
    expect(broker.settle(BOT, claim?.requestId ?? '', 'opened')).toBe(true);
    expect(await waiting).toEqual(done('opened'));
  });

  it('SBFOCUS-AC-10 close는 모두 no_reply로 풀고, 그 뒤 요청은 기다리지 않는다', async () => {
    const waiting = [ask('run-1'), ask('run-2')];
    broker.claim(BOT);
    broker.close();
    expect(await Promise.all(waiting)).toEqual([done('no_reply'), done('no_reply')]);
    expect(await ask('run-3')).toEqual(done('no_reply'));
    expectEmpty();
  });
});
