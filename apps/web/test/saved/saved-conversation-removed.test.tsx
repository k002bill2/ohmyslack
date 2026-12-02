/** SEC-r1 P1: 대화 삭제·탈퇴 뒤 저장 목록에 그 대화 본문이 남지 않는다(TM-HTTP-24). 참고 출처: 일반 관념. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SavedItems, type SavedItemsProps } from '../../src/features/saved/index.js';
import type { ActionResult, SavedEntry, SavedPage, Space } from '../../src/data/index.js';

afterEach(cleanup);

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const C1 = U(10);
const C2 = U(11);

const entry = (n: number, conversationId: string): SavedEntry => ({
  messageId: U(n),
  conversationId,
  conversation: { kind: 'channel', name: '일반' },
  rootId: null,
  authorId: U(2),
  author: '홍길동',
  body: `본문 ${n}`,
  createdAt: '2026-12-01T02:40:00Z',
  editedAt: null,
  attachmentCount: 0,
  savedAt: '2026-12-02T00:00:00Z',
});
const space = (id: string, extra: Partial<Space> = {}): Space => ({ id, kind: 'channel', name: id === C1 ? '일반' : '잡담', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0, ...extra });
const page = (items: SavedEntry[]): ActionResult<SavedPage> => ({ ok: true, value: { items, nextCursor: null } });
const settle = () => act(async () => undefined);

function setup(spaces: readonly Space[], load: SavedItemsProps['load']) {
  const base: SavedItemsProps = {
    load,
    unsave: vi.fn(async () => ({ ok: true, value: null }) as const),
    announce: vi.fn(),
    onOpen: vi.fn(),
    connection: 'connected',
    savedIds: new Set([U(1), U(2)]),
    spaces,
    listState: 'ready',
  };
  const utils = render(<SavedItems {...base} />);
  const update = (next: Partial<SavedItemsProps>) => utils.rerender(<SavedItems {...base} {...next} />);
  return { update };
}

describe('저장 목록 — 대화 삭제·탈퇴', () => {
  it('마지막 대화가 삭제되어 확정된 빈 목록이 되면 그 대화 항목 본문 0, 늦은 목록 응답 뒤에도 0', async () => {
    let late!: (r: ActionResult<SavedPage>) => void;
    const load = vi.fn<SavedItemsProps['load']>(async () => page([entry(1, C1)]));
    const { update } = setup([space(C1)], load);
    await settle();
    expect(screen.queryByText('본문 1')).not.toBeNull();
    load.mockImplementationOnce(() => new Promise((r) => (late = r)));
    // 새 저장 ID가 들어와 조용한 재조회가 시작된 뒤 대화가 삭제된다(늦은 응답이 삭제 전 상태를 싣고 온다).
    update({ spaces: [space(C1)], savedIds: new Set([U(1), U(2)]) });
    update({ spaces: [space(C1)], savedIds: new Set([U(1), U(2), U(3)]) });
    update({ spaces: [], savedIds: new Set([U(1), U(2), U(3)]) });
    await settle();
    expect(screen.queryByText('본문 1')).toBeNull();
    await act(async () => late(page([entry(3, C1), entry(1, C1)])));
    expect(screen.queryByText('본문 1')).toBeNull();
    expect(screen.queryByText('본문 3')).toBeNull();
    expect(document.querySelectorAll('.saved-item')).toHaveLength(0);
  });

  it('탈퇴(left)·목록에서 사라진 대화의 항목은 제거되고 다른 대화 항목은 남는다', async () => {
    const load = vi.fn<SavedItemsProps['load']>(async () => page([entry(1, C1), entry(2, C2)]));
    const { update } = setup([space(C1), space(C2)], load);
    await settle();
    expect(screen.queryByText('본문 1')).not.toBeNull();
    update({ spaces: [space(C1, { left: true }), space(C2)] });
    await settle();
    expect(screen.queryByText('본문 1')).toBeNull();
    expect(screen.queryByText('본문 2')).not.toBeNull();
    update({ spaces: [] });
    await settle();
    expect(screen.queryByText('본문 2')).toBeNull();
  });

  it('목록 미로딩(loading)의 빈 공간 목록은 거르지 않는다(기존 동작 유지)', async () => {
    const load = vi.fn<SavedItemsProps['load']>(async () => page([entry(1, C1)]));
    render(
      <SavedItems load={load} unsave={vi.fn()} announce={vi.fn()} onOpen={vi.fn()} connection="connected" spaces={[]} listState="loading" />,
    );
    await settle();
    expect(screen.queryByText('본문 1')).not.toBeNull();
  });
});
