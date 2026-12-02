import { STT_RATE_PER_MINUTE, STT_RATE_WINDOW_MS } from './config.js';

export type SttRateDecision = { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number };

export interface SttRateLimiter {
  /** 허용이면 즉시 기록한다. 거부는 기록하지 않는다. */
  take(userId: string): SttRateDecision;
}

/** 계정별 60초 이동 창(bots/rate-limit.ts와 같은 방식: 검사와 기록이 같은 동기 구간이라 동시 요청에도 경쟁이 없다). */
export function createSttRateLimiter(clock: () => number, limit: number = STT_RATE_PER_MINUTE): SttRateLimiter {
  const windows = new Map<string, readonly number[]>();
  return {
    take(userId) {
      const now = clock();
      const recent = (windows.get(userId) ?? []).filter((at) => now - at < STT_RATE_WINDOW_MS);
      if (recent.length >= limit) {
        windows.set(userId, recent);
        const oldest = recent[0] ?? now;
        return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((oldest + STT_RATE_WINDOW_MS - now) / 1000)) };
      }
      windows.set(userId, [...recent, now]);
      return { ok: true };
    },
  };
}
