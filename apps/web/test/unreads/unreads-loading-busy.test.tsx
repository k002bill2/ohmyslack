/** FR-MSG-14 새 글 로딩(UI_STATES §2-18-5, UNREAD-AC-11): 스켈레톤 + 목록 aria-busy="true", 스켈레톤은 aria-hidden(QA11 P3). 참고 출처: 일반 관념. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUnreadLoader, UnreadsScreen, type UnreadsScreenProps } from '../../src/features/unreads/index.js';
import type { ActionResult, Message, Space, UnreadPage } from '../../src/data/index.js';

afterEach(cleanup);

const sp = (id: string, name: string, unreadCount: number): Space => ({
  id, kind: 'channel', name, unreadCount, mentionCount: 0, unreadThreadCount: 0, lastReadSeq: 0,
});
const msg = (conv: string, seq: number): Message => ({
  id: `${conv}-m${seq}`, conversationId: conv, seq, author: 'B', authorId: 'u2',
  createdAt: new Date(Date.UTC(2026, 11, 2, 0, seq)).toISOString(), body: `본문 ${conv} ${seq}`, replyCount: 0,
});
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};

function mount(props: Partial<UnreadsScreenProps>, load: (id: string, after: number) => Promise<ActionResult<UnreadPage>>) {
  const all: UnreadsScreenProps = {
    spaces: [], connection: 'connected', loader: createUnreadLoader(vi.fn(load)),
    markRead: vi.fn(async (): Promise<ActionResult<null>> => ({ ok: true, value: null })),
    announce: vi.fn(), onOpen: vi.fn(), ...props,
  };
  return render(<UnreadsScreen {...all} />);
}
const pending = async (): Promise<never> => new Promise(() => undefined);

describe('FR-MSG-14 새 글 로딩 aria-busy', () => {
  it('목록 수신 전: 스켈레톤 aria-hidden + 목록 영역 aria-busy="true"', () => {
    mount({ listState: 'loading' }, pending);
    const sk = document.querySelector('.skeleton');
    expect(sk?.getAttribute('aria-hidden')).toBe('true');
    expect(sk?.closest('[aria-busy="true"]')).not.toBeNull();
  });

  it('그룹 첫 페이지 요청 중: 그룹이 aria-busy="true", 응답 뒤 aria-busy 없음', async () => {
    let resolve: (v: ActionResult<UnreadPage>) => void = () => undefined;
    mount({ spaces: [sp('c1', 'general', 1)], listState: 'ready' }, () => new Promise((r) => (resolve = r)));
    await flush();
    const group = screen.getByRole('region', { name: /#general/ });
    const sk = group.querySelector('.skeleton');
    expect(sk?.getAttribute('aria-hidden')).toBe('true');
    expect(sk?.closest('[aria-busy="true"]')).not.toBeNull();
    resolve({ ok: true, value: { messages: [msg('c1', 1)], hasMore: false, lastRawSeq: 1 } });
    await flush();
    expect(document.querySelector('.skeleton')).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });
});
