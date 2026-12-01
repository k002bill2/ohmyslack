import { describe, expect, it } from 'vitest';
import { applyToggle, failureNote, PICKER_ORDER, reactorNames, withPending } from '../../src/features/conversation/reactions.js';
import { gridMove } from '../../src/features/conversation/ReactionPicker.js';
import { QUICK_REACTIONS, REACTION_DISTINCT_MAX, REACTION_EMOJI } from '../../../../packages/shared/src/index.js';
import { ERROR_COPY, REACTION_COPY } from '../../src/ui/copy.js';

describe('reaction rules', () => {
  it('낙관적 토글: 새 이모지는 끝에, 마지막 사람 취소면 칩 제거, 입력 불변', () => {
    const base = Object.freeze([{ emoji: '👍', count: 1, user_ids: ['a'] }]);
    const added = applyToggle(base, '✅', 'me', true);
    expect(added.map((r) => r.emoji)).toEqual(['👍', '✅']);
    expect(base).toHaveLength(1);
    expect(applyToggle(added, '✅', 'me', false).map((r) => r.emoji)).toEqual(['👍']);
    expect(applyToggle(base, '👍', 'me', true)[0]).toEqual({ emoji: '👍', count: 2, user_ids: ['a', 'me'] });
    expect(withPending(base, new Map([['👍', true]]), 'me')[0]?.count).toBe(2);
  });
  it('이름 목록: 나 맨 앞, 10명 + 외 k명, 모르는 사람 G-51', () => {
    const ids = Array.from({ length: 12 }, (_, i) => 'u' + i);
    const s = reactorNames([...ids, 'me'], 13, 'me', (id) => (id === 'u0' ? '홍길동' : undefined));
    expect(s.startsWith('나, 홍길동, 알 수 없는 사용자')).toBe(true);
    expect(s.endsWith('외 3명')).toBe(true);
  });
  it('실패 분기: 상한·삭제·미확인·429', () => {
    expect(failureNote(true, { status: 409, code: 'reaction_limit' })).toBe(REACTION_COPY.limit(REACTION_DISTINCT_MAX));
    expect(failureNote(true, { status: 404 })).toBe(REACTION_COPY.deletedTarget);
    expect(failureNote(false, { status: 'network', timedOut: true })).toBe(REACTION_COPY.unconfirmed);
    expect(failureNote(true, { status: 429, code: 'rate_limited' })).toBe(REACTION_COPY.addFailed(ERROR_COPY.rateLimited));
    expect(failureNote(false, { status: 'network' })).toBe(REACTION_COPY.removeFailed(ERROR_COPY.network));
  });
  it('선택기 순서 = 빠른 반응 3 → 나머지(중복 없음)', () => {
    expect(PICKER_ORDER.slice(0, 3)).toEqual([...QUICK_REACTIONS]);
    expect(new Set(PICKER_ORDER).size).toBe(REACTION_EMOJI.length);
  });
  it('APG grid 이동: 행 넘김·열 이동·Home/End·Ctrl+End·PageDown', () => {
    expect(gridMove('ArrowRight', 7, 50, 8, false)).toBe(8);
    expect(gridMove('ArrowDown', 45, 50, 8, false)).toBe(45);
    expect(gridMove('ArrowUp', 3, 50, 8, false)).toBe(3);
    expect(gridMove('Home', 11, 50, 8, false)).toBe(8);
    expect(gridMove('End', 11, 50, 8, false)).toBe(15);
    expect(gridMove('End', 0, 50, 8, true)).toBe(49);
    expect(gridMove('PageDown', 0, 50, 8, false)).toBe(24);
    expect(gridMove('x', 0, 50, 8, false)).toBeNull();
  });
});
