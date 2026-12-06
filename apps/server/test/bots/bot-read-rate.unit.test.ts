import { describe, expect, it } from 'vitest';
import { BOT_RATE_LIMITS, BOT_RATE_WINDOW_MS, createBotRateLimiter } from '../../src/modules/bots/index.js';

describe('봇 읽기 rate limiter', () => {
  it('토큰별 읽기 상한까지 허용, 초과는 거부, 창이 지나면 다시 허용', () => {
    let now = 1_000_000;
    const limiter = createBotRateLimiter(() => now);
    for (let i = 0; i < BOT_RATE_LIMITS.read; i += 1) expect(limiter.take('t1', 'read').ok).toBe(true);
    const over = limiter.take('t1', 'read');
    expect(over.ok).toBe(false);
    expect(limiter.take('t2', 'read').ok).toBe(true);
    expect(limiter.take('t1', 'create').ok).toBe(true);
    now += BOT_RATE_WINDOW_MS;
    expect(limiter.take('t1', 'read').ok).toBe(true);
  });

  it('읽기 상한은 어댑터 재연결 catch-up(me 1 + snapshot 50쪽 + sync)보다 넉넉하다', () => {
    expect(BOT_RATE_LIMITS.read).toBeGreaterThanOrEqual(1 + 50 + 10);
  });
});
