/** FR-MSG-14 새 글 화면 직접 로드(새로고침·주소 입력): 첫 따라잡기 → 연결됨은 「연결 복귀」가 아니다(QA6 P3). 참고 출처: 일반 관념. */
import { StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUnreadLoader, UnreadsScreen, type UnreadsScreenProps } from '../../src/features/unreads/index.js';
import type { ActionResult, Message, Space, UnreadPage } from '../../src/data/index.js';

afterEach(cleanup);

type Res = ActionResult<UnreadPage>;
const sp = (id: string, name: string, unreadCount: number, extra: Partial<Space> = {}): Space => ({
  id, kind: 'channel', name, unreadCount, mentionCount: 0, unreadThreadCount: 0, lastReadSeq: 0, ...extra,
});
const msg = (conv: string, seq: number, extra: Partial<Message> = {}): Message => ({
  id: `${conv}-m${seq}`, conversationId: conv, seq, author: 'B', authorId: 'u2',
  createdAt: new Date(Date.UTC(2026, 11, 2, 0, seq)).toISOString(), body: `본문 ${conv} ${seq}`, replyCount: 0, ...extra,
});
const page = (messages: readonly Message[], after: number, hasMore = false): Res => ({
  ok: true,
  value: { messages: messages.filter((m) => (m.seq ?? 0) > after), hasMore, lastRawSeq: messages.at(-1)?.seq ?? after },
});
const flush = async () => {
  for (let i = 0; i < 8; i += 1) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};

function mount(props: Partial<UnreadsScreenProps> & Pick<UnreadsScreenProps, 'spaces' | 'loader'>, strict = false) {
  const full: UnreadsScreenProps = {
    connection: 'connected',
    markRead: vi.fn(async (): Promise<ActionResult<null>> => ({ ok: true, value: null })),
    announce: vi.fn(),
    onOpen: vi.fn(),
    ...props,
  };
  const el = (p: UnreadsScreenProps) => (strict ? <StrictMode><UnreadsScreen {...p} /></StrictMode> : <UnreadsScreen {...p} />);
  const view = render(el(full));
  return { ...view, props: full, rerender: (next: Partial<UnreadsScreenProps>) => view.rerender(el({ ...full, ...next })) };
}
const ids = (load: { mock: { calls: readonly unknown[][] } }) => load.mock.calls.map((c) => c[0]).sort();

describe('FR-MSG-14 직접 로드 — 대화당 GET 1회', () => {
  it('따라잡기 중 빈 목록으로 마운트 → 목록·연결됨이 오면 대화마다 1회만 조회한다', async () => {
    const load = vi.fn(async (id: string, after: number) => page([msg(id, 1)], after));
    const h = mount({ spaces: [], connection: 'catching-up', loader: createUnreadLoader(load) });
    await flush();
    h.rerender({ spaces: [sp('c1', 'general', 1), sp('c2', 'random', 1)], connection: 'connected' });
    await flush();
    expect(ids(load)).toEqual(['c1', 'c2']);
  });

  it('따라잡기 중 목록이 먼저 와 조회를 시작해도 → 연결됨 뒤 다시 조회하지 않는다', async () => {
    const load = vi.fn(async (id: string, after: number) => page([msg(id, 1)], after));
    const h = mount({ spaces: [sp('c1', 'general', 1), sp('c2', 'random', 1)], connection: 'catching-up', loader: createUnreadLoader(load) });
    await flush();
    h.rerender({ connection: 'connected' });
    await flush();
    expect(ids(load)).toEqual(['c1', 'c2']);
  });

  it('StrictMode에서도 직접 로드 순서는 대화마다 1회다', async () => {
    const load = vi.fn(async (id: string, after: number) => page([msg(id, 1)], after));
    const h = mount({ spaces: [], connection: 'catching-up', loader: createUnreadLoader(load) }, true);
    await flush();
    h.rerender({ spaces: [sp('c1', 'general', 1), sp('c2', 'random', 1)], connection: 'connected' });
    await flush();
    expect(ids(load)).toEqual(['c1', 'c2']);
  });

  it('첫 연결 뒤의 끊김 → 연결됨은 여전히 받은 그룹을 다시 조회한다(B4)', async () => {
    const load = vi.fn(async (id: string, after: number) => page([msg(id, 1)], after));
    const h = mount({ spaces: [sp('c1', 'general', 1)], connection: 'catching-up', loader: createUnreadLoader(load) });
    await flush();
    h.rerender({ connection: 'connected' });
    await flush();
    h.rerender({ connection: 'reconnecting' });
    await flush();
    h.rerender({ connection: 'catching-up' });
    await flush();
    h.rerender({ connection: 'connected' });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('끊긴 상태로 마운트(앱 안 재연결 중) → 연결됨은 복귀로 다시 조회한다', async () => {
    const load = vi.fn(async (id: string, after: number) => page([msg(id, 1)], after));
    const h = mount({ spaces: [sp('c1', 'general', 1)], connection: 'reconnecting', loader: createUnreadLoader(load) });
    await flush();
    h.rerender({ connection: 'catching-up' });
    await flush();
    h.rerender({ connection: 'connected' });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
