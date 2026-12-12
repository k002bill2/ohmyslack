import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { applyDropOverlays, insertBefore, type ActionFailure, type SidebarDrop, type Space, type SidebarFoldersApi, type SidebarFoldersSnapshot, type SidebarFolderView } from '../../data';
import { SIDEBAR_FOLDER_ERROR_CODES, SIDEBAR_FOLDER_LIMIT } from '../../../../../packages/shared/src/sidebar-folders.js';
import { COLLAPSED_LABEL_SEPARATOR, ERROR_COPY, RETRY_LABEL } from '../../ui/copy.js';
import { prefixedFailureText } from '../spaces';
import { SIDEBAR_FOLDER_COPY, SIDEBAR_SHELL_COPY } from './copy.js';
import { FolderDeleteDialog, FolderNameDialog } from './FolderDialogs.js';
import { collapsedSummary, groupSpaces, pinBotDms, type FolderGroup } from './folders.js';
import { ChevronRightIcon, EllipsisIcon } from './icons.js';
import type { SidebarProps } from './Sidebar.js';
import { SidebarMenu } from './SidebarMenu.js';
import { SidebarSheet } from './SidebarSheet.js';
import { SpaceListItem, useMenuHandlers, type OpenRowMenu } from './SpaceListItem.js';
import { useTouchActions } from '../../ui/touch-actions.js';
import { BADGE_CAP, mentionLabel } from './UnreadBadge.js';
import { DND_ANNOUNCE_DEBOUNCE_MS, dropLine, dropRequest, targetKey, type Box, type DragItem, type DropLayout, type DropTarget } from './dnd.js';
import { useSidebarDrag, type DragView } from './use-sidebar-drag.js';

type At = { readonly x: number; readonly y: number };
type MenuState = { readonly kind: 'folder' | 'channel'; readonly id: string; readonly opener: HTMLElement; readonly at?: At };
type DialogState = { readonly kind: 'create'; readonly channelId?: string } | { readonly kind: 'rename' | 'delete'; readonly id: string; readonly name: string };
type FocusTarget = { readonly kind: 'folder' | 'channel'; readonly id: string } | { readonly kind: 'entry' };

/** G-215: 「폴더 변경을 저장하지 못했습니다」 + 원인(404 = 「이미 삭제된 폴더입니다」, 409 배치 상한 = G-224, 시간 초과 = 미확인 문장). */
export function folderWriteFailedText(f: ActionFailure): string {
  if (f.status === 404) return SIDEBAR_FOLDER_COPY.gone;
  if (f.status === 409 && f.code === SIDEBAR_FOLDER_ERROR_CODES.itemsLimit) return SIDEBAR_FOLDER_COPY.errors.itemsLimit;
  return prefixedFailureText(`${SIDEBAR_FOLDER_COPY.writeFailed}.`, ERROR_COPY.timeout, f);
}

/** 접힌 머리 접근 이름 꼬리(G-213). */
function summaryTail(s: ReturnType<typeof collapsedSummary>): string {
  const parts = [
    ...(s.mentions > 0 ? [mentionLabel(s.mentions)] : []),
    ...(s.unread ? [SIDEBAR_FOLDER_COPY.summaryUnread] : []),
    ...(s.thread ? [SIDEBAR_FOLDER_COPY.summaryThread] : []),
  ];
  return parts.map((p) => `${COLLAPSED_LABEL_SEPARATOR}${p}`).join('');
}

/** 상단 동작 줄 「새 폴더…」(Sidebar 소유)와의 연결: 켜지면 만들기 Dialog, 닫히면 onClosed, FF4·FF7 폴백 포커스 = button. */
export interface FolderCreateLink {
  readonly open: boolean;
  readonly onClosed: () => void;
  readonly button: RefObject<HTMLButtonElement | null>;
}

type ListProps = SidebarProps & { readonly folders: SidebarFoldersSnapshot; readonly folderApi: SidebarFoldersApi; readonly folderCreate: FolderCreateLink };
const CREATE_DIALOG: DialogState = { kind: 'create' };

