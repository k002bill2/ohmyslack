/** 같은 낭독 문구가 연속이어도 live 영역 DOM이 매번 바뀐다. 참고 출처: 일반 관념. */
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

describe('live 영역 반복 낭독', () => {
  it('같은 문구(저장됨) 두 번 연속 → live 영역 변화 2회 이상', async () => {
    installViewport(1280);
    render(<AppShell dataSource={memory()} history={createMemoryHistory('/c/c1?thread=m1')} />);
    const live = document.querySelector('.app-shell > .visually-hidden[aria-live="polite"]')!;
    let mutations = 0;
    const mo = new MutationObserver((records) => {
      mutations += records.length;
    });
    mo.observe(live, { childList: true, characterData: true, subtree: true });
    for (const id of ['m1', 'r1']) {
      const menuitem = within(openMessageMenu(item(id))).getByRole('menuitem', { name: SAVED_COPY.save });
      await act(async () => void fireEvent.click(menuitem));
      for (let i = 0; i < 8; i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
      mutations += mo.takeRecords().length;
    }
    mo.disconnect();
    expect(live.textContent).toBe(SAVED_COPY.saved);
    expect(screen.getAllByRole('img', { name: SAVED_COPY.marker }).length).toBeGreaterThanOrEqual(2);
    expect(mutations).toBeGreaterThanOrEqual(2);
  });
});
