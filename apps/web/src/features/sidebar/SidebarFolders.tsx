import { useEffect, useId, useReducer, useRef, useState } from 'react';
import type { ActionFailure, Space, SidebarFoldersApi, SidebarFoldersSnapshot, SidebarFolderView } from '../../data';
import { SIDEBAR_FOLDER_ERROR_CODES, SIDEBAR_FOLDER_LIMIT } from '../../../../../packages/shared/src/sidebar-folders.js';
import { COLLAPSED_LABEL_SEPARATOR, ERROR_COPY, RETRY_LABEL } from '../../ui/copy.js';
import { prefixedFailureText } from '../spaces';
import { SIDEBAR_FOLDER_COPY, SIDEBAR_SHELL_COPY } from './copy.js';
import { FolderDeleteDialog, FolderNameDialog } from './FolderDialogs.js';
import { collapsedSummary, groupSpaces, pinBotDms, type FolderGroup } from './folders.js';
import { ChevronRightIcon, EllipsisIcon, FolderPlusIcon } from './icons.js';
import type { SidebarProps } from './Sidebar.js';
import { SidebarMenu } from './SidebarMenu.js';
import { SidebarSheet } from './SidebarSheet.js';
import { SpaceListItem, useMenuHandlers, type OpenRowMenu } from './SpaceListItem.js';
import { useTouchActions } from '../../ui/touch-actions.js';
import { BADGE_CAP, mentionLabel } from './UnreadBadge.js';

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

type ListProps = SidebarProps & { readonly folders: SidebarFoldersSnapshot; readonly folderApi: SidebarFoldersApi };

/** 폴더 1개 섹션(§2-22-1). 레일(72px)이면 머리는 `h2.visually-hidden` 텍스트, 채널은 접힘과 무관하게 평면. */
function FolderSection({ group, rail, sheet, rows, menuOpen, onToggle, onMenu }: {
  readonly group: FolderGroup;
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
 * CMP-43 사이드바 폴더 목록(UI_STATES §2-22): 폴더(position 순) → 「채널」(폴더 밖 채널 + 「새 폴더…」) → 「대화」.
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
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const pendingFocus = useRef<FocusTarget | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const announce = (text: string) => props.announce?.(text);
  const nameOf = (spaceId: string) => spaces.find((s) => s.id === spaceId)?.name ?? '';

  const findTarget = (t: FocusTarget): HTMLElement | null => {
    const el = root.current;
    if (el === null) return null;
    if (t.kind === 'entry') return el.querySelector<HTMLElement>('.space-folder-create');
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
        {...(rowMenu !== undefined && space.kind === 'channel' && space.left !== true ? { onMenu: rowMenu, menuButton: list.length > 0, sheet: sheetMode } : {})}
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
        items={items}
      />
    );
  })();

  const dialogView = (() => {
    if (dialog === null) return null;
    const close = () => setDialog(null);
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
    <div className="space-sections" ref={root}>
      {grouped.folders.map((group) => (
        <FolderSection
          key={group.folder.id}
          group={group}
          rail={rail}
          sheet={sheetMode}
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
        <section className="space-section" aria-labelledby={channelsTitleId}>
          <h2 id={channelsTitleId} className={rail ? 'visually-hidden' : 'space-section-title'}>
            {SIDEBAR_SHELL_COPY.sectionChannels}
          </h2>
          {ready && !rail && (
            <button
              type="button"
              className="icon-button space-folder-create"
              aria-label={SIDEBAR_FOLDER_COPY.create}
              title={SIDEBAR_FOLDER_COPY.create}
              onClick={() => setDialog({ kind: 'create' })}
            >
              <FolderPlusIcon />
            </button>
          )}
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
    </div>
  );
}
