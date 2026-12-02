/** FR-MSG-14 새 글 화면 세대 재조회·로더 수명·끊김 차단(Codex r1 P1-2·P2-3·P2-4·P2-5·P2-7·P3-8·P3-9). 참고 출처: 일반 관념. */
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUnreadLoader, UnreadsScreen, type UnreadsScreenProps } from '../../src/features/unreads/index.js';
import type { ActionResult, Message, Space, UnreadPage } from '../../src/data/index.js';
import { UNREADS_COPY } from '../../src/ui/copy.js';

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
function deferred() {
  let resolve!: (v: Res) => void;
  const promise = new Promise<Res>((r) => (resolve = r));
  return { promise, resolve };
}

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
const group = (name: string) => screen.getByRole('region', { name: new RegExp(name) });
const bodies = (name: string) => within(group(name)).queryAllByRole('listitem').map((li) => /본문 \S+ (\d+)|(고친 본문)/.exec(li.textContent ?? '')?.[0]);

describe('FR-MSG-14 P1-2 세대 기반 재조회', () => {
  it('조회가 늦게 오는 사이 새 글이 오면 응답 뒤 1회 더 조회해 새 글까지 보인다', async () => {
    const first = deferred();
    let data = [msg('c1', 1)];
    const load = vi.fn((_id: string, after: number) => (load.mock.calls.length === 1 ? first.promise : Promise.resolve(page(data, after))));
    const h = mount({ spaces: [sp('c1', 'general', 1)], loader: createUnreadLoader(load) });
    await flush();
    data = [msg('c1', 1), msg('c1', 2)];
    h.rerender({ spaces: [sp('c1', 'general', 2)] });
    await flush();
    // 진행 중 요청과 같은 대화 요청은 새로 만들지 않는다.
    expect(load).toHaveBeenCalledTimes(1);
    first.resolve(page([msg('c1', 1)], 0));
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(bodies('#general')).toEqual(['본문 c1 1', '본문 c1 2']);
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('FR-MSG-14 P2-4 수정·삭제·410', () => {
  it('받은 글의 수정·삭제는 세대 신호로 다시 조회해 반영하고, 410(epoch)은 전부 다시 조회한다', async () => {
    let data = [msg('c1', 1), msg('c1', 2)];
    const load = vi.fn(async (_id: string, after: number) => page(data, after));
    const h = mount({ spaces: [sp('c1', 'general', 2)], loader: createUnreadLoader(load) });
    await flush();
    expect(bodies('#general')).toEqual(['본문 c1 1', '본문 c1 2']);
    // 수정: unread 수는 그대로, 대화 세대만 오른다.
    data = [msg('c1', 1, { body: '고친 본문' }), msg('c1', 2)];
    h.rerender({ spaces: [sp('c1', 'general', 2)], revision: new Map([['c1', 1]]) });
    await flush();
    expect(bodies('#general')).toEqual(['고친 본문', '본문 c1 2']);
    // 삭제: unread 2 → 1, 지운 글은 사라진다.
    data = [msg('c1', 1, { body: '고친 본문' })];
    h.rerender({ spaces: [sp('c1', 'general', 1)], revision: new Map([['c1', 2]]) });
    await flush();
    expect(bodies('#general')).toEqual(['고친 본문']);
    const calls = load.mock.calls.length;
    h.rerender({ spaces: [sp('c1', 'general', 1)], revision: new Map([['c1', 2]]), epoch: 1 });
    await flush();
    expect(load.mock.calls.length).toBe(calls + 1);
  });

  it('따라잡기 → 연결됨(끊김을 거치지 않음)도 받은 그룹을 다시 조회한다', async () => {
    const load = vi.fn(async (_id: string, after: number) => page([msg('c1', 1)], after));
    const h = mount({ spaces: [sp('c1', 'general', 1)], loader: createUnreadLoader(load) });
    await flush();
    h.rerender({ connection: 'catching-up' });
    await flush();
    const calls = load.mock.calls.length;
    h.rerender({ connection: 'connected' });
    await flush();
    expect(load.mock.calls.length).toBe(calls + 1);
  });
});

describe('FR-MSG-14 P2-3 tombstone 페이지', () => {
  it('첫 100건이 tombstone이고 101번째가 정상이면 이어서 조회해 1건을 보인다', async () => {
    const load = vi.fn(async (_id: string, after: number): Promise<Res> =>
      after === 0 ? { ok: true, value: { messages: [], hasMore: true, lastRawSeq: 100 } } : page([msg('c1', 101)], after));
    mount({ spaces: [sp('c1', 'general', 1)], loader: createUnreadLoader(load) });
    await flush();
    expect(load.mock.calls).toEqual([['c1', 0], ['c1', 100]]);
    expect(bodies('#general')).toEqual(['본문 c1 101']);
  });

  it('그룹당 최대 3페이지 — 넘으면 「대화에서 n건 더 보기」로 대화를 연다', async () => {
    const load = vi.fn(async (_id: string, after: number): Promise<Res> => ({ ok: true, value: { messages: [], hasMore: true, lastRawSeq: after + 100 } }));
    mount({ spaces: [sp('c1', 'general', 2)], loader: createUnreadLoader(load) });
    await flush();
    expect(load).toHaveBeenCalledTimes(3);
    const more = within(group('#general')).getByRole('link', { name: UNREADS_COPY.moreInConversation(2) });
    expect(more.getAttribute('href')).toBe('/c/c1');
  });
});

describe('FR-MSG-14 P2-5 로더 수명', () => {
  it('화면을 떠나면 대기 요청은 시작하지 않고, 다시 들어오면 같은 큐로 동시 ≤4·같은 대화 중복 0', async () => {
    const active = new Set<string>();
    const starts: string[] = [];
    let maxActive = 0;
    let dup = 0;
    const waits = new Map<string, ReturnType<typeof deferred>[]>();
    const load = vi.fn((id: string) => {
      if (active.has(id)) dup += 1;
      active.add(id);
      starts.push(id);
      maxActive = Math.max(maxActive, active.size);
      const d = deferred();
      waits.set(id, [...(waits.get(id) ?? []), d]);
      return d.promise.finally(() => active.delete(id));
    });
    const loader = createUnreadLoader(load);
    const spaces = Array.from({ length: 8 }, (_, i) => sp(`c${i}`, `ch${i}`, 1));
    const h = mount({ spaces, loader });
    await flush();
    expect(starts).toEqual(['c0', 'c1', 'c2', 'c3']);
    h.unmount();
    waits.get('c0')![0]!.resolve(page([msg('c0', 1)], 0));
    await flush();
    // 화면을 떠난 뒤 대기 요청(c4–c7)은 시작하지 않는다.
    expect(starts).toEqual(['c0', 'c1', 'c2', 'c3']);
    mount({ spaces, loader });
    await flush();
    expect(maxActive).toBeLessThanOrEqual(4);
    expect(dup).toBe(0);
    for (let round = 0; round < 6; round += 1) {
      for (const list of waits.values()) list.forEach((d) => d.resolve(page([], 0)));
      await flush();
    }
    expect(maxActive).toBeLessThanOrEqual(4);
    expect(dup).toBe(0);
    expect(new Set(starts)).toEqual(new Set(spaces.map((s) => s.id)));
  });

  it('목록에서 빠진 대화(탈퇴·삭제)의 대기 요청은 시작하지 않는다', async () => {
    const starts: string[] = [];
    const holds: ReturnType<typeof deferred>[] = [];
    const load = vi.fn((id: string) => {
      starts.push(id);
      const d = deferred();
      holds.push(d);
      return d.promise;
    });
    const spaces = Array.from({ length: 5 }, (_, i) => sp(`c${i}`, `ch${i}`, 1));
    const h = mount({ spaces, loader: createUnreadLoader(load) });
    await flush();
    h.rerender({ spaces: spaces.slice(0, 4) });
    await flush();
    holds[0]!.resolve(page([], 0));
    await flush();
    expect(starts).not.toContain('c4');
  });
});

describe('FR-MSG-14 P2-7·P3-8·P3-9', () => {
  it('읽음 표시 결과 미확인(timedOut)은 실패 문구가 아니라 확인 문구', async () => {
    const markRead = vi.fn(async (): Promise<ActionResult<null>> => ({ ok: false, status: 'network', timedOut: true }));
    mount({ spaces: [sp('c1', 'general', 1)], loader: createUnreadLoader(async (_id, after) => page([msg('c1', 1)], after)), markRead });
    await flush();
    await act(async () => void fireEvent.click(within(group('#general')).getByRole('button', { name: UNREADS_COPY.markRead })));
    await flush();
    expect(screen.getByText(UNREADS_COPY.markReadUnconfirmed)).toBeTruthy();
    expect(screen.queryByText(/읽음으로 표시하지 못했습니다/)).toBeNull();
  });

  it('StrictMode(개발 모드)에서도 그룹 응답을 버리지 않는다', async () => {
    mount({ spaces: [sp('c1', 'general', 1)], loader: createUnreadLoader(async (_id, after) => page([msg('c1', 1)], after)) }, true);
    await flush();
    expect(bodies('#general')).toEqual(['본문 c1 1']);
  });

  it('끊김 중 「다시 시도」·「대화 n개 더」는 aria-disabled, 눌러도 GET 0 + G-134', async () => {
    const spaces = Array.from({ length: 31 }, (_, i) => sp(`c${i}`, `ch${i}`, 1));
    const load = vi.fn(async (id: string, after: number): Promise<Res> => (id === 'c0' ? { ok: false, status: 500 } : page([msg(id, 1)], after)));
    const h = mount({ spaces, loader: createUnreadLoader(load) });
    await flush();
    h.rerender({ connection: 'offline' });
    await flush();
    const calls = load.mock.calls.length;
    const retry = within(group('#ch0 ')).getByRole('button', { name: '다시 시도' });
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    await act(async () => void fireEvent.click(retry));
    const more = screen.getByRole('button', { name: UNREADS_COPY.moreConversations(1) });
    expect(more.getAttribute('aria-disabled')).toBe('true');
    await act(async () => void fireEvent.click(more));
    await flush();
    expect(load.mock.calls.length).toBe(calls);
    expect(screen.getByText(UNREADS_COPY.offline)).toBeTruthy();
  });
});
