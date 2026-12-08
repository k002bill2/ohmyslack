/** FR-MSG-16 웹 데이터 계층(W-35): 알림 목록·표지 재조회(시작·재연결·열기·보일 때), 쓰기 2xx 뒤 반영, 조회별 오버레이 병합, in-flight 공유. 참고 출처: 일반 관념. */
import { describe, expect, it } from 'vitest';
import { createReminderState, toReminderEntry } from '../../src/data/reminders.js';
import type { ReminderItem } from '../../../../packages/shared/src/reminders.js';
import { CONV, U, flush, setup } from '../sync/fake-server.js';

const M1 = U(201);
const M2 = U(202);
const AUTHOR = U(2);
const settle = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await flush();
};
const item = (id: string, remindAt: string, firedAt: string | null = null): ReminderItem => ({
  message_id: id,
  conversation_id: CONV,
  conversation: { kind: 'channel', name: 'general' },
  root_id: null,
  author_id: AUTHOR,
  body: '본문',
  created_at: '2026-12-07T00:00:00Z',
  edited_at: null,
  attachment_count: 0,
  remind_at: remindAt,
  fired_at: firedAt,
});
const toEntry = (i: ReminderItem) => toReminderEntry(i, () => 'B');
const listCalls = (log: readonly string[]) => log.filter((l) => l === 'GET /api/reminders').length;
const marksOf = (ds: ReturnType<typeof setup>['ds']) => {
  const marks = ds.getSnapshot().reminders;
  return marks === undefined ? undefined : Object.fromEntries([...marks].map(([id, m]) => [id, m.remindAt]));
};

function withReminders(items: readonly ReminderItem[]) {
  const h = setup();
  let current = [...items];
  h.server.on('GET /api/reminders', () => ({ status: 200, body: { items: current } }));
  return { ...h, setItems: (next: readonly ReminderItem[]) => (current = [...next]) };
}

const writeReply = (id: string, remindAt: string | null) => ({ status: 200, body: { message_id: id, remind_at: remindAt, fired_at: null } });

describe('FR-MSG-16 REMIND-AC-09 목록 재조회', () => {
  it('REMIND-AC-09 첫 조회 전에는 reminders가 없다(확인 전), 시작(resume) 뒤 GET 1회로 표지·목록을 맞춘다', async () => {
    const h = withReminders([item(M1, '2026-12-08T00:00:00Z')]);
    expect(h.ds.getSnapshot().reminders).toBeUndefined();
    expect(h.ds.getSnapshot().reminderEntries).toBeUndefined();
    h.ds.open?.(CONV);
    expect(await h.ds.resume()).toBe(true);
    await settle();
    expect(listCalls(h.server.log)).toBe(1);
    expect(marksOf(h.ds)).toEqual({ [M1]: '2026-12-08T00:00:00Z' });
    expect(h.ds.getSnapshot().reminderEntries?.map((e) => [e.messageId, e.author])).toEqual([[M1, 'B']]);
  });

  it('REMIND-AC-09 재연결 복귀마다 다시 조회해 다른 기기 변경을 반영한다', async () => {
    const h = withReminders([item(M1, '2026-12-08T00:00:00Z')]);
    await h.ds.resume();
    await settle();
    h.setItems([item(M2, '2026-12-09T00:00:00Z')]);
    await h.ds.resume();
    await settle();
    expect(listCalls(h.server.log)).toBe(2);
    expect(marksOf(h.ds)).toEqual({ [M2]: '2026-12-09T00:00:00Z' });
  });

  it('REMIND-AC-09 앱이 다시 보일 때(visibilitychange) GET 1회, 숨김은 0', async () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = new EventTarget();
    const h = setup({ lifecycle: { doc, win } });
    h.server.on('GET /api/reminders', () => ({ status: 200, body: { items: [] } }));
    await h.ds.start();
    await settle();
    expect(listCalls(h.server.log)).toBe(1);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(listCalls(h.server.log)).toBe(1);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await settle(16);
    expect(listCalls(h.server.log)).toBe(2);
    h.ds.stop();
  });

  it('REMIND-AC-09 화면 열기(refreshReminders)는 진행 중 조회를 공유한다 — 겹쳐 불러도 GET 1회', async () => {
    const h = withReminders([]);
    await h.ds.resume();
    await settle();
    const before = listCalls(h.server.log);
    const a = h.ds.refreshReminders?.();
    const b = h.ds.refreshReminders?.();
    expect(await a).toEqual({ ok: true, value: null });
    expect(await b).toEqual({ ok: true, value: null });
    expect(listCalls(h.server.log) - before).toBe(1);
  });

  it('REMIND-AC-09 끊김(재연결 중) → 확인 전(undefined), 세션 종료도 비운다', async () => {
    const h = withReminders([item(M1, '2026-12-08T00:00:00Z')]);
    h.ds.open?.(CONV);
    await h.ds.resume();
    await settle();
    expect(marksOf(h.ds)).toEqual({ [M1]: '2026-12-08T00:00:00Z' });
    h.server.socket.serverClose(1006);
    await settle();
    expect(h.ds.getSnapshot().reminders).toBeUndefined();
  });

  it('REMIND-AC-09 계약 위반 목록 → 미확인(표지 그대로 undefined), 결과는 실패(시간 초과와 같은 미확인)', async () => {
    const h = setup();
    h.server.on('GET /api/reminders', () => ({ status: 200, body: { items: [{ message_id: 'x' }] } }));
    const result = await h.ds.refreshReminders?.();
    expect(result).toEqual({ ok: false, status: 'network', timedOut: true });
    expect(h.ds.getSnapshot().reminders).toBeUndefined();
  });

  it('REMIND-AC-09 목록 실패(5xx)는 실패 결과를 돌려준다(화면 목록 실패 상태)', async () => {
    const h = setup();
    h.server.on('GET /api/reminders', () => ({ status: 503 }));
    expect(await h.ds.refreshReminders?.()).toEqual({ ok: false, status: 503 });
  });
});

