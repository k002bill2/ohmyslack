import { useEffect, useReducer, useRef } from 'react';
import { HISTORY_REACH_MAX_RESTARTS, type Message, type OlderHistory, type ReachOutcome } from '../../data';
import { dayKey } from '../conversation';

/** 서버 미읽음 집계와 같은 대상(자기 메시지·삭제 원문·전송 대기 제외, Codex r1 P2). */
function serverRoots(roots: readonly Message[], selfId?: string): readonly Message[] {
  return roots.filter((m) => m.seq !== undefined && m.pending === undefined && m.deleted !== true && (selfId === undefined || m.authorId !== selfId));
}

/** `firstUnreadSeq`와 같은 셈의 원문 수 — 미읽음 수와 비교해 이어 받을지 정한다(CMP-09). */
export function countServerRoots(roots: readonly Message[], selfId?: string): number {
  return serverRoots(roots, selfId).length;
}

/**
 * CMP-09 위치(UI_STATES §2-4): 본문 읽음 커서 다음 원문 = 첫 미읽음 원문의 seq.
 * 클라이언트 모델에 `last_read_seq`가 없어(data 계층은 이 레인 쓰기 경로 밖) 진입 시점 `unread_count`
 * (= 읽지 않은 top-level 원문 수, TRD §3)로 뒤에서 센다. 미읽음이 화면 목록보다 많으면 첫 미읽음이 목록 밖이라 그리지 않는다.
 */
export function firstUnreadSeq(roots: readonly Message[], unreadCount: number, selfId?: string): number | null {
  if (unreadCount <= 0) return null;
  const server = serverRoots(roots, selfId);
  if (unreadCount > server.length) return null;
  return server[server.length - unreadCount]?.seq ?? null;
}

/** 구분선 위치와 문구 종류. `more`면 상한까지 이어 받아도 첫 미읽음에 닿지 못했다 — 「이 위로도 새 메시지가 더 있습니다」. */
export interface NewMessagesMark {
  readonly seq: number;
  readonly more: boolean;
}

/** 미읽음이 받은 원문보다 많을 때 이어 받기(CMP-09). `run`이 없으면(메모리 구현) 지금처럼 구분선 없음. */
export interface NewMessagesReach {
  readonly state: OlderHistory['state'] | undefined;
  readonly run?: (until: (roots: readonly Message[]) => boolean) => Promise<ReachOutcome>;
}

interface Entry {
  readonly spaceId: string;
  /**
   * 진입 기준 미읽음 수. catch-up 중 진입이면 null로 두고 catch-up이 끝난 첫 렌더에서 한 번 고정한다(Codex r1 P2) — 그 뒤
   * 이 대화를 열어 생긴 읽음 전진(바닥 읽음·read-state PUT)이 연쇄 시작·재시작·완료 계산을 바꾸지 않게(fix1 F2).
   */
  unread: number | null;
  /** `cancelled` 뒤 다시 시작한 횟수 — HISTORY_REACH_MAX_RESTARTS를 넘으면 구분선 없이 끝낸다(fix1 F1). */
  restarts: number;
  frozen: boolean;
  mark: NewMessagesMark | null;
  /** 진입 때 이미 있던 원문 seq. */
  readonly known: Set<number>;
  /** 이력 조회 완료 전에 새로 도착한 원문(실시간) — 진입 시점 미읽음 역산에서 뺀다(Codex r3 P2). */
  readonly late: Set<number>;
  /** 이어 받기: 시작 때 받은 최대 seq(이보다 큰 것은 그 뒤 실시간 도착 — 역산에서 뺀다)와 결과. */
  reach: { readonly ceiling: number; readonly need: number; started: boolean; outcome: ReachOutcome | null } | null;
}

const seqsOf = (list: readonly Message[]) => list.flatMap((m) => (m.seq === undefined ? [] : [m.seq]));

/** 이어 받기 결과 → 구분선. 상한이면 가장 오래된 받은 원문 앞 + 상한 문구, 더 없음이면 정답(없으면 가장 오래된 원문 앞), 오류는 없음. */
function markAfterReach(base: readonly Message[], need: number, outcome: ReachOutcome, selfId?: string): NewMessagesMark | null {
  const exact = firstUnreadSeq(base, need, selfId);
  const oldest = base.find((m) => m.seq !== undefined)?.seq;
  if (outcome === 'reached') return exact === null ? null : { seq: exact, more: false };
  if (outcome === 'limit') return oldest === undefined ? null : { seq: oldest, more: true };
  if (outcome === 'done') {
    const seq = exact ?? oldest;
    return seq === undefined ? null : { seq, more: false };
  }
  return null;
}

