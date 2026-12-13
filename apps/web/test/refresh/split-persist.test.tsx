/**
 * 분할선 사용자 폭이 다시 마운트(새로고침)해도 복원되는지 — split-prefs(localStorage) 연동.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  // 접힌 레일(RAIL-FLY §2-3-1)이면 「채널」 묶음을 열어 행을 고른다.
  const rail = document.querySelector<HTMLButtonElement>('button.rail-bundle[data-bundle="channels"]');
  if (rail !== null) await user.click(rail);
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

describe('저장 시점은 사용자 조작뿐', () => {
  let innerW = 1416;
  beforeEach(() => {
    innerW = 1416;
    const orig = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (!this.classList.contains('app-shell')) return orig.call(this);
      return { width: innerW, height: 0, x: 0, y: 0, top: 0, left: 0, right: innerW, bottom: 0, toJSON: () => ({}) } as DOMRect;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('마운트만으로는 저장하지 않는다', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await wide(true);
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.getItem(SPLIT_PREFS_KEY)).toBeNull();
  });

  it('좁은 공간에서 잘린 내비 폭은 저장하지 않고, 넓은 공간으로 돌아오면 사용자 폭을 복원한다', async () => {
    await wide(false);
    const nav = screen.getByRole('separator', { name: /사이드바 폭 조절/ });
    fireEvent.pointerDown(nav, { button: 0, clientX: 260, pointerId: 1 });
    fireEvent.pointerMove(nav, { clientX: 300, pointerId: 1 });
    fireEvent.pointerUp(nav, { pointerId: 1 });
    expect(stored()?.['navW']).toBe(300);

    cleanup();
    innerW = 700; // 좁은 셸 — clampToRoom이 내비 폭을 자른다
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await wide(false);
    expect(shell()?.style.getPropertyValue('--sidebar-w')).not.toBe('300px');
    window.dispatchEvent(new Event('resize'));
    expect(setItem).not.toHaveBeenCalled();
    expect(stored()?.['navW']).toBe(300);

    cleanup();
    innerW = 1416;
    await wide(false);
    expect(shell()?.style.getPropertyValue('--sidebar-w')).toBe('300px');
    expect(stored()?.['navW']).toBe(300);
  });
});
