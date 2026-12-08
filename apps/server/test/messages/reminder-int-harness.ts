import type { LightMyRequestResponse } from 'fastify';
import type { ReminderItem, ReminderListResponse } from '../../src/shared.js';
import { createPgMessagesStore, createReminderScheduler, type ReminderDelivery, type ReminderScheduler } from '../../src/modules/messages/index.js';
import { req } from '../conversations/conv-int-harness.js';
import type { PushIntContext, Session } from '../push/push-harness.js';

/** 나중에 알림(FR-MSG-16) int 테스트 공통 호출. 시각은 주입 시계(c.now) 기준. 참고 출처: 일반 관념. */
export const reminderPath = (messageId: string): string => `/api/messages/${messageId}/reminder`;

/** 주입 시계 + offset(ms)의 UTC RFC3339. */
export const inMs = (c: PushIntContext, offsetMs: number): string => new Date(c.now + offsetMs).toISOString();

export const remind = (c: PushIntContext, who: Session, messageId: string, remindAt: string): Promise<LightMyRequestResponse> =>
  req(c.conv.app, 'PUT', reminderPath(messageId), who, { remind_at: remindAt });
export const unremind = (c: PushIntContext, who: Session, messageId: string): Promise<LightMyRequestResponse> => req(c.conv.app, 'DELETE', reminderPath(messageId), who);

export async function reminders(c: PushIntContext, who: Session): Promise<ReminderItem[]> {
  const res = await req(c.conv.app, 'GET', '/api/reminders', who);
  if (res.statusCode !== 200) throw new Error(`reminders 실패: ${res.statusCode}`);
  return res.json<ReminderListResponse>().items;
}

export interface ReminderRow {
  readonly message_id: string;
  readonly remind_at: string;
  readonly fired_at: string | null;
}

/** 그 사용자의 알림 행 전체(숨은 행 포함), message_id 순. */
export async function reminderRows(c: PushIntContext, userId: string): Promise<ReminderRow[]> {
  const res = await c.conv.schema.pool.query<{ message_id: string; remind_at: Date; fired_at: Date | null }>(
    'SELECT message_id, remind_at, fired_at FROM message_reminders WHERE user_id = $1 ORDER BY message_id',
    [userId],
  );
  return res.rows.map((r) => ({ message_id: r.message_id, remind_at: r.remind_at.toISOString(), fired_at: r.fired_at?.toISOString() ?? null }));
}

/** 같은 테스트 스키마 풀 위의 스케줄러(주입 시계). notify 기본값은 호출 기록만. */
export function scheduler(c: PushIntContext, notify?: (userId: string, message: ReminderDelivery) => void): { readonly s: ReminderScheduler; readonly calls: { userId: string; message: ReminderDelivery }[] } {
  const store = createPgMessagesStore(c.conv.schema.pool).reminders;
  if (store === undefined) throw new Error('reminders 저장소 없음');
  const calls: { userId: string; message: ReminderDelivery }[] = [];
  const s = createReminderScheduler({
    store,
    clock: () => c.now,
    notify: (userId, message) => {
      calls.push({ userId, message });
      notify?.(userId, message);
    },
  });
  return { s, calls };
}