/**
 * 진입 시점 값을 고정한다 — 맨 아래에서 읽음을 저장(markRead)해 `unreadCount`가 0이 돼도 구분선이 바로 사라지지 않게(§2-4).
 * 미읽음 수는 진입 때 고정하고, 위치(앵커 원문)는 이력 조회가 끝난(`historyReady`) 뒤 원문이 있는 첫 렌더에서 한 번 계산한다 —
 * 캐시에 최신 몇 개만 있을 때 고정하면 이력이 도착해도 구분선이 없다(Codex r2 P2). catch-up 중(`holding`)에도 미룬다.
 * 미읽음이 받은 원문보다 많고 이전 이력이 남았으면 `reach.run`으로 이어 받은 뒤 정한다(그동안 보류). 공간이 바뀌면 다시 진입으로 본다.
 */
export function useNewMessagesSeq(
  spaceId: string,
  unreadCount: number,
  roots: readonly Message[],
  holding: boolean,
  historyReady: boolean,
  selfId?: string,
  reach?: NewMessagesReach,
): NewMessagesMark | null {
  const entry = useRef<Entry | null>(null);
  const [, settled] = useReducer((n: number) => n + 1, 0);
  if (entry.current?.spaceId !== spaceId) {
    entry.current = { spaceId, unread: holding ? null : unreadCount, frozen: false, mark: null, known: new Set(seqsOf(roots)), late: new Set(), reach: null, restarts: 0 };
  }
  // 첫 렌더 순서상 읽음 보고(useEffect)보다 먼저 — catch-up이 끝난 시점의 서버 집계를 기준으로 고정한다.
  if (entry.current.unread === null && !holding) entry.current.unread = unreadCount;
  const current = entry.current;
  if (!current.frozen && !historyReady && current.unread !== null) {
    for (const s of seqsOf(roots)) if (!current.known.has(s)) current.late.add(s);
  }
  if (!current.frozen && !holding && historyReady && roots.some((m) => m.seq !== undefined)) {
    const need = current.unread ?? unreadCount;
    const ceiling = current.reach?.ceiling ?? Infinity;
    const base = roots.filter((m) => m.seq === undefined || (!current.late.has(m.seq) && m.seq <= ceiling));
    // 현재 대화의 이전 페이지 상태가 있어야(=이 대화가 데이터 소스의 current) 시작한다 — 나간 대화는 상태가 없다(fix1 F1).
    const canReach = reach?.run !== undefined && reach.state !== undefined && reach.state !== 'done';
    if (current.reach === null && canReach && need > countServerRoots(base, selfId)) {
      current.reach = { ceiling: Math.max(...seqsOf(base)), need, started: false, outcome: null };
    } else if (current.reach === null || current.reach.outcome !== null) {
      current.mark =
        current.reach === null
          ? toMark(firstUnreadSeq(base, need, selfId))
          : markAfterReach(base, current.reach.need, current.reach.outcome as ReachOutcome, selfId);
      current.frozen = true;
    }
  }
  // 이어 받기 시작은 렌더 밖에서 공간당 한 번. 결과는 그 공간 진입이 그대로일 때만 반영한다.
  const run = reach?.run;
  useEffect(() => {
    const e = entry.current;
    if (e === null || e.reach === null || e.reach.started || run === undefined) return;
    const pending = e.reach;
    pending.started = true;
    const counted = (list: readonly Message[]) =>
      countServerRoots(list.filter((m) => m.seq === undefined || (!e.late.has(m.seq) && m.seq <= pending.ceiling)), selfId);
    void run((list) => counted(list) >= pending.need).then((outcome) => {
      if (entry.current !== e) return;
      // 같은 공간인데 취소(snapshot 재구성 등) — 보류를 풀고 다음 렌더에서 처음부터 다시 정한다. 재시작은 그 렌더에서 이 대화가
      // 여전히 현재 대화일 때만(상태 있음) 일어나고, 상한을 넘으면 구분선 없이 끝낸다(fix1 F1).
      if (outcome === 'cancelled' && e.restarts < HISTORY_REACH_MAX_RESTARTS) {
        e.restarts += 1;
        e.reach = null;
      } else pending.outcome = outcome;
      settled();
    });
  });
  return current.mark;
}

const toMark = (seq: number | null): NewMessagesMark | null => (seq === null ? null : { seq, more: false });

/** CMP-10 위치: 목록 첫 원문과, 앞 원문과 날짜(`dayKey`)가 다른 원문 앞. */
export function startsNewDay(roots: readonly Message[], index: number): boolean {
  const current = roots[index];
  if (current === undefined) return false;
  const prev = roots[index - 1];
  return prev === undefined || dayKey(new Date(prev.createdAt)) !== dayKey(new Date(current.createdAt));
}
