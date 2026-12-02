/**
 * 음성 변환(STT) 응답 검증 — 웹 쪽 작은 검증 함수(서버 계약 `GET /api/stt/status`·`POST /api/stt`).
 * shared 스키마는 서버 레인 소유라 여기서 최소 형식만 확인한다. 위반이면 null(호출자가 계약 위반으로 처리).
 */

export interface SttStatus {
  readonly available: boolean;
  readonly maxSeconds: number;
  readonly maxBytes: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPositive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** `{ available, max_seconds, max_bytes }` → camelCase. 형식이 다르면 null. */
export function parseSttStatus(body: unknown): SttStatus | null {
  if (!isRecord(body) || typeof body.available !== 'boolean') return null;
  if (!isPositive(body.max_seconds) || !isPositive(body.max_bytes)) return null;
  return { available: body.available, maxSeconds: body.max_seconds, maxBytes: body.max_bytes };
}

/** `{ text }` → 받아쓴 문자열(빈 문자열 가능 = 무음). 형식이 다르면 null. */
export function parseTranscript(body: unknown): string | null {
  return isRecord(body) && typeof body.text === 'string' ? body.text : null;
}
