/** W-35 fix2: HTTP/WS → snapshot → AppShell → 보관 목록. 참고 출처: 일반 관념. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createMemoryHistory } from '../../src/app/route.js';
import { AppShell } from '../../src/features/layout/index.js';
import type { ReminderItem } from '../../../../packages/shared/src/reminders.js';
import { CONV, U, flush, setup } from '../sync/fake-server.js';
import { installViewport } from '../helpers/viewport.js';

const item: ReminderItem = {
  message_id: U(201), conversation_id: CONV,
  conversation: { kind: 'channel', name: '재연결 전 대화' },
  root_id: null, author_id: U(2), body: '재연결 전 비공개 본문',
  created_at: '2026-12-07T00:00:00Z', edited_at: null, attachment_count: 0,
  remind_at: '2026-12-08T00:00:00Z', fired_at: null,
};
const settle = async () => {
  for (let i = 0; i < 12; i += 1) await act(async () => { await flush(); });
};
let stop: (() => void) | undefined;
afterEach(() => { cleanup(); stop?.(); stop = undefined; });

it('clear → 재연결 GET 대기 → 대화 삭제 → GET 실패: 본문·대화명 제거, 재가입 새 GET 성공 뒤 다시 표시', async () => {
  let hold = false;
  let release: ((response: Response) => void) | undefined;
  const h = setup({ fetch: (input, init): Promise<Response> => {
    if (hold && new URL(input, 'https://oms.test').pathname === '/api/reminders') {
      return new Promise((resolve) => { release = resolve; });
    }
    return h.server.fetch(input, init);
  } });
  stop = () => h.ds.stop();
  h.server.on(`POST /api/conversations/${CONV}/join`, () => ({ status: 200, body: { id: CONV } }));
  h.server.on('GET /api/reminders', () => ({ status: 200, body: { items: [item] } }));
  await h.ds.resume();
  await settle();
  installViewport(1280);
  render(<AppShell dataSource={h.ds} history={createMemoryHistory('/reminders')} />);
  await settle();
  expect(screen.getByText(item.body)).toBeTruthy();
  expect(screen.getByText(/재연결 전 대화/)).toBeTruthy();
  hold = true;
  await act(async () => { h.server.socket.serverClose(); });
  expect(h.ds.getSnapshot().reminderEntries).toBeUndefined();
  expect(screen.getByText(item.body)).toBeTruthy();
  await act(async () => { await h.ds.resume(); });
  await settle();
  expect(release).toBeTypeOf('function');
  await act(async () => { h.server.socket.push({ type: 'conversation.deleted', conversation_id: CONV }); });
  expect(screen.queryByText(item.body)).toBeNull();
  expect(screen.queryByText(/재연결 전 대화/)).toBeNull();
  await act(async () => { release!(new Response(null, { status: 503 })); });
  await settle();
  expect(screen.queryByText(item.body)).toBeNull();
  expect(screen.queryByText(/재연결 전 대화/)).toBeNull();
  hold = false;
  await act(async () => {
    expect((await h.ds.joinChannel!(CONV)).ok).toBe(true);
    expect((await h.ds.refreshReminders!()).ok).toBe(true);
  });
  await settle();
  expect(screen.getByText(item.body)).toBeTruthy();
  expect(screen.getByText(/재연결 전 대화/)).toBeTruthy();
  h.ds.stop();
});
