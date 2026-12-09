/**
 * 사람 업로드 사용자별 상한(SR-D-02, 봇 TRD §5-2 7항 limiter와 같은 구조). 메모리 상태(단일 프로세스).
 * 검사와 기록은 같은 동기 구간에서 한다(await 없음) — 동시 요청에서도 check-then-act 경쟁이 없다. 거부는 기록하지 않는다.
 */
const MIB = 1024 * 1024;

/** 분당 건수: 메시지당 첨부 4개로 여러 메시지를 연달아 보내도 막히지 않는 값(봇 10건/분의 3배). */
export const HUMAN_UPLOADS_PER_MINUTE = 30;
export const HUMAN_UPLOAD_WINDOW_MS = 60_000;
/** 일 바이트(24시간 이동 창): 25 MiB 문서 20개분 — 개인 사용 여유를 두고 공용 PG 누적을 하루 단위로 묶는다. */
export const HUMAN_UPLOAD_BYTES_PER_DAY = 500 * MIB;
export const HUMAN_UPLOAD_BYTES_WINDOW_MS = 24 * 60 * 60 * 1000;
/** 미결속 개수: 메시지당 첨부 4개 × 작성 중인 대화 5곳. */
export const HUMAN_UNBOUND_MAX_COUNT = 20;
/** 미결속 바이트: 25 MiB 문서 8개분. 결속되지 않은 업로드가 1시간 유예 동안 PG에 쌓이는 폭을 묶는다. */
export const HUMAN_UNBOUND_MAX_BYTES = 200 * MIB;

export type UploadDecision = { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number };

export interface HumanUploadLimiter {
  /** 건수(분)와 바이트(일)를 함께 검사하고, 둘 다 허용일 때만 둘 다 기록한다. */
  take(userId: string, bytes: number): UploadDecision;
}

interface ByteEntry {
  readonly at: number;
  readonly bytes: number;
}

const retryAfter = (oldest: number, windowMs: number, now: number): UploadDecision => ({
  ok: false,
  retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
});

/**
 * 사용자별 바이트 이동 창(업로드 일 바이트와 미리보기 일 생성 바이트가 같은 규칙을 쓴다). `check`는 기록하지 않고, 넘으면 가장 오래된
 * 기록이 창을 벗어나는 시각까지의 Retry-After를 준다. 메모리 상태(단일 프로세스).
 */
export interface ByteWindow {
  check(userId: string, bytes: number, now: number): UploadDecision;
  record(userId: string, bytes: number, now: number): void;
}

export function createByteWindow(limit: number, windowMs: number): ByteWindow {
  const windows = new Map<string, readonly ByteEntry[]>();
  const recent = (userId: string, now: number): readonly ByteEntry[] => {
    const used = (windows.get(userId) ?? []).filter((e) => now - e.at < windowMs);
    if (used.length === 0) windows.delete(userId);
    else windows.set(userId, used);
    return used;
  };
  return {
    check(userId, bytes, now) {
      const used = recent(userId, now);
      const total = used.reduce((sum, e) => sum + e.bytes, 0);
      if (total + bytes <= limit) return { ok: true };
      return retryAfter(used[0]?.at ?? now, windowMs, now);
    },
    record(userId, bytes, now) {
      windows.set(userId, [...recent(userId, now), { at: now, bytes }]);
    },
  };
}

export function createHumanUploadLimiter(clock: () => number = Date.now): HumanUploadLimiter {
  const counts = new Map<string, readonly number[]>();
  const byteWindow = createByteWindow(HUMAN_UPLOAD_BYTES_PER_DAY, HUMAN_UPLOAD_BYTES_WINDOW_MS);
  const recentCounts = (userId: string, now: number): readonly number[] => {
    const recent = (counts.get(userId) ?? []).filter((at) => now - at < HUMAN_UPLOAD_WINDOW_MS);
    if (recent.length === 0) counts.delete(userId);
    else counts.set(userId, recent);
    return recent;
  };
  return {
    take(userId, bytes) {
      const now = clock();
      const recent = recentCounts(userId, now);
      if (recent.length >= HUMAN_UPLOADS_PER_MINUTE) return retryAfter(recent[0] ?? now, HUMAN_UPLOAD_WINDOW_MS, now);
      const sized = byteWindow.check(userId, bytes, now);
      if (!sized.ok) return sized;
      counts.set(userId, [...recent, now]);
      byteWindow.record(userId, bytes, now);
      return { ok: true };
    },
  };
}