/** 끌기 시작·스크롤 때 대상 판정용 상자를 잰다(§2-22-16-8 「행 상자는 끌기 시작 때 한 번 재고, 스크롤 시 다시 잰다」). */
function measureLayout(root: HTMLElement, channelsTitleId: string): DropLayout {
  const box = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
  };
  const folders = [...root.querySelectorAll<HTMLElement>('section.space-folder[data-folder-id]')].map((sec) => {
    const head = sec.querySelector('.space-folder-toggle');
    return {
      ...box(sec),
      id: sec.dataset['folderId'] ?? '',
      head: box(head ?? sec),
      expanded: head?.getAttribute('aria-expanded') === 'true',
      rows: [...sec.querySelectorAll<HTMLElement>('.space-item[data-space-id]')].map((r) => ({ ...box(r), id: r.dataset['spaceId'] ?? '' })),
    };
  });
  const channels = root.querySelector(`section[aria-labelledby="${CSS.escape(channelsTitleId)}"]`);
  return { bounds: box(root), folders, channels: channels === null ? null : box(channels) };
}

/** G-223 대상 낭독 문장. */
function targetText(view: DragView, folders: readonly SidebarFolderView[]): string {
  const t = view.target;
  const copy = SIDEBAR_FOLDER_COPY.dnd.target;
  const nameOf = (id: string) => folders.find((f) => f.id === id)?.name ?? '';
  if (t.kind === 'unfile') return copy.unfile;
  if (t.kind === 'head') return copy.end(nameOf(t.folderId));
  if (t.kind === 'row') {
    const ids = view.layout.folders.find((f) => f.id === t.folderId)?.rows.map((r) => r.id) ?? [];
    return copy.at(nameOf(t.folderId), insertBefore(ids, view.item.id, t.before).indexOf(view.item.id) + 1);
  }
  if (t.kind === 'folderSlot') {
    const from = folders.findIndex((f) => f.id === view.item.id);
    const rest = folders.filter((f) => f.id !== view.item.id);
    const to = from !== -1 && from < t.index ? t.index - 1 : t.index;
    const prev = rest[to - 1];
    return prev === undefined ? copy.top : copy.after(prev.name);
  }
  return copy.none;
}

/** 끄는 표지(고스트)·삽입선: 문서 끝 포털, `aria-hidden`. 위치는 CSSOM 사용자 속성으로(CSP style-src 'self'). */
function DragLayer({ view, fill }: { readonly view: DragView; readonly fill: boolean }) {
  const ghost = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const at = dropLine(view.layout, view.target);
  useLayoutEffect(() => {
    const g = ghost.current;
    if (g !== null) {
      g.style.setProperty('--dnd-x', `${view.x}px`);
      g.style.setProperty('--dnd-y', `${view.y}px`);
      g.style.setProperty('--dnd-w', `${view.width}px`);
      g.style.setProperty('--dnd-h', `${view.height}px`);
    }
    const l = line.current;
    if (l !== null && at !== null) {
      l.style.setProperty('--dnd-line-x', `${at.x}px`);
      l.style.setProperty('--dnd-line-y', `${at.y}px`);
      l.style.setProperty('--dnd-line-w', `${at.width}px`);
    }
  });
  return createPortal(
    <>
      <div ref={ghost} className="sidebar-drag-ghost" aria-hidden="true" {...(fill ? { 'data-fill': 'row' } : {})}>
        {view.item.kind === 'folder' && <ChevronRightIcon />}
        <span className="sidebar-drag-ghost-name">{view.label}</span>
      </div>
      {at !== null && <div ref={line} className="sidebar-drop-line" aria-hidden="true" />}
    </>,
    document.body,
  );
}

