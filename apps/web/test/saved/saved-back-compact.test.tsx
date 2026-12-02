/** compact 저장 목록 「뒤로」 출처 복원(UI_STATES §2-16-10) + 사이드바 복귀 포커스. 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppShell } from '../../src/features/layout/index.js';
import { createMemoryHistory } from '../../src/app/route.js';
import { SAVED_COPY } from '../../src/ui/copy.js';
import { memory } from '../helpers/fixtures.js';
import { installViewport, resizeTo, setCoarsePointer } from '../helpers/viewport.js';
import { openMessageMenu } from '../helpers/message-menu.js';

afterEach(cleanup);

const item = (id: string) => document.querySelector<HTMLElement>(`[data-message-id="${id}"]`)!;
const click = (el: HTMLElement) => act(async () => void fireEvent.click(el));

async function saveVia(id: string) {
  const menuitem = within(openMessageMenu(item(id))).getByRole('menuitem', { name: SAVED_COPY.save });
  await click(menuitem);
}

describe('compact 저장 목록 뒤로', () => {
  it('저장 목록 → 항목 → 앱 뒤로 = /saved + 링크 포커스, 한 번 더 = 사이드바', async () => {
    installViewport(1280);
    const history = createMemoryHistory('/c/c1');
    render(<AppShell dataSource={memory()} history={history} />);
    await saveVia('m1');
    await act(async () => resizeTo(390));
    setCoarsePointer(true);
    await click(screen.getByRole('button', { name: '뒤로' }));
    expect(history.pathname()).toBe('/');
    await click(screen.getByRole('link', { name: SAVED_COPY.title }));
    expect(history.pathname()).toBe('/saved');
    const link = within(screen.getByRole('list', { name: SAVED_COPY.title })).getAllByRole('link')[0]!;
    await click(link);
    expect(history.pathname()).toBe('/c/c1');

    await click(screen.getByRole('button', { name: '뒤로' }));
    expect(history.pathname()).toBe('/saved');
    const again = within(screen.getByRole('list', { name: SAVED_COPY.title })).getAllByRole('link')[0]!;
    expect(document.activeElement).toBe(again);

    await click(screen.getByRole('button', { name: '뒤로' }));
    expect(history.pathname()).toBe('/');
    expect(document.activeElement).not.toBe(document.body);
  });

  it('사이드바 → 대화 → 뒤로 = 사이드바 + 방금 연 행 포커스(body 아님)', async () => {
    installViewport(390);
    setCoarsePointer(true);
    const history = createMemoryHistory('/');
    render(<AppShell dataSource={memory()} history={history} />);
    await click(within(screen.getByRole('navigation', { name: '공간' })).getByRole('button', { name: 'general' }));
    await click(screen.getByRole('button', { name: '뒤로' }));
    expect(history.pathname()).toBe('/');
    const row = within(screen.getByRole('navigation', { name: '공간' })).getByRole('button', { name: 'general' });
    expect(document.activeElement).toBe(row);
  });
});
