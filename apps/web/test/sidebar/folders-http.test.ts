/** 사이드바 폴더 HTTP 데이터 계층: 시작·재연결·410 뒤 GET, 프레임 교체, 쓰기 뒤 재동기(FOLDER-AC-09·18). 참고 출처: 일반 관념. */
import { describe, expect, it } from 'vitest';
import { writeCheckpoint } from '../../src/features/sync';
import { CONV, ME, U, flush, message, setup } from '../sync/fake-server.js';

const F1 = U(301);
const settle = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await flush();
};
const gets = (log: readonly string[]) => log.filter((l) => l === 'GET /api/sidebar-folders').length;
const folder = (name: string, ids: string[] = []) => ({ id: F1, name, position: 0, collapsed: false, conversation_ids: ids });

function withFolders(initial: unknown[]) {
  const h = setup();
  let current = initial;
  h.server.on('GET /api/sidebar-folders', () => ({ status: 200, body: { folders: current } }));
  return { ...h, set: (next: unknown[]) => (current = next) };
}

describe('sidebar folders http', () => {
  it('FOLDER-AC-09 시작·WS 재연결 복귀(resume)마다 GET 1회, 410 리셋 뒤에도 GET', async () => {
    const h = withFolders([folder('업무')]);
    expect(await h.ds.resume()).toBe(true);
    await settle();
    expect(gets(h.server.log)).toBe(1);
    expect(h.ds.getSnapshot().sidebarFolders?.folders.map((f) => f.name)).toEqual(['업무']);
    h.set([folder('바뀜')]);
    await h.ds.resume();
    await settle();
    expect(gets(h.server.log)).toBe(2);
    expect(h.ds.getSnapshot().sidebarFolders?.folders.map((f) => f.name)).toEqual(['바뀜']);

    const r = withFolders([folder('리셋')]);
    writeCheckpoint(ME, 1, r.storage);
    r.server.on('GET /api/sync', (url) =>
      url.searchParams.get('after') === '1'
        ? { status: 410 }
        : { status: 200, body: { changes: [], through_cursor: 40, scanned_through: 40, has_more: false, next_cursor: 40 } },
    );
    r.server.on('GET /api/sync/snapshot', () => ({ status: 200, body: { snapshot_cursor: 30, conversation_id: CONV, messages: [message(1)], has_more: false, next_before_seq: null } }));
    r.ds.open?.(CONV);
    expect(await r.ds.resume()).toBe(true);
    await settle();
    expect(r.server.log.indexOf('GET /api/sidebar-folders')).toBeGreaterThan(r.server.log.indexOf('GET /api/sync/snapshot?conversation_id=' + CONV));
  });

  it('FOLDER-AC-18 sidebar_folders.changed 프레임은 목록을 통째로 교체하고 형식이 틀리면 버린다', async () => {
    const h = withFolders([folder('업무')]);
    await h.ds.resume();
    await settle();
    h.server.socket.push({ type: 'sidebar_folders.changed', folders: [{ id: 'bad' }] });
    expect(h.ds.getSnapshot().sidebarFolders?.folders.map((f) => f.name)).toEqual(['업무']);
    h.server.socket.push({ type: 'sidebar_folders.changed', folders: [folder('프레임', [CONV])] });
    expect(h.ds.getSnapshot().sidebarFolders?.folders).toEqual([{ id: F1, name: '프레임', position: 0, collapsed: false, conversationIds: [CONV] }]);
  });

  it('복귀 절차가 실패해도(ok=false) 첫 폴더 조회는 시작해 Skeleton이 남지 않는다', async () => {
    const h = withFolders([folder('업무')]);
    h.server.on('GET /api/sync', () => 'network');
    h.server.on('GET /api/sync/snapshot', () => 'network');
    expect(await h.ds.resume()).toBe(false);
    await settle();
    expect(h.ds.getSnapshot().sidebarFolders?.status).not.toBe('loading');
  });

  it('쓰기(PUT 배치) 2xx 뒤 전체 목록 GET으로 다시 맞추고, 404면 실패 + 재동기', async () => {
    const h = withFolders([folder('업무')]);
    await h.ds.resume();
    await settle();
    h.server.on('PUT /api/sidebar-folders/' + F1 + '/conversations/' + CONV, () => ({ status: 204 }));
    h.set([folder('업무', [CONV])]);
    const ok = await h.ds.sidebarFolders!.place(F1, CONV);
    expect(ok.ok).toBe(true);
    expect(h.ds.getSnapshot().sidebarFolders?.folders[0]?.conversationIds).toEqual([CONV]);
    const before = gets(h.server.log);
    h.server.on('DELETE /api/sidebar-folders/' + F1, () => ({ status: 404, body: { error: { code: 'not_found', request_id: 'r' } } }));
    const gone = await h.ds.sidebarFolders!.remove(F1);
    expect(gone).toMatchObject({ ok: false, status: 404 });
    expect(gets(h.server.log)).toBe(before + 1);
  });
});
