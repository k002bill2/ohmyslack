import { describe, expect, it } from 'vitest';
import { createSidebarFolderService } from '../../src/modules/conversations/sidebar-folders-service.js';
import type { SidebarFolderResult, SidebarFolderRow, SidebarFolderStore, SidebarFolderWrite } from '../../src/modules/conversations/sidebar-folders-store.js';
import { SIDEBAR_FOLDER_WRITES_PER_MINUTE, type SidebarFolder } from '../../src/shared.js';

/** FR-CONV-07 서비스 규칙(오류 매핑·쓰기 상한·프레임 발행). 저장소는 판정 순서만 흉내 낸다. 참고 출처: 일반 관념. */
const ID = '11111111-1111-4111-8111-111111111111';
const CONV = '22222222-2222-4222-8222-222222222222';

function fakeStore(known: boolean, result?: SidebarFolderResult): SidebarFolderStore {
  const gate = (w: SidebarFolderWrite, folderId: string | undefined): SidebarFolderResult => {
    if (!known) return { kind: 'not_found' };
    if (!w.admit()) return { kind: 'rate_limited' };
    return result ?? { kind: 'ok', changed: true, folderId, folders: rows(), seq: w.seq() };
  };
  let lastId = ID;
  const rows = () => [{ id: lastId, name: '업무', position: 0, collapsed: false, conversationIds: [CONV] }];
  return {
    list: async () => rows(),
    create: async (w, folder) => {
      lastId = folder.id;
      return gate(w, folder.id);
    },
    update: async (w, id) => gate(w, id),
    remove: async (w, id) => gate(w, id),
    place: async (w, id) => gate(w, id),
    unplace: async (w) => gate(w, undefined),
  };
}

function service(store: SidebarFolderStore, denied = false) {
  const frames: (readonly SidebarFolder[])[] = [];
  const svc = createSidebarFolderService({
    store,
    clock: () => 1_000,
    assertConversation: async () => {
      if (denied) throw Object.assign(new Error('not_found'), { statusCode: 404 });
    },
    onChanged: (_userId, folders) => frames.push(folders),
  });
  return { svc, frames };
}

const status = async (p: Promise<unknown>): Promise<unknown> => p.then(() => 'ok', (e: { statusCode?: number; code?: string }) => [e.statusCode, e.code]);

describe('사이드바 폴더 서비스', () => {
  it('FR-CONV-07 쓰기 상한 초과 429, 존재하지 않는 폴더 404는 버킷을 소비하지 않는다', async () => {
    const hidden = service(fakeStore(false));
    for (let i = 0; i < SIDEBAR_FOLDER_WRITES_PER_MINUTE + 5; i += 1) expect(await status(hidden.svc.remove('u', ID))).toEqual([404, 'not_found']);
    const { svc, frames } = service(fakeStore(true));
    for (let i = 0; i < SIDEBAR_FOLDER_WRITES_PER_MINUTE; i += 1) await svc.unplace('u', CONV);
    expect(await status(svc.unplace('u', CONV))).toEqual([429, 'rate_limited']);
    expect(await status(svc.unplace('other', CONV))).toBe('ok');
    expect(frames).toHaveLength(SIDEBAR_FOLDER_WRITES_PER_MINUTE + 1);
  });

  it('FR-CONV-07 오류 코드 매핑, 잘못된 이름 400, 변경 없는 멱등 쓰기는 프레임 0, 대화 접근 실패는 저장소 전에 404', async () => {
    expect(await status(service(fakeStore(true, { kind: 'limit' })).svc.create('u', 'x'))).toEqual([409, 'sidebar_folder_limit']);
    expect(await status(service(fakeStore(true, { kind: 'name_taken' })).svc.update('u', ID, { name: 'x' }))).toEqual([409, 'sidebar_folder_name_taken']);
    expect(await status(service(fakeStore(true, { kind: 'target_invalid' })).svc.place('u', ID, CONV))).toEqual([400, 'sidebar_folder_target_invalid']);
    expect(await status(service(fakeStore(true)).svc.create('u', ' \n '))).toEqual([400, 'invalid_request']);
    expect(await status(service(fakeStore(true)).svc.update('u', ID, { name: '\t' }))).toEqual([400, 'invalid_request']);
    const idle = service(fakeStore(true, { kind: 'ok', changed: false, folderId: ID }));
    await idle.svc.place('u', ID, CONV);
    expect(idle.frames).toHaveLength(0);
    const denied = service(fakeStore(true), true);
    expect(await status(denied.svc.place('u', ID, CONV))).toEqual([404, undefined]);
    expect(denied.frames).toHaveLength(0);
    const created = service(fakeStore(true));
    expect(await created.svc.create('u', ' 업무 ')).toEqual({ id: expect.any(String), name: '업무', position: 0, collapsed: false, conversation_ids: [CONV] });
    expect(created.frames).toHaveLength(1);
  });
});

