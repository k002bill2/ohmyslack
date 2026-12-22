/**
 * 진행 현황 칸반 보기 순수 함수(UI_STATES §2-24-23) — 요청 > 레인 묶기·칸 배정(요청 → 레인 → 완료 → 실패)·메타 문구. 시계 주입.
 * 웹 전용 묶기(계약 변경 0): 요청 = id가 '%' + link.message_id인 항목, 레인 = 나머지(link.message_id로 요청에 붙임).
 */
import type { StatusBoardItemView } from '../../data';
import { STATUS_BOARD_COPY } from '../../ui/copy.js';

type ItemState = StatusBoardItemView['state'];
type ItemLink = NonNullable<StatusBoardItemView['link']>;

const MINUTE = 60_000;

/** 한 행의 레인 칸 배정 — 요청 행과 요청 미연결 행이 같은 규칙을 쓴다. */
export interface StageLanes {
  /** 모든 레인(started_at 오름차순, 시작 없음은 뒤). */
  readonly lanes: readonly StatusBoardItemView[];
  /** 「레인」 칸: running·queued·waiting·attention. */
  readonly running: readonly StatusBoardItemView[];
  /** 「완료」 칸: done. */
  readonly done: readonly StatusBoardItemView[];
  /** 「실패」 칸: failed(끝 시각 유무와 무관). */
  readonly failed: readonly StatusBoardItemView[];
}

export interface StageRequest extends StageLanes {
  /** 행 키 = 요청 항목 id, 종결된 요청은 `closed:{root}`(포커스 추적 data-status-item). */
  readonly key: string;
  readonly root: string;
  /** 열린 요청 항목. 종결된 요청(요청 항목 없음)은 null. */
  readonly item: StatusBoardItemView | null;
  readonly link: ItemLink;
  readonly kind: 'open' | 'closed';
  /** 행 글리프 = 요청 state, 종결된 요청은 레인 롤업. */
  readonly state: ItemState;
  readonly start: number | undefined;
  readonly startSource: 'request' | 'lanes' | 'none';
}

/** 「요청 미연결」 행(link.message_id 없는 레인). 요청·link·행 키가 없어 requests와 섞지 않는다. */
export interface StageUnlinked extends StageLanes {
  /** 행 글리프 = 레인 롤업(종결된 요청과 같음). */
  readonly state: ItemState;
}

export interface StageGroups {
  readonly requests: readonly StageRequest[];
  /** 미연결 레인이 없으면 null(행 없음). */
  readonly unlinked: StageUnlinked | null;
}

const ms = (iso: string | undefined): number | undefined => (iso === undefined ? undefined : Date.parse(iso));

export const isRequestItem = (item: StatusBoardItemView): boolean => item.link?.messageId !== undefined && item.id === `%${item.link.messageId}`;

/** 끝난 레인 = done(완료 칸)·failed(실패 칸, 끝 시각 유무와 무관), 나머지는 레인 칸. */
export const isEndedLane = (lane: StatusBoardItemView): boolean => lane.state === 'done' || lane.state === 'failed';

/** 종결된 요청·요청 미연결 행 글리프: failed > attention > (열린 레인 있음) running > done. */
export function rollup(lanes: readonly StatusBoardItemView[]): ItemState {
  const states = lanes.map((l) => l.state);
  if (states.includes('failed')) return 'failed';
  if (states.includes('attention')) return 'attention';
  if (states.length === 0 || states.some((s) => s !== 'done')) return 'running';
  return 'done';
}

const byStart = (a: StatusBoardItemView, b: StatusBoardItemView) => (ms(a.startedAt) ?? Infinity) - (ms(b.startedAt) ?? Infinity);

function splitLanes(items: readonly StatusBoardItemView[]): StageLanes {
  const lanes = [...items].sort(byStart);
  return {
    lanes: Object.freeze(lanes),
    running: Object.freeze(lanes.filter((l) => !isEndedLane(l))),
    done: Object.freeze(lanes.filter((l) => l.state === 'done')),
    failed: Object.freeze(lanes.filter((l) => l.state === 'failed')),
  };
}

interface Draft {
  readonly key: string;
  readonly root: string;
  readonly item: StatusBoardItemView | null;
  readonly link: ItemLink;
  readonly lanes: StatusBoardItemView[];
}

function decorate(g: Draft): StageRequest {
  const split = splitLanes(g.lanes);
  const { lanes } = split;
  const own = ms(g.item?.startedAt);
  const starts = lanes.map((l) => ms(l.startedAt)).filter((s): s is number => s !== undefined);
  const first = starts.length > 0 ? Math.min(...starts) : undefined;
  return Object.freeze({
    key: g.key,
    root: g.root,
    item: g.item,
    link: g.link,
    kind: g.item === null ? 'closed' : 'open',
    state: g.item === null ? rollup(lanes) : g.item.state,
    ...split,
    start: own ?? first,
    startSource: own !== undefined ? 'request' : first !== undefined ? 'lanes' : 'none',
  });
}

