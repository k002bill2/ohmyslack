/** AppShell 통합(메모리 DataSource): 메뉴 저장 → 표지(본문·스레드 답글) → 사이드바 → /saved → 항목 이동 → 뒤로 포커스 복원. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppShell } from '../../src/features/layout/index.js';
import { createMemoryHistory } from '../../src/app/route.js';
import { SAVED_COPY } from '../../src/ui/copy.js';
import { memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';
import { openMessageMenu } from '../helpers/message-menu.js';

afterEach(cleanup);

const item = (id: string) => document.querySelector<HTMLElement>(`[data-message-id="${id}"]`)!;

async function saveVia(id: string) {
  const menuitem = within(openMessageMenu(item(id))).getByRole('menuitem', { name: SAVED_COPY.save });
  await act(async () => fireEvent.click(menuitem));
}

describe('saved — AppShell 통합', () => {
  it('원문·답글 저장 → 「저장됨」, 사이드바 → /saved, 항목 이동(?thread=), 뒤로 → 방금 연 링크 포커스', async () => {
    installViewport(1280);
    const history = createMemoryHistory('/c/c1?thread=m1');
    render(<AppShell dataSource={memory()} history={history} />);
    await saveVia('m1');
    expect(within(item('m1')).getByRole('img', { name: SAVED_COPY.marker })).toBeTruthy();
    expect(screen.getByText(SAVED_COPY.saved)).toBeTruthy();
    await saveVia('r1');
    expect(within(item('r1')).getByRole('img', { name: SAVED_COPY.marker })).toBeTruthy();
    expect(item('r1').closest('.thread-panel')).not.toBeNull();

    await act(async () => fireEvent.click(screen.getByRole('link', { name: SAVED_COPY.title })));
    expect(history.pathname()).toBe('/saved');
    expect(screen.getByRole('link', { name: SAVED_COPY.title }).getAttribute('aria-current')).toBe('page');
    const list = screen.getByRole('list', { name: SAVED_COPY.title });
    const links = within(list).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/c/c1?thread=m1#message-r1', '/c/c1#message-m1']);

    await act(async () => fireEvent.click(links[0]!));
    expect(history.pathname()).toBe('/c/c1');
    expect(history.search?.()).toBe('?thread=m1');
    expect(document.querySelector('.thread-panel')).not.toBeNull();

    await act(async () => history.back());
    expect(history.pathname()).toBe('/saved');
    const back = within(screen.getByRole('list', { name: SAVED_COPY.title })).getAllByRole('link');
    expect(document.activeElement).toBe(back[0]);

    // 사이드바로 새로 들어오면 헤더 h1.
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'general' })));
    await act(async () => fireEvent.click(screen.getByRole('link', { name: SAVED_COPY.title })));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: SAVED_COPY.title }));
  });
});
