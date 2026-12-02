import { useEffect, useMemo, useRef, useState } from 'react';
import type { ActionResult, ConnectionState, Message, Space } from '../../data/index.js';
import { loadFailureCause } from '../saved';
import { UNREADS_COPY } from '../../ui/copy.js';
import { UNREADS_CONVERSATION_PAGE, UNREADS_GROUP_LIMIT } from './constants.js';
import { createUnreadLoader } from './loader.js';

/** 한 대화에서 받은 안 읽은 원문. through = 받은 마지막 seq(이어서 조회 기준), atCount = 받을 때의 unread 수. */
export interface GroupCache {
  readonly messages: readonly Message[];
  readonly through: number;
  readonly atCount: number;
}

export type GroupStatus = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly text: string };

/** 읽음 위치 뒤 원문(오래된 순). */
export const unreadOf = (cache: GroupCache | undefined, space: Space): readonly Message[] =>
  (cache?.messages ?? []).filter((m) => (m.seq ?? 0) > (space.lastReadSeq ?? 0));

const merge = (prev: readonly Message[], next: readonly Message[]): readonly Message[] => {
  const byId = new Map([...prev, ...next].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
};

function needsFetch(space: Space, cache: GroupCache | undefined): boolean {
  if (cache === undefined) return true;
  return cache.atCount !== space.unreadCount && unreadOf(cache, space).length < Math.min(space.unreadCount, UNREADS_GROUP_LIMIT);
}

/**
 * 「새 글」 그룹 데이터(UI_STATES §2-17-4·6): 공간 목록(unread 수·읽음 위치) 변화를 구독해 필요한 그룹만 이어서 조회한다.
 * 새 폴링 0 — 목록 재조회·`read.updated`가 바꾼 스냅숏만 따른다.
 */
export function useUnreadGroups(
  spaces: readonly Space[],
  connection: ConnectionState,
  load: (conversationId: string, afterSeq: number) => Promise<ActionResult<readonly Message[]>>,
) {
  const loader = useMemo(() => createUnreadLoader(load), [load]);
  const [cache, setCache] = useState<ReadonlyMap<string, GroupCache>>(() => new Map());
  const [status, setStatus] = useState<ReadonlyMap<string, GroupStatus>>(() => new Map());
  const [pageSize, setPageSize] = useState(UNREADS_CONVERSATION_PAGE);
  const spacesRef = useRef(spaces);
  spacesRef.current = spaces;
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const eligible = spaces.filter((s) => s.left !== true && s.unreadCount > 0);
  const paged = eligible.slice(0, pageSize);

  const fetchGroup = (space: Space, current: GroupCache | undefined) => {
    const after = Math.max(current?.through ?? 0, space.lastReadSeq ?? 0);
    setStatus((m) => new Map(m).set(space.id, { kind: 'loading' }));
    void loader.load(space.id, after).then((result) => {
      if (!alive.current) return;
      setStatus((m) => {
        const next = new Map(m);
        if (result.ok) next.delete(space.id);
        else next.set(space.id, { kind: 'error', text: UNREADS_COPY.groupFailed(loadFailureCause(result)) });
        return next;
      });
      if (!result.ok) return;
      const latest = spacesRef.current.find((s) => s.id === space.id);
      setCache((m) => {
        const prev = m.get(space.id);
        const messages = merge(prev?.messages ?? [], result.value);
        const through = Math.max(after, ...result.value.map((x) => x.seq ?? 0));
        return new Map(m).set(space.id, { messages, through, atCount: latest?.unreadCount ?? space.unreadCount });
      });
    });
  };

  useEffect(() => {
    if (connection === 'offline') return;
    for (const space of paged) {
      if (status.has(space.id)) continue;
      if (needsFetch(space, cache.get(space.id))) fetchGroup(space, cache.get(space.id));
    }
  });

  // 연결 복귀(끊김 뒤 연결됨): 받은 것을 버리고 다시 조회한다(B4).
  const wasOffline = useRef(false);
  useEffect(() => {
    if (connection === 'offline') wasOffline.current = true;
    else if (connection === 'connected' && wasOffline.current) {
      wasOffline.current = false;
      setStatus(new Map());
      setCache(new Map());
    }
  }, [connection]);

  const retry = (id: string) => {
    const space = spacesRef.current.find((s) => s.id === id);
    if (space !== undefined) fetchGroup(space, cache.get(id));
  };

  return { cache, status, paged, remaining: eligible.length - paged.length, more: () => setPageSize((n) => n + UNREADS_CONVERSATION_PAGE), retry };
}
