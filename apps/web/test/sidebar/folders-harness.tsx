/** 사이드바 폴더 컴포넌트 테스트 하네스: 실제 데이터층 상태(createSidebarFolderState) + 메모리 「서버」. 참고 출처: 일반 관념. */
import { act, render } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { vi } from 'vitest';
import type { ActionResult, Space, SidebarFoldersApi } from '../../src/data';
import { createSidebarFolderState } from '../../src/data/sidebar-folders.js';
import { Sidebar } from '../../src/features/sidebar';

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
}

export async function harness(opts: HarnessOptions) {
  let server: RawFolder[] = [...(opts.folders ?? [])];
  let next = 500;
  const calls = { get: 0, post: [] as string[], patch: [] as unknown[], put: [] as string[][], del: [] as string[] };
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
    place: (folderId, conversationId) =>
      write(fail.put, () => {
        calls.put.push([folderId, conversationId]);
        server = server.map((f) => ({
          ...f,
          conversation_ids: f.id === folderId ? [...f.conversation_ids.filter((c) => c !== conversationId), conversationId].sort() : f.conversation_ids.filter((c) => c !== conversationId),
        }));
        return null;
      }),
    unplace: (conversationId) =>
      write(fail.del, () => {
        calls.del.push(conversationId);
        server = server.map((f) => ({ ...f, conversation_ids: f.conversation_ids.filter((c) => c !== conversationId) }));
        return null;
      }),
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
    return <Sidebar spaces={props.spaces} selectedId={props.selectedId} collapsed={props.collapsed} onSelect={opts.onSelect ?? (() => undefined)} folders={snap} folderApi={api} announce={announce} />;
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
