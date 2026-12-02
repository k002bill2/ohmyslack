/**
 * net-recover(N1): `online` 직후 복귀 요청이 네트워크 스택보다 먼저 나가 2회 실패하면 「연결이 끊겼습니다」에 고착됐다.
 * 끊김 + `isOnline()`이면 재연결 백오프(UI_STATES §9 G-37: 1초 시작·2배·상한 30초)로 복귀 절차를 다시 시도하고,
 * 끊김 중 실시간 프레임을 받으면 즉시 복귀 절차를 1회 시작한다 — 어느 쪽도 따라잡기를 거친다(C7, F-8).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { BACKOFF_BASE_MS, BACKOFF_MAX_MS } from '../../src/data/realtime.js';
import { CONV, U, flush, setup } from './fake-server.js';

const settle = async () => {
  for (let i = 0; i < 8; i += 1) await flush();
};

/** 주입 타이머: 예약·해제를 기록하고 테스트가 직접 발화한다. */
function timers() {
  let seq = 0;
  const live = new Map<number, { readonly fn: () => void; readonly ms: number }>();
  const scheduled: number[] = [];
  return {
    setTimer: (fn: () => void, ms: number) => {
      seq += 1;
      live.set(seq, { fn, ms });
      scheduled.push(ms);
      return seq;
    },
    clearTimer: (h: unknown) => {
      live.delete(h as number);
    },
    pending: () => [...live.values()].map((t) => t.ms),
    scheduled,
    /** 지금 예약된 타이머를 모두 1회 발화한다(발화 중 새로 예약된 것은 다음 호출로). */
    fireAll: () => {
      const due = [...live.entries()];
      due.forEach(([id]) => live.delete(id));
      due.forEach(([, t]) => t.fn());
    },
  };
}

