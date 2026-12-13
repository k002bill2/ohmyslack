/**
 * 진행 현황 파생 값(UI_STATES §2-24-1) — 사이드바 배지·화면·(2단계) 레이어가 같은 값을 쓴다. 순수 함수, `now` 주입.
 */
import { STATUS_BOARD_OPEN_STATES, STATUS_BOARD_STALE_MS } from '../../../../../packages/shared/src/status-board.js';
import type { StatusBoardItemView, StatusBoardView } from '../../data';
import { STATUS_BOARD_COPY } from '../../ui/copy.js';
import { isToday } from '../reminders';

/** 표시 시계 간격(웹 상수 ★, §2-24-1) — 상대 시각·끊김 재계산만, 요청 0. */
export const STATUS_BOARD_TICK_MS = 60_000;
/** 낭독 묶기 간격(웹 상수 ★, §2-24-7). */
export const STATUS_BOARD_ANNOUNCE_MIN_MS = 15_000;

export interface StatusSummary {
  /** 미완료(`STATUS_BOARD_OPEN_STATES`) 항목 수 합. */
  readonly open: number;
  /** 그중 `failed`·`attention` 수. */
  readonly alert: number;
  readonly boards: number;
}

const OPEN: ReadonlySet<string> = new Set(STATUS_BOARD_OPEN_STATES);
export const isOpenItem = (item: StatusBoardItemView): boolean => OPEN.has(item.state);
const isAlertItem = (item: StatusBoardItemView): boolean => item.state === 'failed' || item.state === 'attention';

export function summarize(boards: readonly StatusBoardView[]): StatusSummary {
  const items = boards.flatMap((b) => b.items);
  return Object.freeze({ open: items.filter(isOpenItem).length, alert: items.filter(isAlertItem).length, boards: boards.length });
}

const collator = new Intl.Collator('ko');

/** 상태판 순서(★ ST7): `title` 한국어 정렬 → 같으면 `bot_user_id`. title이 바뀔 때만 순서가 바뀐다. */
export function sortBoards(boards: readonly StatusBoardView[]): readonly StatusBoardView[] {
  return [...boards].sort((a, b) => collator.compare(a.title, b.title) || (a.botUserId < b.botUserId ? -1 : a.botUserId > b.botUserId ? 1 : 0));
}

export interface ItemGroup {
  readonly group: string;
  readonly items: readonly StatusBoardItemView[];
}

/** group 순서 = items 첫 등장 순서, 행 순서 = items 순서 그대로(계약 §2). */
export function groupItems(items: readonly StatusBoardItemView[]): readonly ItemGroup[] {
  const order = [...new Set(items.map((i) => i.group))];
  return order.map((group) => Object.freeze({ group, items: items.filter((i) => i.group === group) }));
}

/** 끊김 판정: `now − updated_at > STATUS_BOARD_STALE_MS`. */
export function isPastStale(board: StatusBoardView, now: number): boolean {
  return now - Date.parse(board.updatedAt) > STATUS_BOARD_STALE_MS;
}

/** 끊김 경과 분(끊김 줄 문장 — 진입 때 값으로 고정). */
export function staleMinutes(board: StatusBoardView, now: number): number {
  return Math.max(0, Math.floor((now - Date.parse(board.updatedAt)) / 60_000));
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const dateFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const dateTimeFormat = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fullFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'medium' });

/** 전체 시각(`title` 속성). */
export const fullTime = (iso: string): string => fullFormat.format(new Date(iso));

/** G-256 상태판 머리 「n분 전 갱신」. */
export function updatedText(updatedAt: string, now: number): string {
  const diff = Math.max(0, now - Date.parse(updatedAt));
  if (diff < MINUTE) return STATUS_BOARD_COPY.updatedNow;
  if (diff < HOUR) return STATUS_BOARD_COPY.updatedMinutes(Math.floor(diff / MINUTE));
  if (diff < DAY) return STATUS_BOARD_COPY.updatedHours(Math.floor(diff / HOUR));
  return STATUS_BOARD_COPY.updatedDate(dateFormat.format(new Date(updatedAt)));
}

/** G-259 행 시각: 미완료 + started_at → 경과, done + ended_at → 종료 시각, 아니면 null(빈 칸). */
export function itemTime(item: StatusBoardItemView, now: number): { readonly text: string; readonly iso: string } | null {
  if (isOpenItem(item)) {
    if (item.startedAt === undefined) return null;
    const diff = now - Date.parse(item.startedAt);
    if (diff < MINUTE) return { text: STATUS_BOARD_COPY.elapsedJustNow, iso: item.startedAt };
    const minutes = Math.floor(diff / MINUTE);
    const text = minutes < 60 ? STATUS_BOARD_COPY.elapsedMinutes(minutes) : STATUS_BOARD_COPY.elapsedHours(Math.floor(minutes / 60), minutes % 60);
    return { text, iso: item.startedAt };
  }
  if (item.endedAt === undefined) return null;
  const ended = new Date(item.endedAt);
  const time = isToday(ended, new Date(now)) ? timeFormat.format(ended) : dateTimeFormat.format(ended);
  return { text: STATUS_BOARD_COPY.endedAt(time), iso: item.endedAt };
}
