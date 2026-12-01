import { describe, expect, it } from 'vitest';
import { BOT_VIEW, toView } from '../../src/modules/messages/routes.js';
import type { MessageRecord } from '../../src/modules/messages/store.js';
import { normalizeReactionEmoji, QUICK_REACTIONS, REACTION_EMOJI } from '../../src/shared.js';

const base: MessageRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  conversationId: '22222222-2222-4222-8222-222222222222',
  seq: 1,
  authorId: '33333333-3333-4333-8333-333333333333',
  authorKind: 'human',
  clientMessageId: '44444444-4444-4444-8444-444444444444',
  threadRootId: null,
  body: 'x',
  createdAt: new Date(0),
  editedAt: null,
  deletedAt: null,
  mentionUserIds: [],
  rootReplyCount: 0,
  reactions: [{ emoji: '👍', count: 1, userIds: ['33333333-3333-4333-8333-333333333333'] }],
};

describe('반응 projection·정규화', () => {
  it('FR-MSG-11 사람 projection은 reactions를 싣고 삭제 메시지는 빈 배열, 봇 projection은 필드 자체가 없다', () => {
    expect(toView(base).reactions).toEqual([{ emoji: '👍', count: 1, user_ids: ['33333333-3333-4333-8333-333333333333'] }]);
    expect(toView({ ...base, deletedAt: new Date(1) }).reactions).toEqual([]);
    expect('reactions' in toView(base, BOT_VIEW)).toBe(false);
  });

  it('FR-MSG-11 허용 목록 정규화: NFC·변형 선택자 무시, 목록 밖 null, 빠른 반응은 목록의 부분집합', () => {
    expect(new Set(REACTION_EMOJI).size).toBe(REACTION_EMOJI.length);
    expect(REACTION_EMOJI.length).toBeGreaterThanOrEqual(40);
    for (const e of QUICK_REACTIONS) expect(normalizeReactionEmoji(e)).toBe(e);
    expect(normalizeReactionEmoji(String.fromCodePoint(0x2764))).toBe(String.fromCodePoint(0x2764, 0xfe0f));
    expect(normalizeReactionEmoji('x')).toBeNull();
    expect(normalizeReactionEmoji('')).toBeNull();
  });
});
