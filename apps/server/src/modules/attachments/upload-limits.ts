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
  /** 바이트(일)만 검사·기록한다. 길이를 미리 모르는(chunked) 업로드가 body를 받은 뒤 쓴다. */
  takeBytes(userId: string, bytes: number): UploadDecision;
  /** 이미 수신한 바이트(일)를 판정 없이 기록한다. 본문 도중 거부·중단으로 끝난 chunked 업로드의 정산에 쓴다. */
  recordBytes(userId: string, bytes: number): void;
  /** 바이트(일)에 `bytes`만큼 잔여가 있는지 판정만 한다(기록 없음). */
  checkBytes(userId: string, bytes: number): UploadDecision;
}

interface ByteEntry {
  readonly at: number;
  readonly bytes: number;
}

const retryAfter = (oldest: number, windowMs: number, now: number): UploadDecision => ({
  ok: false,
  retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
});

export function createHumanUploadLimiter(clock: () => number = Date.now): HumanUploadLimiter {
  const counts = new Map<string, readonly number[]>();
  const byteWindows = new Map<string, readonly ByteEntry[]>();
  const recentCounts = (userId: string, now: number): readonly number[] => {
    const recent = (counts.get(userId) ?? []).filter((at) => now - at < HUMAN_UPLOAD_WINDOW_MS);
    if (recent.length === 0) counts.delete(userId);
    else counts.set(userId, recent);
    return recent;
  };
  const recentBytes = (userId: string, now: number): readonly ByteEntry[] => {
    const used = (byteWindows.get(userId) ?? []).filter((e) => now - e.at < HUMAN_UPLOAD_BYTES_WINDOW_MS);
    if (used.length === 0) byteWindows.delete(userId);
    else byteWindows.set(userId, used);
    return used;
  };
  const byteDecision = (used: readonly ByteEntry[], bytes: number, now: number): UploadDecision => {
    const total = used.reduce((sum, e) => sum + e.bytes, 0);
    if (total + bytes <= HUMAN_UPLOAD_BYTES_PER_DAY) return { ok: true };
    return retryAfter(used[0]?.at ?? now, HUMAN_UPLOAD_BYTES_WINDOW_MS, now);
  };
  return {
    take(userId, bytes) {
      const now = clock();
      const recent = recentCounts(userId, now);
      if (recent.length >= HUMAN_UPLOADS_PER_MINUTE) return retryAfter(recent[0] ?? now, HUMAN_UPLOAD_WINDOW_MS, now);
      const used = recentBytes(userId, now);
      const sized = byteDecision(used, bytes, now);
      if (!sized.ok) return sized;
      counts.set(userId, [...recent, now]);
      byteWindows.set(userId, [...used, { at: now, bytes }]);
      return { ok: true };
    },
    takeBytes(userId, bytes) {
      const now = clock();
      const used = recentBytes(userId, now);
      const sized = byteDecision(used, bytes, now);
      if (sized.ok) byteWindows.set(userId, [...used, { at: now, bytes }]);
      return sized;
    },
    recordBytes(userId, bytes) {
      if (bytes <= 0) return;
      const now = clock();
      byteWindows.set(userId, [...recentBytes(userId, now), { at: now, bytes }]);
    },
    checkBytes(userId, bytes) {
      const now = clock();
      return byteDecision(recentBytes(userId, now), bytes, now);
    },
  };
}
