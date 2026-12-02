/**
 * 분할선 사용자 폭이 다시 마운트(새로고침)해도 복원되는지 — split-prefs(localStorage) 연동.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { AppShell } from '../../src/features/layout/AppShell.js';
import { SPLIT_PREFS_KEY } from '../../src/features/layout/split-prefs.js';
import { memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function wide(open: boolean) {
  installViewport(1440);
  const user = userEvent.setup();
  render(<AppShell dataSource={memory()} />);
  await user.click(screen.getByRole('button', { name: 'general' }));
  if (open) await user.click(screen.getByRole('button', { name: /답글 1/ }));
  return user;
}

const shell = () => document.querySelector<HTMLElement>('.app-shell');

function stubInner(width: number): void {
  const el = shell();
  if (el === null) throw new Error('셸 없음');
  el.getBoundingClientRect = () => ({ width, height: 0, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 0, toJSON: () => ({}) }) as DOMRect;
}

const stored = () => JSON.parse(localStorage.getItem(SPLIT_PREFS_KEY) ?? 'null') as Record<string, unknown> | null;

describe('분할선 폭 새로고침 복원', () => {
  it('내비 폭·접힘·스레드 폭을 바꾼 뒤 다시 마운트하면 같은 값으로 시작한다', async () => {
    await wide(true);
    stubInner(1416);
    const nav = screen.getByRole('separator', { name: /사이드바 폭 조절/ });
    nav.focus();
    fireEvent.keyDown(nav, { key: 'Home' });
    const thread = screen.getByRole('separator', { name: /스레드 폭 조절/ });
    thread.focus();
    fireEvent.keyDown(thread, { key: 'End' });
    expect(shell()?.style.getPropertyValue('--thread-w')).toBe('760px');
    nav.focus();
    fireEvent.keyDown(nav, { key: 'Enter' });
    expect(shell()?.dataset['sidebar']).toBe('collapsed');
    expect(stored()).toEqual({ navW: 200, navCollapsed: true, threadW: 760 });
    // 저장 값에는 허용 3필드 외 키가 없다.
    expect(Object.keys(stored() ?? {}).sort()).toEqual(['navCollapsed', 'navW', 'threadW']);

    cleanup();
    await wide(true);
    expect(shell()?.style.getPropertyValue('--sidebar-w')).toBe('200px');
    expect(shell()?.style.getPropertyValue('--thread-w')).toBe('760px');
    expect(shell()?.dataset['sidebar']).toBe('collapsed');
  });

  it('손상된 저장값이면 기본 폭으로 시작한다', async () => {
    localStorage.setItem(SPLIT_PREFS_KEY, '{"navW":"wide","navCollapsed":1,"threadW":-5,"body":"x"');
    await wide(true);
    expect(shell()?.style.getPropertyValue('--sidebar-w')).toBe('');
    expect(shell()?.style.getPropertyValue('--thread-w')).toBe('');
    expect(shell()?.dataset['sidebar']).toBe('expanded');
  });

  it('범위 밖 저장값은 버린다', async () => {
    localStorage.setItem(SPLIT_PREFS_KEY, JSON.stringify({ navW: 9999, navCollapsed: false, threadW: 10 }));
    await wide(true);
    expect(shell()?.style.getPropertyValue('--sidebar-w')).toBe('');
    expect(shell()?.style.getPropertyValue('--thread-w')).toBe('');
  });

  it('더블클릭 초기화는 저장값도 기본(null)으로 돌린다', async () => {
    localStorage.setItem(SPLIT_PREFS_KEY, JSON.stringify({ navW: 200, navCollapsed: false, threadW: 500 }));
    await wide(true);
    expect(shell()?.style.getPropertyValue('--thread-w')).toBe('500px');
    fireEvent.doubleClick(screen.getByRole('separator', { name: /스레드 폭 조절/ }));
    fireEvent.doubleClick(screen.getByRole('separator', { name: /사이드바 폭 조절/ }));
    expect(stored()).toEqual({ navW: null, navCollapsed: false, threadW: null });
  });

  it('끌기 중에는 저장하지 않고 놓을 때 저장한다', async () => {
    await wide(false);
    stubInner(1416);
    const nav = screen.getByRole('separator', { name: /사이드바 폭 조절/ });
    fireEvent.pointerDown(nav, { button: 0, clientX: 260, pointerId: 1 });
    fireEvent.pointerMove(nav, { clientX: 300, pointerId: 1 });
    expect(stored()?.['navW'] ?? null).toBeNull();
    fireEvent.pointerUp(nav, { pointerId: 1 });
    expect(stored()?.['navW']).toBe(300);
  });
});
