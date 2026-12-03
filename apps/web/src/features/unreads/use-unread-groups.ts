import { useEffect, useRef, useState } from 'react';
import type { ConnectionState, Message, Space } from '../../data/index.js';
import { loadFailureCause } from '../saved';
import { UNREADS_COPY } from '../../ui/copy.js';
import { UNREADS_CONVERSATION_PAGE } from './constants.js';
import type { UnreadLoader } from './loader.js';

/**
 * 한 대화에서 받은 안 읽은 원문. fetchedGen = 그 요청을 **시작할 때**의 세대(요청 중 신호가 오면 세대가 앞서 다시 조회된다).
 * hasMoreRaw·lastRawSeq = 거르기 전 마지막 페이지 상태(tombstone 페이지 뒤, Codex r1 P2-3).
 */
export interface GroupCache {
  readonly fetchedGen: number;
  readonly messages: readonly Message[];
  readonly hasMoreRaw: boolean;
  readonly lastRawSeq: number;
}

export type GroupStatus = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly text: string; readonly gen: number };

/** 읽음 위치 뒤 원문(오래된 순). */
export const unreadOf = (cache: GroupCache | undefined, space: Space): readonly Message[] =>
  (cache?.messages ?? []).filter((m) => (m.seq ?? 0) > (space.lastReadSeq ?? 0));

/** 새 답글이 남은 스레드가 있는가 — 스레드 행을 그리는 조건과 같다(UI_STATES §2-18-2). */
export const hasUnreadThreads = (space: Space): boolean => space.unreadThreadCount > 0 && (space.unreadThreadRoots?.length ?? 0) > 0;

/** 원글 그룹 요청이 필요한가 — 새 답글만 있는 그룹은 원글 GET 0(§2-18-6). */
export const needsRoots = (space: Space): boolean => space.unreadCount > 0;

export interface UnreadSignals {
  /** Snapshot.unreadsRevision(대화별 메시지 변경·늦은 이름). */
  readonly revision?: ReadonlyMap<string, number> | undefined;
  /** Snapshot.unreadsEpoch(snapshot 재초기화·410). */
  readonly epoch?: number | undefined;
}

/**
 * 「새 글」 그룹 데이터(UI_STATES §2-18-4·6, Codex r1 P1-2·P2-4): 개수 비교 대신 **세대**로 신선도를 판단한다.
 * 그 대화에 관한 신호(unread 수·읽음 위치·대화 세대·전체 세대·연결 복귀)가 바뀌면 세대가 오르고, 보고 있는 그룹은 읽음 위치부터
 * 다시 조회해 **교체**한다(수정·삭제 반영). 진행 중이면 새 요청을 만들지 않고 끝난 뒤 1회 이어서 조회한다(coalesce). 새 폴링 0.
 */
