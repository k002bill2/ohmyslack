/** useTouchActions: 터치 우선 media query 구독(UI_STATES §2-15-2). 참고 출처: 일반 관념. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TOUCH_FIRST_QUERY } from '../../src/ui/no-auto-keyboard.js';
import { useTouchActions } from '../../src/ui/touch-actions.js';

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
