import Fastify, { type FastifyRequest } from 'fastify';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createPgSidebarFolderStore } from '../../src/modules/conversations/sidebar-folders-repo.js';
import { registerSidebarFolderRoutes } from '../../src/modules/conversations/sidebar-folders-routes.js';
import type { SidebarFolderService } from '../../src/modules/conversations/sidebar-folders-service.js';
import { SIDEBAR_FOLDER_ITEMS_LIMIT, type SidebarFolder } from '../../src/shared.js';

/** FR-CONV-07 라우트 입력 경계(형식 404·본문 400·상태 코드)와 저장소 판정 순서(가짜 pg). 실DB 동작은 sidebar-folders.int.test.ts. 참고 출처: 일반 관념. */
const ID = '11111111-1111-4111-8111-111111111111';
const CONV = '22222222-2222-4222-8222-222222222222';
const FOLDER: SidebarFolder = { id: ID, name: '업무', position: 0, collapsed: false, conversation_ids: [] };

function fakeService(calls: string[]): SidebarFolderService {
  return {
    list: async () => [FOLDER],
    create: async (_u, name) => (calls.push(`create:${name}`), FOLDER),
    update: async (_u, id, patch) => (calls.push(`update:${id}:${JSON.stringify(patch)}`), FOLDER),
    remove: async (_u, id) => void calls.push(`remove:${id}`),
    place: async (_u, id, conv, before) => void calls.push(`place:${id}:${conv}:${String(before)}`),
    unplace: async (_u, conv) => void calls.push(`unplace:${conv}`),
  };
}

async function app(calls: string[]) {
  const server = Fastify();
  const signIn = async (request: FastifyRequest): Promise<void> => {
    request.auth = { user: { id: 'u' } } as NonNullable<FastifyRequest['auth']>;
  };
  registerSidebarFolderRoutes(server, { folders: fakeService(calls), account: signIn, readableConversation: [signIn] });
  await server.ready();
  return server;
}

describe('사이드바 폴더 라우트', () => {
  it('FR-CONV-07 경로 형식 404·본문 400·성공 코드(201·200·204)와 서비스 인자', async () => {
    const calls: string[] = [];
    const s = await app(calls);
    const hit = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
      s.inject({ method, url, ...(payload === undefined ? {} : { payload }) }).then((r) => r.statusCode);
    expect(await hit('GET', '/api/sidebar-folders')).toBe(200);
    expect(await hit('POST', '/api/sidebar-folders', { name: ' 업무 ' })).toBe(201);
    expect(await hit('POST', '/api/sidebar-folders', { name: '' })).toBe(400);
    expect(await hit('PATCH', `/api/sidebar-folders/${ID}`, { collapsed: true })).toBe(200);
    expect(await hit('PATCH', `/api/sidebar-folders/${ID}`, {})).toBe(400);
    expect(await hit('PATCH', '/api/sidebar-folders/nope', { collapsed: true })).toBe(404);
    expect(await hit('DELETE', `/api/sidebar-folders/${ID}`)).toBe(204);
    expect(await hit('DELETE', '/api/sidebar-folders/nope')).toBe(404);
    expect(await hit('PUT', `/api/sidebar-folders/${ID}/conversations/${CONV}`)).toBe(204);
    expect(await hit('PUT', `/api/sidebar-folders/${ID}/conversations/nope`)).toBe(404);
    expect(await hit('PUT', `/api/sidebar-folders/${ID}/conversations/${CONV}`, { before_conversation_id: ID.toUpperCase() })).toBe(204);
    expect(await hit('PUT', `/api/sidebar-folders/${ID}/conversations/${CONV}`, { before_conversation_id: null })).toBe(204);
    expect(await hit('PUT', `/api/sidebar-folders/${ID}/conversations/${CONV}`, { before_conversation_id: 'nope' })).toBe(400);
    expect(await hit('PUT', '/api/sidebar-folders/nope/conversations/nope', { before_conversation_id: 'nope' })).toBe(404);
    expect(await hit('DELETE', `/api/conversations/${CONV}/sidebar-folder`)).toBe(204);
    expect(calls).toEqual([
      'create: 업무 ',
      `update:${ID}:{"collapsed":true}`,
      `remove:${ID}`,
      `place:${ID}:${CONV}:undefined`,
      `place:${ID}:${CONV}:${ID}`,
      `place:${ID}:${CONV}:null`,
      `unplace:${CONV}`,
    ]);
    await s.close();
  });
});

