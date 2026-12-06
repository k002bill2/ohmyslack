import { describe, expect, it } from 'vitest';
import {
  createHumanUploadLimiter,
  HUMAN_UPLOAD_BYTES_PER_DAY,
  HUMAN_UPLOADS_PER_MINUTE,
} from '../../src/modules/attachments/upload-limits.js';

/** SR-D-02 (a): 사람 업로드 사용자별 건수(분)·바이트(일) 상한. 초과는 거부 + retry-after, 거부는 기록하지 않는다. */
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function limiterAt(start = 1_000_000): { limiter: ReturnType<typeof createHumanUploadLimiter>; advance: (ms: number) => void } {
  let now = start;
  return { limiter: createHumanUploadLimiter(() => now), advance: (ms) => (now += ms) };
}

describe('사람 업로드 limiter', () => {
  it('1분 건수 상한까지 허용하고 상한+1건은 retry-after와 함께 거부하며 1분이 지나면 다시 허용한다', () => {
    const { limiter, advance } = limiterAt();
    for (let i = 0; i < HUMAN_UPLOADS_PER_MINUTE; i += 1) expect(limiter.take('u1', 1).ok).toBe(true);
    const over = limiter.take('u1', 1);
    expect(over).toEqual({ ok: false, retryAfterSeconds: 60 });
    advance(MINUTE);
    expect(limiter.take('u1', 1).ok).toBe(true);
  });

  it('하루 바이트 상한까지 허용하고 1바이트라도 넘으면 거부하며 24시간 뒤 회복한다', () => {
    const { limiter, advance } = limiterAt();
    const chunk = HUMAN_UPLOAD_BYTES_PER_DAY / 20;
    for (let i = 0; i < 20; i += 1) {
      expect(limiter.take('u1', chunk).ok).toBe(true);
      advance(MINUTE);
    }
    const over = limiter.take('u1', 1);
    expect(over.ok).toBe(false);
    expect(limiter.checkBytes('u1', 1).ok).toBe(false);
    expect(limiter.takeBytes('u1', 1).ok).toBe(false);
    advance(DAY);
    expect(limiter.take('u1', chunk).ok).toBe(true);
  });

  it('거부된 요청은 기록하지 않고 사용자끼리 독립이다', () => {
    const { limiter } = limiterAt();
    expect(limiter.take('u1', HUMAN_UPLOAD_BYTES_PER_DAY + 1).ok).toBe(false);
    expect(limiter.take('u1', HUMAN_UPLOAD_BYTES_PER_DAY).ok).toBe(true);
    for (let i = 1; i < HUMAN_UPLOADS_PER_MINUTE; i += 1) limiter.take('u1', 0);
    expect(limiter.take('u1', 0).ok).toBe(false);
    expect(limiter.take('u2', HUMAN_UPLOAD_BYTES_PER_DAY).ok).toBe(true);
  });
});