describe('FR-MSG-16 REMIND-AC-04 쓰기', () => {
  it('REMIND-AC-04 setReminder → PUT 1회(remind_at UTC ISO), 2xx 뒤에만 표지 반영', async () => {
    const h = withReminders([]);
    await h.ds.resume();
    await settle();
    let bodySeen: unknown;
    h.server.on(`PUT /api/messages/${M1}/reminder`, (_url, init) => {
      bodySeen = JSON.parse(String(init?.body));
      return writeReply(M1, '2026-12-08T00:00:00.000Z');
    });
    const pending = h.ds.setReminder?.(M1, '2026-12-08T00:00:00.000Z');
    expect(h.ds.getSnapshot().reminderInFlight?.has(M1)).toBe(true);
    expect(await pending).toEqual({ ok: true, value: null });
    expect(bodySeen).toEqual({ remind_at: '2026-12-08T00:00:00.000Z' });
    expect(h.server.log.filter((l) => l === `PUT /api/messages/${M1}/reminder`)).toHaveLength(1);
    expect(marksOf(h.ds)).toEqual({ [M1]: '2026-12-08T00:00:00.000Z' });
    expect(h.ds.getSnapshot().reminderInFlight?.has(M1)).toBe(false);
  });

  it('REMIND-AC-08 clearReminder → DELETE 1회, 표지·목록에서 뺀다', async () => {
    const h = withReminders([item(M1, '2026-12-08T00:00:00Z'), item(M2, '2026-12-09T00:00:00Z')]);
    await h.ds.resume();
    await settle();
    h.server.on(`DELETE /api/messages/${M1}/reminder`, () => writeReply(M1, null));
    expect(await h.ds.clearReminder?.(M1)).toEqual({ ok: true, value: null });
    expect(marksOf(h.ds)).toEqual({ [M2]: '2026-12-09T00:00:00Z' });
    expect(h.ds.getSnapshot().reminderEntries?.map((e) => e.messageId)).toEqual([M2]);
  });

  it('REMIND-AC-04 같은 메시지 쓰기는 하나만 비행 — 메뉴·화면이 겹쳐 눌러도 요청 1개', async () => {
    const h = withReminders([]);
    await h.ds.resume();
    await settle();
    h.server.on(`PUT /api/messages/${M1}/reminder`, () => writeReply(M1, '2026-12-08T00:00:00.000Z'));
    const a = h.ds.setReminder?.(M1, '2026-12-08T00:00:00.000Z');
    const b = h.ds.clearReminder?.(M1);
    await Promise.all([a, b]);
    expect(h.server.log.filter((l) => l.includes(`/api/messages/${M1}/reminder`))).toHaveLength(1);
  });

  it('REMIND-AC-10 404 → 목록 재조회, 시간 초과와 같은 계약 위반 2xx → 재조회', async () => {
    const h = withReminders([]);
    await h.ds.resume();
    await settle();
    const before = listCalls(h.server.log);
    h.server.on(`PUT /api/messages/${M1}/reminder`, () => ({ status: 404, body: { error: { code: 'not_found' } } }));
    expect(await h.ds.setReminder?.(M1, '2026-12-08T00:00:00.000Z')).toMatchObject({ ok: false, status: 404 });
    await settle();
    expect(listCalls(h.server.log) - before).toBe(1);
  });
});

