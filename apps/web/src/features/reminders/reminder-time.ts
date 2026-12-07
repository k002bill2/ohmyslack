/**
 * 「나중에 알림」 선택지 → 절대 시각(UI_STATES §2-20-3). 시간대 계산은 웹(기기 시간대)이 하고 서버에는 UTC 절대 시각만 보낸다(TRD R3.17).
 * 범위 수치는 shared 상수(TRD §5)가 정본 — 여기서 새로 정하지 않는다.
 */
import { REMINDER_MAX_AHEAD_MS, REMINDER_MIN_LEAD_MS } from '../../../../../packages/shared/src/reminders.js';
import type { ReminderMark } from '../../data/index.js';

/** 「직접 선택」 외 선택지(표시 순서). */
export const REMINDER_PRESETS = Object.freeze(['min20', 'hour1', 'hour3', 'tomorrow9'] as const);
export type ReminderPreset = (typeof REMINDER_PRESETS)[number];
export type ReminderChoice = ReminderPreset | 'custom';

const MINUTE_MS = 60_000;
const PRESET_MINUTES: Readonly<Record<Exclude<ReminderPreset, 'tomorrow9'>, number>> = Object.freeze({ min20: 20, hour1: 60, hour3: 180 });
/** 「내일 오전 9시」의 시(기기 시간대). 선택지 문구와 같은 값. */
const TOMORROW_HOUR = 9;

/** 선택지 → 절대 시각. 「내일 오전 9시」는 지금이 00:00–08:59여도 다음 날 09:00(문구대로). */
export function reminderTime(choice: ReminderPreset, now: Date): Date {
  if (choice === 'tomorrow9') return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, TOMORROW_HOUR, 0, 0, 0);
  return new Date(now.getTime() + PRESET_MINUTES[choice] * MINUTE_MS);
}

/** 「직접 선택」 허용 범위: 지금 + 하한(분 단위로 올림 — 입력은 분 단위라 내림하면 하한 아래가 된다) ~ 지금 + 상한. */
export function reminderRange(now: Date): { readonly min: Date; readonly max: Date } {
  const lead = now.getTime() + REMINDER_MIN_LEAD_MS;
  return { min: new Date(Math.ceil(lead / MINUTE_MS) * MINUTE_MS), max: new Date(now.getTime() + REMINDER_MAX_AHEAD_MS) };
}

/** 범위 안(경계 포함)인가. */
export function inReminderRange(at: Date, now: Date): boolean {
  const t = at.getTime();
  return t >= now.getTime() + REMINDER_MIN_LEAD_MS && t <= now.getTime() + REMINDER_MAX_AHEAD_MS;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Date → `datetime-local` 값(기기 시간대 벽시계 `YYYY-MM-DDTHH:mm`). */
export function toLocalInput(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** `datetime-local` 값 → Date(기기 시간대). 형식 밖·존재하지 않는 날짜면 null. */
export function parseLocalInput(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (m === null) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [number, number, number, number, number];
  const at = new Date(year, month - 1, day, hour, minute, 0, 0);
  const same = at.getFullYear() === year && at.getMonth() === month - 1 && at.getDate() === day && at.getHours() === hour && at.getMinutes() === minute;
  return same ? at : null;
}

const TIME = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const DATE_TIME = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** 오늘(기기 시간대)이면 「오후 4:20」, 다른 날이면 「12월 7일 오전 9:00」. */
export function formatReminderAt(at: string | Date, now: Date): string {
  const date = typeof at === 'string' ? new Date(at) : at;
  return sameDay(date, now) ? TIME.format(date) : DATE_TIME.format(date);
}

/** 같은 날인가(Dialog 선택지 줄의 「오늘」 접두용). */
export function isToday(at: Date, now: Date): boolean {
  return sameDay(at, now);
}

/** 지난 알림(G-167): `fired_at` 있음 또는 `remind_at` ≤ 지금. */
export function isPastReminder(mark: ReminderMark, now: Date): boolean {
  return mark.firedAt !== null || Date.parse(mark.remindAt) <= now.getTime();
}
