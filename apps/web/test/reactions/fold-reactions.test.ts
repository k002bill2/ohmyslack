/** FR-MSG-11 반응 접기(B4): WS `message.reactions_updated`·쓰기 응답 = 전체 교체, change_id 멱등. */
import { describe, expect, it } from 'vitest';
import { emptyFold, foldDeleted, foldMessage, foldReactions, reactionVersion } from '../../src/data/fold.js';
import type { MessageView } from '../../../../packages/shared/src/index.js';

const U1 = '00000000-0000-4000-8000-000000000001';
const U2 = '00000000-0000-4000-8000-000000000002';
const view = (over: Partial<MessageView> = {}): MessageView =>
  ({
    id: 'm1', conversation_id: 'c1', thread_root_id: null, author_id: U1, author_kind: 'human', body: 'hi', seq: 1,
    client_message_id: 'k1', created_at: '2026-12-01T00:00:00Z', edited_at: null, deleted_at: null, ...over,
  }) as MessageView;
const name = () => 'n';

describe('fold reactions', () => {
  it('이력·snapshot의 reactions를 반영하고, reactions 없는 수정 프레임은 이전 집계를 유지한다', () => {
    let s = foldMessage(emptyFold, 1, view({ reactions: [{ emoji: '👍', count: 1, user_ids: [U2] }] }), name);
    expect(s.messages.get('m1')?.reactions).toEqual([{ emoji: '👍', count: 1, user_ids: [U2] }]);
    s = foldMessage(s, 2, view({ body: 'edited', edited_at: '2026-12-01T00:01:00Z' }), name);
    expect(s.messages.get('m1')?.reactions?.[0]?.emoji).toBe('👍');
  });
  it('reactions_updated는 전체 교체하고 같은/낮은 change_id는 무시한다', () => {
    let s = foldMessage(emptyFold, 1, view(), name);
    s = foldReactions(s, { change_id: 5, message_id: 'm1', reactions: [{ emoji: '✅', count: 2, user_ids: [U1, U2] }] });
    expect(s.messages.get('m1')?.reactions).toHaveLength(1);
    const same = foldReactions(s, { change_id: 5, message_id: 'm1', reactions: [] });
    expect(same).toBe(s);
    s = foldReactions(s, { change_id: 6, message_id: 'm1', reactions: [] });
    expect(s.messages.get('m1')?.reactions).toBeUndefined();
  });
  it('모르는 메시지는 무시(멱등 null 응답은 fold에 병합하지 않음 — rx-fix3, idempotent-catchup.test.ts)', () => {
    const s = foldMessage(emptyFold, 3, view(), name);
    expect(foldReactions(s, { change_id: 9, message_id: 'zz', reactions: [] })).toBe(s);
  });
  it('삭제 tombstone 뒤 남은 반응은 데이터로 남아도 화면이 숨긴다(접기는 deleted만 표시)', () => {
    let s = foldMessage(emptyFold, 1, view({ reactions: [{ emoji: '👍', count: 1, user_ids: [U2] }] }), name);
    s = foldDeleted(s, { change_id: 2, message_id: 'm1', deleted_at: 'x' });
    expect(s.messages.get('m1')?.deleted).toBe(true);
  });
});

describe('fold reactions — 본문/반응 버전 분리(rx-fix, B4 순서 무관 수렴)', () => {
  const R11 = [{ emoji: '👍', count: 1, user_ids: [U2] }];
  const R12 = [{ emoji: '✅', count: 2, user_ids: [U1, U2] }];
  it('a. 반응 응답 11 → 본문 수정 WS 10 → sync 전체 11: 본문 = 수정본, 반응 = 11 집계', () => {
    let s = foldMessage(emptyFold, 1, view(), name);
    s = foldReactions(s, { change_id: 11, message_id: 'm1', reactions: R11 });
    s = foldMessage(s, 10, view({ body: 'edited', edited_at: '2026-12-01T00:01:00Z' }), name);
    expect(s.messages.get('m1')?.body).toBe('edited');
    s = foldMessage(s, 11, view({ body: 'edited', edited_at: '2026-12-01T00:01:00Z', reactions: R11 }), name);
    expect(s.messages.get('m1')?.body).toBe('edited');
    expect(s.messages.get('m1')?.reactions).toEqual(R11);
  });
  it('b. 반응 WS 11 → 전체 projection 12(반응 다름): 반응 = 12 집계, 늦은 반응 WS 11은 무시', () => {
    let s = foldMessage(emptyFold, 1, view(), name);
    s = foldReactions(s, { change_id: 11, message_id: 'm1', reactions: R11 });
    s = foldMessage(s, 12, view({ reactions: R12 }), name);
    expect(s.messages.get('m1')?.reactions).toEqual(R12);
    expect(foldReactions(s, { change_id: 11, message_id: 'm1', reactions: R11 })).toBe(s);
  });
  it('b2. 반응 12 뒤 늦게 온 전체 projection 11은 본문만 반영하고 반응은 12 유지', () => {
    let s = foldMessage(emptyFold, 1, view(), name);
    s = foldReactions(s, { change_id: 12, message_id: 'm1', reactions: R12 });
    s = foldMessage(s, 11, view({ body: 'edited', reactions: R11 }), name);
    expect(s.messages.get('m1')?.body).toBe('edited');
    expect(s.messages.get('m1')?.reactions).toEqual(R12);
  });
  it('c. 반응 버전 = max(본문 버전, 반응 버전): 반응 WS 12 뒤 같은/낮은 반응 프레임은 무시', () => {
    let s = foldMessage(emptyFold, 1, view(), name);
    s = foldReactions(s, { change_id: 12, message_id: 'm1', reactions: R12 });
    expect(reactionVersion(s, 'm1')).toBe(12);
    expect(foldReactions(s, { change_id: 12, message_id: 'm1', reactions: R11 })).toBe(s);
    expect(s.messages.get('m1')?.reactions).toEqual(R12);
  });
  it('c2. 반응 프레임은 본문 버전(applied)을 올리지 않는다', () => {
    const s = foldMessage(emptyFold, 3, view(), name);
    const t = foldReactions(s, { change_id: 9, message_id: 'm1', reactions: R11 });
    expect(t.messages.get('m1')?.reactions).toEqual(R11);
    expect(t.applied.get('m1')).toBe(3);
    expect(reactionVersion(t, 'm1')).toBe(9);
  });
});
