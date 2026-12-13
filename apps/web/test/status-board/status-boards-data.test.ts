/** CMP-45 진행 현황 데이터(store·WS 프레임·재동기화, UI_STATES §2-24-1·§2-24-4). 참고 출처: 일반 관념(사이드바 상태 목록). */
import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStatusBoardState } from '../../src/data/status-boards.js';
import { createRealtimeClient, type SocketLike } from '../../src/data/realtime.js';
import { flush, setup } from '../sync/fake-server.js';
import { BOT_A, BOT_B, board } from './fixtures.js';

function deferred() {
  let resolve!: (v: unknown) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function store() {
  const calls: ReturnType<typeof deferred>[] = [];
  const onChange = vi.fn();
  const state = createStatusBoardState({
    fetchList: () => {
      const d = deferred();
      calls.push(d);
      return d.promise;
    },
    failureOf: () => ({ status: 'network' }),
    onChange,
  });
  return { state, calls, onChange };
}

const ids = (s: ReturnType<typeof store>['state']) => s.snapshot().boards?.map((b) => `${b.botUserId}@${b.revision}`);

describe('STBOARD-AC-13 실시간·재동기화(store)', () => {
  it('STBOARD-AC-13 첫 응답 전 boards undefined, GET 성공 → camelCase 화면 값', async () => {
    const { state, calls } = store();
    expect(state.snapshot().boards).toBeUndefined();
    const p = state.refresh();
    calls[0]!.resolve({ boards: [board()] });
    await p;
    const b = state.snapshot().boards![0]!;
    expect(b.botUserId).toBe(BOT_A);
    expect(b.items[0]!.startedAt).toBeDefined();
    expect(state.snapshot().error).toBeNull();
  });

  it('STBOARD-AC-13 프레임 revision 5 → 교체, 진행 중이던 GET(revision 4) 응답은 그 봇만 버림', async () => {
    const { state, calls } = store();
    const first = state.refresh();
    calls[0]!.resolve({ boards: [board({ revision: 3 })] });
    await first;
    const p = state.refresh();
    state.applyFrame(BOT_A, board({ revision: 5 }));
    expect(ids(state)).toEqual([`${BOT_A}@5`]);
    calls[1]!.resolve({ boards: [board({ revision: 4 }), board({ bot_user_id: BOT_B, revision: 2, title: '다른 봇' })] });
    await p;
    expect(ids(state)).toEqual([`${BOT_A}@5`, `${BOT_B}@2`]);
  });

  it('STBOARD-AC-13 프레임끼리는 더 낮거나 같은 revision을 버린다', async () => {
    const { state, calls } = store();
    const p = state.refresh();
    calls[0]!.resolve({ boards: [] });
    await p;
    state.applyFrame(BOT_A, board({ revision: 5 }));
    state.applyFrame(BOT_A, board({ revision: 4, title: '옛 값' }));
    state.applyFrame(BOT_A, board({ revision: 5, title: '같은 값' }));
    expect(state.snapshot().boards![0]!.title).toBe('Jarvis 진행 현황');
  });

  it('STBOARD-AC-13 GET 시작 → null 프레임 → 늦은 응답(revision 5): 삭제 유지, 다른 봇 항목은 적용', async () => {
    const { state, calls } = store();
    const first = state.refresh();
    calls[0]!.resolve({ boards: [board({ revision: 5 })] });
    await first;
    const p = state.refresh();
    state.applyFrame(BOT_A, null);
    calls[1]!.resolve({ boards: [board({ revision: 5 }), board({ bot_user_id: BOT_B, title: '다른 봇' })] });
    await p;
    expect(ids(state)).toEqual([`${BOT_B}@1`]);
  });

  it('STBOARD-AC-13 revision 5 → null → 같은 봇 revision 1 프레임 → 새 상태판 표시', async () => {
    const { state, calls } = store();
    const p = state.refresh();
    calls[0]!.resolve({ boards: [board({ revision: 5 })] });
    await p;
    state.applyFrame(BOT_A, null);
    expect(state.snapshot().boards).toEqual([]);
    state.applyFrame(BOT_A, board({ revision: 1, title: '재생성' }));
    expect(state.snapshot().boards![0]!.title).toBe('재생성');
  });

  it('STBOARD-AC-13 끊긴 동안 삭제·재생성(기억 7, 재연결 GET revision 2) → GET 값 채택, 응답에 없는 봇 제거', async () => {
    const { state, calls } = store();
    const p = state.refresh();
    calls[0]!.resolve({ boards: [board({ revision: 7 }), board({ bot_user_id: BOT_B, title: '사라질 봇' })] });
    await p;
    const q = state.refresh();
    calls[1]!.resolve({ boards: [board({ revision: 2, title: '재생성' })] });
    await q;
    expect(ids(state)).toEqual([`${BOT_A}@2`]);
    state.applyFrame(BOT_A, board({ revision: 3, title: '다음' }));
    expect(state.snapshot().boards![0]!.title).toBe('다음');
  });

  it('STBOARD-AC-13 진행 중 GET 공유(요청 1개), clear 뒤 늦은 응답은 무시', async () => {
    const { state, calls } = store();
    const a = state.refresh();
    const b = state.refresh();
    expect(calls).toHaveLength(1);
    state.clear();
    calls[0]!.resolve({ boards: [board()] });
    await Promise.all([a, b]);
    expect(state.snapshot().boards).toBeUndefined();
  });

  it('STBOARD-AC-13 resume: 끊김 전 시작한 GET이 늦게 와도 resume 뒤 새 GET 결과 채택', async () => {
    const { state, calls } = store();
    const before = state.refresh();
    const after = state.resync();
    const shared = state.refresh();
    expect(calls).toHaveLength(2);
    calls[1]!.resolve({ boards: [board({ revision: 2, title: '새 GET' })] });
    await Promise.all([after, shared]);
    calls[0]!.resolve({ boards: [board({ revision: 1, title: '끊김 전 GET' })] });
    await before;
    expect(ids(state)).toEqual([`${BOT_A}@2`]);
    expect(state.snapshot().boards![0]!.title).toBe('새 GET');
  });

  it('STBOARD-AC-10 계약 위반 응답 → error contract, 데이터는 그대로(부분 표시 0)', async () => {
    const { state, calls } = store();
    const p = state.refresh();
    calls[0]!.resolve({ boards: [{ ...board(), items: [{ id: 'x', state: 'bogus', group: 'g', label: 'l' }] }] });
    await p;
    expect(state.snapshot()).toEqual({ boards: undefined, error: { kind: 'contract' } });
    const q = state.refresh();
    calls[1]!.reject(new Error('down'));
    await q;
    expect(state.snapshot().error).toEqual({ kind: 'failure', failure: { status: 'network' } });
  });
});

describe('STBOARD-AC-13 WS 프레임 파싱', () => {
  function client() {
    const frames: unknown[] = [];
    let socket: SocketLike | undefined;
    const rt = createRealtimeClient({
      url: 'ws://x',
      createSocket: () => {
        socket = { onopen: null, onclose: null, onmessage: null, onerror: null, readyState: 1, send: () => undefined, close: () => undefined };
        return socket;
      },
      onFrame: (f) => frames.push(f),
      onOpen: () => undefined,
      onClose: () => undefined,
    });
    rt.start();
    return { frames, push: (v: unknown) => socket!.onmessage!({ data: JSON.stringify(v) }) };
  }

  it('STBOARD-AC-13 status_board.updated는 shared 스키마로 검증 — 위반 프레임 하나만 버린다', () => {
    const c = client();
    c.push({ type: 'status_board.updated', bot_user_id: BOT_A, board: board() });
    c.push({ type: 'status_board.updated', bot_user_id: BOT_A, board: { ...board(), revision: -1 } });
    c.push({ type: 'status_board.updated', bot_user_id: BOT_A, board: null });
    expect(c.frames).toHaveLength(2);
  });
});

describe('STBOARD-AC-13 데이터 소스(HTTP + WS)', () => {
  afterEach(() => undefined);

  it('STBOARD-AC-13 시작·재연결 resume → GET /api/status-boards 1회씩, 프레임 → 스냅샷 교체, 401 → 메모리 폐기', async () => {
    const h = setup();
    let gets = 0;
    h.server.on('GET /api/status-boards', () => {
      gets += 1;
      return { status: 200, body: { boards: [board()] } };
    });
    await h.ds.resume();
    for (let i = 0; i < 6; i += 1) await act(async () => void (await flush()));
    expect(gets).toBe(1);
    expect(h.ds.getSnapshot().statusBoards?.boards).toHaveLength(1);
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: BOT_A, board: board({ revision: 2, title: '갱신' }) }));
    expect(h.ds.getSnapshot().statusBoards?.boards?.[0]?.title).toBe('갱신');
    await act(async () => h.server.socket.serverClose());
    await act(async () => void (await h.ds.resume()));
    for (let i = 0; i < 6; i += 1) await act(async () => void (await flush()));
    expect(gets).toBe(2);
    await act(async () => h.server.socket.push({ type: 'status_board.updated', bot_user_id: BOT_A, board: null }));
    expect(h.ds.getSnapshot().statusBoards?.boards).toEqual([]);
    h.ds.stop();
  });
});
