/** FR-MSG-16 SW 나중에 알림(REMIND-AC-11, TRD §6-2 R3.17): kind:"reminder" 제목 G-159·tag reminder:<id>·탭 URL, kind:"message" 불변, 모르는 키 null. 참고 출처: 일반 관념. */
import { describe, expect, it, vi } from 'vitest';
import { SW_PUSH_COPY, SW_REMINDER_COPY, createPushHandlers, notificationFor, toPushPayload } from '../../src/features/pwa/push-notify.js';
import { pushPayloadSchema } from '../../../../packages/shared/src/push.js';
import { REMINDER_COPY } from '../../src/ui/copy.js';

const CONV = '11111111-1111-4111-8111-111111111111';
const MSG = '22222222-2222-4222-8222-222222222222';
const ROOT = '33333333-3333-4333-8333-333333333333';
const reminder = { v: 1, kind: 'reminder', conversation_id: CONV, message_id: MSG, from_bot: false } as const;

describe('REMIND-AC-11 toPushPayload', () => {
  it('REMIND-AC-11 kind:"reminder"를 받아들인다(키 집합 그대로, shared 스키마와 같은 판정)', () => {
    expect(toPushPayload(reminder)).toEqual(reminder);
    expect(pushPayloadSchema.safeParse(reminder).success).toBe(true);
    expect(toPushPayload({ ...reminder, thread_root_id: ROOT })).toEqual({ ...reminder, thread_root_id: ROOT });
  });

  it('REMIND-AC-11 모르는 kind·모르는 키는 null(shared 스키마도 거부)', () => {
    for (const raw of [{ ...reminder, kind: 'digest' }, { ...reminder, remind_at: '2026-12-07T00:00:00Z' }]) {
      expect(toPushPayload(raw)).toBeNull();
      expect(pushPayloadSchema.safeParse(raw).success).toBe(false);
    }
  });

  it('REMIND-AC-11 kind:"message" 동작 불변', () => {
    const message = { ...reminder, kind: 'message' } as const;
    expect(toPushPayload(message)).toEqual(message);
    expect(notificationFor(toPushPayload(message), null)).toEqual({
      title: SW_PUSH_COPY.title,
      options: { body: SW_PUSH_COPY.body, tag: CONV, data: { url: `/c/${CONV}#message-${MSG}` } },
    });
  });
});

describe('REMIND-AC-11 notificationFor(kind:"reminder")', () => {
  it('REMIND-AC-11 제목 G-159(봇 메시지여도 같음), 본문 미리보기, tag reminder:<id>, 탭 URL = 메시지 알림 규칙', () => {
    const spec = notificationFor(toPushPayload({ ...reminder, from_bot: true, thread_root_id: ROOT }), '다시 볼 글');
    expect(spec).toEqual({
      title: REMINDER_COPY.pushTitle,
      options: { body: '다시 볼 글', tag: `reminder:${MSG}`, data: { url: `/c/${CONV}?thread=${ROOT}#message-${MSG}` } },
    });
  });

  it('REMIND-AC-11 미리보기 실패 → G-160', () => {
    expect(notificationFor(toPushPayload(reminder), null).options.body).toBe(REMINDER_COPY.pushFallback);
  });

  it('REMIND-AC-11 SW 고정 문구는 copy.ts REMINDER_COPY와 같다(sw.js는 copy.ts를 값으로 import하지 못한다)', () => {
    expect(SW_REMINDER_COPY).toEqual({ title: REMINDER_COPY.pushTitle, body: REMINDER_COPY.pushFallback });
  });

  it('REMIND-AC-11 push 이벤트 → showNotification 1회(waitUntil), 대화 tag와 분리', async () => {
    const showNotification = vi.fn(async () => undefined);
    const handlers = createPushHandlers({
      showNotification,
      fetchPreview: async () => null,
      clients: { matchAll: async () => [], openWindow: async () => undefined },
      origin: 'https://oms.test',
    });
    const waits: Promise<unknown>[] = [];
    handlers.onPush({ data: { json: () => reminder }, waitUntil: (p) => void waits.push(p) });
    await Promise.all(waits);
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenCalledWith(REMINDER_COPY.pushTitle, { body: REMINDER_COPY.pushFallback, tag: `reminder:${MSG}`, data: { url: `/c/${CONV}#message-${MSG}` } });
  });
});
