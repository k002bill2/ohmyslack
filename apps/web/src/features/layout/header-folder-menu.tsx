import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import type { ActionResult, SidebarFolderView, SidebarFoldersApi } from '../../data';
import { SIDEBAR_FOLDER_LIMIT } from '../../../../../packages/shared/src/sidebar-folders.js';
import { FolderNameDialog, SIDEBAR_FOLDER_COPY, SidebarMenu, SidebarSheet, folderWriteFailedText } from '../sidebar';

/** 대화 헤더 「폴더로 이동…」에 필요한 최소 폴더 상태·쓰기(UI_STATES §2-22-6). 폴더 조회가 ready일 때만 넘긴다. */
export interface HeaderFolderMove {
  readonly folders: readonly SidebarFolderView[];
  readonly api: Pick<SidebarFoldersApi, 'create' | 'place' | 'unplace'>;
  readonly announce: (text: string) => void;
}

export interface HeaderFolderMenu {
  /** 「대화 더보기」의 2단 화면(폴더 radio + 「새 폴더…」 + 「폴더에서 빼기」). 없으면 항목 없음. */
  readonly screen?: (opener: HTMLElement, close: () => void) => ReactNode;
  /** 「새 폴더…」 만들기 Dialog. */
  readonly dialog: ReactNode;
}

/** FF6: 사이드바에 그 채널 행이 보이면 그 행(현재 대화라 접힌 폴더 안이어도 보임), 아니면(compact) 연 「대화 더보기」. */
function focusAfterMove(channelId: string, opener: HTMLElement | null) {
  const row = document.querySelector<HTMLElement>(`.sidebar .space-item[data-space-id="${CSS.escape(channelId)}"]`);
  row?.focus();
  if (row === null || document.activeElement !== row) opener?.focus();
}

/**
 * 대화 헤더 「대화 더보기」 → 「폴더로 이동…」(채널만, §2-22-6). 메뉴 안 2단 화면(compact·터치는 시트 화면).
 * 쓰기 결과 반영·낭독·포커스는 응답 시점의 대화가 같을 때만 — 그사이 다른 대화로 옮겼으면 버린다(REVIEW 3.13).
 */
export function useHeaderFolderMenu(move: HeaderFolderMove | undefined, channel: { readonly id: string; readonly name: string }, sheet: boolean): HeaderFolderMenu {
  const [creating, setCreating] = useState(false);
  const scope = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  const pendingFocus = useRef(false);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    scope.current += 1;
    pendingFocus.current = false;
    setCreating(false);
  }, [channel.id]);
  // 쓰기 응답이 전체 목록을 다시 받은 뒤 사이드바 행이 새 자리로 그려진 다음에 옮긴다.
  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    focusAfterMove(channel.id, opener.current);
  });
  if (move === undefined) return { dialog: null };
  const { folders, api, announce } = move;
  const current = folders.find((f) => f.conversationIds.includes(channel.id));

  const settle = async (write: () => Promise<ActionResult<null>>, done: () => string) => {
    const mine = scope.current;
    const res = await write();
    if (mine !== scope.current) return;
    if (!res.ok) return announce(folderWriteFailedText(res));
    announce(done());
    pendingFocus.current = true;
    rerender();
  };
  const place = (folderId: string, folderName: string) =>
    settle(() => api.place(folderId, channel.id), () => SIDEBAR_FOLDER_COPY.moved(channel.name, folderName));
  const unplace = () => settle(() => api.unplace(channel.id), () => SIDEBAR_FOLDER_COPY.removed(channel.name));

  const screen = (el: HTMLElement, close: () => void) => {
    opener.current = el;
    const View = sheet ? SidebarSheet : SidebarMenu;
    return (
      <View
        label={SIDEBAR_FOLDER_COPY.moveTo}
        opener={el}
        onClose={close}
        group={{
          label: SIDEBAR_FOLDER_COPY.moveTo,
          items: folders.map((f) => ({ key: f.id, label: f.name, checked: f.id === current?.id, onSelect: () => (f.id === current?.id ? undefined : void place(f.id, f.name)) })),
        }}
        items={[
          ...(folders.length < SIDEBAR_FOLDER_LIMIT ? [{ key: 'create', label: SIDEBAR_FOLDER_COPY.create, onSelect: () => setCreating(true) }] : []),
          ...(current !== undefined ? [{ key: 'unplace', label: SIDEBAR_FOLDER_COPY.removeFromFolder, onSelect: () => void unplace() }] : []),
        ]}
      />
    );
  };

  let createdId: string | null = null;
  const dialog = creating ? (
    <FolderNameDialog
      mode="create"
      channelName={channel.name}
      submit={async (name) => {
        const res = await api.create(name);
        if (res.ok) createdId = res.value;
        return res;
      }}
      onDone={(name) => {
        setCreating(false);
        announce(SIDEBAR_FOLDER_COPY.created(name));
        if (createdId !== null) void place(createdId, name);
      }}
      onClose={() => setCreating(false)}
    />
  ) : null;
  return { screen, dialog };
}
