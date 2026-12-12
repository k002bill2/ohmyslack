/** 사이드바 폴더 데이터층(UI_STATES §2-22-3 늦은 응답·프레임 교체·접기 실패 되돌림). 참고 출처: 일반 관념. */
import { describe, expect, it } from 'vitest';
import { createSidebarFolderState } from '../../src/data/sidebar-folders.js';
import { createRealtimeClient, type SocketLike } from '../../src/data/realtime.js';

const F1 = '00000000-0000-4000-8000-000000000001';
const F2 = '00000000-0000-4000-8000-000000000002';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const folder = (id: string, name: string, position: number, collapsed = false, ids: string[] = []) => ({ id, name, position, collapsed, conversation_ids: ids });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('sidebar folder state', () => {
  it('늦게 온 이전 GET은 새 GET 결과를 덮지 않는다', async () => {
    const calls: ReturnType<typeof deferred<unknown>>[] = [];
    const state = createSidebarFolderState({ get: () => { const d = deferred<unknown>(); calls.push(d); return d.promise; } }, () => undefined);
    const first = state.refresh();
    const second = state.refresh();
    calls[1]!.resolve({ folders: [folder(F2, '새', 0)] });
    await second;
    calls[0]!.resolve({ folders: [folder(F1, '옛', 0)] });
    await first;
    expect(state.snapshot().folders.map((f) => f.name)).toEqual(['새']);
    expect(state.snapshot().status).toBe('ready');
  });

  it('프레임 교체 뒤 그보다 먼저 시작한 GET 결과는 버린다', async () => {
    const d = deferred<unknown>();
    const state = createSidebarFolderState({ get: () => d.promise }, () => undefined);
    const pending = state.refresh();
    state.replace([folder(F1, '프레임', 0, false, [C1])]);
    d.resolve({ folders: [] });
    await pending;
    expect(state.snapshot().folders).toEqual([{ id: F1, name: '프레임', position: 0, collapsed: false, conversationIds: [C1] }]);
  });

  it('형식이 틀린 GET 응답은 버리고 첫 조회면 오류 상태', async () => {
    const state = createSidebarFolderState({ get: () => Promise.resolve({ folders: [{ id: 'x' }] }) }, () => undefined);
    await state.refresh();
    expect(state.snapshot().status).toBe('error');
  });

  it('접기 실패면 원래 값으로 되돌리고, 지난 요청 결과는 무시한다', async () => {
    const state = createSidebarFolderState({ get: () => Promise.resolve({ folders: [] }) }, () => undefined);
    state.replace([folder(F1, '운영', 0, false)]);
    const p1 = deferred<{ ok: true; value: null } | { ok: false; status: number }>();
    const p2 = deferred<{ ok: true; value: null } | { ok: false; status: number }>();
    const r1 = state.toggleCollapsed(F1, true, () => p1.promise);
    expect(state.snapshot().folders[0]!.collapsed).toBe(true);
    const r2 = state.toggleCollapsed(F1, false, () => p2.promise);
    expect(state.snapshot().folders[0]!.collapsed).toBe(false);
    p1.resolve({ ok: true, value: null });
    expect(await r1).toBeNull();
    expect(state.snapshot().folders[0]!.collapsed).toBe(false);
    const r3 = state.toggleCollapsed(F1, true, () => Promise.resolve({ ok: false, status: 503 }));
    p2.resolve({ ok: true, value: null });
    expect(await r2).toBeNull();
    expect(await r3).toEqual({ ok: false, status: 503 });
    expect(state.snapshot().folders[0]!.collapsed).toBe(false);
  });

  it('realtime: sidebar_folders.changed는 shared 스키마로 검증하고 틀리면 버린다', () => {
    const frames: unknown[] = [];
    let sock: SocketLike | null = null;
    const client = createRealtimeClient({
      url: 'ws://x',
      createSocket: () => {
        sock = { onopen: null, onclose: null, onmessage: null, onerror: null, readyState: 1, send: () => undefined, close: () => undefined };
        return sock;
      },
      onFrame: (f) => frames.push(f),
      onOpen: () => undefined,
      onClose: () => undefined,
    });
    client.start();
    sock!.onmessage!({ data: JSON.stringify({ type: 'sidebar_folders.changed', folders: [{ id: 'bad' }] }) });
    sock!.onmessage!({ data: JSON.stringify({ type: 'sidebar_folders.changed', folders: [folder(F1, '운영', 0)] }) });
    expect(frames).toHaveLength(1);
    client.stop();
  });
});
