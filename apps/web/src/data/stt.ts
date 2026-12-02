/**
 * 음성 변환(STT) 응답 검증 — 서버 계약 `GET /api/stt/status`·`POST /api/stt`.
 * 계약은 shared zod 스키마가 단일 정의(B5)라 여기서는 그 `safeParse()`만 쓴다. 위반이면 null(호출자가 계약 위반으로 처리).
 */
import { sttStatusResponseSchema, sttTranscriptResponseSchema } from '../../../../packages/shared/src/stt.js';

export interface SttStatus {
  readonly available: boolean;
  readonly maxSeconds: number;
  readonly maxBytes: number;
}

/** `{ available, max_seconds, max_bytes }` → camelCase. 형식이 다르면 null. */
export function parseSttStatus(body: unknown): SttStatus | null {
  const parsed = sttStatusResponseSchema.safeParse(body);
  if (!parsed.success) return null;
  return { available: parsed.data.available, maxSeconds: parsed.data.max_seconds, maxBytes: parsed.data.max_bytes };
}

/** `{ text }` → 받아쓴 문자열(빈 문자열 가능 = 무음). 형식이 다르면 null. */
export function parseTranscript(body: unknown): string | null {
  const parsed = sttTranscriptResponseSchema.safeParse(body);
  return parsed.success ? parsed.data.text : null;
}
