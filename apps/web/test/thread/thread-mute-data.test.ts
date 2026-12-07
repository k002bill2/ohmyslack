/** FR-MSG-15 웹 데이터 계층(W-33): 끈 스레드 ID 집합·쓰기·재조회(시작·재연결 복귀·패널 열기). */
import { describe, expect, it } from 'vitest';
import { createThreadMuteState } from '../../src/data/thread-mutes.js';
import { CONV, U, flush, setup } from '../sync/fake-server.js';

const R1 = U(101);
const R2 = U(102);
const settle = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await flush();
};
const mutedCalls = (log: readonly string[]) => log.filter((l) => l === 'GET /api/threads/muted').length;
const mutedOf = (ds: ReturnType<typeof setup>['ds']) => {
  const ids = ds.getSnapshot().mutedThreadIds;
  return ids === undefined ? undefined : [...ids].sort();
};

function withMuted(ids: readonly string[]) {
  const h = setup();
  let current = [...ids];
  h.server.on('GET /api/threads/muted', () => ({ status: 200, body: { root_message_ids: current } }));
  return { ...h, setIds: (next: readonly string[]) => (current = [...next]) };
}

const write = (root: string, muted: boolean) => ({ status: 200, body: { root_message_id: root, muted, muted_at: muted ? '2026-12-07T00:00:00Z' : null } });

describe('muted ids 재조회 (TMUTE-AC-06)', () => {
  it('첫 조회 전에는 mutedThreadIds가 없다(확인 전), 시작(resume) 뒤 GET 1회로 맞춘다', async () => {
    const h = withMuted([R1]);
    expect(mutedOf(h.ds)).toBeUndefined();
    h.ds.open?.(CONV);
    expect(await h.ds.resume()).toBe(true);
    await settle();
    expect(mutedCalls(h.server.log)).toBe(1);
    expect(mutedOf(h.ds)).toEqual([R1]);
  });

  it('재연결 복귀마다 다시 조회해 다른 기기 변경을 반영한다', async () => {
    const h = withMuted([R1]);
    await h.ds.resume();
    await settle();
    h.setIds([R2]);
    await h.ds.resume();
    await settle();
    expect(mutedCalls(h.server.log)).toBe(2);
    expect(mutedOf(h.ds)).toEqual([R2]);
  });

  it('끊김(재연결 중) → 확인 전(undefined), 재연결 복귀 뒤 GET 1회로 다시 채운다', async () => {
    const timers: Array<() => void> = [];
    const h = setup({ setTimer: (fn: () => void) => (timers.push(fn), timers.length) });
    h.server.on('GET /api/threads/muted', () => ({ status: 200, body: { root_message_ids: [R1] } }));
    h.ds.open?.(CONV);
    expect(await h.ds.resume()).toBe(true);
    await settle();
    expect(mutedOf(h.ds)).toEqual([R1]);
    h.server.socket.serverClose(1006);
    await settle();
    expect(['reconnecting', 'offline']).toContain(h.ds.getSnapshot().connection);
    expect(mutedOf(h.ds)).toBeUndefined();
    for (const fn of timers.splice(0)) fn();
    await settle(16);
    expect(h.ds.getSnapshot().connection).toBe('connected');
    expect(mutedCalls(h.server.log)).toBe(2);
    expect(mutedOf(h.ds)).toEqual([R1]);
  });

  it('전경 복귀(연결 유지 중 resume)는 확인 전으로 돌아가지 않는다', async () => {
    const h = withMuted([R1]);
    h.ds.open?.(CONV);
    await h.ds.resume();
    await settle();
    const seen: (readonly string[] | undefined)[] = [];
    const off = h.ds.subscribe(() => seen.push(mutedOf(h.ds)));
    await h.ds.resume();
    await settle();
    off();
    expect(seen.every((s) => s !== undefined)).toBe(true);
    expect(mutedOf(h.ds)).toEqual([R1]);
  });

  it('스레드 패널을 열 때마다 1회 조회하고, 닫을 때(null)는 조회하지 않는다', async () => {
    const h = withMuted([]);
    h.ds.open?.(CONV);
    await h.ds.resume();
    await settle();
    h.setIds([R1]);
    h.ds.openThread?.(R1);
    await settle();
    expect(mutedCalls(h.server.log)).toBe(2);
    expect(mutedOf(h.ds)).toEqual([R1]);
    h.ds.openThread?.(null);
    await settle();
    expect(mutedCalls(h.server.log)).toBe(2);
  });

  it('조회 실패는 조용히 — 첫 조회 실패면 확인 전 그대로, 이후 실패는 마지막 값 유지', async () => {
    const h = setup();
    let fail = true;
    h.server.on('GET /api/threads/muted', () => (fail ? { status: 503 } : { status: 200, body: { root_message_ids: [R1] } }));
    await h.ds.resume();
    await settle();
    expect(mutedOf(h.ds)).toBeUndefined();
    fail = false;
    await h.ds.resume();
    await settle();
    expect(mutedOf(h.ds)).toEqual([R1]);
    fail = true;
    h.ds.openThread?.(R1);
    await settle();
    expect(mutedOf(h.ds)).toEqual([R1]);
  });
});

