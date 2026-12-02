/** FR-MSG-14 「새 글」 화면(CMP-39, UI_STATES §2-18). 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUnreadLoader, UnreadsScreen, type UnreadsScreenProps } from '../../src/features/unreads/index.js';
import type { ActionResult, Message, Space, UnreadPage } from '../../src/data/index.js';
import { UNREADS_COPY } from '../../src/ui/copy.js';

afterEach(cleanup);

const sp = (id: string, name: string, unreadCount: number, extra: Partial<Space> = {}): Space => ({
  id, kind: 'channel', name, unreadCount, mentionCount: 0, unreadThreadCount: 0, lastReadSeq: 0, ...extra,
});
const msg = (conv: string, seq: number, minute: number, extra: Partial<Message> = {}): Message => ({
  id: `${conv}-m${seq}`, conversationId: conv, seq, author: 'B', authorId: 'u2',
  createdAt: new Date(Date.UTC(2026, 11, 2, 0, minute)).toISOString(), body: `본문 ${conv} ${seq}`, replyCount: 0, ...extra,
});
const range = (conv: string, from: number, to: number, base: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => msg(conv, from + i, base + i));
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};

function setup(spaces: readonly Space[], data: Record<string, readonly Message[] | 'fail'>, overrides: Partial<UnreadsScreenProps> = {}) {
  const load = vi.fn(async (id: string, after: number): Promise<ActionResult<UnreadPage>> => {
    const d = data[id];
    if (d === 'fail' || d === undefined) return { ok: false, status: 500 };
    const value = d.filter((m) => (m.seq ?? 0) > after);
    return { ok: true, value: { messages: value, hasMore: false, lastRawSeq: value.at(-1)?.seq ?? after } };
  });
  const markRead = vi.fn(async (): Promise<ActionResult<null>> => ({ ok: true, value: null }));
  const announce = vi.fn();
  const onOpen = vi.fn();
  const props: UnreadsScreenProps = { spaces, connection: 'connected', loader: createUnreadLoader(load), markRead, announce, onOpen, ...overrides };
  const view = render(<UnreadsScreen {...props} />);
  const rerender = (next: Partial<UnreadsScreenProps>) => view.rerender(<UnreadsScreen {...props} {...next} />);
  return { load, markRead, announce, onOpen, rerender };
}
const groups = () => screen.queryAllByRole('region').filter((r) => r.classList.contains('unreads-group'));
const groupNamed = (name: string) => screen.getByRole('region', { name: new RegExp(name) });

it('FR-MSG-14 안 읽은 대화별 그룹·오래된→최신·그룹당 20건, 읽음으로 표시는 보인 마지막 seq로 1회', async () => {
  const c1 = range('c1', 1, 25, 0);
  const c2 = range('c2', 1, 2, 100);
  const h = setup([sp('c1', 'general', 25), sp('c2', 'dev', 2), sp('c3', 'quiet', 0)], { c1, c2, c3: [] });
  await flush();
  // 안 읽은 대화만, 최신 활동 대화가 먼저.
  expect(groups().map((g) => within(g).getByRole('heading', { level: 2 }).textContent)).toEqual([
    expect.stringContaining('#dev'),
    expect.stringContaining('#general'),
  ]);
  expect(h.load).not.toHaveBeenCalledWith('c3', expect.anything());
  const general = groupNamed('#general');
  const items = within(general).getAllByRole('listitem');
  expect(items).toHaveLength(20);
  expect(items[0]?.textContent).toContain('본문 c1 1');
  expect(items[19]?.textContent).toContain('본문 c1 20');
  const more = within(general).getByRole('link', { name: UNREADS_COPY.moreInConversation(5) });
  expect(more.getAttribute('href')).toBe('/c/c1#message-c1-m1');
  // 화면을 여는 것만으로는 읽음 처리 0.
  expect(h.markRead).not.toHaveBeenCalled();
  await act(async () => void fireEvent.click(within(general).getByRole('button', { name: UNREADS_COPY.markRead })));
  expect(h.markRead).toHaveBeenCalledTimes(1);
  expect(h.markRead).toHaveBeenCalledWith('c1', 20);
  expect(h.announce).toHaveBeenCalledWith(UNREADS_COPY.markedRead);
  // 읽음 위치가 20으로 오르면 그 뒤 새 글(21–25)은 남는다.
  h.rerender({ spaces: [sp('c1', 'general', 5, { lastReadSeq: 20 }), sp('c2', 'dev', 2), sp('c3', 'quiet', 0)] });
  await flush();
  const after = within(groupNamed('#general')).getAllByRole('listitem');
  expect(after.map((li) => /본문 c1 (\d+)/.exec(li.textContent ?? '')?.[1])).toEqual(['21', '22', '23', '24', '25']);
});

describe('FR-MSG-14 새 글 화면', () => {
  it('스레드 새 답글은 그룹 끝 행 — 원문을 알면 요약, 모르면 「스레드 열기」, 링크는 스레드 패널', async () => {
    const root = msg('c1', 1, 0, { id: 'r1', body: '원문 요약 글' });
    setup([sp('c1', 'general', 1, { unreadThreadCount: 2, unreadThreadRoots: ['r1', 'r2'] })], { c1: [msg('c1', 2, 1)] }, { messages: [root] });
    await flush();
    const g = groupNamed('#general');
    expect(within(g).getByText(UNREADS_COPY.threads(2))).toBeTruthy();
    const known = within(g).getByRole('link', { name: /원문 요약 글/ });
    expect(known.getAttribute('href')).toBe('/c/c1?thread=r1#message-r1');
    const unknown = within(g).getByRole('link', { name: UNREADS_COPY.openThread });
    expect(unknown.getAttribute('href')).toBe('/c/c1?thread=r2#message-r2');
  });

  it('실시간: 다른 기기 읽음·대화 삭제로 그룹이 사라지고, 새 글은 이어서 조회해 추가한다', async () => {
    const data: Record<string, readonly Message[]> = { c1: range('c1', 1, 2, 0), c2: range('c2', 1, 1, 10) };
    const h = setup([sp('c1', 'general', 2), sp('c2', 'dev', 1)], data);
    await flush();
    expect(groups()).toHaveLength(2);
    // c1에 새 글 1건(목록 재조회로 unread 3) → 그 그룹만 세대가 올라 읽음 위치부터 다시 조회(교체 — 수정·삭제도 반영, Codex r1 P1-2·P2-4).
    data['c1'] = range('c1', 1, 3, 0);
    h.rerender({ spaces: [sp('c1', 'general', 3), sp('c2', 'dev', 1)] });
    await flush();
    expect(h.load).toHaveBeenLastCalledWith('c1', 0);
    expect(within(groupNamed('#general')).getAllByRole('listitem')).toHaveLength(3);
    // 다른 기기에서 c2를 읽음(read.updated → lastReadSeq·unread 0) → 그룹 제거.
    h.rerender({ spaces: [sp('c1', 'general', 3), sp('c2', 'dev', 0, { lastReadSeq: 1 })] });
    await flush();
    expect(groups()).toHaveLength(1);
    // c1 삭제·탈퇴(목록에서 빠짐) → 빈 상태.
    h.rerender({ spaces: [sp('c2', 'dev', 0, { lastReadSeq: 1 })] });
    await flush();
    expect(groups()).toHaveLength(0);
    expect(screen.getByRole('heading', { name: UNREADS_COPY.emptyTitle })).toBeTruthy();
  });

  it('부분 실패: 실패한 그룹에만 오류와 「다시 시도」, 다시 시도하면 그 그룹만 다시 조회', async () => {
    const data: Record<string, readonly Message[] | 'fail'> = { c1: 'fail', c2: range('c2', 1, 1, 10) };
    const h = setup([sp('c1', 'general', 1), sp('c2', 'dev', 1)], data);
    await flush();
    const failed = groupNamed('#general');
    expect(within(failed).getByText(/이 대화의 새 글을 불러오지 못했습니다/)).toBeTruthy();
    expect(within(groupNamed('#dev')).queryByRole('button', { name: '다시 시도' })).toBeNull();
    data['c1'] = range('c1', 1, 1, 0);
    const calls = h.load.mock.calls.length;
    await act(async () => void fireEvent.click(within(failed).getByRole('button', { name: '다시 시도' })));
    await flush();
    expect(h.load.mock.calls.slice(calls)).toEqual([['c1', 0]]);
    expect(within(groupNamed('#general')).getAllByRole('listitem')).toHaveLength(1);
  });

  it('끊김 중 「읽음으로 표시」는 요청하지 않고 안내한다', async () => {
    const h = setup([sp('c1', 'general', 1)], { c1: range('c1', 1, 1, 0) });
    await flush();
    h.rerender({ connection: 'offline' });
    const button = within(groupNamed('#general')).getByRole('button', { name: UNREADS_COPY.markRead });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await act(async () => void fireEvent.click(button));
    expect(h.markRead).not.toHaveBeenCalled();
    expect(screen.getByText(UNREADS_COPY.offline)).toBeTruthy();
  });

  it('따라잡기·재연결 중에도 「읽음으로 표시」는 보내지 않는다(연결됨일 때만)', async () => {
    const h = setup([sp('c1', 'general', 1)], { c1: range('c1', 1, 1, 0) });
    await flush();
    h.rerender({ connection: 'catching-up' });
    const button = within(groupNamed('#general')).getByRole('button', { name: UNREADS_COPY.markRead });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await act(async () => void fireEvent.click(button));
    expect(h.markRead).not.toHaveBeenCalled();
    expect(screen.getByText(UNREADS_COPY.offline)).toBeTruthy();
  });

  it('30개 대화까지만 요청하고 「대화 n개 더」로 다음을 불러온다', async () => {
    const spaces = Array.from({ length: 32 }, (_, i) => sp(`c${i}`, `ch${i}`, 1));
    const data = Object.fromEntries(spaces.map((s, i) => [s.id, [msg(s.id, 1, i)]]));
    const h = setup(spaces, data);
    await flush();
    expect(new Set(h.load.mock.calls.map((c) => c[0])).size).toBe(30);
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: UNREADS_COPY.moreConversations(2) })));
    await flush();
    expect(new Set(h.load.mock.calls.map((c) => c[0])).size).toBe(32);
  });

  it('뒤로 돌아왔는데 방금 연 항목이 읽혀 사라졌으면 포커스는 제목(h1) — body로 떨어지지 않는다', async () => {
    setup([sp('c1', 'general', 1)], { c1: range('c1', 1, 1, 0) }, { restoreFocusId: 'gone-id' });
    await flush();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: UNREADS_COPY.title }));
  });

  it('FR-MSG-14 D1 스레드 새 답글 수는 스레드 수가 아니라 unread_reply_count 합 (스레드 1개·답글 2개 → 2)', async () => {
    setup([sp('c1', 'general', 1, { unreadThreadCount: 1, unreadReplyCount: 2, unreadThreadRoots: ['r1'] })], { c1: [msg('c1', 2, 1)] });
    await flush();
    expect(within(groupNamed('#general')).getByText(UNREADS_COPY.threads(2))).toBeTruthy();
    expect(within(groupNamed('#general')).queryByText(UNREADS_COPY.threads(1))).toBeNull();
  });

  describe('FR-MSG-14 D4 뒤로 포커스 폴백(§2-18-7)', () => {
    const three = [sp('c1', 'a', 1), sp('c2', 'b', 1), sp('c3', 'c', 1)];
    const data = { c1: [msg('c1', 1, 3)], c2: [msg('c2', 1, 2)], c3: [msg('c3', 1, 1)] };
    const order = ['c1', 'c2', 'c3'];
    const h2Of = (name: string) => within(groupNamed(name)).getByRole('heading', { level: 2 });

    it('열었던 그룹이 사라졌으면 다음 그룹 h2', async () => {
      setup([three[0]!, three[2]!], data, { restoreFocusId: 'c2-m1', restoreGroup: { id: 'c2', order } });
      await flush();
      expect(document.activeElement).toBe(h2Of('#c'));
    });

    it('다음 그룹이 없으면 이전 그룹 h2', async () => {
      setup([three[0]!], data, { restoreFocusId: 'c3-m1', restoreGroup: { id: 'c3', order } });
      await flush();
      expect(document.activeElement).toBe(h2Of('#a'));
    });

    it('그룹이 모두 사라졌으면 h1', async () => {
      setup([], data, { restoreFocusId: 'c2-m1', restoreGroup: { id: 'c2', order } });
      await flush();
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: UNREADS_COPY.title }));
    });

    it('항목만 사라지고 그룹이 남으면 그 그룹 h2', async () => {
      setup([three[1]!], { c2: [msg('c2', 2, 2)] }, { restoreFocusId: 'c2-m1', restoreGroup: { id: 'c2', order } });
      await flush();
      expect(document.activeElement).toBe(h2Of('#b'));
    });
  });

  it('항목 클릭은 그 메시지 링크로 이동한다', async () => {
    const h = setup([sp('c1', 'general', 1)], { c1: range('c1', 1, 1, 0) });
    await flush();
    const link = within(groupNamed('#general')).getAllByRole('link')[0]!;
    expect(link.getAttribute('href')).toBe('/c/c1#message-c1-m1');
    await act(async () => void fireEvent.click(link));
    expect(h.onOpen).toHaveBeenCalledWith('/c/c1#message-c1-m1', 'c1-m1');
  });
});
