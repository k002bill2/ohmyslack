import type pg from 'pg';
import { withTransaction as inTransaction, type TxOutcome } from '../../db/pool.js';
import { SIDEBAR_FOLDER_ITEMS_LIMIT, SIDEBAR_FOLDER_LIMIT } from '../../shared.js';
import type { SidebarFolderPatch, SidebarFolderResult, SidebarFolderRow, SidebarFolderStore, SidebarFolderWrite } from './sidebar-folders-store.js';

/**
 * 사이드바 폴더 저장소(FR-CONV-07, TRD §2). 잠금 순서: 사용자 advisory 잠금 → 폴더·대화 판정 → 쓰기.
 * 같은 사용자의 동시 쓰기가 직렬화되어 상한 검사·이름 중복·position 재번호 사이 경쟁이 없다.
 */
const lockUser = (client: pg.PoolClient, userId: string): Promise<unknown> =>
  client.query("SELECT pg_advisory_xact_lock(hashtextextended('sidebar_folders:' || $1::text, 0))", [userId]);

const LIST_SQL = `SELECT f.id, f.name, f.position, f.collapsed,
    COALESCE(array_agg(i.conversation_id::text ORDER BY i.position, i.conversation_id) FILTER (WHERE i.conversation_id IS NOT NULL), '{}')::text[] AS conversation_ids
  FROM sidebar_folders f
  LEFT JOIN (sidebar_folder_items i
    JOIN conversations c ON c.id = i.conversation_id AND c.deleted_at IS NULL AND c.kind = 'channel'
    JOIN conversation_members cm ON cm.conversation_id = i.conversation_id AND cm.user_id = i.user_id AND cm.left_at IS NULL)
    ON i.folder_id = f.id AND i.user_id = f.user_id
  WHERE f.user_id = $1
  GROUP BY f.id
  ORDER BY f.position, f.id`;

const OWNED_SQL = 'SELECT 1 FROM sidebar_folders WHERE id = $1 AND user_id = $2';
const NAME_TAKEN_SQL = 'SELECT 1 FROM sidebar_folders WHERE user_id = $1 AND lower(btrim(name)) = lower(btrim($2)) AND ($3::uuid IS NULL OR id <> $3::uuid)';
/** 대상 대화: 살아 있고 요청자가 현재 멤버인 대화의 종류(없으면 존재 은폐 404). */
const TARGET_SQL = `SELECT c.kind FROM conversations c
  JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = $2 AND m.left_at IS NULL
  WHERE c.id = $1 AND c.deleted_at IS NULL`;
const CURRENT_FOLDER_SQL = 'SELECT folder_id FROM sidebar_folder_items WHERE user_id = $1 AND conversation_id = $2';
/** 폴더 안 전체 배치 행(나간·삭제된 채널 행 포함 — 자리를 차지한다) 순서와 「보이는 채널」 여부(LIST_SQL과 같은 조건). 동률 position은 대화 id 순(구 코드 DEFAULT 0 행). */
const FOLDER_ORDER_SQL = `SELECT i.conversation_id::text AS id, (c.id IS NOT NULL AND cm.user_id IS NOT NULL) AS visible
  FROM sidebar_folder_items i
  LEFT JOIN conversations c ON c.id = i.conversation_id AND c.deleted_at IS NULL AND c.kind = 'channel'
  LEFT JOIN conversation_members cm ON cm.conversation_id = i.conversation_id AND cm.user_id = i.user_id AND cm.left_at IS NULL
  WHERE i.user_id = $1 AND i.folder_id = $2
  ORDER BY i.position, i.conversation_id`;
const RENUMBER_ITEMS_SQL = `UPDATE sidebar_folder_items i SET position = t.ord - 1
  FROM unnest($3::uuid[]) WITH ORDINALITY AS t(id, ord)
  WHERE i.user_id = $1 AND i.folder_id = $2 AND i.conversation_id = t.id AND i.position <> t.ord - 1`;
const ITEM_COUNT_SQL = 'SELECT count(*)::int AS n FROM sidebar_folder_items WHERE user_id = $1';
const ORDER_SQL = 'SELECT id FROM sidebar_folders WHERE user_id = $1 ORDER BY position, id';
const RENUMBER_SQL = `UPDATE sidebar_folders f SET position = t.ord - 1, updated_at = CASE WHEN f.position <> t.ord - 1 THEN $3 ELSE f.updated_at END
  FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ord)
  WHERE f.id = t.id AND f.user_id = $1 AND f.position <> t.ord - 1`;

interface ListRow {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly collapsed: boolean;
  readonly conversation_ids: string[];
}

async function readList(db: pg.Pool | pg.PoolClient, userId: string): Promise<SidebarFolderRow[]> {
  const res = await db.query<ListRow>(LIST_SQL, [userId]);
  return res.rows.map((r) => ({ id: r.id, name: r.name, position: r.position, collapsed: r.collapsed, conversationIds: r.conversation_ids }));
}

