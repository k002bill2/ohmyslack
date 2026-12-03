import { CONVERSATION_DESIGN_COPY as COPY } from '../../ui/copy.js';

const DAY = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });
const WEEKDAY = new Intl.DateTimeFormat('ko-KR', { weekday: 'long' });
/** R4 시안 「오늘 11월 8일 일요일」: 상대 날짜(오늘·어제) 옆에는 월·일까지 보인다. */
const MONTH_DAY_WEEKDAY = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });

/** `Intl.DateTimeFormat('ko-KR')` 기준 `YYYY-MM-DD`(UI_STATES §2-4 CMP-10, D §7-5). */
export function dayKey(date: Date): string {
  const parts = DAY.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** CMP-10 표시 문구: 「오늘」 / 「어제」 / `YYYY-MM-DD`. */
export function dateSeparatorText(at: Date, now: Date): string {
  const key = dayKey(at);
  if (key === dayKey(now)) return COPY.today;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return key === dayKey(yesterday) ? COPY.yesterday : key;
}

export interface DateSeparatorProps {
  /** 그 날 첫 메시지의 ISO 시각. */
  readonly at: string;
  /** 기준 시각(테스트 주입용, 기본 현재). */
  readonly now?: Date;
}

/** CMP-10 DateSeparator(시안 01·05): 가로선 + 가운데 알약(날짜 + 요일 보조). 선은 CSS 의사 요소. 목록(`ul`) 안에 들어가는 항목. */
export function DateSeparator({ at, now = new Date() }: DateSeparatorProps) {
  const date = new Date(at);
  const label = dateSeparatorText(date, now);
  // `YYYY-MM-DD` 라벨에는 날짜가 이미 있으므로 요일만 덧붙인다.
  const relative = label === COPY.today || label === COPY.yesterday;
  const weekday = (relative ? MONTH_DAY_WEEKDAY : WEEKDAY).format(date);
  return (
    <li className="date-separator" role="separator" aria-label={`${label} ${weekday}`}>
      <span className="date-separator-pill">
        <span className="date-separator-day">{label}</span>
        <span className="date-separator-weekday">{weekday}</span>
      </span>
    </li>
  );
}

/**
 * CMP-09 NewMessagesDivider(시안 01): 빨간 알약 라벨 + 선. 위치 판정은 목록(MessageList) 책임(UI_STATES §2-4).
 * `more`: 이어 받기 상한이라 첫 미읽음이 받은 원문보다 더 위에 있다 — 문구만 바꾼다(COPY_GAPS G-138).
 */
export function NewMessagesDivider({ more = false }: { readonly more?: boolean } = {}) {
  const label = more ? COPY.newMessagesMore : COPY.newMessages;
  return (
    <li className="new-messages-divider" role="separator" aria-label={label}>
      <span className="new-messages-label">{label}</span>
    </li>
  );
}
