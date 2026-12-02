/** SEC-r2 P3: 삭제·저장 취소 뒤 늦게 도착한 목록 응답이 본문을 되살리지 않는다(FR-MSG-12). 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SavedItems, type SavedItemsProps } from '../../src/features/saved/index.js';
import type { ActionResult, Message, SavedEntry, SavedPage, Space } from '../../src/data/index.js';

afterEach(cleanup);

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const C1 = U(10);

const entry = (n: number): SavedEntry => ({
  messageId: U(n),
  conversationId: C1,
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
const space: Space = { id: C1, kind: 'channel', name: '일반', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 };
const page = (items: SavedEntry[], nextCursor: string | null = null): ActionResult<SavedPage> => ({ ok: true, value: { items, nextCursor } });
const settle = () => act(async () => undefined);
type Deferred = (r: ActionResult<SavedPage>) => void;

function setup(load: SavedItemsProps['load'], ids: number[]) {
  const base: SavedItemsProps = {
    load,
    unsave: vi.fn(async () => ({ ok: true, value: null }) as const),
    announce: vi.fn(),
    onOpen: vi.fn(),
    connection: 'connected',
    savedIds: new Set(ids.map(U)),
    spaces: [space],
    listState: 'ready',
  };
  const utils = render(<SavedItems {...base} />);
  const update = (next: Partial<SavedItemsProps>) => utils.rerender(<SavedItems {...base} {...next} />);
  return { update };
}

describe('저장 목록 — 늦은 응답이 삭제·취소된 메시지를 되살리지 않음', () => {
  it('첫 페이지 응답이 지연된 사이 삭제 프레임(저장 ID 제거)이 오면 완료 뒤에도 그 메시지 행·본문 0', async () => {
    let late!: Deferred;
    const load = vi.fn<SavedItemsProps['load']>(() => new Promise((r) => (late = r)));
    const { update } = setup(load, [1, 2]);
    await settle();
    update({ savedIds: new Set([U(2)]) });
    await act(async () => late(page([entry(1), entry(2)])));
    expect(screen.queryByText('본문 1')).toBeNull();
    expect(screen.queryByText('본문 2')).not.toBeNull();
    expect(document.querySelectorAll('.saved-item')).toHaveLength(1);
  });

  it('「더 보기」 응답이 지연된 사이 삭제 프레임이 오면 그 메시지 행·본문 0', async () => {
    const load = vi.fn<SavedItemsProps['load']>(async () => page([entry(1)], 'c1'));
    const { update } = setup(load, [1, 2, 3]);
    await settle();
    let late!: Deferred;
    load.mockImplementationOnce(() => new Promise((r) => (late = r)));
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    update({ savedIds: new Set([U(1), U(3)]) });
    await act(async () => late(page([entry(2), entry(3)])));
    expect(screen.queryByText('본문 2')).toBeNull();
    expect(screen.queryByText('본문 3')).not.toBeNull();
  });

  it('다른 기기 저장 취소(saved.changed false) 뒤 늦은 첫 페이지 응답에도 그 항목 0', async () => {
    let late!: Deferred;
    const load = vi.fn<SavedItemsProps['load']>(() => new Promise((r) => (late = r)));
    const { update } = setup(load, [1, 2]);
    await settle();
    update({ savedIds: new Set([U(1)]) });
    await act(async () => late(page([entry(2), entry(1)])));
    expect(screen.queryByText('본문 2')).toBeNull();
    expect(screen.queryByText('본문 1')).not.toBeNull();
  });

  it('저장 직후 ID 반영 전에 온 응답의 새 항목은 ID가 반영되면 조용한 재조회로 나타난다', async () => {
    const load = vi.fn<SavedItemsProps['load']>(async () => page([entry(1)]));
    const { update } = setup(load, [1]);
    await settle();
    load.mockImplementation(async () => page([entry(2), entry(1)]));
    update({ savedIds: new Set([U(1), U(2)]) });
    await settle();
    expect(screen.queryByText('본문 2')).not.toBeNull();
  });

  it('메시지 스냅샷이 deleted면 그 항목은 렌더하지 않는다', async () => {
    const load = vi.fn<SavedItemsProps['load']>(async () => page([entry(1), entry(2)]));
    const deleted = { id: U(1), conversationId: C1, deleted: true } as unknown as Message;
    render(
      <SavedItems load={load} unsave={vi.fn()} announce={vi.fn()} onOpen={vi.fn()} connection="connected" spaces={[space]} listState="ready" messages={[deleted]} />,
    );
    await settle();
    expect(screen.queryByText('본문 1')).toBeNull();
    expect(screen.queryByText('본문 2')).not.toBeNull();
  });
});

describe('저장 목록 — ids 미도착·재저장에도 목록을 숨기지 않음(saved-fix4)', () => {
  it('(a) 저장 ID가 아직 비어 있어도 목록 응답은 항목을 보이고 빈 상태 문구·추가 목록 요청이 없다', async () => {
    const load = vi.fn<SavedItemsProps['load']>(async () => page([entry(1), entry(2)]));
    const { update } = setup(load, []);
    await settle();
    expect(screen.queryByText('본문 1')).not.toBeNull();
    expect(screen.queryByText('본문 2')).not.toBeNull();
    expect(document.querySelector('.saved-empty')).toBeNull();
    update({ savedIds: new Set([U(1), U(2)]) });
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.saved-item')).toHaveLength(2);
  });

  it('(b) ids 갱신이 실패해 빈 집합이 유지돼도(새 빈 Set 인스턴스 포함) 목록은 유지된다', async () => {
    const load = vi.fn<SavedItemsProps['load']>(async () => page([entry(1)]));
    const { update } = setup(load, []);
    await settle();
    update({ savedIds: new Set() });
    await settle();
    expect(screen.queryByText('본문 1')).not.toBeNull();
    expect(document.querySelector('.saved-empty')).toBeNull();
  });

  it('(c) 저장 취소 뒤 다시 저장하면 늦은 응답에서도 항목이 보인다', async () => {
    const resolvers: Deferred[] = [];
    const load = vi.fn<SavedItemsProps['load']>(() => new Promise((r) => resolvers.push(r)));
    const { update } = setup(load, [1, 2]);
    await settle();
    update({ savedIds: new Set([U(2)]) });
    update({ savedIds: new Set([U(1), U(2)]) });
    await settle();
    for (const r of resolvers) await act(async () => r(page([entry(1), entry(2)])));
    expect(screen.queryByText('본문 1')).not.toBeNull();
    expect(screen.queryByText('본문 2')).not.toBeNull();
  });
});