type Tx = TxOutcome<SidebarFolderResult>;
const stop = (value: SidebarFolderResult): Tx => ({ commit: false, value });
const unchanged = (folderId: string | undefined): Tx => ({ commit: false, value: { kind: 'ok', changed: false, folderId } });

/** 변경 커밋: 프레임에 실을 목록을 같은 트랜잭션·사용자 잠금 안에서 커밋 직전에 읽고, 그 순서 번호를 함께 돌려준다. */
async function done(client: pg.PoolClient, w: SidebarFolderWrite, folderId: string | undefined): Promise<Tx> {
  const folders = await readList(client, w.userId);
  return { commit: true, value: { kind: 'ok', changed: true, folderId, folders, seq: w.seq() } };
}

async function owned(client: pg.PoolClient, folderId: string, userId: string): Promise<boolean> {
  return ((await client.query(OWNED_SQL, [folderId, userId])).rowCount ?? 0) > 0;
}

async function nameTaken(client: pg.PoolClient, userId: string, name: string, except: string | null): Promise<boolean> {
  return ((await client.query(NAME_TAKEN_SQL, [userId, name, except])).rowCount ?? 0) > 0;
}

async function orderedIds(client: pg.PoolClient, userId: string): Promise<string[]> {
  return (await client.query<{ id: string }>(ORDER_SQL, [userId])).rows.map((r) => r.id);
}

/** 주어진 순서로 0..n-1 재번호(바뀐 행만 갱신). */
async function renumber(client: pg.PoolClient, userId: string, ids: readonly string[], at: Date): Promise<void> {
  await client.query(RENUMBER_SQL, [userId, ids, at]);
}

async function createIn(client: pg.PoolClient, w: SidebarFolderWrite, folder: { readonly id: string; readonly name: string }): Promise<Tx> {
  await lockUser(client, w.userId);
  if (!w.admit()) return stop({ kind: 'rate_limited' });
  const ids = await orderedIds(client, w.userId);
  if (ids.length >= SIDEBAR_FOLDER_LIMIT) return stop({ kind: 'limit' });
  if (await nameTaken(client, w.userId, folder.name, null)) return stop({ kind: 'name_taken' });
  await renumber(client, w.userId, ids, w.at);
  await client.query(
    'INSERT INTO sidebar_folders (id, user_id, name, position, collapsed, created_at, updated_at) VALUES ($1, $2, $3, $4, false, $5, $5)',
    [folder.id, w.userId, folder.name, ids.length, w.at],
  );
  return done(client, w, folder.id);
}

/** position 이동: 대상을 빼고 목표 인덱스(범위 밖은 끝)에 넣은 순서. */
const moved = (ids: readonly string[], folderId: string, target: number): string[] => {
  const rest = ids.filter((id) => id !== folderId);
  const at = Math.min(target, rest.length);
  return [...rest.slice(0, at), folderId, ...rest.slice(at)];
};

async function updateIn(client: pg.PoolClient, w: SidebarFolderWrite, folderId: string, patch: SidebarFolderPatch): Promise<Tx> {
  await lockUser(client, w.userId);
  if (!(await owned(client, folderId, w.userId))) return stop({ kind: 'not_found' });
  if (!w.admit()) return stop({ kind: 'rate_limited' });
  if (patch.name !== undefined && (await nameTaken(client, w.userId, patch.name, folderId))) return stop({ kind: 'name_taken' });
  await client.query(
    'UPDATE sidebar_folders SET name = COALESCE($3, name), collapsed = COALESCE($4, collapsed), updated_at = $5 WHERE id = $1 AND user_id = $2',
    [folderId, w.userId, patch.name ?? null, patch.collapsed ?? null, w.at],
  );
  const ids = await orderedIds(client, w.userId);
  await renumber(client, w.userId, patch.position === undefined ? ids : moved(ids, folderId, patch.position), w.at);
  return done(client, w, folderId);
}

async function removeIn(client: pg.PoolClient, w: SidebarFolderWrite, folderId: string): Promise<Tx> {
  await lockUser(client, w.userId);
  if (!(await owned(client, folderId, w.userId))) return stop({ kind: 'not_found' });
  if (!w.admit()) return stop({ kind: 'rate_limited' });
  // 배치 행은 복합 FK ON DELETE CASCADE로 함께 지워진다. 채널 자체는 그대로(「채널」 섹션으로 복귀).
  await client.query('DELETE FROM sidebar_folders WHERE id = $1 AND user_id = $2', [folderId, w.userId]);
  await renumber(client, w.userId, await orderedIds(client, w.userId), w.at);
  return done(client, w, folderId);
}

interface OrderRow {
  readonly id: string;
  readonly visible: boolean;
}

