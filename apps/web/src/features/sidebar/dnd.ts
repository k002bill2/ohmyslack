/**
 * 사이드바 끌어서 순서 바꾸기(UI_STATES §2-22-16) 순수 함수·상수. 참고 출처: 일반 관념(사이드바 사용자 정의 섹션).
 * 대상 판정은 끌기 시작(·스크롤) 때 잰 상자(`DropLayout`)만 본다 — DOM을 읽지 않는다.
 */
import { insertBefore, type SidebarDrop, type SidebarFolderView } from '../../data';

/** 마우스·펜: 이 거리(px)를 넘게 움직여야 끌기 시작(§2-22-16-2 P1). */
export const DND_START_PX = 4;
/** 스크롤 상자 위·아래 끝 이 거리(px) 안이면 자동 스크롤(§2-22-16-3). */
export const DND_AUTOSCROLL_EDGE_PX = 32;
/** 자동 스크롤 프레임당 최대(px). */
export const DND_AUTOSCROLL_MAX_PX = 12;
/** 대상 낭독: 마지막 바뀜 뒤 이 시간(ms) 동안 그대로일 때 1회(§2-22-16-7). */
export const DND_ANNOUNCE_DEBOUNCE_MS = 300;

/** 끄는 것. 채널은 지금 든 폴더(없으면 null — 「채널」 섹션). */
export type DragItem = { readonly kind: 'folder'; readonly id: string } | { readonly kind: 'channel'; readonly id: string; readonly folderId: string | null };

export interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}
export interface FolderBox extends Box {
  readonly id: string;
  readonly head: Box;
  readonly expanded: boolean;
  /** 보이는 채널 행(표시 순서). */
  readonly rows: readonly (Box & { readonly id: string })[];
}
export interface DropLayout {
  /** 스크롤 상자(`.space-sections`) — 밖에서 놓으면 취소. */
  readonly bounds: Box;
  /** 폴더 섹션(머리 + 목록), 표시 순서. */
  readonly folders: readonly FolderBox[];
  /** 「채널」 섹션 상자(없으면 null). */
  readonly channels: Box | null;
}

export type DropTarget =
  /** 폴더 끌기: 폴더 섹션 사이 삽입 위치(0 = 맨 위, n = 마지막 폴더 아래). 끄는 폴더 자신도 센 인덱스. */
  | { readonly kind: 'folderSlot'; readonly index: number }
  /** 채널 끌기: 펼친 폴더 안 행 사이 — `before` 행 앞(null = 끝), `index` = 보이는 행 기준 삽입 위치. */
  | { readonly kind: 'row'; readonly folderId: string; readonly index: number; readonly before: string | null }
  /** 채널 끌기: 폴더 머리·「비어 있음」 = 그 폴더 끝. */
  | { readonly kind: 'head'; readonly folderId: string }
  /** 채널 끌기: 「채널」 섹션 = 폴더에서 빼기. */
  | { readonly kind: 'unfile' }
  | { readonly kind: 'none' };

const NONE: DropTarget = Object.freeze({ kind: 'none' });
const within = (b: Box, y: number) => y >= b.top && y < b.bottom;
/** 세로 중앙보다 위면 그 상자 앞(§2-22-16-3 삽입 위치 판정). */
const slotOf = (boxes: readonly Box[], y: number) => {
  const i = boxes.findIndex((b) => y < (b.top + b.bottom) / 2);
  return i === -1 ? boxes.length : i;
};

/** 포인터 아래 놓을 곳(§2-22-16-1). 접힌 폴더는 머리만 대상(펼치지 않음), 「채널」 섹션 안 순서는 대상 아님. */
export function dropTarget(layout: DropLayout, p: { readonly x: number; readonly y: number }, item: DragItem): DropTarget {
  const b = layout.bounds;
  if (p.x < b.left || p.x > b.right || p.y < b.top || p.y > b.bottom) return NONE;
  const last = layout.folders.at(-1);
  if (item.kind === 'folder') {
    if (last === undefined || p.y >= last.bottom) return NONE;
    return { kind: 'folderSlot', index: slotOf(layout.folders, p.y) };
  }
  const folder = layout.folders.find((f) => within(f, p.y));
  if (folder !== undefined) {
    if (within(folder.head, p.y)) return { kind: 'head', folderId: folder.id };
    if (!folder.expanded) return NONE;
    if (folder.rows.length === 0) return { kind: 'head', folderId: folder.id };
    const index = slotOf(folder.rows, p.y);
    return { kind: 'row', folderId: folder.id, index, before: folder.rows[index]?.id ?? null };
  }
  if (layout.channels !== null && within(layout.channels, p.y) && item.folderId !== null) return { kind: 'unfile' };
  return NONE;
}

