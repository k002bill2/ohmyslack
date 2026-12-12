/**
 * 사이드바 폴더 순수 함수(CMP-43, UI_STATES §2-22). 표시 순서 = 폴더(position 순) → 「채널」(폴더 없는 채널) → 「대화」.
 * 폴더 안 채널 순서는 `conversationIds` 순서(서버 position 순 — §2-22-16-0 ★1안, FOLDER-AC-02 「대화 목록 순서」를 대체).
 * `conversationIds`에 목록에 없는 id는 무시한다(TRD §4).
 */
import { normalizeSidebarFolderName, SIDEBAR_FOLDER_NAME_MAX } from '../../../../../packages/shared/src/sidebar-folders.js';
import type { SidebarFolderView, Space } from '../../data';

export interface FolderGroup {
  readonly folder: SidebarFolderView;
  /** 폴더에 든 채널 전부(`conversationIds` 순서). */
  readonly all: readonly Space[];
  /** 보이는 행: 펼침 = 전부, 접힘 = 현재 대화 1행만(§2-22-3 예외). */
  readonly visible: readonly Space[];
  /** 접힘으로 숨은 행(합계 대상). 펼침이면 빈 배열. */
  readonly hidden: readonly Space[];
}

export interface GroupedSpaces {
  readonly folders: readonly FolderGroup[];
  /** 폴더 밖 채널(나간 채널 포함 — 나간 채널은 폴더에 넣지 않는다). */
  readonly channels: readonly Space[];
  readonly dms: readonly Space[];
  /** 채널 id → 든 폴더 id. */
  readonly folderOf: ReadonlyMap<string, string>;
}

/** 공간 목록 + 폴더 → 표시 섹션. 나간 채널(`left`)은 서버 응답에서 빠지지만 늦은 목록에 남아도 폴더에 넣지 않는다. */
export function groupSpaces(spaces: readonly Space[], folders: readonly SidebarFolderView[], selectedId: string | null): GroupedSpaces {
  const channels = spaces.filter((s) => s.kind === 'channel');
  const placeable = new Set(channels.filter((s) => s.left !== true).map((s) => s.id));
  const folderOf = new Map<string, string>();
  for (const f of folders) for (const id of f.conversationIds) if (placeable.has(id) && !folderOf.has(id)) folderOf.set(id, f.id);
  const byId = new Map(channels.map((s) => [s.id, s]));
  const groups = folders.map((folder): FolderGroup => {
    const all = [...new Set(folder.conversationIds)].flatMap((id) => {
      const s = byId.get(id);
      return s !== undefined && folderOf.get(id) === folder.id ? [s] : [];
    });
    if (!folder.collapsed) return { folder, all, visible: all, hidden: [] };
    return { folder, all, visible: all.filter((s) => s.id === selectedId), hidden: all.filter((s) => s.id !== selectedId) };
  });
  return { folders: groups, channels: channels.filter((s) => !folderOf.has(s.id)), dms: spaces.filter((s) => s.kind !== 'channel'), folderOf };
}

export interface CollapsedSummary {
  /** 숨은 채널(나간 채널 제외) mention_count 합. */
  readonly mentions: number;
  /** 숨은 채널 중 안 읽음이 하나라도 있음(이름 굵게). */
  readonly unread: boolean;
  /** 숨은 채널 중 새 답글이 하나라도 있음(↳ 1개). */
  readonly thread: boolean;
}

/** 접힌 폴더 합계(D1, §2-22-3) — 세 표시는 독립, 합산은 멘션만. */
export function collapsedSummary(hidden: readonly Space[]): CollapsedSummary {
  const live = hidden.filter((s) => s.left !== true);
  return {
    mentions: live.reduce((sum, s) => sum + Math.max(0, s.mentionCount), 0),
    unread: live.some((s) => s.unreadCount > 0),
    thread: live.some((s) => s.unreadThreadCount > 0),
  };
}

export type FolderNameCheck =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly reason: 'empty' | 'tooLong' | 'invalidChars' };

/** 이름 검사(§2-22-5): 서버와 같은 정규화(shared `normalizeSidebarFolderName`)를 쓰고, 거부 사유만 나눈다. */
export function validateFolderName(raw: string): FolderNameCheck {
  const name = normalizeSidebarFolderName(raw);
  if (name !== undefined) return { ok: true, name };
  const length = Array.from(raw.trim()).length;
  if (length === 0) return { ok: false, reason: 'empty' };
  if (length > SIDEBAR_FOLDER_NAME_MAX) return { ok: false, reason: 'tooLong' };
  return { ok: false, reason: 'invalidChars' };
}

/** 봇 DM 최상단 고정(UI_STATES §2-3, W-19b). 봇 DM끼리·나머지끼리는 목록 순서 그대로(안정 분할). */
export function pinBotDms(dms: readonly Space[]): readonly Space[] {
  return [...dms.filter((s) => s.bot === true), ...dms.filter((s) => s.bot !== true)];
}

/**
 * 공간 순환(Ctrl+Alt+↑/↓, §2-22-9) 순서. `visible` = 표시 순서에서 접힌 폴더 안(현재 대화 예외 제외)을 건너뛴 것,
 * `all` = 접힌 폴더 안까지 포함(「읽지 않은 공간만」 — 안 읽음에 키로 닿는 길 유지). 폴더가 없으면 둘 다 기존 섹션 순서.
 */
export function cycleOrder(spaces: readonly Space[], folders: readonly SidebarFolderView[], selectedId: string | null): { readonly visible: readonly string[]; readonly all: readonly string[] } {
  const g = groupSpaces(spaces, folders, selectedId);
  const tail = [...g.channels, ...pinBotDms(g.dms)].map((s) => s.id);
  return {
    visible: [...g.folders.flatMap((f) => f.visible.map((s) => s.id)), ...tail],
    all: [...g.folders.flatMap((f) => f.all.map((s) => s.id)), ...tail],
  };
}