export function useUnreadGroups(spaces: readonly Space[], connection: ConnectionState, loader: UnreadLoader, signals: UnreadSignals = {}) {
  const [cache, setCache] = useState<ReadonlyMap<string, GroupCache>>(() => new Map());
  const [status, setStatus] = useState<ReadonlyMap<string, GroupStatus>>(() => new Map());
  const [pageSize, setPageSize] = useState(UNREADS_CONVERSATION_PAGE);
  const [, setTick] = useState(0);
  const spacesRef = useRef(spaces);
  spacesRef.current = spaces;
  const alive = useRef(true);
  /** 이 화면이 시작한 진행 중 요청(대화 → 시작 세대·토큰). */
  const inflight = useRef(new Map<string, { readonly gen: number; readonly token: object }>());
  /**
   * 대화별 마지막으로 끝난 요청의 기록(성공·오류). inflight와 **같은 시점에** 갱신한다 — cache·status state는 다음 커밋에야
   * 보이므로, 그 사이에 도는 effect가 낡은 state만 보고 같은 대화를 다시 요청하던 경합을 막는다(UI_STATES §2-18-6 중복 0).
   * `gen` = 시작 세대, `validThrough` = 이 기록이 유효한 마지막 연결 세대(아래 connectedEpoch).
   */
  const settled = useRef(new Map<string, { readonly gen: number; readonly validThrough: number }>());
  /** 대화별 세대: 신호 서명이 바뀔 때마다 +1. */
  const gens = useRef(new Map<string, { readonly sig: string; readonly gen: number }>());

  // 연결 세대(connectedEpoch): 이 화면이 본 「연결됨 진입」 횟수(다른 상태 → 연결됨마다 +1, StrictMode 재실행에 멱등).
  // 재조회는 기록의 유효 세대로 정한다(UI_STATES §2-18-6 「연결 복귀 재조회」) — 연결됨·재연결 중에 받은 그룹과 오류 그룹은 다음
  // 연결됨에서 1회 다시 조회하고(B4·자동 회복), 따라잡기 중에 받은 그룹은 그 따라잡기가 끝난 연결됨까지 유효하다(그 사이 변경은
  // sync가 revision·epoch로 알린다 — 직접 로드·끊긴 채 진입의 가짜 재조회 0). 오류 그룹은 연결됨 진입 1회당 최대 1회 재조회한다.
  // 이 effect는 조회 effect보다 **앞에** 둔다 — 같은 커밋에서 조회 effect가 올라간 세대를 본다.
  const connectedEpoch = useRef(0);
  const lastConnection = useRef<ConnectionState>(connection);
  useEffect(() => {
    if (connection === 'connected' && lastConnection.current !== 'connected') connectedEpoch.current += 1;
    lastConnection.current = connection;
  }, [connection]);

  const genOf = (space: Space): number => {
    const sig = [space.unreadCount, space.lastReadSeq ?? 0, signals.revision?.get(space.id) ?? 0, signals.epoch ?? 0].join('|');
    const known = gens.current.get(space.id);
    if (known?.sig === sig) return known.gen;
    const gen = (known?.gen ?? 0) + 1;
    gens.current.set(space.id, { sig, gen });
    return gen;
  };

  // 그룹 조건 = 안 읽은 원글 또는 새 답글 스레드(§2-18-2). 원글 요청은 원글이 있는 그룹만.
  const eligible = spaces.filter((s) => s.left !== true && (needsRoots(s) || hasUnreadThreads(s)));
  const paged = eligible.slice(0, pageSize);
  const fetchable = paged.filter(needsRoots);

  // 화면 해제: 아직 시작하지 않은 이 화면의 대기 요청을 취소한다(Codex r1 P2-5). StrictMode 재실행(Codex r1 P3-8)은
  // setup에서 alive를 되살리고, 취소된 대화는 진행 표시에서 빠져 다음 effect가 다시 요청한다.
  useEffect(() => {
    alive.current = true;
    const mine = inflight.current;
    return () => {
      alive.current = false;
      for (const id of loader.cancel((id) => mine.has(id))) mine.delete(id);
    };
  }, [loader]);

  const start = (space: Space, gen: number) => {
    const token = {};
    // 다른 화면 수명이 시작한 요청에 합류하면 그 데이터는 지금 세대보다 오래됐을 수 있다 — 기록 뒤 1회 더 조회한다.
    const joined = loader.isLoading(space.id);
    // 시작 시점의 연결 세대: 따라잡기 중 성공은 다가올 연결됨까지 유효, 그 밖(연결됨·재연결 중) 성공과 모든 오류는 지금 세대까지.
    const epoch = connectedEpoch.current;
    const successValidThrough = connection === 'catching-up' ? epoch + 1 : epoch;
    inflight.current.set(space.id, { gen, token });
    if (!cache.has(space.id)) setStatus((m) => (m.get(space.id)?.kind === 'loading' ? m : new Map(m).set(space.id, { kind: 'loading' })));
    void loader.load(space.id, space.lastReadSeq ?? 0).then((result) => {
      if (inflight.current.get(space.id)?.token !== token) return;
      inflight.current.delete(space.id);
      if (!alive.current) return;
      // 취소됐거나 그새 목록에서 빠진 대화(탈퇴·삭제): 결과를 버리고 다시 평가만 한다.
      if (!result.ok && 'cancelled' in result) return setTick((n) => n + 1);
      if (!spacesRef.current.some((s) => s.id === space.id)) return setTick((n) => n + 1);
      const recorded = joined ? 0 : gen;
      settled.current.set(space.id, { gen: recorded, validThrough: result.ok ? successValidThrough : epoch });
      if (result.ok) {
        setCache((m) => new Map(m).set(space.id, { fetchedGen: recorded, messages: result.value.messages, hasMoreRaw: result.value.hasMore, lastRawSeq: result.value.lastRawSeq }));
        setStatus((m) => (m.has(space.id) ? new Map([...m].filter(([k]) => k !== space.id)) : m));
      } else {
        setStatus((m) => new Map(m).set(space.id, { kind: 'error', text: UNREADS_COPY.groupFailed(loadFailureCause(result)), gen: recorded }));
      }
    });
  };

  useEffect(() => {
    // 그룹에서 빠진 대화(읽힘·탈퇴·삭제)의 대기 요청은 시작하지 않는다.
    const want = new Set(fetchable.map((s) => s.id));
    const gone = new Set([...inflight.current.keys()].filter((id) => !want.has(id)));
    if (gone.size > 0) for (const id of loader.cancel((id) => gone.has(id))) inflight.current.delete(id);
    if (connection === 'offline') return;
    for (const space of fetchable) {
      if (inflight.current.has(space.id)) continue;
      const gen = genOf(space);
      // 이미 이 세대로 끝났고 기록이 아직 유효하다(오류는 「다시 시도」나 다음 연결됨 진입까지 자동 재요청 0).
      const done = settled.current.get(space.id);
      if (done !== undefined && done.gen === gen && done.validThrough >= connectedEpoch.current) continue;
      start(space, gen);
    }
  });

  /** 그룹 다시 시도: 오류를 지우면 다음 effect가 그 대화만 다시 요청한다(진행 중이면 공유). */
  const retry = (id: string) => {
    settled.current.delete(id);
    setStatus((m) => new Map([...m].filter(([k]) => k !== id)));
  };

  return { cache, status, paged, remaining: eligible.length - paged.length, more: () => setPageSize((n) => n + UNREADS_CONVERSATION_PAGE), retry };
}
