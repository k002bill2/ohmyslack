/** 사이드바 끌어 놓기 데이터층(UI_STATES §2-22-16-4): 낙관 덧씌우기·프레임 보류·실패 되돌림·늦은 GET. 참고 출처: 일반 관념. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyDropOverlays, createSidebarFolderState, insertBefore, SIDEBAR_DROP_SETTLE_MS } from '../../src/data/sidebar-folders.js';
import type { ActionResult } from '../../src/data';

const F = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** 짧은 글자 id ↔ uuid(shared 스키마가 uuid만 받는다). */
const U = (s: string) => F(1000 + s.charCodeAt(0));
const back = (u: string) => String.fromCharCode(Number(u.slice(-12)) - 1000);
const raw = (n: number, position: number, ids: string[] = []) => ({ id: F(n), name: `f${n}`, position, collapsed: false, conversation_ids: ids.map(U) });
const deferred = <T,>() => {
  let resolve: (v: T) => void = () => undefined;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const ok: ActionResult<null> = { ok: true, value: null };

afterEach(() => vi.useRealTimers());

function setup(initial = [raw(1, 0, ['a', 'b']), raw(2, 1, ['c'])]) {
  const gets: { resolve: (v: unknown) => void }[] = [];
  let auto = true;
  const state = createSidebarFolderState(
    {
      get: () => {
        if (auto) return Promise.resolve({ folders: initial });
        const d = deferred<unknown>();
        gets.push(d);
        return d.promise;
      },
    },
    () => undefined,
  );
  return { state, gets, manual: () => (auto = false), ids: () => state.snapshot().folders.map((f) => [f.id, f.conversationIds.map(back)]) };
}

describe('sidebar drop overlays', () => {
  it('insertBefore·applyDropOverlays: 앵커 앞, 없으면 끝, 다른 폴더에서 빠짐, 사라진 폴더 덧씌우기는 건너뜀', () => {
    expect(insertBefore(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
    expect(insertBefore(['a', 'b'], 'x', 'zz')).toEqual(['a', 'b', 'x']);
    const list = [
      { id: F(1), name: 'f1', position: 0, collapsed: false, conversationIds: ['a'] },
      { id: F(2), name: 'f2', position: 1, collapsed: false, conversationIds: ['b'] },
    ];
    const next = applyDropOverlays(list, [{ kind: 'place', folderId: F(2), conversationId: 'a', before: 'b' }, { kind: 'place', folderId: F(9), conversationId: 'b', before: null }]);
    expect(next.map((f) => f.conversationIds)).toEqual([[], ['a', 'b']]);
    expect(applyDropOverlays(list, [{ kind: 'move', folderId: F(2), position: 0 }]).map((f) => f.id)).toEqual([F(2), F(1)]);
  });

  it('놓기 = 즉시 반영, 실패면 모든 덧씌우기 폐기 + GET 1회', async () => {
    const h = setup();
    await h.state.refresh();
    const first = deferred<ActionResult<null>>();
    const second = deferred<ActionResult<null>>();
    const p1 = h.state.drop({ kind: 'place', folderId: F(2), conversationId: U('a'), before: null }, () => first.promise);
    const p2 = h.state.drop({ kind: 'move', folderId: F(2), position: 0 }, () => second.promise);
    expect(h.ids()).toEqual([[F(2), ['c', 'a']], [F(1), ['b']]]);
    second.resolve({ ok: false, status: 503 });
    await p2;
    expect(h.ids()).toEqual([[F(1), ['a', 'b']], [F(2), ['c']]]);
    first.resolve(ok);
    await p1;
    expect(h.ids()).toEqual([[F(1), ['a', 'b']], [F(2), ['c']]]);
  });

  it('놓기 전에 시작한 GET은 버리고, 응답 전 프레임 위에 덧씌우기 유지, 성공 뒤 다음 전체 목록이 오면 걷힌다', async () => {
    const h = setup();
    await h.state.refresh();
    h.manual();
    const stale = h.state.refresh();
    const send = deferred<ActionResult<null>>();
    const done = h.state.drop({ kind: 'place', folderId: F(1), conversationId: U('c'), before: U('a') }, () => send.promise);
    h.gets[0]!.resolve({ folders: [raw(1, 0, ['a', 'b']), raw(2, 1, ['c'])] });
    expect(await stale).toBe(false);
    h.state.replace([raw(1, 0, ['a', 'b', 'z']), raw(2, 1, ['c'])]);
    expect(h.ids()).toEqual([[F(1), ['c', 'a', 'b', 'z']], [F(2), []]]);
    send.resolve(ok);
    await done;
    h.state.replace([raw(1, 0, ['a', 'c', 'b']), raw(2, 1, [])]);
    expect(h.ids()).toEqual([[F(1), ['a', 'c', 'b']], [F(2), []]]);
  });

  it('DND-FIX-02 놓기 진행 중 시작한 GET이 2xx 뒤 옛 목록으로 도착해도 버리고 놓은 자리 유지', async () => {
    const h = setup();
    await h.state.refresh();
    h.manual();
    const send = deferred<ActionResult<null>>();
    const done = h.state.drop({ kind: 'place', folderId: F(1), conversationId: U('c'), before: U('a') }, () => send.promise);
    const stale = h.state.refresh();
    send.resolve(ok);
    await done;
    h.gets[0]!.resolve({ folders: [raw(1, 0, ['a', 'b']), raw(2, 1, ['c'])] });
    expect(await stale).toBe(false);
    expect(h.ids()).toEqual([[F(1), ['c', 'a', 'b']], [F(2), []]]);
  });

  it('성공 뒤 3초 안에 전체 목록이 없으면 GET 1회', async () => {
    vi.useFakeTimers();
    const get = vi.fn(() => Promise.resolve({ folders: [raw(1, 0, ['a'])] }));
    const state = createSidebarFolderState({ get }, () => undefined);
    await state.refresh();
    await state.drop({ kind: 'unplace', conversationId: U('a') }, () => Promise.resolve(ok));
    expect(get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SIDEBAR_DROP_SETTLE_MS);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('보류 중 프레임·GET은 쌓기만 하고, 풀면 마지막 목록을 적용해 돌려준다', async () => {
    const h = setup();
    await h.state.refresh();
    h.state.holdUpdates(true);
    h.state.replace([raw(1, 0, ['x'])]);
    h.state.replace([raw(2, 0, ['y'])]);
    expect(h.ids()).toEqual([[F(1), ['a', 'b']], [F(2), ['c']]]);
    expect(h.state.holdUpdates(false).map((f) => f.id)).toEqual([F(2)]);
    expect(h.ids()).toEqual([[F(2), ['y']]]);
  });
});
