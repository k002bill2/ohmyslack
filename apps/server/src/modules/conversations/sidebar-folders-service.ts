import { randomUUID } from 'node:crypto';
import { HttpError } from '../../http/errors.js';
import {
  normalizeSidebarFolderName,
  SIDEBAR_FOLDER_ERROR_CODES,
  SIDEBAR_FOLDER_WRITES_PER_MINUTE,
  type SidebarFolder,
  type SidebarFolderPatchRequest,
} from '../../shared.js';
import type { SidebarFolderResult, SidebarFolderRow, SidebarFolderStore } from './sidebar-folders-store.js';

/** 사이드바 폴더(FR-CONV-07). 쓰기 성공(변경 있음) 후 커밋 직전 스냅샷 전체 목록을 커밋 순서대로 onChanged로 넘긴다(허브가 본인 사람 연결에만 보냄). */
export interface SidebarFolderService {
  list(userId: string): Promise<readonly SidebarFolder[]>;
  create(userId: string, rawName: string): Promise<SidebarFolder>;
  update(userId: string, folderId: string, patch: SidebarFolderPatchRequest): Promise<SidebarFolder>;
  remove(userId: string, folderId: string): Promise<void>;
  /** before = 그 폴더 안 이 채널 바로 앞(TRD R3.38 앵커). 없음·null = 끝. */
  place(userId: string, folderId: string, conversationId: string, before?: string | null): Promise<void>;
  unplace(userId: string, conversationId: string): Promise<void>;
}

export interface SidebarFolderServiceDeps {
  readonly store: SidebarFolderStore;
  readonly clock: () => number;
  /** 대화 접근 판정(B2 단일 진입점 conversations.service.assertAccess). 실패는 404를 던진다. */
  readonly assertConversation: (userId: string, conversationId: string) => Promise<unknown>;
  readonly onChanged: (userId: string, folders: readonly SidebarFolder[]) => void;
}

export const toSidebarFolder = (r: SidebarFolderRow): SidebarFolder => ({
  id: r.id,
  name: r.name,
  position: r.position,
  collapsed: r.collapsed,
  conversation_ids: [...r.conversationIds],
});

function normalizedName(raw: string): string {
  const name = normalizeSidebarFolderName(raw);
  if (name === undefined) throw new HttpError(400, 'invalid_request');
  return name;
}

export function createSidebarFolderService(deps: SidebarFolderServiceDeps): SidebarFolderService {
  const { store, clock } = deps;
  const windows = new Map<string, number[]>();
  /** 사람 계정별 폴더 쓰기 상한(TRD §5, 메모리 60초 창, 버킷 sidebar_folder). 검사·기록은 같은 동기 구간. */
  const take = (userId: string): boolean => {
    const at = clock();
    const recent = (windows.get(userId) ?? []).filter((t) => at - t < 60_000);
    const admitted = recent.length < SIDEBAR_FOLDER_WRITES_PER_MINUTE;
    windows.set(userId, admitted ? [...recent, at] : recent);
    return admitted;
  };
  /** 프레임 순서(TRD §4): seq는 저장소가 사용자 잠금 안에서 커밋 직전에 받는 단조 번호라 커밋 순서와 같다. 사용자별 마지막 발행 번호보다 낮은 프레임은 버린다. */
  let nextSeq = 0;
  const published = new Map<string, number>();
  const writeOf = (userId: string) => ({ userId, at: new Date(clock()), admit: () => take(userId), seq: () => (nextSeq += 1) });
  const list = async (userId: string): Promise<readonly SidebarFolder[]> => (await store.list(userId)).map(toSidebarFolder);
  const publish = (userId: string, seq: number, folders: readonly SidebarFolder[]): void => {
    if (seq <= (published.get(userId) ?? 0)) return;
    published.set(userId, seq);
    deps.onChanged(userId, folders);
  };

  /** 오류 매핑 + 변경 시 프레임(커밋 후 발행, 목록은 커밋 직전 스냅샷). 존재 은폐: 404는 버킷을 소비하지 않는다(저장소가 admit 전에 판정). */
  const settle = (userId: string, result: SidebarFolderResult): readonly SidebarFolder[] | undefined => {
    if (result.kind === 'not_found') throw new HttpError(404, 'not_found');
    if (result.kind === 'target_invalid') throw new HttpError(400, SIDEBAR_FOLDER_ERROR_CODES.targetInvalid);
    if (result.kind === 'rate_limited') throw new HttpError(429, 'rate_limited');
    if (result.kind === 'limit') throw new HttpError(409, SIDEBAR_FOLDER_ERROR_CODES.limit);
    if (result.kind === 'name_taken') throw new HttpError(409, SIDEBAR_FOLDER_ERROR_CODES.nameTaken);
    if (result.kind === 'items_limit') throw new HttpError(409, SIDEBAR_FOLDER_ERROR_CODES.itemsLimit);
    if (!result.changed) return undefined;
    const folders = result.folders.map(toSidebarFolder);
    publish(userId, result.seq, folders);
    return folders;
  };
  const pick = (folders: readonly SidebarFolder[] | undefined, folderId: string): SidebarFolder => {
    const found = folders?.find((f) => f.id === folderId);
    // 만들기·바꾸기는 항상 변경을 커밋하고 같은 트랜잭션 목록에 대상이 있다 — 없으면 존재 은폐 규칙과 같은 404.
    if (found === undefined) throw new HttpError(404, 'not_found');
    return found;
  };

  return {
    list,
    async create(userId, rawName) {
      const id = randomUUID();
      return pick(await settle(userId, await store.create(writeOf(userId), { id, name: normalizedName(rawName) })), id);
    },
    async update(userId, folderId, patch) {
      const name = patch.name === undefined ? undefined : normalizedName(patch.name);
      return pick(await settle(userId, await store.update(writeOf(userId), folderId, { name, collapsed: patch.collapsed, position: patch.position })), folderId);
    },
    async remove(userId, folderId) {
      await settle(userId, await store.remove(writeOf(userId), folderId));
    },
    async place(userId, folderId, conversationId, before) {
      await deps.assertConversation(userId, conversationId);
      await settle(userId, await store.place(writeOf(userId), folderId, conversationId, before));
    },
    async unplace(userId, conversationId) {
      await settle(userId, await store.unplace(writeOf(userId), conversationId));
    },
  };
}