describe('늦은 응답 버림', () => {
  it('먼저 보낸 조회가 나중에 와도 마지막 조회 결과가 이긴다', async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    let changes = 0;
    const state = createThreadMuteState({ get: () => new Promise((r) => resolvers.push(r)) }, () => (changes += 1));
    const first = state.refresh();
    const second = state.refresh();
    resolvers[1]?.({ root_message_ids: [R2] });
    await second;
    resolvers[0]?.({ root_message_ids: [R1] });
    await first;
    expect([...(state.ids() ?? [])]).toEqual([R2]);
    expect(changes).toBe(1);
  });

  it('세션 종료(clear) 뒤 도착한 조회는 버리고 확인 전으로 돌아간다', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    const state = createThreadMuteState({ get: () => new Promise((r) => (resolve = r)) }, () => undefined);
    const pending = state.refresh();
    state.clear();
    resolve({ root_message_ids: [R1] });
    await pending;
    expect(state.ids()).toBeUndefined();
  });
});

describe('쓰기 (PUT/DELETE /api/threads/{root_id}/mute)', () => {
  it('2xx 응답의 muted로 집합을 바꾸고, 응답 전에는 바꾸지 않는다(낙관적 표시 없음)', async () => {
    const h = withMuted([]);
    await h.ds.resume();
    await settle();
    h.server.on(`PUT /api/threads/${R1}/mute`, () => write(R1, true));
    h.server.on(`DELETE /api/threads/${R1}/mute`, () => write(R1, false));
    const pending = h.ds.muteThread?.(R1);
    expect(mutedOf(h.ds)).toEqual([]);
    expect(await pending).toEqual({ ok: true, value: null });
    expect(mutedOf(h.ds)).toEqual([R1]);
    expect(await h.ds.unmuteThread?.(R1)).toEqual({ ok: true, value: null });
    expect(mutedOf(h.ds)).toEqual([]);
    expect(h.server.log.filter((l) => l.endsWith('/mute'))).toEqual([`PUT /api/threads/${R1}/mute`, `DELETE /api/threads/${R1}/mute`]);
  });

  it('404 → 실패 결과 + muted ids 재조회', async () => {
    const h = withMuted([R1]);
    await h.ds.resume();
    await settle();
    h.setIds([]);
    h.server.on(`DELETE /api/threads/${R1}/mute`, () => ({ status: 404, body: { error: { code: 'not_found', message: 'x' } } }));
    const result = await h.ds.unmuteThread?.(R1);
    await settle();
    expect(result).toMatchObject({ ok: false, status: 404 });
    expect(mutedCalls(h.server.log)).toBe(2);
    expect(mutedOf(h.ds)).toEqual([]);
  });

  it('409 thread_mute_limit → code 전달, 재조회 없음', async () => {
    const h = withMuted([]);
    await h.ds.resume();
    await settle();
    h.server.on(`PUT /api/threads/${R1}/mute`, () => ({ status: 409, body: { error: { code: 'thread_mute_limit', message: 'x' } } }));
    expect(await h.ds.muteThread?.(R1)).toEqual({ ok: false, status: 409, code: 'thread_mute_limit' });
    await settle();
    expect(mutedCalls(h.server.log)).toBe(1);
  });

  it('2xx 계약 위반 → 결과 미확인(timedOut) + 재조회, 집합은 응답으로 바꾸지 않는다', async () => {
    const h = withMuted([]);
    await h.ds.resume();
    await settle();
    h.server.on(`PUT /api/threads/${R1}/mute`, () => ({ status: 200, body: { root_message_id: 'not-a-uuid', muted: 'yes' } }));
    expect(await h.ds.muteThread?.(R1)).toEqual({ ok: false, status: 'network', timedOut: true });
    await settle();
    expect(mutedCalls(h.server.log)).toBe(2);
    expect(mutedOf(h.ds)).toEqual([]);
  });

  it('네트워크 실패 → status network(timedOut 아님), 재조회 없음', async () => {
    const h = withMuted([]);
    await h.ds.resume();
    await settle();
    h.server.on(`PUT /api/threads/${R1}/mute`, () => 'network');
    const result = await h.ds.muteThread?.(R1);
    expect(result).toMatchObject({ ok: false, status: 'network' });
    expect(result).not.toHaveProperty('timedOut');
    await settle();
    expect(mutedCalls(h.server.log)).toBe(1);
  });
});