/** 폴더 1개 섹션(§2-22-1). 레일(72px)이면 머리는 `h2.visually-hidden` 텍스트, 채널은 접힘과 무관하게 평면. */
function FolderSection({ group, rail, sheet, rows, menuOpen, onToggle, onMenu, dnd }: {
  readonly group: FolderGroup;
  /** 끌기 표시(§2-22-16-3): 머리 = 원래 자리·들림, 대상 = 머리 점선 강조. */
  readonly dnd: { readonly head?: 'source' | 'lifted'; readonly target: boolean };
  readonly rail: boolean;
  /** compact·터치: 머리 길게 누르기 = 폴더 메뉴(시트). */
  readonly sheet: boolean;
  readonly rows: (spaces: readonly Space[]) => React.ReactNode;
  readonly menuOpen: boolean;
  readonly onToggle: (folder: SidebarFolderView, listId: string) => void;
  readonly onMenu: (id: string, opener: HTMLElement, at?: At) => void;
}) {
  const headId = useId();
  const listId = useId();
  const { folder } = group;
  const keys = useMenuHandlers(sheet, !rail, (opener, at) => onMenu(folder.id, opener, at));
  if (rail) {
    return (
      <section className="space-section space-folder" aria-labelledby={headId}>
        <h2 id={headId} className="visually-hidden">
          {folder.name}
        </h2>
        <ul className="space-list">{rows(group.all)}</ul>
      </section>
    );
  }
  const summary = collapsedSummary(group.hidden);
  const shown = folder.collapsed;
  return (
    <section className="space-section space-folder" aria-labelledby={headId} data-folder-id={folder.id}>
      <h2 className="space-section-title space-folder-title">
        <button
          id={headId}
          type="button"
          className={shown && summary.unread ? 'space-item space-folder-toggle space-folder-unread' : 'space-item space-folder-toggle'}
          aria-expanded={!folder.collapsed}
          aria-controls={listId}
          data-folder-id={folder.id}
          {...(dnd.head === undefined ? {} : { 'data-dnd': dnd.head })}
          {...(dnd.target ? { 'data-dnd-target': 'true' } : {})}
          title={folder.name}
          onClick={() => onToggle(folder, listId)}
          {...keys}
        >
          <ChevronRightIcon />
          <span className="space-folder-name">{folder.name}</span>
          {shown && summary.thread && (
            <span className="thread-dot" aria-hidden="true">
              ↳
            </span>
          )}
          {shown && summary.mentions > 0 && (
            <span className="unread-badge" aria-hidden="true">
              {summary.mentions > BADGE_CAP ? `${BADGE_CAP}+` : summary.mentions}
            </span>
          )}
          {shown && summaryTail(summary) !== '' && <span className="visually-hidden">{summaryTail(summary)}</span>}
        </button>
        <button
          type="button"
          className="icon-button space-folder-menu"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={SIDEBAR_FOLDER_COPY.menuLabel(folder.name)}
          title={SIDEBAR_FOLDER_COPY.menuLabel(folder.name)}
          {...(menuOpen ? { 'data-open': 'true' } : {})}
          onClick={(e) => onMenu(folder.id, e.currentTarget)}
        >
          <EllipsisIcon />
        </button>
      </h2>
      <ul id={listId} className="space-list">
        {rows(group.visible)}
      </ul>
      {!folder.collapsed && group.all.length === 0 && <p className="space-folder-empty">{SIDEBAR_FOLDER_COPY.empty}</p>}
    </section>
  );
}

/**
 * CMP-43 사이드바 폴더 목록(UI_STATES §2-22): 폴더(position 순) → 「채널」(폴더 밖 채널) → 「대화」. 「새 폴더…」 버튼은 상단 동작 줄(Sidebar).
 * 폴더 조회 실패면 평면 목록 + G-214 안내(진입점·채널 메뉴 폴더 항목 숨김). 쓰기 결과 포커스는 FF1–FF8.
 */