/** 대상 비교 키(같은 대상 재진입 낭독 0). */
export function targetKey(t: DropTarget): string {
  if (t.kind === 'folderSlot') return `slot:${t.index}`;
  if (t.kind === 'row') return `row:${t.folderId}:${t.before ?? ''}`;
  if (t.kind === 'head') return `head:${t.folderId}`;
  return t.kind;
}

/**
 * 놓기 → 요청(§2-22-16-4). 같은 자리(삽입 위치 = 원래 자리, 이미 끝인 폴더 머리)·놓을 수 없는 곳이면 null(요청 0).
 * `folders`는 놓는 순간의 전체 목록(보류한 프레임 적용 후).
 */
export function dropRequest(item: DragItem, target: DropTarget, folders: readonly SidebarFolderView[]): SidebarDrop | null {
  if (target.kind === 'none') return null;
  if (item.kind === 'folder') {
    if (target.kind !== 'folderSlot') return null;
    const from = folders.findIndex((f) => f.id === item.id);
    if (from === -1) return null;
    const to = Math.min(folders.length - 1, Math.max(0, target.index > from ? target.index - 1 : target.index));
    return to === from ? null : { kind: 'move', folderId: item.id, position: to };
  }
  if (target.kind === 'folderSlot') return null;
  if (target.kind === 'unfile') return item.folderId === null ? null : { kind: 'unplace', conversationId: item.id };
  const folder = folders.find((f) => f.id === target.folderId);
  if (folder === undefined) return null;
  const before = target.kind === 'row' ? target.before : null;
  if (before === item.id) return null;
  const ids = folder.conversationIds;
  if (ids.includes(item.id)) {
    const next = insertBefore(ids, item.id, before);
    if (next.every((id, i) => id === ids[i])) return null;
  }
  return { kind: 'place', folderId: folder.id, conversationId: item.id, before };
}

/** 자동 스크롤 한 프레임 이동량(px, 위 = 음수). 끝에 가까울수록 빠르고 최대 `DND_AUTOSCROLL_MAX_PX`. */
export function autoScrollDelta(box: { readonly top: number; readonly bottom: number }, y: number): number {
  const speed = (depth: number) => Math.ceil(DND_AUTOSCROLL_MAX_PX * Math.min(1, depth / DND_AUTOSCROLL_EDGE_PX));
  if (y > box.bottom - DND_AUTOSCROLL_EDGE_PX) return speed(y - (box.bottom - DND_AUTOSCROLL_EDGE_PX));
  if (y < box.top + DND_AUTOSCROLL_EDGE_PX) return -speed(box.top + DND_AUTOSCROLL_EDGE_PX - y);
  return 0;
}

/** 삽입선 자리(목록 안쪽 폭, 화면 좌표). 삽입선이 없는 대상이면 null. */
export function dropLine(layout: DropLayout, target: DropTarget): { readonly x: number; readonly y: number; readonly width: number } | null {
  if (target.kind === 'folderSlot') {
    const f = layout.folders[target.index] ?? layout.folders.at(-1);
    if (f === undefined) return null;
    return { x: f.left, y: target.index < layout.folders.length ? f.top : f.bottom, width: f.right - f.left };
  }
  if (target.kind === 'row') {
    const folder = layout.folders.find((f) => f.id === target.folderId);
    const r = folder?.rows[target.index] ?? folder?.rows.at(-1);
    if (folder === undefined || r === undefined) return null;
    return { x: r.left, y: target.index < folder.rows.length ? r.top : r.bottom, width: r.right - r.left };
  }
  return null;
}
