/** FR-MSG-14 「새 글」 — 새 답글만 있는 대화 그룹(UI_STATES §2-18, unreads-threads 2026-12-03). 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUnreadLoader, UnreadsScreen, type UnreadsScreenProps } from '../../src/features/unreads/index.js';
import { AppShell } from '../../src/features/layout/index.js';
import { createMemoryHistory } from '../../src/app/route.js';
import type { ActionResult, Message, Space, UnreadPage } from '../../src/data/index.js';
import { UNREADS_COPY } from '../../src/ui/copy.js';
import { memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

afterEach(cleanup);

const sp = (id: string, name: string, unreadCount: number, extra: Partial<Space> = {}): Space => ({
  id, kind: 'channel', name, unreadCount, mentionCount: 0, unreadThreadCount: 0, lastReadSeq: 0, ...extra,
});
const threads = (roots: readonly string[], replies = roots.length): Partial<Space> => ({
  unreadThreadCount: roots.length, unreadThreadRoots: roots, unreadReplyCount: replies,
});
const msg = (conv: string, seq: number, minute: number): Message => ({
  id: `${conv}-m${seq}`, conversationId: conv, seq, author: 'B', authorId: 'u2',
  createdAt: new Date(Date.UTC(2026, 11, 2, 0, minute)).toISOString(), body: `본문 ${conv} ${seq}`, replyCount: 0,
});
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};

function setup(spaces: readonly Space[], data: Record<string, readonly Message[]>, overrides: Partial<UnreadsScreenProps> = {}) {
  const load = vi.fn(async (id: string, after: number): Promise<ActionResult<UnreadPage>> => {
    const value = (data[id] ?? []).filter((m) => (m.seq ?? 0) > after);
    return { ok: true, value: { messages: value, hasMore: false, lastRawSeq: value.at(-1)?.seq ?? after } };
  });
  const markRead = vi.fn(async (): Promise<ActionResult<null>> => ({ ok: true, value: null }));
  const props: UnreadsScreenProps = { spaces, connection: 'connected', loader: createUnreadLoader(load), markRead, announce: vi.fn(), onOpen: vi.fn(), ...overrides };
  const view = render(<UnreadsScreen {...props} />);
  const rerender = (next: Partial<UnreadsScreenProps>) => view.rerender(<UnreadsScreen {...props} {...next} />);
  return { load, markRead, rerender };
}
const groups = () => screen.queryAllByRole('region').filter((r) => r.classList.contains('unreads-group'));
const groupNamed = (name: string) => screen.getByRole('region', { name: new RegExp(name) });

describe('FR-MSG-14 새 답글만 있는 대화', () => {
  it('FR-MSG-14 답글만 대화도 그룹 — 대화 이름 + 스레드 행만, 원글 GET 0·읽음 버튼 0·더 보기 0', async () => {
    const h = setup([sp('c1', 'general', 1), sp('c2', 'dev', 0, threads(['r1', 'r2'], 3))], { c1: [msg('c1', 1, 0)] });
    await flush();
    expect(groups()).toHaveLength(2);
    const dev = groupNamed('#dev');
    expect(within(dev).getByRole('heading', { level: 2 }).textContent).toContain('#dev');
    // 원글 수 0은 표기하지 않는다(G-124 「안 읽은 메시지 0개」 0).
    expect(within(dev).queryByText(UNREADS_COPY.count(0))).toBeNull();
    expect(within(dev).getByText(UNREADS_COPY.threads(3))).toBeTruthy();
    expect(within(dev).getAllByRole('link', { name: UNREADS_COPY.openThread }).map((a) => a.getAttribute('href'))).toEqual([
      '/c/c2?thread=r1#message-r1',
      '/c/c2?thread=r2#message-r2',
    ]);
    expect(within(dev).queryByRole('button', { name: UNREADS_COPY.markRead })).toBeNull();
    expect(dev.querySelector('.unreads-list')).toBeNull();
    expect(dev.querySelector('.unreads-more-link')).toBeNull();
    expect(dev.querySelector('.skeleton')).toBeNull();
    // 원글 조회는 원글이 있는 대화만.
    expect(h.load.mock.calls.map(([id]) => id)).toEqual(['c1']);
  });

  it('FR-MSG-14 원글+답글 그룹을 읽음으로 표시하면 그룹은 남고 스레드 행만 유지', async () => {
    const h = setup([sp('c1', 'general', 2, threads(['r1']))], { c1: [msg('c1', 1, 0), msg('c1', 2, 1)] });
    await flush();
    const g = groupNamed('#general');
    const button = within(g).getByRole('button', { name: UNREADS_COPY.markRead });
    button.focus();
    await act(async () => void fireEvent.click(button));
    expect(h.markRead).toHaveBeenCalledWith('c1', 2);
    // read-state 반영: unread_count 0, 스레드는 그대로.
    h.rerender({ spaces: [sp('c1', 'general', 0, { lastReadSeq: 2, ...threads(['r1']) })] });
    await flush();
    expect(groups()).toHaveLength(1);
    const after = groupNamed('#general');
    expect(within(after).queryAllByRole('listitem').filter((li) => li.classList.contains('unreads-item'))).toHaveLength(0);
    expect(within(after).queryByRole('button', { name: UNREADS_COPY.markRead })).toBeNull();
    expect(within(after).getByText(UNREADS_COPY.threads(1))).toBeTruthy();
    expect(within(after).getByRole('link', { name: UNREADS_COPY.openThread })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: UNREADS_COPY.emptyTitle })).toBeNull();
    // 버튼이 사라지고 그룹이 남으면 포커스는 그 그룹 h2(body 금지, §2-18-3·UNREAD-AC-07).
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(within(after).getByRole('heading', { level: 2 }));
  });

  it('FR-MSG-14 스레드를 읽어 unread_threads에서 빠지고 원글도 0이면 그룹 제거 → 빈 상태', async () => {
    const h = setup([sp('c2', 'dev', 0, threads(['r1']))], {});
    await flush();
    expect(groups()).toHaveLength(1);
    h.rerender({ spaces: [sp('c2', 'dev', 0, { unreadThreadCount: 0, unreadThreadRoots: [], unreadReplyCount: 0 })] });
    await flush();
    expect(groups()).toHaveLength(0);
    expect(screen.getByRole('heading', { name: UNREADS_COPY.emptyTitle })).toBeTruthy();
    expect(h.load).not.toHaveBeenCalled();
  });

  it('FR-MSG-14 빈 상태 조건 — 원글 0·새 답글 0인 대화와 나간 대화만 있으면 빈 상태', async () => {
    const h = setup([sp('c1', 'quiet', 0), sp('c2', 'gone', 0, { left: true, ...threads(['r1']) })], {});
    await flush();
    expect(groups()).toHaveLength(0);
    expect(screen.getByRole('heading', { name: UNREADS_COPY.emptyTitle })).toBeTruthy();
    expect(h.load).not.toHaveBeenCalled();
  });

  it('FR-MSG-14 답글만 그룹도 30개 상한·「대화 n개 더」 — 원글 GET 0', async () => {
    const spaces = Array.from({ length: 31 }, (_, i) => sp(`t${i}`, `thread${i}`, 0, threads([`r${i}`])));
    const h = setup(spaces, {});
    await flush();
    expect(groups()).toHaveLength(30);
    const more = screen.getByRole('button', { name: UNREADS_COPY.moreConversations(1) });
    await act(async () => void fireEvent.click(more));
    await flush();
    expect(groups()).toHaveLength(31);
    expect(h.load).not.toHaveBeenCalled();
  });
});

describe('FR-MSG-14 사이드바 배지(답글만 대화)', () => {
  it('FR-MSG-14 배지는 원글 합만 — 답글만 대화는 배지 0이어도 화면에는 그룹', async () => {
    installViewport(1280);
    const history = createMemoryHistory('/unreads');
    render(
      <AppShell
        dataSource={memory({ spaces: [{ id: 'c1', kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 1, unreadThreadRoots: ['r1'], unreadReplyCount: 2 }] })}
        history={history}
      />,
    );
    await flush();
    const nav = screen.getByRole('navigation', { name: '공간' });
    const unreads = within(nav).getByRole('link', { name: new RegExp(`^${UNREADS_COPY.title}`) });
    expect(unreads.querySelector('.unread-badge')).toBeNull();
    expect(screen.getByRole('region', { name: /#general/ })).toBeTruthy();
    expect(screen.getByText(UNREADS_COPY.threads(2))).toBeTruthy();
  });
});
