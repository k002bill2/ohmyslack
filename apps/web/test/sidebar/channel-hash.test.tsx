/** CMP-03 채널 행 `#` 글리프(UI_STATES §2-3, 영환님 2026-12-13): 채널 = `#`, DM = 점. 접근 이름 변화 0. 참고 출처: 일반 관념(채널 앞 # 표기). */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Space } from '../../src/data';
import { SpaceListItem } from '../../src/features/sidebar/SpaceListItem.js';

afterEach(cleanup);

const base = { unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 } as const;
const channel: Space = { ...base, id: 'c1', kind: 'channel', name: '일반' };
const dm: Space = { ...base, id: 'd1', kind: 'dm', name: '민지' };

function row(space: Space, collapsed = false) {
  render(<ul><SpaceListItem space={space} selected={false} collapsed={collapsed} onSelect={() => {}} /></ul>);
  const button = screen.getByRole('button', { name: space.name });
  const status = button.querySelector('.space-status');
  if (status === null) throw new Error('no .space-status');
  return { button, status };
}

describe('사이드바 채널 행 # 글리프', () => {
  it('채널 행: 상태 칸 텍스트 #, aria-hidden, 행 클래스 space-channel, 접근 이름 = 이름 그대로', () => {
    const { button, status } = row(channel);
    expect(status.textContent).toBe('#');
    expect(status.getAttribute('aria-hidden')).toBe('true');
    expect(status.getAttribute('data-glyph')).toBe('hash');
    expect(button.classList.contains('space-channel')).toBe(true);
    expect(button.getAttribute('aria-label')).toBeNull();
  });

  it('나간 채널도 #', () => {
    const { status } = row({ ...channel, left: true });
    expect(status.textContent).toBe('#');
  });

  it('DM 행: 상태 칸은 빈 점(텍스트·data-glyph 없음), space-channel 없음', () => {
    const { button, status } = row(dm);
    expect(status.textContent).toBe('');
    expect(status.hasAttribute('data-glyph')).toBe(false);
    expect(button.classList.contains('space-channel')).toBe(false);
  });

  it('접힌 레일(collapsed): 채널도 기존과 같음 — 빈 상태 칸, space-channel 없음, aria-label 이름', () => {
    const { button, status } = row(channel, true);
    expect(status.textContent).toBe('');
    expect(status.hasAttribute('data-glyph')).toBe(false);
    expect(button.classList.contains('space-channel')).toBe(false);
    expect(button.getAttribute('aria-label')).toBe('일반');
    expect(button.getAttribute('data-initial')).toBe('일');
  });
});
