/**
 * 메시지 반응 순수 규칙(UI_STATES §2-15). 입력을 바꾸지 않고 항상 새 배열을 돌려준다.
 */
import type { MessageReactionView } from '../../../../../packages/shared/src/index.js';
import { QUICK_REACTIONS, REACTION_DISTINCT_MAX, REACTION_EMOJI } from '../../../../../packages/shared/src/index.js';
import type { ActionFailure } from '../../data/index.js';
import { AUTHOR_NAME_COPY, ERROR_COPY, REACTION_COPY } from '../../ui/copy.js';

export type Reactions = readonly MessageReactionView[];

/** 칩·선택기에 이름을 그릴 때 최대 인원(G-86·G-87). */
export const REACTION_NAMES_MAX = 10;

/** 선택기 칸 순서: 빠른 반응 3개 → 나머지 허용 목록(정의 순, 중복 제외). */
export const PICKER_ORDER: readonly string[] = Object.freeze([...QUICK_REACTIONS, ...REACTION_EMOJI.filter((e) => !(QUICK_REACTIONS as readonly string[]).includes(e))]);

export function isMine(reactions: Reactions | undefined, emoji: string, selfId: string | undefined): boolean {
  if (selfId === undefined) return false;
  return (reactions ?? []).some((r) => r.emoji === emoji && r.user_ids.includes(selfId));
}

/** 서로 다른 이모지 수가 상한이면 아직 없는 이모지는 추가할 수 없다(§2-15-3). */
export function atLimit(reactions: Reactions | undefined): boolean {
  return (reactions ?? []).length >= REACTION_DISTINCT_MAX;
}

export function hasEmoji(reactions: Reactions | undefined, emoji: string): boolean {
  return (reactions ?? []).some((r) => r.emoji === emoji);
}

/** 낙관적 토글: 추가면 +1(없던 이모지는 끝에 새 칩), 취소면 −1(0이면 칩 제거). 순서는 바꾸지 않는다. */
export function applyToggle(reactions: Reactions, emoji: string, selfId: string, add: boolean): Reactions {
  const found = reactions.find((r) => r.emoji === emoji);
  if (add) {
    if (found === undefined) return [...reactions, { emoji, count: 1, user_ids: [selfId] }];
    if (found.user_ids.includes(selfId)) return reactions;
    return reactions.map((r) => (r === found ? { ...r, count: r.count + 1, user_ids: [...r.user_ids, selfId] } : r));
  }
  if (found === undefined || !found.user_ids.includes(selfId)) return reactions;
  if (found.count <= 1) return reactions.filter((r) => r !== found);
  return reactions.map((r) => (r === found ? { ...r, count: r.count - 1, user_ids: r.user_ids.filter((u) => u !== selfId) } : r));
}

/** 비행 중 토글(이모지 → add)을 서버 집계 위에 겹친다. */
export function withPending(reactions: Reactions, pending: ReadonlyMap<string, boolean>, selfId: string | undefined): Reactions {
  if (selfId === undefined || pending.size === 0) return reactions;
  let out = reactions;
  pending.forEach((add, emoji) => {
    out = applyToggle(out, emoji, selfId, add);
  });
  return out;
}

/** G-86·G-87 이름 목록: 나는 「나」로 맨 앞, 최대 10명, 넘으면 「, 외 k명」. 모르는 사람은 G-51. */
export function reactorNames(userIds: readonly string[], count: number, selfId: string | undefined, nameOf: ((id: string) => string | undefined) | undefined): string {
  const ordered = selfId !== undefined && userIds.includes(selfId) ? [selfId, ...userIds.filter((u) => u !== selfId)] : [...userIds];
  const shown = ordered.slice(0, REACTION_NAMES_MAX).map((id) => (id === selfId ? REACTION_COPY.self : (nameOf?.(id) ?? AUTHOR_NAME_COPY.unknown)));
  const rest = Math.max(count, ordered.length) - shown.length;
  return rest > 0 ? [...shown, REACTION_COPY.others(rest)].join(', ') : shown.join(', ');
}

export type ReactionOutcome = { readonly kind: 'note'; readonly text: string };

/** 실패 분기(§2-15-6): 상한·삭제·미확인·그 외 확정 실패. */
export function failureNote(add: boolean, f: ActionFailure): string {
  if (f.status === 'network') {
    if (f.timedOut === true) return REACTION_COPY.unconfirmed;
    return (add ? REACTION_COPY.addFailed : REACTION_COPY.removeFailed)(ERROR_COPY.network);
  }
  if (f.status === 409 && f.code === 'reaction_limit') return REACTION_COPY.limit(REACTION_DISTINCT_MAX);
  if (f.status === 404) return REACTION_COPY.deletedTarget;
  const cause = f.status === 429 ? ERROR_COPY.rateLimited : f.status >= 500 ? ERROR_COPY.server : f.status === 400 ? ERROR_COPY.badRequest : ERROR_COPY.notFound;
  return (add ? REACTION_COPY.addFailed : REACTION_COPY.removeFailed)(cause);
}