/** 요청 > 레인 묶기: 열린 요청(items 첫 등장 순) → 종결된 요청(요청 항목 없는 루트, 첫 등장 순) → 요청 미연결(link.message_id 없음, 마지막 행 1개). */
export function groupStages(items: readonly StatusBoardItemView[]): StageGroups {
  const open = new Map<string, Draft>();
  const closed = new Map<string, Draft>();
  const unlinked: StatusBoardItemView[] = [];
  for (const it of items) {
    const root = it.link?.messageId;
    if (isRequestItem(it) && it.link !== undefined && root !== undefined) open.set(root, { key: it.id, root, item: it, link: it.link, lanes: [] });
  }
  for (const it of items) {
    if (isRequestItem(it)) continue;
    const root = it.link?.messageId;
    if (it.link === undefined || root === undefined) {
      unlinked.push(it);
      continue;
    }
    const target = open.get(root) ?? closed.get(root) ?? { key: `closed:${root}`, root, item: null, link: it.link, lanes: [] };
    if (!open.has(root)) closed.set(root, target);
    target.lanes.push(it);
  }
  return Object.freeze({
    requests: Object.freeze([...open.values(), ...closed.values()].map(decorate)),
    unlinked: unlinked.length === 0 ? null : Object.freeze({ ...splitLanes(unlinked), state: rollup(unlinked) }),
  });
}

/** 칸반 보기의 행 키 렌더 순서(STF3 「다음 행」 판정 — 화면 순서와 같게): 요청 → 레인 칸 → 완료 칸 → 실패 칸, 마지막 요청 미연결 행도 레인 → 완료 → 실패(행 머리는 포커스 대상이 아니라 키 없음). */
export function stageOrder(items: readonly StatusBoardItemView[]): readonly string[] {
  const g = groupStages(items);
  const laneIds = (r: StageLanes) => [...r.running, ...r.done, ...r.failed].map((l) => l.id);
  return [...g.requests.flatMap((r) => [r.key, ...laneIds(r)]), ...(g.unlinked === null ? [] : laneIds(g.unlinked))];
}

const timeFormat = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const timeText = (x: number): string => timeFormat.format(new Date(x));
const DAY_PART = /^오[전후] /u;

/** 소요 표기: 「1분 미만」·「n분」·「h시간 m분」. */
export function duration(span: number): string {
  const m = Math.max(0, Math.floor(span / MINUTE));
  if (m < 1) return STATUS_BOARD_COPY.durationUnderMinute;
  return m < 60 ? STATUS_BOARD_COPY.durationMinutes(m) : STATUS_BOARD_COPY.durationHours(Math.floor(m / 60), m % 60);
}

/** 범위 끝 시각: 오전/오후가 시작과 같으면 뗀다(「오후 9:58–10:13」). */
function rangeEnd(start: number, end: number): string {
  const s = timeText(start);
  const e = timeText(end);
  return s.slice(0, 2) === e.slice(0, 2) ? e.replace(DAY_PART, '') : e;
}

/**
 * 레인 메타 줄(G-284, 보이는 텍스트 = 접근 설명). clock = 표시 시계(끊김이면 updated_at — 경과가 멈춘다).
 * queued → 「시작 전」 · done/failed → 「{시작}–{끝} · {d}」 · 진행 → 「{시작} 시작 · {d} 경과」 · 빠진 시각은 아는 것만.
 */
export function laneMeta(lane: StatusBoardItemView, clock: number): string {
  const c = STATUS_BOARD_COPY;
  if (lane.state === 'queued') return c.laneNotStarted;
  const start = ms(lane.startedAt);
  const end = ms(lane.endedAt);
  if (isEndedLane(lane)) {
    if (start !== undefined && end !== undefined) return c.laneRange(timeText(start), rangeEnd(start, end), duration(end - start));
    if (end !== undefined) return c.endedAt(timeText(end));
    return start === undefined ? c.startUnknown : c.laneStarted(timeText(start));
  }
  if (start === undefined) return c.startUnknown;
  return [c.laneStarted(timeText(start)), c.elapsed(duration(clock - start))].join(c.metaSeparator);
}

/** 요청 메타 줄(G-285): started_at → 「{t} 접수 · {d} 경과」, 레인에서 추정 → 「첫 레인 {t} 기준」, 없음 → 「시작 시각 없음」. */
export function requestMeta(req: StageRequest, clock: number): string {
  const c = STATUS_BOARD_COPY;
  if (req.start === undefined) return c.startUnknown;
  if (req.startSource === 'lanes') return c.firstLaneFrom(timeText(req.start));
  return [c.requestReceived(timeText(req.start)), c.elapsed(duration(clock - req.start))].join(c.metaSeparator);
}
