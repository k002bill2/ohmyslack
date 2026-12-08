/** CMP-41 시각 선택지 → 절대 시각(UI_STATES §2-20-3, REMIND-AC-02). 테스트 TZ는 Asia/Seoul 고정(vite.config.ts). 참고 출처: 일반 관념. */
import { describe, expect, it } from 'vitest';
import { REMINDER_MAX_AHEAD_MS, REMINDER_MIN_LEAD_MS } from '../../../../packages/shared/src/reminders.js';
import {
  REMINDER_PRESETS,
  formatReminderAt,
  isPastReminder,
  parseLocalInput,
  reminderRange,
  reminderTime,
  toLocalInput,
} from '../../src/features/reminders/index.js';

/** 2026-12-07 15:00 KST(월). */
const NOW = new Date('2026-12-07T06:00:00Z');

describe('REMIND-AC-02 reminderTime (TZ Asia/Seoul)', () => {
  it('REMIND-AC-02 선택지 4개 + 직접 선택 순서', () => {
    expect(REMINDER_PRESETS).toEqual(['min20', 'hour1', 'hour3', 'tomorrow9']);
  });

  it('REMIND-AC-02 20분·1시간·3시간 뒤는 지금 기준 더하기', () => {
    expect(reminderTime('min20', NOW).toISOString()).toBe('2026-12-07T06:20:00.000Z');
    expect(reminderTime('hour1', NOW).toISOString()).toBe('2026-12-07T07:00:00.000Z');
    expect(reminderTime('hour3', NOW).toISOString()).toBe('2026-12-07T09:00:00.000Z');
  });

  it('REMIND-AC-02 내일 오전 9시 = 다음 날 09:00 KST(UTC 00:00)', () => {
    expect(reminderTime('tomorrow9', NOW).toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  it.each([
    ['00:00', '2026-12-06T15:00:00Z'],
    ['08:59', '2026-12-06T23:59:00Z'],
    ['09:00', '2026-12-07T00:00:00Z'],
    ['23:59', '2026-12-07T14:59:00Z'],
  ])('REMIND-AC-02 지금이 12월 7일 %s KST여도 「내일」은 12월 8일 09:00', (_label, now) => {
    expect(reminderTime('tomorrow9', new Date(now)).toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  it('REMIND-AC-02 월말·연말을 넘긴다', () => {
    expect(reminderTime('tomorrow9', new Date('2026-12-31T05:00:00Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('REMIND-AC-02 표시 시각(Intl ko-KR, 기기 시간대)', () => {
  it('REMIND-AC-02 오늘이면 시각만, 다른 날이면 날짜 포함', () => {
    expect(formatReminderAt('2026-12-07T07:20:00Z', NOW)).toBe('오후 4:20');
    expect(formatReminderAt('2026-12-08T00:00:00Z', NOW)).toBe('12월 8일 오전 9:00');
  });

  it('REMIND-AC-02 지난 알림 = fired_at 있음 또는 remind_at ≤ 지금', () => {
    expect(isPastReminder({ remindAt: '2026-12-07T07:00:00Z', firedAt: null }, NOW)).toBe(false);
    expect(isPastReminder({ remindAt: '2026-12-07T06:00:00Z', firedAt: null }, NOW)).toBe(true);
    expect(isPastReminder({ remindAt: '2026-12-08T00:00:00Z', firedAt: '2026-12-07T05:00:00Z' }, NOW)).toBe(true);
  });
});

describe('REMIND-AC-03 직접 선택 범위(TRD 상수)', () => {
  it('REMIND-AC-03 min = 지금 +1분(분 올림), max = 지금 +30일', () => {
    const range = reminderRange(new Date('2026-12-07T06:00:30Z'));
    expect(range.min.getTime()).toBe(Date.parse('2026-12-07T06:02:00Z'));
    expect(range.min.getTime() - Date.parse('2026-12-07T06:00:30Z')).toBeGreaterThanOrEqual(REMINDER_MIN_LEAD_MS);
    expect(range.max.getTime()).toBe(Date.parse('2026-12-07T06:00:30Z') + REMINDER_MAX_AHEAD_MS);
  });

  it('REMIND-AC-03 datetime-local 값은 기기 시간대 벽시계 문자열', () => {
    expect(toLocalInput(new Date('2026-12-07T07:20:00Z'))).toBe('2026-12-07T16:20');
    expect(parseLocalInput('2026-12-07T16:20')?.toISOString()).toBe('2026-12-07T07:20:00.000Z');
    expect(parseLocalInput('')).toBeNull();
    expect(parseLocalInput('2026-13-40T99:99')).toBeNull();
  });
});
