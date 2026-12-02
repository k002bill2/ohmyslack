import { describe, expect, it } from 'vitest';
import { wsServerFrameSchema } from '../src/realtime.js';
import {
  SAVED_MAX_PER_USER,
  SAVED_PAGE_LIMIT_DEFAULT,
  SAVED_PAGE_LIMIT_MAX,
  savedChangedFrameSchema,
  savedIdsResponseSchema,
  savedListQuerySchema,
  savedWriteResponseSchema,
} from '../src/saved.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('저장 계약', () => {
  it('FR-MSG-12 상수 관계·쓰기 응답·WS saved.changed 프레임·ids 상한·목록 쿼리 검증', () => {
    expect(SAVED_PAGE_LIMIT_DEFAULT).toBeLessThanOrEqual(SAVED_PAGE_LIMIT_MAX);
    expect(SAVED_PAGE_LIMIT_MAX).toBeLessThan(SAVED_MAX_PER_USER);
    expect(savedWriteResponseSchema.parse({ message_id: ID, saved: false, saved_at: null }).saved).toBe(false);
    const frame = { type: 'saved.changed', message_id: ID, saved: true, saved_at: '2026-12-02T00:00:00.000Z' };
    expect(savedChangedFrameSchema.parse(frame)).toEqual(frame);
    expect(wsServerFrameSchema.parse(frame)).toEqual(frame);
    expect(savedIdsResponseSchema.safeParse({ message_ids: Array.from({ length: SAVED_MAX_PER_USER + 1 }, () => ID) }).success).toBe(false);
    expect(savedListQuerySchema.parse({ limit: '5' }).limit).toBe(5);
    expect(savedListQuerySchema.safeParse({ limit: String(SAVED_PAGE_LIMIT_MAX + 1) }).success).toBe(false);
    expect(savedListQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
  });
});
