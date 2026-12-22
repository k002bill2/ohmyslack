/** FR-MSG-14 사이드바 「새 글」 진입·배지와 compact 뒤로(UI_STATES §2-18-1·7). 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppShell } from '../../src/features/layout/index.js';
import { createMemoryHistory } from '../../src/app/route.js';
import { SAVED_COPY, UNREADS_COPY } from '../../src/ui/copy.js';
import { memory } from '../helpers/fixtures.js';
import { installViewport, setCoarsePointer } from '../helpers/viewport.js';

afterEach(cleanup);
const click = (el: HTMLElement) => act(async () => void fireEvent.click(el));
const nav = () => screen.getByRole('navigation', { name: '공간' });
const flush = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};

describe('FR-MSG-14 사이드바·셸', () => {
  it('「저장된 항목」 바로 아래 「새 글」 — 총 안 읽은 수 배지, 누르면 /unreads + aria-current', async () => {
    installViewport(1280);
    const history = createMemoryHistory('/');
    render(<AppShell dataSource={memory()} history={history} />);
    const saved = within(nav()).getByRole('link', { name: SAVED_COPY.title });
    const unreads = within(nav()).getByRole('link', { name: new RegExp(`^${UNREADS_COPY.title}`) });
    expect(saved.nextElementSibling).toBe(unreads);
    expect(unreads.textContent).toContain('2');
    expect(unreads.textContent).toContain(UNREADS_COPY.count(2));
    await click(unreads);
    expect(history.pathname()).toBe('/unreads');
    expect(unreads.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('heading', { level: 1, name: UNREADS_COPY.title })).toBeTruthy();
  });

  it('안 읽은 메시지가 0이면 배지를 숨긴다', () => {
    installViewport(1280);
    render(<AppShell dataSource={memory({ spaces: [{ id: 'c1', kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 }] })} history={createMemoryHistory('/')} />);
    const unreads = within(nav()).getByRole('link', { name: new RegExp(`^${UNREADS_COPY.title}`) });
    expect(unreads.querySelector('.unread-badge')).toBeNull();
  });

  it('compact: 새 글 목록 → 대화 → 뒤로 = /unreads + 방금 연 링크 포커스, 한 번 더 = 사이드바', async () => {
    installViewport(390);
    setCoarsePointer(true);
    const history = createMemoryHistory('/');
    render(<AppShell dataSource={memory()} history={history} />);
    // compact 이동 링크는 사이드바 밖 하단 바에 있다.
    await click(within(screen.getByRole('navigation', { name: '이동' })).getByRole('link', { name: new RegExp(`^${UNREADS_COPY.title}`) }));
    await flush();
    expect(history.pathname()).toBe('/unreads');
    const link = screen.getByRole('link', { name: /개발 채널/ });
    await click(link);
    expect(history.pathname()).toBe('/c/c2');
    await click(screen.getByRole('button', { name: '뒤로' }));
    expect(history.pathname()).toBe('/unreads');
    await flush();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /개발 채널/ }));
    await click(screen.getByRole('button', { name: '뒤로' }));
    expect(history.pathname()).toBe('/');
    expect(document.activeElement).not.toBe(document.body);
  });
});