const meCount = (log: readonly string[]) => log.filter((l) => l === 'GET /api/me').length;

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('끊김 고착 복구(net-recover)', () => {
  it('복귀 요청 2회 실패로 끊김이 된 뒤, 온라인이면 백오프 경과 후 재시도해 따라잡기를 거쳐 연결됨으로 돌아온다', async () => {
    const t = timers();
    const { server, ds } = setup({ setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(await ds.resume()).toBe(true);
    const up = server.routes.get('GET /api/me');
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    expect(ds.getSnapshot().connection).toBe('offline');
    expect(t.pending()).toContain(BACKOFF_BASE_MS);

    // 아직 네트워크가 붙지 않음: 백오프 재시도도 실패 → 간격 2배.
    t.fireAll();
    await settle();
    expect(ds.getSnapshot().connection).toBe('offline');
    expect(t.pending()).toContain(BACKOFF_BASE_MS * 2);

    if (up) server.on('GET /api/me', up);
    const states: string[] = [];
    const unsubscribe = ds.subscribe(() => {
      const now = ds.getSnapshot().connection;
      if (states.at(-1) !== now) states.push(now);
    });
    t.fireAll();
    await settle();
    unsubscribe();
    expect(states[0]).toBe('catching-up');
    expect(states.at(-1)).toBe('connected');
    // 연결된 뒤에는 복귀 재시도 타이머가 남지 않는다.
    expect(t.pending().filter((ms) => ms >= BACKOFF_BASE_MS)).toEqual([]);
  });

  it('백오프 간격은 상한 30초를 넘지 않는다', async () => {
    const t = timers();
    const { server, ds } = setup({ setTimer: t.setTimer, clearTimer: t.clearTimer });
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    for (let i = 0; i < 8; i += 1) {
      t.fireAll();
      await settle();
    }
    expect(ds.getSnapshot().connection).toBe('offline');
    expect(Math.max(...t.scheduled)).toBe(BACKOFF_MAX_MS);
    // 시도마다 타이머 1개(무한 루프·중복 예약 없음).
    expect(t.pending()).toHaveLength(1);
  });

  it('브라우저가 오프라인(!isOnline)이면 백오프 재시도를 예약하지 않는다', async () => {
    const t = timers();
    const { server, ds } = setup({ setTimer: t.setTimer, clearTimer: t.clearTimer, isOnline: () => false });
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    expect(ds.getSnapshot().connection).toBe('offline');
    expect(t.pending()).toEqual([]);
    const before = meCount(server.log);
    t.fireAll();
    await settle();
    expect(meCount(server.log)).toBe(before);
  });

  it('offline 이벤트·stop() 뒤에는 예약된 복귀 재시도 타이머가 남지 않는다', async () => {
    const t = timers();
    let online = true;
    const { server, ds } = setup({
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
      isOnline: () => online,
      lifecycle: { doc: document, win: window },
    });
    server.on('GET /api/me', () => 'network');
    void ds.start();
    cleanup = () => ds.stop();
    await settle();
    expect(ds.getSnapshot().connection).toBe('offline');
    expect(t.pending()).toContain(BACKOFF_BASE_MS);
    online = false;
    window.dispatchEvent(new Event('offline'));
    expect(t.pending()).toEqual([]);

    // 다시 온라인 → online 이벤트의 복귀도 실패하면 다시 예약된다. stop()은 그 타이머를 해제한다.
    online = true;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(t.pending()).toContain(BACKOFF_BASE_MS);
    ds.stop();
    expect(t.pending()).toEqual([]);
  });

  it('끊김 중 실시간 프레임을 받으면 복귀 절차를 1회만 시작해 연결됨으로 돌아온다(동시 다발 프레임 coalesce)', async () => {
    const { server, ds } = setup();
    expect(await ds.resume()).toBe(true);
    const socket = server.socket;
    const up = server.routes.get('GET /api/me');
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    expect(ds.getSnapshot().connection).toBe('offline');

    if (up) server.on('GET /api/me', up);
    const before = meCount(server.log);
    for (let i = 0; i < 3; i += 1) {
      socket.push({ type: 'message.reactions_updated', conversation_id: CONV, change_id: 50 + i, message_id: U(177), reactions: [] });
    }
    await settle();
    expect(meCount(server.log)).toBe(before + 1);
    expect(ds.getSnapshot().connection).toBe('connected');
  });

  it('백오프 복귀는 오프라인 재전송을 다시 부르지 않는다(같은 client_message_id 1회)', async () => {
    const t = timers();
    let online = false;
    let id = 0;
    const { server, ds } = setup({
      setTimer: t.setTimer,
      clearTimer: t.clearTimer,
      isOnline: () => online,
      lifecycle: { doc: document, win: window },
      newClientMessageId: () => U(900 + (id += 1)),
    });
    const posts: string[] = [];
    server.on(`POST /api/conversations/${CONV}/messages`, (_url, init) => {
      posts.push(String((JSON.parse(String(init?.body)) as { client_message_id: string }).client_message_id));
      return { status: 500 };
    });
    void ds.start();
    cleanup = () => ds.stop();
    await settle();
    ds.send({ conversationId: CONV }, '본문');
    await settle();
    expect(posts).toHaveLength(0);

    const up = server.routes.get('GET /api/me');
    server.on('GET /api/me', () => 'network');
    online = true;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(ds.getSnapshot().connection).toBe('offline');
    expect(posts).toEqual([U(901)]);

    if (up) server.on('GET /api/me', up);
    t.fireAll();
    await settle();
    expect(ds.getSnapshot().connection).toBe('connected');
    expect(posts).toEqual([U(901)]);
  });

  const frame = (socket: { push: (f: unknown) => void }, n: number) =>
    socket.push({ type: 'message.reactions_updated', conversation_id: CONV, change_id: 100 + n, message_id: U(177), reactions: [] });

  it('(P2-1) /api/me가 계속 실패해도 프레임 즉시 복귀는 오프라인 구간당 1회뿐이고 이후는 백오프 타이머를 따른다', async () => {
    const t = timers();
    const { server, ds } = setup({ setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(await ds.resume()).toBe(true);
    const socket = server.socket;
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    expect(ds.getSnapshot().connection).toBe('offline');

    const base = meCount(server.log);
    frame(socket, 0);
    await settle();
    expect(meCount(server.log)).toBe(base + 2); // 프레임 복귀 1회(재시도 1회 포함)
    const afterFirst = meCount(server.log);
    for (let i = 1; i <= 10; i += 1) {
      frame(socket, i);
      await settle();
    }
    expect(meCount(server.log)).toBe(afterFirst); // 프레임 10개 — 추가 요청 0
    expect(ds.getSnapshot().connection).toBe('offline');

    // 프레임 시도도 1회 시도로 센다 → 다음 간격은 2배. 이후 요청은 타이머 발화에만 따른다.
    expect(t.pending()).toEqual([BACKOFF_BASE_MS * 2]);
    t.fireAll();
    await settle();
    expect(meCount(server.log)).toBe(afterFirst + 2);
    expect(t.pending()).toEqual([BACKOFF_BASE_MS * 4]);
  });

  it('(P2-2) isOnline()=false면 끊김 중 프레임이 와도 복귀 요청 0회, 상태는 끊김 유지', async () => {
    const { server, ds } = setup({ isOnline: () => false });
    expect(await ds.resume()).toBe(true);
    const socket = server.socket;
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    expect(ds.getSnapshot().connection).toBe('offline');
    const before = meCount(server.log);
    for (let i = 0; i < 3; i += 1) frame(socket, i);
    await settle();
    expect(meCount(server.log)).toBe(before);
    expect(ds.getSnapshot().connection).toBe('offline');
  });

  it('새 오프라인 구간(끊김 → 연결됨 → 끊김)에서는 프레임 복귀가 다시 1회 허용된다', async () => {
    const t = timers();
    const { server, ds } = setup({ setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(await ds.resume()).toBe(true);
    const socket = server.socket;
    const up = server.routes.get('GET /api/me');
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    frame(socket, 0);
    await settle();
    const used = meCount(server.log);
    frame(socket, 1);
    await settle();
    expect(meCount(server.log)).toBe(used); // 첫 구간: 이미 소진

    if (up) server.on('GET /api/me', up);
    t.fireAll();
    await settle();
    expect(ds.getSnapshot().connection).toBe('connected');

    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    expect(ds.getSnapshot().connection).toBe('offline');
    const before = meCount(server.log);
    frame(socket, 2);
    await settle();
    expect(meCount(server.log)).toBe(before + 2); // 새 구간: 프레임 복귀 1회 허용
  });

  const readFrame = (socket: { push: (f: unknown) => void }, seq: number) =>
    socket.push({ type: 'read.updated', conversation_id: CONV, thread_root_id: null, last_read_seq: seq, updated_at: '2026-11-08T00:00:00Z' });

  it('(통합) 부분 장애(/api/me만 실패·목록 성공)에서 read.updated 프레임 5개가 와도 즉시 복귀는 총 1회(요청 2)이고 이후는 백오프 시각만 따른다', async () => {
    const t = timers();
    const { server, ds } = setup({ setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(await ds.resume()).toBe(true);
    const socket = server.socket;
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    expect(ds.getSnapshot().connection).toBe('offline');

    const base = meCount(server.log);
    for (let i = 1; i <= 5; i += 1) {
      readFrame(socket, i);
      await settle(); // 목록 재조회 성공 → onNetwork(ok)
    }
    expect(meCount(server.log)).toBe(base + 2); // 즉시 복귀 총 1회(재시도 1회 포함)
    expect(ds.getSnapshot().connection).toBe('offline');
    const afterImmediate = meCount(server.log);
    expect(t.pending()).toEqual([BACKOFF_BASE_MS * 2]);
    t.fireAll();
    await settle();
    expect(meCount(server.log)).toBe(afterImmediate + 2);
    expect(t.pending()).toEqual([BACKOFF_BASE_MS * 4]);
  });

  it('(통합) 프레임이 즉시 복귀를 소진한 뒤에는 HTTP 성공(목록 재조회)이 와도 즉시 복귀 0회', async () => {
    const t = timers();
    const { server, ds } = setup({ setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(await ds.resume()).toBe(true);
    const socket = server.socket;
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    frame(socket, 0); // 프레임 즉시 복귀 소진(목록 재조회는 일으키지 않는다)
    await settle();
    const used = meCount(server.log);
    readFrame(socket, 1); // 목록 재조회 성공 = C7 후보
    await settle();
    expect(meCount(server.log)).toBe(used);
    expect(ds.getSnapshot().connection).toBe('offline');
  });

  it('(통합) 첫 즉시 트리거(read.updated 프레임)가 예산을 쓰면 뒤따르는 다른 프레임도 즉시 복귀 0회', async () => {
    const t = timers();
    const { server, ds } = setup({ setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(await ds.resume()).toBe(true);
    const socket = server.socket;
    server.on('GET /api/me', () => 'network');
    expect(await ds.resume()).toBe(false);
    readFrame(socket, 1); // 프레임이 첫 즉시 트리거 — 이어지는 목록 재조회(C7)는 같은 예산이라 추가 복귀 없음
    await settle();
    const used = meCount(server.log);
    frame(socket, 2);
    await settle();
    expect(meCount(server.log)).toBe(used);
    expect(ds.getSnapshot().connection).toBe('offline');
  });
});