describe('FR-MSG-16 조회별 오버레이 병합(W-33 r2 방식)', () => {
  function pendingState() {
    const resolvers: ((v: unknown) => void)[] = [];
    let changes = 0;
    const state = createReminderState({ get: () => new Promise((r) => resolvers.push(r)) }, () => (changes += 1), toEntry);
    return { state, resolvers, changes: () => changes };
  }

  it('[late-merge] 조회 중 성공한 알림 걸기는 늦게 온 옛 목록이 되돌리지 않는다', async () => {
    const { state, resolvers } = pendingState();
    const first = state.refresh();
    resolvers[0]?.({ items: [] });
    await first;
    const stale = state.refresh();
    state.apply(M1, { remindAt: '2026-12-08T00:00:00Z', firedAt: null });
    resolvers[1]?.({ items: [] });
    await stale;
    expect(state.marks()?.get(M1)?.remindAt).toBe('2026-12-08T00:00:00Z');
  });

  it('[late-merge] 조회 중 성공한 지우기는 늦게 온 옛 목록이 되살리지 않는다', async () => {
    const { state, resolvers } = pendingState();
    const first = state.refresh();
    resolvers[0]?.({ items: [item(M1, '2026-12-08T00:00:00Z'), item(M2, '2026-12-09T00:00:00Z')] });
    await first;
    const stale = state.refresh();
    state.apply(M1, null);
    resolvers[1]?.({ items: [item(M1, '2026-12-08T00:00:00Z'), item(M2, '2026-12-09T00:00:00Z')] });
    await stale;
    expect([...(state.marks()?.keys() ?? [])]).toEqual([M2]);
    expect(state.entries()?.map((e) => e.messageId)).toEqual([M2]);
  });

  it('[late-merge] 시각 바꾸기는 목록 항목 시각을 갱신하고 remind_at 오름차순(동률 message_id)으로 다시 정렬한다', async () => {
    const { state, resolvers } = pendingState();
    const first = state.refresh();
    resolvers[0]?.({ items: [item(M1, '2026-12-08T00:00:00Z', '2026-12-08T00:00:01Z'), item(M2, '2026-12-09T00:00:00Z')] });
    await first;
    state.apply(M1, { remindAt: '2026-12-10T00:00:00Z', firedAt: null });
    expect(state.entries()?.map((e) => [e.messageId, e.remindAt, e.firedAt])).toEqual([
      [M2, '2026-12-09T00:00:00Z', null],
      [M1, '2026-12-10T00:00:00Z', null],
    ]);
  });

  it('진행 중 조회는 공유 — refresh를 두 번 불러도 GET 1회', async () => {
    const { state, resolvers } = pendingState();
    const a = state.refresh();
    const b = state.refresh();
    expect(resolvers).toHaveLength(1);
    resolvers[0]?.({ items: [] });
    expect(await a).toEqual({ ok: true, value: null });
    expect(await b).toEqual({ ok: true, value: null });
  });

  it('clear() 뒤에 도착한 옛 조회는 버린다(확인 전 유지)', async () => {
    const { state, resolvers } = pendingState();
    const a = state.refresh();
    state.clear();
    resolvers[0]?.({ items: [item(M1, '2026-12-08T00:00:00Z')] });
    await a;
    expect(state.marks()).toBeUndefined();
  });
});
