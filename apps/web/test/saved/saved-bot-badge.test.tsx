/** FR-MSG-12 UI_STATES §2-16-11 #3: 저장 목록의 봇 작성 항목에 봇 배지(대화 화면과 같은 BotBadge), 사람 항목에는 없음. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppShell } from '../../src/features/layout/index.js';
import { createMemoryHistory } from '../../src/app/route.js';
import { SAVED_COPY } from '../../src/ui/copy.js';
import { memory, T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';
import { openMessageMenu } from '../helpers/message-menu.js';

afterEach(cleanup);

const item = (id: string) => document.querySelector<HTMLElement>(`[data-message-id="${id}"]`)!;

describe('saved — 봇 배지', () => {
  it('봇이 쓴 저장 항목에만 봇 배지', async () => {
    installViewport(1280);
    const history = createMemoryHistory('/c/c1');
    const ds = memory({
      messages: [
        { id: 'b1', conversationId: 'c1', author: '알림봇', authorId: 'u-bot', authorKind: 'bot', createdAt: T0, body: '봇 글', replyCount: 0 },
        { id: 'h1', conversationId: 'c1', author: '홍길동', authorId: 'u-h', authorKind: 'human', createdAt: T0, body: '사람 글', replyCount: 0 },
      ],
    });
    render(<AppShell dataSource={ds} history={history} />);
    for (const id of ['b1', 'h1']) {
      const mi = within(openMessageMenu(item(id))).getByRole('menuitem', { name: SAVED_COPY.save });
      await act(async () => fireEvent.click(mi));
    }
    await act(async () => fireEvent.click(screen.getByRole('link', { name: SAVED_COPY.title })));
    const rows = within(screen.getByRole('list', { name: SAVED_COPY.title })).getAllByRole('listitem');
    const bot = rows.find((r) => r.textContent?.includes('봇 글'))!;
    const human = rows.find((r) => r.textContent?.includes('사람 글'))!;
    expect(bot.querySelector('.bot-badge')).not.toBeNull();
    expect(human.querySelector('.bot-badge')).toBeNull();
  });
});
