/** 사이드바 폴더 컴포넌트 테스트 하네스: 실제 데이터층 상태(createSidebarFolderState) + 메모리 「서버」. 참고 출처: 일반 관념. */
import { act, render } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { vi } from 'vitest';
import type { ActionResult, SidebarDrop, Space, SidebarFoldersApi } from '../../src/data';
import { createSidebarFolderState } from '../../src/data/sidebar-folders.js';
import { Sidebar, type SidebarProps } from '../../src/features/sidebar';

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export interface RawFolder {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly collapsed: boolean;
  readonly conversation_ids: string[];
}
export const raw = (n: number, name: string, position: number, ids: readonly string[] = [], collapsed = false): RawFolder => ({
  id: uuid(n),
  name,
  position,
  collapsed,
  conversation_ids: [...ids],
});
export const ch = (n: number, name: string, extra: Partial<Space> = {}): Space => ({
  id: uuid(1000 + n),
  kind: 'channel',
  name,
  unreadCount: 0,
  mentionCount: 0,
  unreadThreadCount: 0,
  ...extra,
});
export const dm = (n: number, name: string): Space => ({ ...ch(n, name), id: uuid(2000 + n), kind: 'dm' });

type Hook = (() => ActionResult<never> | undefined) | undefined;

export interface HarnessOptions {
  readonly folders?: readonly RawFolder[];
  readonly spaces: readonly Space[];
  readonly selectedId?: string | null;
  readonly collapsed?: boolean;
  /** 첫 GET을 보류(로딩) 또는 실패(503)로. */
  readonly firstGet?: 'pending' | 'fail';
  readonly onSelect?: (id: string) => void;
  /** compact(≤640) 전체 화면 목록. */
  readonly compact?: boolean;
  /** 그 밖의 Sidebar 속성(계정·상단 동작 등). */
  readonly extra?: Partial<SidebarProps>;
}

