/** FR-MSG-14 「새 글」 같은 대화 중복 조회 0(UI_STATES §2-18-6) — 응답이 실제 시간 순서로 흩어져 올 때. 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createUnreadLoader, UnreadsScreen, type UnreadsScreenProps } from '../../src/features/unreads/index.js';
import type { ActionResult, Space, UnreadPage } from '../../src/data/index.js';

// 브라우저처럼 React 스케줄러가 렌더·effect 시점을 정하게 한다(act가 모든 갱신을 한 번에 비우면 경합이 가려진다).
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
const prevActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
beforeAll(() => {
  actEnv.IS_REACT_ACT_ENVIRONMENT = false;
});
afterAll(() => {
  actEnv.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
});
afterEach(cleanup);

const sp = (i: number, extra: Partial<Space> = {}): Space => ({
  id: `c${i}`, kind: 'channel', name: `ch${i}`, unreadCount: 1, mentionCount: 0, unreadThreadCount: 0, lastReadSeq: 0, ...extra,
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 대화마다 1–4ms 뒤에 응답하는 가짜 조회 — 응답이 서로 다른 매크로태스크로 흩어져 도착한다. */
function stagger() {
  const calls: string[] = [];
  let answered = 0;
  let answeredBase = 0;
  const fetch = (id: string, after: number): Promise<ActionResult<UnreadPage>> => {
    calls.push(`${id}@${after}`);
    const message = { id: `${id}-m1`, conversationId: id, seq: 1, author: 'B', authorId: 'u2', createdAt: '2026-12-02T00:00:00Z', body: `본문 ${id}`, replyCount: 0 };
    return new Promise((r) => setTimeout(() => {
      answered += 1;
      r({ ok: true, value: { messages: [message], hasMore: false, lastRawSeq: 1 } });
    }, 1 + (calls.length % 4)));
  };
  const per = () => calls.reduce((m, c) => m.set(c, (m.get(c) ?? 0) + 1), new Map<string, number>());
  const dups = () => [...per()].filter(([, n]) => n > 1);
  /** 조회가 n번 나가고 전부 응답될 때까지 조건 대기한 뒤, 중복 조회가 더 나가는지 보려고 예전 관찰 창(400ms)만큼 더 기다려 늦게 나가는 중복 조회까지 잡는다. */
  const drained = async (n: number) => {
    await vi.waitFor(() => {
      expect(calls).toHaveLength(n);
      expect(answered).toBe(answeredBase + n);
    }, { timeout: 5000 });
    await wait(400);
  };
  const reset = () => {
    calls.length = 0;
    answeredBase = answered;
  };
  return { calls, fetch, dups, drained, reset, loader: createUnreadLoader(fetch) };
}

function props(spaces: readonly Space[], loader: UnreadsScreenProps['loader'], extra: Partial<UnreadsScreenProps> = {}): UnreadsScreenProps {
  return { spaces, loader, connection: 'connected', markRead: async () => ({ ok: true, value: null }), announce: () => undefined, onOpen: () => undefined, ...extra };
}

describe('FR-MSG-14 진입 시 대화당 GET 1회', () => {
  it('첫 진입: 응답이 흩어져 와도 30개 대화를 각각 한 번만 조회한다', async () => {
    const s = stagger();
    render(<UnreadsScreen {...props(Array.from({ length: 30 }, (_, i) => sp(i)), s.loader)} />);
    await s.drained(30);
    expect(s.dups()).toEqual([]);
    expect(s.calls).toHaveLength(30);
  });

  it('재진입: 화면을 닫았다 다시 열면 대화마다 한 번씩만 다시 조회한다', async () => {
    const s = stagger();
    const spaces = Array.from({ length: 30 }, (_, i) => sp(i));
    const first = render(<UnreadsScreen {...props(spaces, s.loader)} />);
    await s.drained(30);
    first.unmount();
    s.reset();
    render(<UnreadsScreen {...props(spaces, s.loader)} />);
    await s.drained(30);
    expect(s.dups()).toEqual([]);
    expect(s.calls).toHaveLength(30);
  });

  it('「대화 n개 더」: 새로 펼친 대화도 한 번씩만 조회한다', async () => {
    const s = stagger();
    render(<UnreadsScreen {...props(Array.from({ length: 40 }, (_, i) => sp(i)), s.loader)} />);
    await s.drained(30);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /10/ })));
    await s.drained(40);
    expect(s.dups()).toEqual([]);
    expect(s.calls).toHaveLength(40);
  });

  it('진짜 신호(새 글·읽음 위치·수정/삭제 세대·재연결)에는 그 대화만 1회 다시 조회한다', async () => {
    const s = stagger();
    const spaces = Array.from({ length: 8 }, (_, i) => sp(i));
    const view = render(<UnreadsScreen {...props(spaces, s.loader)} />);
    await s.drained(8);
    s.reset();
    // c0 새 글(unread 수), c1 읽음 위치(그 위치부터), c3 대화 세대(수정·삭제·늦은 이름 — 데이터 계층 bumpUnreads가 revision으로 올린다).
    const next = spaces.map((x) => (x.id === 'c0' ? { ...x, unreadCount: 2 } : x.id === 'c1' ? { ...x, lastReadSeq: 1, unreadCount: 1 } : x));
    view.rerender(<UnreadsScreen {...props(next, s.loader, { revision: new Map([['c3', 1]]) })} />);
    await s.drained(3);
    expect([...s.calls].sort()).toEqual(['c0@0', 'c1@1', 'c3@0']);
    s.reset();
    view.rerender(<UnreadsScreen {...props(next, s.loader, { revision: new Map([['c3', 1]]), connection: 'reconnecting' })} />);
    view.rerender(<UnreadsScreen {...props(next, s.loader, { revision: new Map([['c3', 1]]), connection: 'connected' })} />);
    await s.drained(8);
    expect(s.dups()).toEqual([]);
    expect(s.calls).toHaveLength(8);
  });
});
