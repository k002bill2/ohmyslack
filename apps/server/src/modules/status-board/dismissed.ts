import { STATUS_BOARD_DISMISS_TTL_MS, STATUS_BOARD_DISMISSED_MAX, statusBoardPutRequestSchema, type StatusBoardPutRequest } from '../../shared.js';
import { statusBoardContentKey } from './normalize.js';

/**
 * 소유자 「확인」(dismiss) 보류 계산(정본: TRD §2 `_dismissed`·§3 dismiss 라우트·PUT 처리 순서·§5 상한·TTL, ADR-008 개정).
 * 보류 목록은 저장 doc jsonb의 예약 최상위 키에 `[{id, at}]`로 둔다(마이그레이션 0). 읽기 경로는 반드시 이 키를 지운다 —
 * shared `statusBoardSchema`가 strict라 남기면 파싱이 실패하고, 봇 PUT 본문에 이 키가 오면 strict 스키마가 400으로 막는다.
 * 모두 순수 함수 — 저장소가 잠근 행의 doc을 넘기면 다음 doc을 돌려준다.
 */
export const DISMISSED_KEY = '_dismissed';

export interface PendingDismiss {
  readonly id: string;
  /** 소유자가 확인한 서버 시각(ISO). TTL 기준. */
  readonly at: string;
}

type Items = StatusBoardPutRequest['items'];
type Doc = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Doc => value !== null && typeof value === 'object' && !Array.isArray(value);

const isPending = (value: unknown): value is PendingDismiss =>
  isRecord(value) && typeof value.id === 'string' && typeof value.at === 'string' && !Number.isNaN(Date.parse(value.at));

/** 저장 doc의 보류 목록(형식이 어긋난 원소는 버린다). */
export function pendingOf(doc: unknown): readonly PendingDismiss[] {
  const raw = isRecord(doc) ? doc[DISMISSED_KEY] : undefined;
  return Array.isArray(raw) ? raw.filter(isPending).map((p) => ({ id: p.id, at: p.at })) : [];
}

/** 읽기 경로(toBoard·GET·프레임·PUT 응답의 board)용 — 예약 키를 뺀 새 객체. */
export function withoutReserved(doc: unknown): Record<string, unknown> {
  if (!isRecord(doc)) return {};
  return Object.fromEntries(Object.entries(doc).filter(([key]) => key !== DISMISSED_KEY));
}

const withPending = (body: StatusBoardPutRequest, pending: readonly PendingDismiss[]): Doc => (pending.length === 0 ? body : { ...body, [DISMISSED_KEY]: pending });

const live = (pending: readonly PendingDismiss[], nowMs: number): readonly PendingDismiss[] =>
  pending.filter((p) => Date.parse(p.at) + STATUS_BOARD_DISMISS_TTL_MS > nowMs);

export interface PutPlan {
  readonly items: Items;
  readonly pending: readonly PendingDismiss[];
  /** 봇에게 돌려줄 id = 처리 뒤에도 남은 보류 + 이번 PUT에서 걸러진 id(만료 직전 PUT 포함). */
  readonly dismissed: readonly string[];
}

/**
 * PUT 처리(TRD §3, 계약 순서): ① 보류 id 거르기 → ② 들어온 PUT에 없는 id는 봇이 반영한 것으로 보고 해제 → ③ 24h 만료.
 * dismissed = ③ 뒤에도 남은 보류 + 이번 PUT에서 걸러진 id — 만료되는 PUT에서도 마지막으로 걸러 봇에게 알린다.
 */
export function planPut(pending: readonly PendingDismiss[], items: Items, nowMs: number): PutPlan {
  const heldIds = new Set(pending.map((p) => p.id));
  const incoming = new Set(items.map((i) => i.id));
  const stillSent = pending.filter((p) => incoming.has(p.id));
  return { items: items.filter((i) => !heldIds.has(i.id)), pending: live(stillSent, nowMs), dismissed: stillSent.map((p) => p.id) };
}

export interface PutReconciled {
  /** 저장할 doc(보류가 있으면 예약 키 포함). */
  readonly doc: Doc;
  /** 거른 뒤 내용(title·items)이 직전과 같은가 — 같으면 revision 유지, doc은 직전 본문 + 갱신된 보류. */
  readonly same: boolean;
  readonly dismissed: readonly string[];
}

/** 잠긴 행의 직전 doc과 새 PUT 본문으로 저장할 doc을 정한다. 내용 불변 비교는 거른 뒤의 문서로 한다. */
export function reconcilePut(previous: unknown, request: StatusBoardPutRequest, nowMs: number): PutReconciled {
  const plan = planPut(pendingOf(previous), request.items, nowMs);
  const next: StatusBoardPutRequest = { ...request, items: plan.items };
  const prior = statusBoardPutRequestSchema.safeParse(withoutReserved(previous));
  const same = prior.success && statusBoardContentKey(prior.data) === statusBoardContentKey(next);
  return { doc: withPending(same ? prior.data : next, plan.pending), same, dismissed: plan.dismissed };
}

export type DismissPlan = { readonly kind: 'not_found' } | { readonly kind: 'already' } | { readonly kind: 'dismissed'; readonly doc: Doc };

/**
 * dismiss 판정(TRD §3): 이미 보류 중(만료 전)이면 already(멱등 204) → 항목이 없거나 `dismiss: true`가 아니면 not_found →
 * 그 id 항목 제거 + 보류 추가(상한 초과분은 가장 오래된 것부터 버림). 만료된 보류는 이때 함께 정리한다.
 */
export function planDismiss(doc: unknown, itemId: string, nowMs: number): DismissPlan {
  const held = live(pendingOf(doc), nowMs);
  if (held.some((p) => p.id === itemId)) return { kind: 'already' };
  const board = statusBoardPutRequestSchema.safeParse(withoutReserved(doc));
  if (!board.success || !board.data.items.some((i) => i.id === itemId && i.dismiss === true)) return { kind: 'not_found' };
  const pending = [...held, { id: itemId, at: new Date(nowMs).toISOString() }].slice(-STATUS_BOARD_DISMISSED_MAX);
  return { kind: 'dismissed', doc: withPending({ ...board.data, items: board.data.items.filter((i) => i.id !== itemId) }, pending) };
}