export async function harness(opts: HarnessOptions) {
  let server: RawFolder[] = [...(opts.folders ?? [])];
  let next = 500;
  const calls = { get: 0, post: [] as string[], patch: [] as unknown[], put: [] as string[][], del: [] as string[], before: [] as (string | null | undefined)[], drops: [] as SidebarDrop[] };
  /** 끌어 놓기 응답을 붙잡아 둔다(풀면 응답). 없으면 바로 응답. */
  let dropGate: Promise<void> | null = null;
  const fail: { post?: Hook; patch?: Hook; put?: Hook; del?: Hook } = {};
  let collapsePatch: ((id: string, collapsed: boolean) => Promise<ActionResult<null>>) | null = null;
  let getMode = opts.firstGet;
  let release: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const state = createSidebarFolderState(
    {
      get: () => {
        calls.get += 1;
        if (getMode === 'fail') {
          getMode = undefined;
          return Promise.reject(new Error('503'));
        }
        if (getMode === 'pending') {
          getMode = undefined;
          return new Promise((res) => (release = () => res({ folders: server })));
        }
        return Promise.resolve({ folders: server.map((f) => ({ ...f, conversation_ids: [...f.conversation_ids] })) });
      },
    },
    () => listeners.forEach((l) => l()),
  );
  const renumber = (list: RawFolder[]) => list.map((f, i) => ({ ...f, position: i }));
  /** 서버 PUT 앵커 규칙(§2-22-16-0 ★1안): 앵커 앞, 없거나 폴더 밖이면 끝. */
  const serverPlace = (folderId: string, conversationId: string, before: string | null) => {
    server = server.map((f) => {
      const rest = f.conversation_ids.filter((c) => c !== conversationId);
      if (f.id !== folderId) return { ...f, conversation_ids: rest };
      const at = before === null ? -1 : rest.indexOf(before);
      return { ...f, conversation_ids: at === -1 ? [...rest, conversationId] : [...rest.slice(0, at), conversationId, ...rest.slice(at)] };
    });
  };
  const serverUnplace = (conversationId: string) => {
    server = server.map((f) => ({ ...f, conversation_ids: f.conversation_ids.filter((c) => c !== conversationId) }));
  };
  const write = async <T,>(hook: Hook, run: () => T): Promise<ActionResult<T>> => {
    const failed = hook?.();
    if (failed !== undefined) {
      if (!failed.ok && failed.status === 404) await state.refresh();
      return failed;
    }
    const value = run();
    await state.refresh();
    return { ok: true, value };
  };
  const api: SidebarFoldersApi = {
    refresh: () => state.refresh(),
    create: (name) =>
      write(fail.post, () => {
        calls.post.push(name);
        next += 1;
        const f = raw(next, name, server.length);
        server = [...server, f];
        return f.id;
      }),
    rename: (id, name) =>
      write(fail.patch, () => {
        calls.patch.push({ id, name });
        server = server.map((f) => (f.id === id ? { ...f, name } : f));
        return null;
      }),
    move: (id, position) =>
      write(fail.patch, () => {
        calls.patch.push({ id, position });
        const moving = server.find((f) => f.id === id)!;
        const rest = server.filter((f) => f.id !== id);
        server = renumber([...rest.slice(0, position), moving, ...rest.slice(position)]);
        return null;
      }),
    setCollapsed: (id, collapsed) =>
      state.toggleCollapsed(id, collapsed, () => {
        calls.patch.push({ id, collapsed });
        if (collapsePatch !== null) return collapsePatch(id, collapsed);
        server = server.map((f) => (f.id === id ? { ...f, collapsed } : f));
        return Promise.resolve({ ok: true, value: null });
      }),
    remove: (id) =>
      write(fail.del, () => {
        calls.del.push(id);
        server = renumber(server.filter((f) => f.id !== id));
        return null;
      }),
    place: (folderId, conversationId, before) =>
      write(fail.put, () => {
        calls.put.push([folderId, conversationId]);
        calls.before.push(before);
        serverPlace(folderId, conversationId, before ?? null);
        return null;
      }),
    unplace: (conversationId) =>
      write(fail.del, () => {
        calls.del.push(conversationId);
        serverUnplace(conversationId);
        return null;
      }),
    // 실제 데이터층(state.drop)에 요청만 메모리 서버로: 2xx 뒤 GET 하지 않는다(http-source와 같음 — 프레임·3초 GET이 맞춘다).
    drop: (d) =>
      state.drop(d, async () => {
        calls.drops.push(d);
        if (dropGate !== null) await dropGate;
        const failed = (d.kind === 'move' ? fail.patch : d.kind === 'place' ? fail.put : fail.del)?.();
        if (failed !== undefined) return failed;
        if (d.kind === 'move') {
          const moving = server.find((f) => f.id === d.folderId)!;
          const rest = server.filter((f) => f.id !== d.folderId);
          server = renumber([...rest.slice(0, d.position), moving, ...rest.slice(d.position)]);
        } else if (d.kind === 'place') serverPlace(d.folderId, d.conversationId, d.before);
        else serverUnplace(d.conversationId);
        return { ok: true, value: null };
      }),
    holdUpdates: (on) => state.holdUpdates(on),
  };
  const announce = vi.fn<(text: string) => void>();
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };
  let props = { selectedId: opts.selectedId ?? null, collapsed: opts.collapsed ?? false, spaces: opts.spaces };
  let rerender: () => void = () => undefined;
  function View() {
    const snap = useSyncExternalStore(subscribe, () => state.snapshot());
    return <Sidebar spaces={props.spaces} selectedId={props.selectedId} collapsed={props.collapsed} onSelect={opts.onSelect ?? (() => undefined)} folders={snap} folderApi={api} announce={announce} {...(opts.compact === true ? { compact: true } : {})} {...opts.extra} />;
  }
  const utils = render(<View />);
  rerender = () => utils.rerender(<View />);
  await act(async () => {
    void state.refresh();
    await Promise.resolve();
  });
  await flush();
  return {
    ...utils,
    api,
    state,
    calls,
    fail,
    announce,
    server: () => server,
    setServer: (list: RawFolder[]) => (server = list),
    setCollapsePatch: (fn: typeof collapsePatch) => (collapsePatch = fn),
    /** 끌어 놓기 응답 보류 — 돌려준 함수로 푼다. */
    gateDrops: () => {
      let open: () => void = () => undefined;
      dropGate = new Promise<void>((r) => (open = r));
      return () => {
        dropGate = null;
        open();
      };
    },
    /** 프레임(sidebar_folders.changed) 도착 흉내: 지금 서버 목록으로 통째로 교체. */
    frame: () => act(() => state.replace(server.map((f) => ({ ...f, conversation_ids: [...f.conversation_ids] })))),
    releaseGet: async () => {
      await act(async () => release?.());
      await flush();
    },
    setProps: (p: Partial<typeof props>) => {
      props = { ...props, ...p };
      rerender();
    },
  };
}

export async function flush(n = 6) {
  for (let i = 0; i < n; i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
}