describe('r1 리뷰 반영 (W-33 r1)', () => {
  it('[P1] 쓰기 반영은 진행 중 조회를 무효화한다 — 늦게 온 옛 목록이 성공한 끄기 해제를 되돌리지 않는다', async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    const state = createThreadMuteState({ get: () => new Promise((r) => resolvers.push(r)) }, () => undefined);
    const first = state.refresh();
    resolvers[0]?.({ root_message_ids: [R1] });
    await first;
    expect([...(state.ids() ?? [])]).toEqual([R1]);
    const late = state.refresh();
    state.apply(R1, false);
    resolvers[1]?.({ root_message_ids: [R1] });
    await late;
    expect([...(state.ids() ?? [])]).toEqual([]);
  });

  it('[P2] 같은 스레드에 쓰기가 비행 중이면 두 번째 요청을 보내지 않고, 비행 중 id를 스냅샷 muteInFlight로 알린다', async () => {
    const h = withMuted([]);
    await h.ds.resume();
    await settle();
    h.server.on(`PUT /api/threads/${R1}/mute`, () => write(R1, true));
    const a = h.ds.muteThread?.(R1);
    const b = h.ds.muteThread?.(R1);
    expect([...(h.ds.getSnapshot().muteInFlight ?? [])]).toEqual([R1]);
    expect(await a).toEqual({ ok: true, value: null });
    expect(await b).toEqual({ ok: true, value: null });
    expect(h.server.log.filter((l) => l === `PUT /api/threads/${R1}/mute`)).toHaveLength(1);
    expect(h.ds.getSnapshot().muteInFlight?.has(R1) ?? false).toBe(false);
  });

  it('[P2] 토글 성공 뒤 서버 미읽음 집계(GET /api/conversations)를 1회 다시 받고, 실패면 다시 받지 않는다', async () => {
    const h = withMuted([]);
    await h.ds.resume();
    await settle();
    const lists = () => h.server.log.filter((l) => l === 'GET /api/conversations').length;
    h.server.on(`PUT /api/threads/${R1}/mute`, () => write(R1, true));
    h.server.on(`PUT /api/threads/${R2}/mute`, () => ({ status: 409, body: { error: { code: 'thread_mute_limit', message: 'x' } } }));
    const before = lists();
    expect(await h.ds.muteThread?.(R1)).toEqual({ ok: true, value: null });
    await settle();
    expect(lists()).toBe(before + 1);
    expect(await h.ds.muteThread?.(R2)).toMatchObject({ ok: false, status: 409 });
    await settle();
    expect(lists()).toBe(before + 1);
  });
});


describe('r2 리뷰 반영 (W-33 r2) — 다른 스레드 쓰기는 진행 중 조회를 버리지 않고 병합된다', () => {
  const pendingState = () => {
    const resolvers: ((v: unknown) => void)[] = [];
    const state = createThreadMuteState({ get: () => new Promise((r) => resolvers.push(r)) }, () => undefined);
    return { state, resolvers };
  };
  const sorted = (s: ReadonlySet<string> | undefined) => [...(s ?? [])].sort();

  it('[P1] A 끄기 시간 초과 → 복구 조회 보류 중 B 끄기 성공 → 조회가 [A] 반환 → 최종 {A, B}', async () => {
    const { state, resolvers } = pendingState();
    const first = state.refresh();
    resolvers[0]?.({ root_message_ids: [] });
    await first;
    expect(sorted(state.ids())).toEqual([]);
    const recovery = state.refresh();
    state.apply(R2, true);
    expect(sorted(state.ids())).toEqual([R2]);
    resolvers[1]?.({ root_message_ids: [R1] });
    await recovery;
    expect(sorted(state.ids())).toEqual([R1, R2].sort());
  });

  it('조회 시작 → A 켜기(unmute) 성공 → 옛 목록 [A] 도착 → A는 꺼짐이 아니다 (반대로 끄기 성공 뒤 옛 목록 []이면 꺼짐 유지)', async () => {
    const off = pendingState();
    const p0 = off.state.refresh();
    off.resolvers[0]?.({ root_message_ids: [R1] });
    await p0;
    const p1 = off.state.refresh();
    off.state.apply(R1, false);
    off.resolvers[1]?.({ root_message_ids: [R1] });
    await p1;
    expect(off.state.ids()?.has(R1)).toBe(false);

    const on = pendingState();
    const q0 = on.state.refresh();
    on.resolvers[0]?.({ root_message_ids: [] });
    await q0;
    const q1 = on.state.refresh();
    on.state.apply(R1, true);
    on.resolvers[1]?.({ root_message_ids: [] });
    await q1;
    expect(on.state.ids()?.has(R1)).toBe(true);
  });

  it('조회 끝난 뒤의 쓰기는 다음 조회에 섞이지 않는다(오버레이는 조회 단위)', async () => {
    const { state, resolvers } = pendingState();
    const p0 = state.refresh();
    resolvers[0]?.({ root_message_ids: [] });
    await p0;
    state.apply(R1, true);
    const p1 = state.refresh();
    resolvers[1]?.({ root_message_ids: [] });
    await p1;
    expect(sorted(state.ids())).toEqual([]);
  });
});
