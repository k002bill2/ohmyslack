import { describe, expect, it } from 'vitest';
import { decodeSavedCursor, encodeSavedCursor } from '../../src/modules/messages/saved-cursor.js';

describe('저장 목록 cursor', () => {
  it('FR-MSG-12 cursor는 (saved_at 마이크로초, message_id) 왕복이 정확하고 형식 밖 값은 undefined', () => {
    const key = { savedAtMicros: '1764633600123456', messageId: '11111111-1111-4111-8111-111111111111' };
    const token = encodeSavedCursor(key);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeSavedCursor(token)).toEqual(key);
    for (const bad of ['', 'garbage', Buffer.from('x:y').toString('base64url'), Buffer.from('12:not-uuid').toString('base64url'), Buffer.from('-1:11111111-1111-4111-8111-111111111111').toString('base64url'), 'a'.repeat(300)]) {
      expect(decodeSavedCursor(bad)).toBeUndefined();
    }
  });
});
