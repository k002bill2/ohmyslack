import { z } from 'zod';
import { savedItemSchema } from './saved.js';

/**
 * 「나중에 알림」 계약(정본: TRD §2 `message_reminders`, §3 reminder routes, §5 상한, §6-2 payload `kind:"reminder"`, §6-4 스케줄러, PRD FR-MSG-16).
 * 알림은 **사용자 개인 상태**다: 공유 집계·`conversation_changes`·sync·WS 프레임에 싣지 않는다.
 * 웹은 시작·재연결 복귀·목록 화면 열기·앱이 다시 보일 때 `GET /api/reminders`로 표지·목록을 맞춘다.
 */

/** 사용자별 알림 상한(TRD §5, 지난 알림 포함 전체 행). 새 알림이 이 수 이상이면 409 `reminder_limit`. 기존 행 시각 바꾸기는 허용. */
export const REMINDER_MAX_PER_USER = 200;

/** 사람 계정별 알림 쓰기(걸기·바꾸기·지우기, 변화 없는 멱등 요청 포함) 상한(TRD §5, 메모리 60초 창, 버킷 `reminder`). 초과 429 `rate_limited`. */
export const REMINDER_WRITES_PER_MINUTE = 60;

/** 알림 시각 하한: 서버 시각 + 60초 이상(TRD §5). 미만이면 400 `invalid_reminder_time`. */
export const REMINDER_MIN_LEAD_MS = 60_000;

/** 알림 시각 상한: 서버 시각 + 30일 이하(TRD §5). 초과면 400 `invalid_reminder_time`. */
export const REMINDER_MAX_AHEAD_MS = 2_592_000_000;

/** 스케줄러 스캔 주기(TRD §6-4). 기동 즉시 1회 + 이 주기마다. */
export const REMINDER_SCAN_INTERVAL_MS = 30_000;

/** 스캔 1회 선점 상한(TRD §6-4). */
export const REMINDER_CLAIM_BATCH = 50;

/** 늦은 발송 상한(TRD §6-4 ⑤): 예정 시각에서 이 시간보다 늦으면 푸시 없이 `fired_at`만 기록한다. */
export const REMINDER_LATE_PUSH_MAX_MS = 43_200_000;

/** `PUT /api/messages/{id}/reminder` 본문. `remind_at`은 UTC RFC3339(`Z`) 절대 시각 — 시간대 계산은 웹이 한다. */
export const reminderWriteRequestSchema = z.object({
  remind_at: z.iso.datetime(),
});

export type ReminderWriteRequest = z.infer<typeof reminderWriteRequestSchema>;

/** `PUT|DELETE /api/messages/{id}/reminder` 200 응답. 지운 상태면 remind_at·fired_at 모두 null. */
export const reminderWriteResponseSchema = z.object({
  message_id: z.uuid(),
  remind_at: z.string().nullable(),
  fired_at: z.string().nullable(),
});

export type ReminderWriteResponse = z.infer<typeof reminderWriteResponseSchema>;

/** 알림 목록 1항목 = 저장 목록 항목에서 saved_at을 빼고 remind_at·fired_at을 더한 것(TRD §3). fired_at null = 예정, 값 = 지난 알림. */
export const reminderItemSchema = savedItemSchema.omit({ saved_at: true }).extend({
  remind_at: z.string(),
  fired_at: z.string().nullable(),
});

export type ReminderItem = z.infer<typeof reminderItemSchema>;

/** `GET /api/reminders`: remind_at 오름차순(동률 message_id 오름차순), 최대 REMINDER_MAX_PER_USER개 — 페이지 없음. */
export const reminderListResponseSchema = z.object({
  items: z.array(reminderItemSchema).max(REMINDER_MAX_PER_USER),
});

export type ReminderListResponse = z.infer<typeof reminderListResponseSchema>;
