import { z } from 'zod';

/** 저장 목록 키셋 위치: saved_at(에포크 마이크로초, 10진 문자열)과 message_id. 정렬 saved_at DESC, message_id DESC. */
export interface SavedCursorKey {
  readonly savedAtMicros: string;
  readonly messageId: string;
}

/** 9999-12-31T23:59:59.999999Z의 에포크 마이크로초 — SQL timestamptz·bigint 연산이 넘치지 않는 상한(SEC-r1 P2). */
const SAVED_AT_MICROS_MAX = 253402300799999999n;

const keySchema = z.object({ savedAtMicros: z.string().regex(/^\d{1,19}$/), messageId: z.uuid() });

/** 불투명 cursor(base64url). 내용은 계약이 아니다 — 클라이언트는 받은 값을 그대로 돌려준다. */
export function encodeSavedCursor(key: SavedCursorKey): string {
  return Buffer.from(`${key.savedAtMicros}:${key.messageId}`, 'utf8').toString('base64url');
}

/** 형식 밖이면 undefined(→ 400). */
export function decodeSavedCursor(token: string): SavedCursorKey | undefined {
  if (token.length === 0 || token.length > 200 || !/^[A-Za-z0-9_-]+$/.test(token)) return undefined;
  const [savedAtMicros, messageId, ...rest] = Buffer.from(token, 'base64url').toString('utf8').split(':');
  if (rest.length > 0) return undefined;
  const parsed = keySchema.safeParse({ savedAtMicros, messageId });
  if (!parsed.success || BigInt(parsed.data.savedAtMicros) > SAVED_AT_MICROS_MAX) return undefined;
  return { savedAtMicros: parsed.data.savedAtMicros, messageId: parsed.data.messageId.toLowerCase() };
}
