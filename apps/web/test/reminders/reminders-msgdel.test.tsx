/** FR-MSG-16: 배경 대화에서 메시지가 삭제되면 알림 목록·표지·화면에서 바로 빠지고, 늦은 조회도 되살리지 않는다. 참고 출처: 일반 관념. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createMemoryHistory } from '../../src/app/route.js';
import { AppShell } from '../../src/features/layout/index.js';
import type { ReminderItem } from '../../../../packages/shared/src/reminders.js';
import { CONV, U, flush, setup } from '../sync/fake-server.js';
import { installViewport } from '../helpers/viewport.js';

const mk = (id: string, body: string): ReminderItem => ({
  message_id: id, conversation_id: CONV,
  conversation: { kind: 'channel', name: '삭제 대화' },
  root_id: null, author_id: U(2), body,
  created_at: '2026-12-07T00:00:00Z', edited_at: null, attachment_count: 0,
  remind_at: '2026-12-08T00:00:00Z', fired_at: null,
});
const M1 = U(201);
const M2 = U(202);
const items = [mk(M1, '지워질 본문'), mk(M2, '남을 본문')];
const del = (id: string) => ({ type: 'message.deleted' as const, conversation_id: CONV, change_id: 90, message_id: id, deleted_at: '2026-12-08T00:00:00Z' });
const settle = async () => {
  for (let i = 0; i < 12; i += 1) await act(async () => { await flush(); });
};
let stop: (() => void) | undefined;
afterEach(() => { cleanup(); stop?.(); stop = undefined; });

it('배경 대화 message.deleted → 알림 스냅샷 항목·표지 제거', async () => {
  const h = setup();
  stop = () => h.ds.stop();
  h.server.on('GET /api/reminders', () => ({ status: 200, body: { items } }));
  await h.ds.resume();
  await settle();
  expect(h.ds.getSnapshot().reminderEntries?.map((e) => e.messageId)).toEqual([M1, M2]);
  await act(async () => { h.server.socket.push(del(M1)); });
  await settle();
  expect(h.ds.getSnapshot().reminderEntries?.map((e) => e.messageId)).toEqual([M2]);
  expect([...(h.ds.getSnapshot().reminders?.keys() ?? [])]).toEqual([M2]);
});

it('진행 중 GET이 늦게 삭제된 메시지를 포함해 와도 되살아나지 않는다', async () => {
  let hold = false;
  let release: ((r: Response) => void) | undefined;
  const h = setup({ fetch: (input, init): Promise<Response> => {
    if (hold && new URL(input, 'https://oms.test').pathname === '/api/reminders') return new Promise((resolve) => { release = resolve; });
    return h.server.fetch(input, init);
  } });
  stop = () => h.ds.stop();
  h.server.on('GET /api/reminders', () => ({ status: 200, body: { items } }));
  await h.ds.resume();
  await settle();
  hold = true;
  let pending: Promise<unknown> | undefined;
  await act(async () => { pending = h.ds.refreshReminders!(); await flush(); });
  expect(release).toBeTypeOf('function');
  await act(async () => { h.server.socket.push(del(M1)); });
  await act(async () => { release!(new Response(JSON.stringify({ items }), { status: 200, headers: { 'content-type': 'application/json' } })); await pending; });
  await settle();
  expect(h.ds.getSnapshot().reminderEntries?.map((e) => e.messageId)).toEqual([M2]);
  expect([...(h.ds.getSnapshot().reminders?.keys() ?? [])]).toEqual([M2]);
});

it('화면: /reminders 열린 채 삭제 → 본문 사라짐, 이어진 GET 실패에도 유지', async () => {
  let fail = false;
  const h = setup();
  stop = () => h.ds.stop();
  h.server.on('GET /api/reminders', () => (fail ? { status: 503 } : { status: 200, body: { items } }));
  await h.ds.resume();
  await settle();
  installViewport(1280);
  render(<AppShell dataSource={h.ds} history={createMemoryHistory('/reminders')} />);
  await settle();
  expect(screen.getByText('지워질 본문')).toBeTruthy();
  fail = true;
  await act(async () => { h.server.socket.push(del(M1)); });
  await settle();
  expect(screen.queryByText('지워질 본문')).toBeNull();
  expect(screen.getByText('남을 본문')).toBeTruthy();
  await act(async () => { await h.ds.refreshReminders!(); });
  await settle();
  expect(screen.queryByText('지워질 본문')).toBeNull();
});
