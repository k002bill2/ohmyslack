/**
 * FR-MSG-14 「새 글」 연결 복귀 재조회 규칙(unreads-storm-fix, UI_STATES §2-18-6): 완료 기록마다 유효한 연결 세대를 둔다.
 * 오류 그룹 = 다음 연결됨 진입에서 1회 자동 재조회(전이 없으면 0), 따라잡기 중 받은 그룹 = 복귀 재조회 0. 참고 출처: 일반 관념.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUnreadLoader, UnreadsScreen, type UnreadsScreenProps } from '../../src/features/unreads/index.js';
import type { ActionResult, Message, Space, UnreadPage } from '../../src/data/index.js';

afterEach(cleanup);

type Res = ActionResult<UnreadPage>;
const sp = (id: string, name: string, unreadCount: number, extra: Partial<Space> = {}): Space => ({
  id, kind: 'channel', name, unreadCount, mentionCount: 0, unreadThreadCount: 0, lastReadSeq: 0, ...extra,
});
const msg = (conv: string, seq: number): Message => ({
  id: `${conv}-m${seq}`, conversationId: conv, seq, author: 'B', authorId: 'u2',
  createdAt: new Date(Date.UTC(2026, 11, 2, 0, seq)).toISOString(), body: `본문 ${conv} ${seq}`, replyCount: 0,
});
const page = (messages: readonly Message[], after: number): Res => ({
  ok: true,
  value: { messages: messages.filter((m) => (m.seq ?? 0) > after), hasMore: false, lastRawSeq: messages.at(-1)?.seq ?? after },
});
const FAIL: Res = { ok: false, status: 'network' };
const flush = async () => {
  for (let i = 0; i < 8; i += 1) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};
function mount(props: Partial<UnreadsScreenProps> & Pick<UnreadsScreenProps, 'spaces' | 'loader'>) {
  const full: UnreadsScreenProps = {
    connection: 'connected',
    markRead: vi.fn(async (): Promise<ActionResult<null>> => ({ ok: true, value: null })),
    announce: vi.fn(),
    onOpen: vi.fn(),
    ...props,
  };
  const view = render(<UnreadsScreen {...full} />);
  let current = full;
  return {
    ...view,
    rerender: (next: Partial<UnreadsScreenProps>) => {
      current = { ...current, ...next };
      view.rerender(<UnreadsScreen {...current} />);
    },
  };
}
const per = (load: { mock: { calls: readonly unknown[][] } }, id: string) => load.mock.calls.filter((c) => c[0] === id).length;
/** 진짜 끊김 → 복귀(연결됨 진입 1회). */
const reconnect = async (h: ReturnType<typeof mount>) => {
  h.rerender({ connection: 'offline' });
  await flush();
  h.rerender({ connection: 'catching-up' });
  await flush();
  h.rerender({ connection: 'connected' });
  await flush();
};

describe('FR-MSG-14 오류 그룹 자동 회복(R2)·전이당 상한(R1)', () => {
  it('직접 로드(따라잡기 마운트) 중 실패한 그룹은 첫 연결됨에서 1회 자동 재조회해 회복한다 — 성공 그룹은 0회', async () => {
    let fail = true;
    const load = vi.fn(async (id: string, after: number) => (id === 'c1' && fail ? FAIL : page([msg(id, 1)], after)));
    const h = mount({ spaces: [sp('c1', 'general', 1), sp('c2', 'random', 1)], connection: 'catching-up', loader: createUnreadLoader(load) });
    await flush();
    expect(screen.getAllByRole('button', { name: '다시 시도' })).toHaveLength(1);
    fail = false;
    h.rerender({ connection: 'connected' });
    await flush();
    expect(per(load, 'c1')).toBe(2);
    expect(per(load, 'c2')).toBe(1);
    expect(screen.queryAllByRole('button', { name: '다시 시도' })).toHaveLength(0);
    expect(screen.getByText('본문 c1 1')).toBeTruthy();
  });

  it('계속 실패하는 그룹: 연결됨 진입 1회당 정확히 1회, 전이가 없으면 자동 재요청 0', async () => {
    const load = vi.fn(async (id: string, after: number) => (id === 'c1' ? FAIL : page([msg(id, 1)], after)));
    const h = mount({ spaces: [sp('c1', 'general', 1)], loader: createUnreadLoader(load) });
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i += 1) await flush();
    expect(load).toHaveBeenCalledTimes(1);
    await reconnect(h);
    expect(load).toHaveBeenCalledTimes(2);
    await reconnect(h);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('조회 중 연결 전이가 지나간 뒤 실패해도 1회 이어서 재조회한다(전이 뒤 끝난 오류가 남지 않음)', async () => {
    const pending: ((r: Res) => void)[] = [];
    const load = vi.fn((_id: string, after: number) =>
      load.mock.calls.length === 1 ? new Promise<Res>((r) => pending.push(r)) : Promise.resolve(page([msg('c1', 1)], after)));
    const h = mount({ spaces: [sp('c1', 'general', 1)], loader: createUnreadLoader(load) });
    await flush();
    h.rerender({ connection: 'reconnecting' });
    await flush();
    h.rerender({ connection: 'connected' });
    await flush();
    await act(async () => pending[0]?.(FAIL));
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.queryAllByRole('button', { name: '다시 시도' })).toHaveLength(0);
  });
});

describe('FR-MSG-14 끊긴 채 진입 → 복귀(R3·R4)', () => {
  it('끊긴 채 앱 안 진입 → 복귀: 끊긴 동안 새 글이 온 대화 2회·다른 대화 1회, 새 글 표시(가짜 복귀 재조회 0)', async () => {
    let data = [msg('c1', 1)];
    const load = vi.fn(async (id: string, after: number) => page(id === 'c1' ? data : [msg(id, 1)], after));
    const h = mount({ spaces: [sp('c1', 'general', 1), sp('c2', 'random', 1)], connection: 'offline', loader: createUnreadLoader(load) });
    await flush();
    expect(load).toHaveBeenCalledTimes(0);
    h.rerender({ connection: 'catching-up' });
    await flush();
    // 따라잡기가 끊긴 동안 온 새 글을 알린다(unread 수·대화 세대).
    data = [msg('c1', 1), msg('c1', 2)];
    h.rerender({ spaces: [sp('c1', 'general', 2), sp('c2', 'random', 1)], revision: new Map([['c1', 1]]) });
    await flush();
    h.rerender({ connection: 'connected' });
    await flush();
    expect(per(load, 'c1')).toBe(2);
    expect(per(load, 'c2')).toBe(1);
    expect(screen.getByText('본문 c1 2')).toBeTruthy();
  });

  it('끊긴 채 진입 → 복귀 중 조회 실패 → 연결됨: 실패 그룹만 1회 자동 재조회', async () => {
    let fail = true;
    const load = vi.fn(async (id: string, after: number) => (id === 'c1' && fail ? FAIL : page([msg(id, 1)], after)));
    const h = mount({ spaces: [sp('c1', 'general', 1), sp('c2', 'random', 1)], connection: 'offline', loader: createUnreadLoader(load) });
    await flush();
    h.rerender({ connection: 'catching-up' });
    await flush();
    fail = false;
    h.rerender({ connection: 'connected' });
    await flush();
    expect(per(load, 'c1')).toBe(2);
    expect(per(load, 'c2')).toBe(1);
    expect(screen.queryAllByRole('button', { name: '다시 시도' })).toHaveLength(0);
  });
});
