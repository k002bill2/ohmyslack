import { useMemo, useRef, useState } from 'react';
import type { ActionResult } from '../../data/index.js';
import { REACTION_COPY } from '../../ui/copy.js';
import { REACTION_DISTINCT_MAX } from '../../../../../packages/shared/src/index.js';
import { atLimit, failureNote, hasEmoji, isMine, withPending, type Reactions } from './reactions.js';

const EMPTY: Reactions = Object.freeze([]);

export interface ReactionDeps {
  readonly messageId: string;
  readonly server: Reactions | undefined;
  readonly selfId: string | undefined;
  readonly onReact: ((id: string, emoji: string, add: boolean) => Promise<ActionResult<null>>) | undefined;
  readonly disabled: boolean;
  readonly announce: ((text: string) => void) | undefined;
  readonly note: (text: string) => void;
}

/**
 * 낙관적 반응 토글(§2-15-6): (메시지, 이모지)당 요청 1개만 비행, 성공은 서버 값으로 덮어쓰기,
 * 확정 실패는 되돌림 + 안내, 미확인(timedOut)은 서버 기준 상태로 되돌린 뒤 WS·sync가 맞춘다.
 */
export function useReactions({ messageId, server, selfId, onReact, disabled, announce, note }: ReactionDeps) {
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const flying = useRef(new Set<string>());
  const base = server ?? EMPTY;
  const shown = useMemo(() => withPending(base, pending, selfId), [base, pending, selfId]);
  const toggle = (emoji: string) => {
    if (onReact === undefined || selfId === undefined) return;
    if (disabled) {
      note(REACTION_COPY.offline);
      return;
    }
    if (flying.current.has(emoji)) return;
    const add = !isMine(shown, emoji, selfId);
    if (add && atLimit(shown) && !hasEmoji(shown, emoji)) {
      note(REACTION_COPY.limit(REACTION_DISTINCT_MAX));
      return;
    }
    flying.current.add(emoji);
    setPending((p) => new Map(p).set(emoji, add));
    announce?.(add ? REACTION_COPY.added(emoji) : REACTION_COPY.removed(emoji));
    void onReact(messageId, emoji, add).then((result) => {
      flying.current.delete(emoji);
      setPending((p) => {
        const next = new Map(p);
        next.delete(emoji);
        return next;
      });
      if (!result.ok) note(failureNote(add, result));
    });
  };
  return { shown, toggle, mine: (emoji: string) => isMine(shown, emoji, selfId) };
}