async function folderOrder(client: pg.PoolClient, userId: string, folderId: string): Promise<readonly OrderRow[]> {
  return (await client.query<OrderRow>(FOLDER_ORDER_SQL, [userId, folderId])).rows;
}

/** 폴더 안 배치를 주어진 순서로 0..n-1 재번호(바뀐 행만 갱신). */
async function renumberItems(client: pg.PoolClient, userId: string, folderId: string, ids: readonly string[]): Promise<void> {
  await client.query(RENUMBER_ITEMS_SQL, [userId, folderId, ids]);
}

/** 앵커 배치: 대상을 빼고 앵커(그 폴더의 보이는 채널) 바로 앞에, 앵커가 없거나 안 보이면 끝에 넣은 순서. */
const anchored = (rows: readonly OrderRow[], conversationId: string, before: string | null | undefined): string[] => {
  const rest = rows.filter((r) => r.id !== conversationId);
  const at = before == null ? -1 : rest.findIndex((r) => r.visible && r.id === before);
  const ids = rest.map((r) => r.id);
  return at < 0 ? [...ids, conversationId] : [...ids.slice(0, at), conversationId, ...ids.slice(at)];
};

const sameOrder = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i]);

async function placeIn(client: pg.PoolClient, w: SidebarFolderWrite, folderId: string, conversationId: string, before: string | null | undefined): Promise<Tx> {
  await lockUser(client, w.userId);
  if (!(await owned(client, folderId, w.userId))) return stop({ kind: 'not_found' });
  const target = await client.query<{ kind: string }>(TARGET_SQL, [conversationId, w.userId]);
  const kind = target.rows[0]?.kind;
  if (kind === undefined) return stop({ kind: 'not_found' });
  if (kind !== 'channel') return stop({ kind: 'target_invalid' });
  if (!w.admit()) return stop({ kind: 'rate_limited' });
  // 배치 총수 상한(프레임 크기 상한 근거, TRD §5): 새 배치만 센다 — 기존 배치 교체(이동)·같은 폴더 재배치는 개수 불변.
  const current = (await client.query<{ folder_id: string }>(CURRENT_FOLDER_SQL, [w.userId, conversationId])).rows[0]?.folder_id;
  if (current === undefined && ((await client.query<{ n: number }>(ITEM_COUNT_SQL, [w.userId])).rows[0]?.n ?? 0) >= SIDEBAR_FOLDER_ITEMS_LIMIT) {
    return stop({ kind: 'items_limit' });
  }
  // 같은 폴더에서 자기 자신 앞 = 제자리(변화 0).
  if (current === folderId && before === conversationId) return unchanged(folderId);
  const rows = await folderOrder(client, w.userId, folderId);
  const next = anchored(rows, conversationId, before);
  if (current === folderId && sameOrder(rows.map((r) => r.id), next)) return unchanged(folderId);
  if (current !== folderId) {
    await client.query(
      `INSERT INTO sidebar_folder_items (user_id, conversation_id, folder_id, created_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, conversation_id) DO UPDATE SET folder_id = EXCLUDED.folder_id, created_at = EXCLUDED.created_at`,
      [w.userId, conversationId, folderId, w.at],
    );
  }
  await renumberItems(client, w.userId, folderId, next);
  if (current !== undefined && current !== folderId) await renumberItems(client, w.userId, current, (await folderOrder(client, w.userId, current)).map((r) => r.id));
  return done(client, w, folderId);
}

async function unplaceIn(client: pg.PoolClient, w: SidebarFolderWrite, conversationId: string): Promise<Tx> {
  await lockUser(client, w.userId);
  if (!w.admit()) return stop({ kind: 'rate_limited' });
  const res = await client.query<{ folder_id: string }>('DELETE FROM sidebar_folder_items WHERE user_id = $1 AND conversation_id = $2 RETURNING folder_id', [w.userId, conversationId]);
  const from = res.rows[0]?.folder_id;
  if (from !== undefined) await renumberItems(client, w.userId, from, (await folderOrder(client, w.userId, from)).map((r) => r.id));
  return (res.rowCount ?? 0) > 0 ? done(client, w, undefined) : unchanged(undefined);
}

export function createPgSidebarFolderStore(pool: pg.Pool): SidebarFolderStore {
  return {
    list: (userId) => readList(pool, userId),
    create: (w, folder) => inTransaction(pool, (client) => createIn(client, w, folder)),
    update: (w, folderId, patch) => inTransaction(pool, (client) => updateIn(client, w, folderId, patch)),
    remove: (w, folderId) => inTransaction(pool, (client) => removeIn(client, w, folderId)),
    place: (w, folderId, conversationId, before) => inTransaction(pool, (client) => placeIn(client, w, folderId, conversationId, before)),
    unplace: (w, conversationId) => inTransaction(pool, (client) => unplaceIn(client, w, conversationId)),
  };
}
