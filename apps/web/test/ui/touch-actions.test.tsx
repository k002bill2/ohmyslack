/** useTouchActions: 터치 우선 media query 구독(UI_STATES §2-15-2). 참고 출처: 일반 관념. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOUCH_FIRST_QUERY } from '../../src/ui/no-auto-keyboard.js';
import { FOLLOWING_CLICK_MS, swallowFollowingClick, useTouchActions } from '../../src/ui/touch-actions.js';

type Listener = (e: MediaQueryListEvent) => void;
const original = window.matchMedia;

afterEach(() => {
  cleanup();
  window.matchMedia = original;
});

function mockMedia(initial: boolean) {
  let value = initial;
  const listeners = new Set<Listener>();
  const queries: string[] = [];
  window.matchMedia = ((query: string) => {
    queries.push(query);
    return {
      get matches() {
        return value;
      },
      media: query,
      addEventListener: (_: string, l: Listener) => listeners.add(l),
      removeEventListener: (_: string, l: Listener) => listeners.delete(l),
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
  return {
    queries,
    listeners,
    set(next: boolean) {
      value = next;
      act(() => listeners.forEach((l) => l({ matches: next } as MediaQueryListEvent)));
    },
  };
}

function Probe() {
  return <span data-testid="touch">{String(useTouchActions())}</span>;
}

describe('useTouchActions', () => {
  it('matchMedia가 없으면 false(데스크톱)', () => {
    // @ts-expect-error jsdom 기본 — matchMedia 없음
    window.matchMedia = undefined;
    render(<Probe />);
    expect(screen.getByTestId('touch').textContent).toBe('false');
  });

  it('터치 우선 query가 맞으면 true, 아니면 false — 같은 query 상수를 쓴다', () => {
    const media = mockMedia(true);
    const { unmount } = render(<Probe />);
    expect(screen.getByTestId('touch').textContent).toBe('true');
    expect(new Set(media.queries)).toEqual(new Set([TOUCH_FIRST_QUERY]));
    unmount();
    mockMedia(false);
    render(<Probe />);
    expect(screen.getByTestId('touch').textContent).toBe('false');
  });

  it('change 이벤트로 값이 바뀌면 리렌더하고, 언마운트하면 구독을 푼다', () => {
    const media = mockMedia(false);
    const { unmount } = render(<Probe />);
    expect(screen.getByTestId('touch').textContent).toBe('false');
    media.set(true);
    expect(screen.getByTestId('touch').textContent).toBe('true');
    media.set(false);
    expect(screen.getByTestId('touch').textContent).toBe('false');
    unmount();
    expect(media.listeners.size).toBe(0);
  });
});

describe('swallowFollowingClick — 길게 누르기 뒤 따라오는 클릭 1회', () => {
  const clicks = () => {
    const btn = document.body.appendChild(document.createElement('button'));
    const hits: number[] = [];
    btn.addEventListener('click', () => hits.push(1));
    return { btn, hits };
  };
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('클릭 1회만 삼키고 그다음 클릭은 통과', () => {
    const { btn, hits } = clicks();
    swallowFollowingClick(true);
    btn.click();
    btn.click();
    expect(hits).toHaveLength(1);
  });

  it('손을 뗀 뒤 시간 안에 클릭이 없으면 풀린다(누르는 중 부르면 pointerup부터 잰다)', () => {
    vi.useFakeTimers();
    const { btn, hits } = clicks();
    swallowFollowingClick(false);
    vi.advanceTimersByTime(FOLLOWING_CLICK_MS * 3);
    window.dispatchEvent(new Event('pointerup'));
    vi.advanceTimersByTime(FOLLOWING_CLICK_MS - 1);
    btn.click();
    expect(hits).toHaveLength(0);
    swallowFollowingClick(true);
    vi.advanceTimersByTime(FOLLOWING_CLICK_MS);
    btn.click();
    expect(hits).toHaveLength(1);
  });

  it('키 입력·해제 함수는 삼키기를 푼다', () => {
    const { btn, hits } = clicks();
    swallowFollowingClick(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    btn.click();
    const dispose = swallowFollowingClick(true);
    dispose();
    dispose();
    btn.click();
    expect(hits).toHaveLength(2);
  });
});
