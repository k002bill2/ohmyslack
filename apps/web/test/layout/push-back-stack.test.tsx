/** push-back-stack: compact 알림·딥링크 첫 진입(히스토리 1칸)에 뒤로 갈 목록 항목을 깐다(UI_STATES §3-3 T7). 참고 출처: 일반 관념(모바일 딥링크 백스택 합성). */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import { AppShell } from '../../src/features/layout/index.js';
import { memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

afterEach(cleanup);

function mount(width: number, history: MemoryHistory) {
  installViewport(width);
  render(<AppShell dataSource={memory()} history={history} />);
  return history;
}
const spaces = () => screen.queryByRole('navigation', { name: '공간' });
const pane = () => document.querySelector('.conversation-pane');
const threadPanel = () => document.querySelector('.thread-panel');
const back = (h: MemoryHistory) => act(async () => h.back());

describe('알림 진입 히스토리 바닥(push-back-stack)', () => {
  it('PBS-AC1 compact 대화 딥링크(길이 1) → [/, /c/c1#message-m2], 뒤로 = 공간 목록', async () => {
    const h = mount(390, createMemoryHistory('/c/c1#message-m2'));
    expect(h.entries()).toEqual(['/', '/c/c1#message-m2']);
    expect(h.hash?.()).toBe('#message-m2');
    expect(pane()).not.toBeNull();
    expect(spaces()).toBeNull();
    await back(h);
    expect(h.pathname()).toBe('/');
    expect(pane()).toBeNull();
    expect(spaces()).not.toBeNull();
  });

  it('PBS-AC2 compact 스레드 딥링크 → [/, /c/c1, /c/c1?thread=m1#message-r1], 뒤로 = 스레드 닫힘 → 목록', async () => {
    const h = mount(390, createMemoryHistory('/c/c1?thread=m1#message-r1'));
    expect(h.entries()).toEqual(['/', '/c/c1', '/c/c1?thread=m1#message-r1']);
    expect(threadPanel()).not.toBeNull();
    await back(h);
    expect(h.pathname()).toBe('/c/c1');
    expect(h.search?.()).toBe('');
    expect(threadPanel()).toBeNull();
    expect(pane()).not.toBeNull();
    await back(h);
    expect(h.pathname()).toBe('/');
    expect(spaces()).not.toBeNull();
  });

  it('PBS-AC3 길이 > 1이면 깔지 않는다', () => {
    const h = createMemoryHistory('/');
    h.push('/c/c1#message-m2');
    mount(390, h);
    expect(h.entries()).toEqual(['/', '/c/c1#message-m2']);
  });

  it('PBS-AC3 / 진입은 깔지 않는다', () => {
    const h = mount(390, createMemoryHistory('/'));
    expect(h.entries()).toEqual(['/']);
  });

  it.each([800, 1280])('PBS-AC3 medium·wide(%ipx)는 깔지 않는다', (width) => {
    const h = mount(width, createMemoryHistory('/c/c1#message-m2'));
    expect(h.entries()).toEqual(['/c/c1#message-m2']);
  });

  it('PBS-AC3 앱 안 이동 뒤 다시 그려도 한 번만 깐다', async () => {
    const h = mount(390, createMemoryHistory('/c/c1'));
    expect(h.entries()).toEqual(['/', '/c/c1']);
    cleanup();
    mount(390, h);
    expect(h.entries()).toEqual(['/', '/c/c1']);
  });
});
