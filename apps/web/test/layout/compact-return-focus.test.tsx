/** compact 화면 「뒤로」 뒤 포커스 대상(하단 바가 모든 화면에 남아 있어도 같은 이름이어야 한다). 참고 출처: 일반 관념. */
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { $, active, boot, settle } from './tab-bar-harness.js';

afterEach(cleanup);
const back = async () => {
  fireEvent.click(screen.getByRole('button', { name: '뒤로' }));
  await settle();
};

describe('compact 「뒤로」 복귀 포커스', () => {
  it.each([
    ['/search', '/search'],
    ['/saved', '/saved'],
    ['/unreads', '/saved'],
    ['/reminders', '/saved'],
    ['/status', '/status'],
  ])('%s 「뒤로」 → %s 링크', async (from, to) => {
    const h = await boot();
    fireEvent.click($(`.app-shell a[href="${from}"]`)!);
    await settle();
    expect(h.path()).toBe(from);
    await back();
    expect(h.path()).toBe('/');
    expect(active()).toBe(to);
    expect(document.activeElement?.closest('[inert]')).toBeNull();
  });

  it('상태판이 그사이 0개가 되면 「새 글」', async () => {
    const h = await boot({ path: '/status' });
    await h.patch({ statusBoards: { boards: [], error: null } });
    await back();
    expect(active()).toBe('/unreads');
  });

  it('대화 「뒤로」 → 그 대화 행', async () => {
    await boot({ path: '/c/c1' });
    await back();
    expect(document.activeElement?.getAttribute('data-space-id')).toBe('c1');
  });
});
