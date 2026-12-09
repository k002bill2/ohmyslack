/**
 * 스레드 답글 작성기에도 멘션 선택기가 있다(파일럿 D1). 본문 작성기와 같은 후보·selfId.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThreadPanel } from '../../src/features/thread/index.js';
import type { MessageItemData } from '../../src/features/conversation/index.js';
import { T0 } from '../helpers/fixtures.js';

afterEach(cleanup);

const msg = (id: string): MessageItemData => ({ id, author: '홍길동', createdAt: T0, body: `본문 ${id}` });
const CANDIDATES = [
  { id: 'u1', displayName: '나' },
  { id: 'u2', displayName: '김민지' },
];

describe('스레드 답글 멘션', () => {
  it('mentions를 넘기면 「멘션 추가」가 있고 후보 선택 → 전송에 mentionUserIds가 실린다', async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(
      <ThreadPanel variant="wide" root={msg('m1')} replies={[]} onClose={() => {}} onSend={onSend} announce={() => {}}
        mentions={{ candidates: CANDIDATES, selfId: 'u1' }} />,
    );
    await user.click(screen.getByRole('button', { name: '멘션 추가' }));
    await user.click(screen.getByRole('option', { name: '김민지' }));
    await user.click(screen.getByRole('button', { name: '전송' }));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]?.[0]).toBe('@김민지 ');
    expect(onSend.mock.calls[0]?.[1]).toEqual(['u2']);
  });

  it('mentions가 없으면 버튼이 없다', () => {
    render(<ThreadPanel variant="wide" root={msg('m1')} replies={[]} onClose={() => {}} onSend={() => {}} announce={() => {}} />);
    expect(screen.queryByRole('button', { name: '멘션 추가' })).toBeNull();
  });
});