/** 커밋 순서(잠금 순서)와 서비스 재개 순서를 따로 조종하는 저장소. 커밋 때 그 시점 목록을 담고, list()는 호출 시점 스냅샷을 release() 때 늦게 돌려준다. */
function racingStore() {
  let state: SidebarFolderRow[] = [];
  const pendingLists: (() => void)[] = [];
  const gates = new Map<string, { commit: () => void; deliver: () => void }>();
  const defer = (): { promise: Promise<void>; resolve: () => void } => {
    let resolve = (): void => undefined;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };
  const store: SidebarFolderStore = {
    list: async () => {
      const snapshot = state;
      const d = defer();
      pendingLists.push(d.resolve);
      await d.promise;
      return snapshot;
    },
    create: async () => ({ kind: 'not_found' }),
    update: async (w, id, patch) => {
      const commit = defer();
      const deliver = defer();
      gates.set(String(patch.collapsed), { commit: commit.resolve, deliver: deliver.resolve });
      await commit.promise;
      state = [{ id, name: '업무', position: 0, collapsed: patch.collapsed ?? false, conversationIds: [] }];
      const committed: SidebarFolderResult = { kind: 'ok', changed: true, folderId: id, folders: state, seq: w.seq() };
      await deliver.promise;
      return committed;
    },
    remove: async () => ({ kind: 'not_found' }),
    place: async () => ({ kind: 'not_found' }),
    unplace: async () => ({ kind: 'not_found' }),
  };
  const gate = (key: boolean) => gates.get(String(key))!;
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  const releaseListsNewestFirst = (): void => {
    for (const release of pendingLists.splice(0).reverse()) release();
  };
  return { store, gate, tick, releaseListsNewestFirst };
}

describe('사이드바 폴더 프레임 순서', () => {
  it('FR-CONV-07 겹친 두 쓰기에서 먼저 커밋한 쪽 응답이 늦어도 마지막 프레임은 최신 목록', async () => {
    const r = racingStore();
    const { svc, frames } = service(r.store);
    const first = svc.update('u', ID, { collapsed: true });
    const second = svc.update('u', ID, { collapsed: false });
    await r.tick();
    r.gate(true).commit();
    await r.tick();
    r.gate(true).deliver();
    await r.tick();
    r.gate(false).commit();
    await r.tick();
    r.gate(false).deliver();
    await r.tick();
    r.releaseListsNewestFirst();
    await Promise.all([first, second]);
    expect(frames.at(-1)?.[0]?.collapsed).toBe(false);
  });

  it('FR-CONV-07 나중에 커밋한 쓰기가 먼저 재개되면 먼저 커밋한 쪽의 오래된 프레임은 버린다', async () => {
    const r = racingStore();
    const { svc, frames } = service(r.store);
    const first = svc.update('u', ID, { collapsed: true });
    const second = svc.update('u', ID, { collapsed: false });
    await r.tick();
    r.gate(true).commit();
    await r.tick();
    r.gate(false).commit();
    await r.tick();
    r.gate(false).deliver();
    await r.tick();
    r.gate(true).deliver();
    await r.tick();
    r.releaseListsNewestFirst();
    const [a, b] = await Promise.all([first, second]);
    expect([a.collapsed, b.collapsed]).toEqual([true, false]);
    expect(frames.map((f) => f[0]?.collapsed)).toEqual([false]);
  });
});
