/** SAVED-AC-11: 링크(`#message-:id`)로 이동하면 그 메시지 항목에 포커스(앵커 이동 규칙 재사용). */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppShell } from '../../src/features/layout/index.js';
import { createMemoryHistory } from '../../src/app/route.js';
import { memory, T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

afterEach(cleanup);

const MID = '00000000-0000-4000-8000-000000000101';

describe('saved — 앵커 이동 포커스', () => {
  it('/c/:id#message-:id 진입 → 그 메시지 항목이 activeElement', async () => {
    installViewport(1280);
    const history = createMemoryHistory(`/c/c1#message-${MID}`);
    const ds = memory({ messages: [{ id: MID, conversationId: 'c1', author: '홍길동', createdAt: T0, body: '저장한 글', replyCount: 0 }] });
    render(<AppShell dataSource={ds} history={history} />);
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(document.activeElement?.getAttribute('data-message-id')).toBe(MID);
  });
});
