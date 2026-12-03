/** FR-MSG-14 새 글 화면 상태 모델: 로딩 / 목록 오류 / 빈 / 그룹 — 서로 배타(QA8 P3 오프라인 새로고침). 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUnreadLoader, UnreadsScreen, type UnreadsScreenProps } from '../../src/features/unreads/index.js';
import type { ActionResult, Message, Space, UnreadPage } from '../../src/data/index.js';
import { ERROR_COPY, UNREADS_COPY } from '../../src/ui/copy.js';

afterEach(cleanup);

type Res = ActionResult<UnreadPage>;
const sp = (id: string, name: string, unreadCount: number): Space => ({
  id, kind: 'channel', name, unreadCount, mentionCount: 0, unreadThreadCount: 0, lastReadSeq: 0,
});
const msg = (conv: string, seq: number): Message => ({
  id: `${conv}-m${seq}`, conversationId: conv, seq, author: 'B', authorId: 'u2',
  createdAt: new Date(Date.UTC(2026, 11, 2, 0, seq)).toISOString(), body: `본문 ${conv} ${seq}`, replyCount: 0,
});
const page = (messages: readonly Message[], after: number): Res => ({
  ok: true,
  value: { messages: messages.filter((m) => (m.seq ?? 0) > after), hasMore: false, lastRawSeq: messages.at(-1)?.seq ?? after },
});
const flush = async () => {
  for (let i = 0; i < 8; i += 1) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};

function mount(props: Partial<UnreadsScreenProps> & Pick<UnreadsScreenProps, 'spaces'>) {
  const load = vi.fn(async (id: string, after: number) => page([msg(id, 1)], after));
  const full: UnreadsScreenProps = {
    connection: 'connected',
    loader: createUnreadLoader(load),
    markRead: vi.fn(async (): Promise<ActionResult<null>> => ({ ok: true, value: null })),
    announce: vi.fn(),
    onOpen: vi.fn(),
    ...props,
  };
  const view = render(<UnreadsScreen {...full} />);
  return { load, rerender: (next: Partial<UnreadsScreenProps>) => view.rerender(<UnreadsScreen {...full} {...next} />) };
}
const emptyShown = () => screen.queryByText(UNREADS_COPY.emptyTitle) !== null || screen.queryByText(UNREADS_COPY.emptyHint) !== null;

describe('FR-MSG-14 목록 오류·로딩에서는 빈 상태가 보이지 않는다', () => {
  it('목록 오류(대화 0, 오프라인 새로고침) → 오류 + 「다시 시도」만, 빈 상태 없음', async () => {
    const onRetryList = vi.fn();
    mount({ spaces: [], listState: 'error', connection: 'offline', onRetryList });
    await flush();
    expect(emptyShown()).toBe(false);
    expect(screen.getByRole('alert').textContent).toContain(ERROR_COPY.network);
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(onRetryList).toHaveBeenCalledTimes(1);
  });

  it('목록 로딩(대화 0) → 빈 상태도 오류도 없음', async () => {
    mount({ spaces: [], listState: 'loading', connection: 'catching-up' });
    await flush();
    expect(emptyShown()).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('목록 오류 → 연결 복귀로 목록이 오면 오류가 사라지고 그룹이 보인다', async () => {
    const h = mount({ spaces: [], listState: 'error', connection: 'offline', onRetryList: vi.fn() });
    await flush();
    h.rerender({ spaces: [sp('c1', 'general', 1)], listState: 'ready', connection: 'connected' });
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(emptyShown()).toBe(false);
    expect(screen.getByRole('region', { name: /#general/ })).toBeTruthy();
    expect(screen.getByText('본문 c1 1')).toBeTruthy();
  });

  it('목록을 받았고 그룹 조건 대화가 0이면 확정 빈 상태(기존 동작)', async () => {
    mount({ spaces: [sp('c1', 'general', 0)], listState: 'ready' });
    await flush();
    expect(screen.getByText(UNREADS_COPY.emptyTitle)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
