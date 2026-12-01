import { z } from 'zod';

/**
 * 메시지 이모지 반응 계약(정본: TRD §3 reactions route, §4 `message.reactions_updated`, §5 상한, PRD FR-MSG-11).
 * OS 기본 이모지 **문자열**만 쓴다(이미지·폰트 0, ADR-002 C-7). 서버·웹 공용 허용 목록이며 정규화는 서버 경계 한 곳에서 한다.
 */
export const REACTION_EMOJI = Object.freeze([
  '👍', '👎', '✅', '👀', '🙌', '❤️', '😂', '🎉', '🙏', '🔥',
  '💯', '👏', '😮', '😢', '🤔', '✔️', '❌', '⚠️', '🚀', '😀',
  '😅', '😍', '🥳', '😎', '🙂', '😭', '😡', '🤯', '🫡', '🤝',
  '💪', '👌', '✋', '🙆', '🙅', '💡', '📌', '📝', '⏰', '⭐',
  '✨', '🎯', '🐛', '🔧', '📈', '📉', '☕', '🍀', '🆗', '❓',
] as const);

export type ReactionEmoji = (typeof REACTION_EMOJI)[number];

/** 빠른 반응 기본 3개(웹 작성 UI 기본값). REACTION_EMOJI의 부분집합이다. */
export const QUICK_REACTIONS = Object.freeze(['✅', '👀', '👍'] as const satisfies readonly ReactionEmoji[]);

/** 메시지당 서로 다른 이모지 상한(TRD §5). 21번째 **새** 이모지는 409 `reaction_limit`. 기존 이모지에 사람 추가는 허용. */
export const REACTION_DISTINCT_MAX = 20;

/** 사람 계정별 반응 쓰기(추가+제거, 변화 없는 멱등 요청 포함) 상한(TRD §5, 메모리, 60초 창). 초과 429 `rate_limited`, 저장 0. */
export const REACTION_WRITES_PER_MINUTE = 60;

/** U+FE0F(변형 선택자-16)는 비교에서 제외한다: 하트 기본형과 이모지 표시형을 같은 반응으로 본다. */
const VS16 = String.fromCodePoint(0xfe0f);
const keyOf = (s: string): string => s.normalize('NFC').split(VS16).join('');
const CANONICAL: ReadonlyMap<string, ReactionEmoji> = new Map(REACTION_EMOJI.map((e) => [keyOf(e), e]));

/** 경로에서 받은 이모지를 허용 목록의 정본 문자열로 바꾼다. 허용 밖이면 null(→ 400 `invalid_reaction`). */
export function normalizeReactionEmoji(raw: string): ReactionEmoji | null {
  if (raw.length === 0 || raw.length > 16) return null;
  return CANONICAL.get(keyOf(raw)) ?? null;
}

/** 메시지 projection의 반응 집계 1행. 정렬: 그 이모지의 첫 반응 시각 오름차순. user_ids는 반응 시각 오름차순. */
export const messageReactionSchema = z.object({
  emoji: z.string(),
  count: z.number().int().min(1),
  user_ids: z.array(z.uuid()),
});

export type MessageReactionView = z.infer<typeof messageReactionSchema>;

/** `PUT|DELETE /api/messages/{id}/reactions/{emoji}` 200 응답. 변화가 없으면(멱등 재요청) change_id null. */
export const reactionWriteResponseSchema = z.object({
  message_id: z.uuid(),
  change_id: z.number().int().nullable(),
  reactions: z.array(messageReactionSchema),
});

export type ReactionWriteResponse = z.infer<typeof reactionWriteResponseSchema>;