export function FolderedSpaceList(props: ListProps) {
  const { folders: snap, folderApi: api, spaces, selectedId } = props;
  const rail = props.collapsed;
  // §2-22-3 compact 행: compact·터치 우선 기기는 메뉴를 액션 시트로, 길게 누르기로도 연다(메시지 액션과 같은 판정).
  const touch = useTouchActions();
  const sheetMode = touch || props.compact === true;
  const MenuView = sheetMode ? SidebarSheet : SidebarMenu;
  const ready = snap.status === 'ready';
  const list = ready ? snap.folders : [];
  const grouped = groupSpaces(spaces, list, selectedId);
  const root = useRef<HTMLDivElement>(null);
  const channelsTitleId = useId();
  const dmsTitleId = useId();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [localDialog, setDialog] = useState<DialogState | null>(null);
  const dialog = localDialog ?? (props.folderCreate.open ? CREATE_DIALOG : null);
  const pendingFocus = useRef<FocusTarget | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const announce = (text: string) => props.announce?.(text);
  const nameOf = (spaceId: string) => spaces.find((s) => s.id === spaceId)?.name ?? '';

  const findTarget = (t: FocusTarget): HTMLElement | null => {
    const el = root.current;
    if (el === null) return null;
    if (t.kind === 'entry') return props.folderCreate.button.current;
    if (t.kind === 'folder') return el.querySelector<HTMLElement>(`.space-folder-toggle[data-folder-id="${CSS.escape(t.id)}"]`);
    return el.querySelector<HTMLElement>(`.space-item[data-space-id="${CSS.escape(t.id)}"]`);
  };
  const requestFocus = (t: FocusTarget) => {
    pendingFocus.current = t;
    rerender();
  };
  // Dialog 언마운트의 트리거 복귀(passive cleanup) 뒤에 실행돼야 하므로 passive effect로 둔다.
  useEffect(() => {
    const want = pendingFocus.current;
    if (want === null) return;
    const el = findTarget(want);
    if (el === null) return;
    pendingFocus.current = null;
    el.focus();
  });

  /** FF4·FF7: 다음 폴더 머리 → 이전 폴더 머리 → 「새 폴더…」. */
  const fallbackFor = (id: string, order: readonly SidebarFolderView[]): FocusTarget => {
    const at = order.findIndex((f) => f.id === id);
    const next = order.slice(at + 1).find((f) => f.id !== id) ?? order.slice(0, Math.max(0, at)).reverse()[0];
    return next === undefined ? { kind: 'entry' } : { kind: 'folder', id: next.id };
  };

  // 다른 기기·동시 변경(§2-22-3): 목록이 바뀌면 열린 메뉴를 닫고 연 요소로(사라졌으면 FF7).
  const prevList = useRef(list);
  useEffect(() => {
    const before = prevList.current;
    prevList.current = list;
    if (before === list || menu === null) return;
    setMenu(null);
    if (menu.opener.isConnected) menu.opener.focus();
    else requestFocus(menu.kind === 'folder' ? fallbackFor(menu.id, before) : { kind: 'channel', id: menu.id });
  }, [list]);

  const onToggle = (folder: SidebarFolderView, listId: string) => {
    // FF8: 포커스가 안 채널 행에 있었으면 머리로(접히면 행이 사라진다).
    if (document.activeElement?.closest(`[id="${CSS.escape(listId)}"]`) != null) requestFocus({ kind: 'folder', id: folder.id });
    void api.setCollapsed(folder.id, !folder.collapsed).then((res) => {
      if (res !== null && !res.ok) announce(folderWriteFailedText(res));
    });
  };

  const moveFolder = async (id: string, position: number) => {
    const res = await api.move(id, position);
    if (res.ok) requestFocus({ kind: 'folder', id });
    else announce(folderWriteFailedText(res));
  };

  /** G-221 채널 메뉴 「위로/아래로 이동」(§2-22-16-6): PUT 앵커, 응답 후 반영(메뉴 쓰기 규칙), 포커스 = 같은 행, G-222. */
  const reorderChannel = async (spaceId: string, folderId: string, ids: readonly string[], before: string | null) => {
    const res = await api.place(folderId, spaceId, before);
    if (!res.ok) return announce(folderWriteFailedText(res));
    announce(SIDEBAR_FOLDER_COPY.dnd.channelMoved(nameOf(spaceId), insertBefore(ids, spaceId, before).indexOf(spaceId) + 1));
    requestFocus({ kind: 'channel', id: spaceId });
  };

  const placeChannel = async (spaceId: string, folder: SidebarFolderView) => {
    if (grouped.folderOf.get(spaceId) === folder.id) return;
    const res = await api.place(folder.id, spaceId);
    if (!res.ok) return announce(folderWriteFailedText(res));
    announce(SIDEBAR_FOLDER_COPY.moved(nameOf(spaceId), folder.name));
    requestFocus(folder.collapsed && spaceId !== selectedId ? { kind: 'folder', id: folder.id } : { kind: 'channel', id: spaceId });
  };

  const unplaceChannel = async (spaceId: string) => {
    const res = await api.unplace(spaceId);
    if (!res.ok) return announce(folderWriteFailedText(res));
    announce(SIDEBAR_FOLDER_COPY.removed(nameOf(spaceId)));
    requestFocus({ kind: 'channel', id: spaceId });
  };

  // 시트는 Dialog가 열릴 때의 포커스를 복귀 대상으로 잡는다 — 터치 누르기는 포커스를 옮기지 않으므로 연 요소에 먼저 둔다(FF1·FF2).
  const focusOpener = (opener: HTMLElement) => {
    if (sheetMode) opener.focus({ preventScroll: true });
  };
  const openMenu: OpenRowMenu = (id, opener, at) => {
    focusOpener(opener);
    setMenu({ kind: 'channel', id, opener, ...(at === undefined ? {} : { at }) });
  };
  const openFolderMenu = (id: string, opener: HTMLElement, at?: At) => {
    focusOpener(opener);
    setMenu((m) => (m?.kind === 'folder' && m.id === id && at === undefined ? null : { kind: 'folder', id, opener, ...(at === undefined ? {} : { at }) }));
  };

  // §2-22-16-8: 레일·조회 실패·로딩·폴더 0개면 끌기 0. 메뉴·Dialog가 열려 있으면 시작 0(배경 inert).
  const dragCapable = ready && !rail && list.length > 0;
  const originOf = (item: DragItem): FocusTarget => ({ kind: item.kind, id: item.id });
  const dropSeq = useRef(0);
  const finishDrop = (item: DragItem, target: DropTarget) => {
    const before = list;
    const now = api.holdUpdates(false);
    const cancelDrop = () => {
      announce(SIDEBAR_FOLDER_COPY.dnd.cancelled);
      requestFocus(originOf(item));
    };
    // §2-22-16-4 「끄는 중 프레임」: 보류한 목록을 먼저 적용한 뒤 판정. 끄는 항목·대상 폴더가 사라졌으면 요청 0(DF5 = FF7 순서).
    if (item.kind === 'folder' && !now.some((f) => f.id === item.id)) {
      announce(SIDEBAR_FOLDER_COPY.gone);
      return requestFocus(fallbackFor(item.id, before));
    }
    if (item.kind === 'channel' && !spaces.some((s) => s.id === item.id && s.left !== true)) return cancelDrop();
    if ((target.kind === 'head' || target.kind === 'row') && !now.some((f) => f.id === target.folderId)) {
      announce(SIDEBAR_FOLDER_COPY.gone);
      return requestFocus(originOf(item));
    }
    const fresh: DragItem = item.kind === 'channel' ? { ...item, folderId: groupSpaces(spaces, now, selectedId).folderOf.get(item.id) ?? null } : item;
    const req = dropRequest(fresh, target, now);
    if (req === null) return cancelDrop();
    const after = groupSpaces(spaces, applyDropOverlays(now, [req]), selectedId);
    const success = dropSuccessText(req, fresh, after.folders);
    requestFocus(dropFocus(req, after.folders));
    const seq = ++dropSeq.current;
    void api.drop(req).then((res) => {
      if (res.ok) return announce(success);
      announce(folderWriteFailedText(res));
      // 늦은 실패가 그 뒤 놓기·사이드바 밖으로 옮긴 포커스를 빼앗지 않게(REVIEW 3.13·3.14).
      const active = document.activeElement;
      const inSidebar = active === null || active === document.body || root.current?.contains(active) === true;
      if (seq === dropSeq.current && inSidebar) requestFocus(originOf(item));
    });
  };
  const dropSuccessText = (req: SidebarDrop, item: DragItem, groups: readonly FolderGroup[]): string => {
    if (req.kind === 'move') return SIDEBAR_FOLDER_COPY.dnd.folderMoved(list.find((f) => f.id === req.folderId)?.name ?? '', req.position + 1);
    if (req.kind === 'unplace') return SIDEBAR_FOLDER_COPY.removed(nameOf(req.conversationId));
    const group = groups.find((g) => g.folder.id === req.folderId);
    if (item.kind === 'channel' && item.folderId === req.folderId) {
      return SIDEBAR_FOLDER_COPY.dnd.channelMoved(nameOf(req.conversationId), (group?.all.findIndex((s) => s.id === req.conversationId) ?? 0) + 1);
    }
    return SIDEBAR_FOLDER_COPY.moved(nameOf(req.conversationId), group?.folder.name ?? '');
  };
  /** DF2·DF3: 옮긴 항목의 새 자리. 접힌 폴더 머리에 넣었으면 머리(현재 대화면 예외 행). */
  const dropFocus = (req: SidebarDrop, groups: readonly FolderGroup[]): FocusTarget => {
    if (req.kind === 'move') return { kind: 'folder', id: req.folderId };
    if (req.kind === 'unplace') return { kind: 'channel', id: req.conversationId };
    const collapsed = groups.find((g) => g.folder.id === req.folderId)?.folder.collapsed === true;
    return collapsed && req.conversationId !== selectedId ? { kind: 'folder', id: req.folderId } : { kind: 'channel', id: req.conversationId };
  };
  // 끄는 중 사이드바가 사라지면(레일 전환·화면 이동) 보류를 풀어 목록이 멈추지 않게 한다.
  useEffect(() => () => void api.holdUpdates(false), []);
  const drag = useSidebarDrag({
    enabled: dragCapable && menu === null && dialog === null,
    sheet: sheetMode,
    root,
    itemOf: (el) => {
      const folderId = el.classList.contains('space-folder-toggle') ? el.dataset['folderId'] : undefined;
      if (folderId !== undefined) {
        const f = list.find((x) => x.id === folderId);
        return f === undefined ? null : { item: { kind: 'folder', id: f.id }, label: f.name };
      }
      const s = spaces.find((x) => x.id === el.dataset['spaceId']);
      if (s === undefined || s.kind !== 'channel' || s.left === true) return null;
      return { item: { kind: 'channel', id: s.id, folderId: grouped.folderOf.get(s.id) ?? null }, label: s.name };
    },
    measure: () => measureLayout(root.current ?? document.body, channelsTitleId),
    onStart: (_item, label) => {
      api.holdUpdates(true);
      announce(SIDEBAR_FOLDER_COPY.dnd.start(label));
    },
    onCancel: (item) => {
      api.holdUpdates(false);
      announce(SIDEBAR_FOLDER_COPY.dnd.cancelled);
      requestFocus(originOf(item));
    },
    onDrop: finishDrop,
    onMenu: (el, at) => {
      const folderId = el.classList.contains('space-folder-toggle') ? el.dataset['folderId'] : undefined;
      if (folderId !== undefined) openFolderMenu(folderId, el, at);
      else if (el.dataset['spaceId'] !== undefined) openMenu(el.dataset['spaceId'], el, at);
    },
  });
  // G-223: 대상이 바뀌고 300ms 그대로면 1회. 같은 대상으로 돌아오면 다시 말하지 않는다.
  const dragView = drag.view;
  const dragKey = dragView === null ? null : targetKey(dragView.target);
  const spokenTarget = useRef<string | null>(null);
  useEffect(() => {
    if (dragView === null || dragKey === null) {
      spokenTarget.current = null;
      return;
    }
    if (dragKey === spokenTarget.current) return;
    const text = targetText(dragView, list);
    const timer = setTimeout(() => {
      spokenTarget.current = dragKey;
      announce(text);
    }, DND_ANNOUNCE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [dragKey]);
  const dndOf = (kind: DragItem['kind'], id: string): 'source' | 'lifted' | undefined => {
    if (dragView?.item.kind === kind && dragView.item.id === id) return 'source';
    if (drag.lifted?.kind === kind && drag.lifted.id === id) return 'lifted';
    return undefined;
  };
  const dndProp = (kind: DragItem['kind'], id: string) => {
    const d = dndOf(kind, id);
    return d === undefined ? {} : { dnd: d };
  };
  // T1: 끌기를 켜면 행·머리의 길게 누르기는 끌기 훅이 맡는다(같은 타이머·같은 판정 1곳).
  const longPress = sheetMode && !dragCapable;

  const rowMenu = ready ? openMenu : undefined;
  const rows = (items: readonly Space[]) =>
    items.map((space) => (
      <SpaceListItem
        key={space.id}
        space={space}
        selected={space.id === selectedId}
        collapsed={rail}
        onSelect={props.onSelect}
        {...(props.onRejoin ? { onRejoin: props.onRejoin } : {})}
        {...(rowMenu !== undefined && space.kind === 'channel' && space.left !== true ? { onMenu: rowMenu, menuButton: list.length > 0, sheet: longPress } : {})}
        {...dndProp('channel', space.id)}
      />
    ));

  const menuView = (() => {
    if (menu === null) return null;
    const close = () => setMenu(null);
    if (menu.kind === 'folder') {
      const at = list.findIndex((f) => f.id === menu.id);
      const folder = list[at];
      if (folder === undefined) return null;
      return (
        <MenuView
          label={SIDEBAR_FOLDER_COPY.menuLabel(folder.name)}
          opener={menu.opener}
          {...(menu.at === undefined ? {} : { at: menu.at })}
          onClose={close}
          items={[
            { key: 'rename', label: SIDEBAR_FOLDER_COPY.rename, onSelect: () => setDialog({ kind: 'rename', id: folder.id, name: folder.name }) },
            { key: 'up', label: SIDEBAR_FOLDER_COPY.moveUp, ariaDisabled: at === 0, onSelect: () => void moveFolder(folder.id, at - 1) },
            { key: 'down', label: SIDEBAR_FOLDER_COPY.moveDown, ariaDisabled: at === list.length - 1, onSelect: () => void moveFolder(folder.id, at + 1) },
            { key: 'remove', label: SIDEBAR_FOLDER_COPY.remove, danger: true, separatorBefore: true, onSelect: () => setDialog({ kind: 'delete', id: folder.id, name: folder.name }) },
          ]}
        />
      );
    }
    const current = grouped.folderOf.get(menu.id);
    const inFolder = current === undefined ? [] : (grouped.folders.find((g) => g.folder.id === current)?.all.map((s) => s.id) ?? []);
    const at = inFolder.indexOf(menu.id);
    const lead =
      current === undefined || at === -1
        ? []
        : [
            { key: 'ch-up', label: SIDEBAR_FOLDER_COPY.channelMoveUp, ariaDisabled: at === 0, onSelect: () => void reorderChannel(menu.id, current, inFolder, inFolder[at - 1] ?? null) },
            {
              key: 'ch-down',
              label: SIDEBAR_FOLDER_COPY.channelMoveDown,
              ariaDisabled: at === inFolder.length - 1,
              onSelect: () => void reorderChannel(menu.id, current, inFolder, inFolder[at + 2] ?? null),
            },
          ];
    const items = [
      ...(list.length < SIDEBAR_FOLDER_LIMIT ? [{ key: 'create', label: SIDEBAR_FOLDER_COPY.create, onSelect: () => setDialog({ kind: 'create', channelId: menu.id }) }] : []),
      ...(current !== undefined ? [{ key: 'unplace', label: SIDEBAR_FOLDER_COPY.removeFromFolder, onSelect: () => void unplaceChannel(menu.id) }] : []),
    ];
    return (
      <MenuView
        label={SIDEBAR_FOLDER_COPY.channelMenuLabel(nameOf(menu.id))}
        opener={menu.opener}
        {...(menu.at === undefined ? {} : { at: menu.at })}
        onClose={close}
        group={{ label: SIDEBAR_FOLDER_COPY.moveTo, items: list.map((f) => ({ key: f.id, label: f.name, checked: f.id === current, onSelect: () => void placeChannel(menu.id, f) })) }}
        leadItems={lead}
        items={items}
      />
    );
  })();

  const dialogView = (() => {
    if (dialog === null) return null;
    const close = () => {
      setDialog(null);
      if (props.folderCreate.open) props.folderCreate.onClosed();
    };
    if (dialog.kind === 'create') {
      let createdId: string | null = null;
      const channelId = dialog.channelId;
      return (
        <FolderNameDialog
          mode="create"
          atLimit={list.length >= SIDEBAR_FOLDER_LIMIT}
          {...(channelId === undefined ? {} : { channelName: nameOf(channelId) })}
          submit={async (name) => {
            const res = await api.create(name);
            if (res.ok) createdId = res.value;
            return res;
          }}
          onDone={(name) => {
            close();
            announce(SIDEBAR_FOLDER_COPY.created(name));
            const id = createdId;
            if (id === null) return;
            if (channelId === undefined) return requestFocus({ kind: 'folder', id });
            requestFocus({ kind: 'folder', id });
            void api.place(id, channelId).then((res) => {
              if (res.ok) {
                announce(SIDEBAR_FOLDER_COPY.moved(nameOf(channelId), name));
                requestFocus({ kind: 'channel', id: channelId });
              } else announce(folderWriteFailedText(res));
            });
          }}
          onClose={close}
        />
      );
    }
    const target = list.find((f) => f.id === dialog.id);
    if (dialog.kind === 'rename') {
      return (
        <FolderNameDialog
          mode="rename"
          initialName={dialog.name}
          gone={target === undefined}
          submit={(name) => api.rename(dialog.id, name)}
          onDone={(name) => {
            close();
            announce(SIDEBAR_FOLDER_COPY.renamed(name));
            requestFocus({ kind: 'folder', id: dialog.id });
          }}
          onClose={close}
        />
      );
    }
    const fallback = fallbackFor(dialog.id, list);
    return (
      <FolderDeleteDialog
        name={dialog.name}
        channelCount={grouped.folders.find((g) => g.folder.id === dialog.id)?.all.length ?? 0}
        gone={target === undefined}
        remove={() => api.remove(dialog.id)}
        onDone={() => {
          close();
          announce(SIDEBAR_FOLDER_COPY.deleted(dialog.name));
          requestFocus(fallback);
        }}
        onGone={() => {
          close();
          announce(SIDEBAR_FOLDER_COPY.gone);
          requestFocus(fallback);
        }}
        onClose={close}
      />
    );
  })();

  const showChannels = grouped.channels.length > 0 || list.length > 0;
  return (
    <div className="space-sections" ref={root} {...drag.handlers}>
      {grouped.folders.map((group) => (
        <FolderSection
          key={group.folder.id}
          group={group}
          rail={rail}
          sheet={sheetMode && !dragCapable}
          dnd={{
            ...(() => {
              const d = dndOf('folder', group.folder.id);
              return d === undefined ? {} : { head: d };
            })(),
            target: dragView?.target.kind === 'head' && dragView.target.folderId === group.folder.id,
          }}
          rows={rows}
          menuOpen={menu?.kind === 'folder' && menu.id === group.folder.id}
          onToggle={onToggle}
          onMenu={openFolderMenu}
        />
      ))}
      {snap.status === 'error' && !rail && (
        <div className="space-folder-notice" role="status">
          <p className="space-folder-notice-text">{SIDEBAR_FOLDER_COPY.loadFailed}</p>
          <button
            type="button"
            className="btn btn-secondary"
            aria-busy={snap.retrying ? 'true' : undefined}
            disabled={snap.retrying}
            onClick={() => void api.refresh()}
          >
            {RETRY_LABEL}
          </button>
        </div>
      )}
      {showChannels && (
        <section className="space-section" aria-labelledby={channelsTitleId} {...(dragView?.target.kind === 'unfile' ? { 'data-dnd-target': 'true' } : {})}>
          <h2 id={channelsTitleId} className={rail ? 'visually-hidden' : 'space-section-title'}>
            {SIDEBAR_SHELL_COPY.sectionChannels}
          </h2>
          {grouped.channels.length > 0 && <ul className="space-list">{rows(grouped.channels)}</ul>}
        </section>
      )}
      {grouped.dms.length > 0 && (
        <section className="space-section" aria-labelledby={dmsTitleId}>
          <h2 id={dmsTitleId} className={rail ? 'visually-hidden' : 'space-section-title'}>
            {SIDEBAR_SHELL_COPY.sectionDms}
          </h2>
          <ul className="space-list">{rows(pinBotDms(grouped.dms))}</ul>
        </section>
      )}
      {menuView}
      {dialogView}
      {dragView !== null && <DragLayer view={dragView} fill={props.compact === true} />}
    </div>
  );
}