/** 가짜 pg: SQL 조각으로 응답을 고른다. 트랜잭션 제어문은 빈 결과. */
function fakePool(script: { owned: boolean; ids: string[]; kind?: string; taken?: boolean; items?: number; placed?: boolean }, seen: string[]): pg.Pool {
  const query = async (sql: string) => {
    seen.push(sql.split(/\s+/).slice(0, 3).join(' '));
    if (sql.startsWith('SELECT 1 FROM sidebar_folders WHERE id')) return { rows: [], rowCount: script.owned ? 1 : 0 };
    if (sql.includes('lower(btrim(name))')) return { rows: [], rowCount: script.taken === true ? 1 : 0 };
    if (sql.startsWith('SELECT id FROM sidebar_folders')) return { rows: script.ids.map((id) => ({ id })), rowCount: script.ids.length };
    if (sql.startsWith('SELECT folder_id FROM sidebar_folder_items')) return script.placed === false ? { rows: [], rowCount: 0 } : { rows: [{ folder_id: 'elsewhere' }], rowCount: 1 };
    if (sql.startsWith('SELECT count(*)::int AS n FROM sidebar_folder_items')) return { rows: [{ n: script.items ?? 0 }], rowCount: 1 };
    if (sql.startsWith('SELECT c.kind')) return { rows: script.kind === undefined ? [] : [{ kind: script.kind }], rowCount: script.kind === undefined ? 0 : 1 };
    return { rows: [], rowCount: 1 };
  };
  const client = { query, release: () => undefined, on: () => client, off: () => client, removeListener: () => client };
  return { connect: async () => client, query } as unknown as pg.Pool;
}

describe('사이드바 폴더 저장소 판정 순서', () => {
  const w = (admitted: boolean) => ({ userId: 'u', at: new Date(0), admit: () => admitted, seq: () => 7 });
  const changed = (folderId: string | undefined) => ({ kind: 'ok', changed: true, folderId, folders: [], seq: 7 });

  it('FR-CONV-07 404(폴더·대화) → 400(DM) → 429 → 409(상한·중복·배치 총수), 성공은 changed와 잠금 안 목록·순서 번호', async () => {
    const seen: string[] = [];
    const missing = createPgSidebarFolderStore(fakePool({ owned: false, ids: [] }, seen));
    expect(await missing.update(w(true), ID, { collapsed: true })).toEqual({ kind: 'not_found' });
    expect(await missing.remove(w(true), ID)).toEqual({ kind: 'not_found' });
    expect(await missing.place(w(true), ID, CONV)).toEqual({ kind: 'not_found' });
    const owned = createPgSidebarFolderStore(fakePool({ owned: true, ids: [ID] }, seen));
    expect(await owned.place(w(true), ID, CONV)).toEqual({ kind: 'not_found' });
    expect(await owned.update(w(false), ID, { collapsed: true })).toEqual({ kind: 'rate_limited' });
    const dm = createPgSidebarFolderStore(fakePool({ owned: true, ids: [ID], kind: 'dm' }, seen));
    expect(await dm.place(w(false), ID, CONV)).toEqual({ kind: 'target_invalid' });
    const channel = createPgSidebarFolderStore(fakePool({ owned: true, ids: [ID], kind: 'channel' }, seen));
    expect(await channel.place(w(false), ID, CONV)).toEqual({ kind: 'rate_limited' });
    expect(await channel.place(w(true), ID, CONV)).toEqual(changed(ID));
    expect(await channel.unplace(w(true), CONV)).toEqual(changed(undefined));
    expect(await channel.unplace(w(false), CONV)).toEqual({ kind: 'rate_limited' });
    const crowded = createPgSidebarFolderStore(fakePool({ owned: true, ids: [ID], kind: 'channel', items: SIDEBAR_FOLDER_ITEMS_LIMIT, placed: false }, seen));
    expect(await crowded.place(w(false), ID, CONV)).toEqual({ kind: 'rate_limited' });
    expect(await crowded.place(w(true), ID, CONV)).toEqual({ kind: 'items_limit' });
    const moving = createPgSidebarFolderStore(fakePool({ owned: true, ids: [ID], kind: 'channel', items: SIDEBAR_FOLDER_ITEMS_LIMIT, placed: true }, seen));
    expect(await moving.place(w(true), ID, CONV)).toEqual(changed(ID));
    const full = createPgSidebarFolderStore(fakePool({ owned: true, ids: Array.from({ length: 30 }, (_, i) => String(i)) }, seen));
    expect(await full.create(w(true), { id: ID, name: 'x' })).toEqual({ kind: 'limit' });
    expect(await full.create(w(false), { id: ID, name: 'x' })).toEqual({ kind: 'rate_limited' });
    const taken = createPgSidebarFolderStore(fakePool({ owned: true, ids: [ID], taken: true }, seen));
    expect(await taken.create(w(true), { id: ID, name: 'x' })).toEqual({ kind: 'name_taken' });
    expect(await taken.update(w(true), ID, { name: 'x' })).toEqual({ kind: 'name_taken' });
    const ok = createPgSidebarFolderStore(fakePool({ owned: true, ids: [ID, CONV] }, seen));
    expect(await ok.create(w(true), { id: ID, name: 'x' })).toEqual(changed(ID));
    expect(await ok.update(w(true), ID, { position: 5 })).toEqual(changed(ID));
    expect(await ok.remove(w(true), ID)).toEqual(changed(ID));
    expect(await ok.list('u')).toEqual([]);
    expect(seen.some((s) => s.includes('pg_advisory_xact_lock'))).toBe(true);
  });
});
