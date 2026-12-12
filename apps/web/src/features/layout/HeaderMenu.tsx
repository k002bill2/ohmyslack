import { useRef, useState, type ReactNode } from 'react';
import type { ActionResult } from '../../data';
import { MessageMenu, type MessageMenuItem } from '../conversation';
import { ConfirmChannelControl, LeaveChannelControl, type BotMenuItem } from '../conversation-membership';
import { DELETE_CHANNEL_COPY, HEADER_MENU_COPY } from '../../ui/copy.js';
import { SIDEBAR_FOLDER_COPY } from '../sidebar';

/** 「폴더로 이동…」 항목 키 — 고르면 같은 메뉴 자리에 폴더 화면(2단)을 연다. */
const FOLDER_ITEM_KEY = 'move-to-folder';

function MenuButton({ items, folderScreen }: { readonly items: readonly MessageMenuItem[]; readonly folderScreen: ((opener: HTMLElement, close: () => void) => ReactNode) | undefined }) {
  const [open, setOpen] = useState<false | 'main' | 'folders'>(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (items.length === 0) return null;
  const shown = items.map((item) => (item.key === FOLDER_ITEM_KEY ? { ...item, onSelect: () => setOpen('folders') } : item));
  return (
    <div className="header-menu">
      <button
        ref={trigger}
        type="button"
        className="icon-button"
        aria-label={HEADER_MENU_COPY.more}
        title={HEADER_MENU_COPY.more}
        aria-haspopup="menu"
        aria-expanded={open !== false}
        onClick={() => setOpen((v) => (v === false ? 'main' : false))}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
          <g fill="currentColor">
            <circle cx="3.5" cy="8" r="1.2" />
            <circle cx="8" cy="8" r="1.2" />
            <circle cx="12.5" cy="8" r="1.2" />
          </g>
        </svg>
      </button>
      {open === 'main' && <MessageMenu label={HEADER_MENU_COPY.menu} items={shown} returnFocus={trigger} onClose={() => setOpen(false)} />}
      {open === 'folders' && trigger.current !== null && folderScreen?.(trigger.current, () => setOpen(false))}
    </div>
  );
}

/** 채널 삭제(FR-CONV-06): owner·채널일 때만 호출자가 넘긴다. */
export interface HeaderDelete {
  readonly channelId: string;
  readonly channelName: string;
  readonly onDelete: () => Promise<ActionResult<null>>;
}

/**
 * R4 시안 대화 헤더 더보기(Floating-Menus D): (Jarvis DM) 알림 설정… · 키보드 단축키 · (구분선) 봇 추가·제거 · (구분선) 채널 나가기… · 채널 삭제…(owner).
 * 확인 Dialog는 ConfirmChannelControl(CMP-18) — 나가기·삭제가 같은 패턴.
 * menu-bots-touch-focus: 봇 항목은 머리 버튼 줄 대신 여기(확인 Dialog·실패 표시는 `useBotChannelMenu`). 봇 0개면 항목·구분선 없음.
 * 나간 채널에서는 「다시 참여」 버튼이 헤더에 따로 남는다(UI_STATES §2-5). 삭제 항목은 나간 채널에서도 owner면 남는다.
 */
export function HeaderMenu({ onNotifications, onShortcuts, onLeave, deletion, bots = [], folderScreen }: {
  /** Jarvis DM 알림 설정 Dialog 열기(G-74). */
  readonly onNotifications?: () => void;
  readonly onShortcuts?: () => void;
  readonly onLeave?: () => Promise<ActionResult<null>>;
  readonly deletion?: HeaderDelete;
  readonly bots?: readonly BotMenuItem[];
  /** 채널 「폴더로 이동…」 2단 화면(§2-22-6). 없으면 항목 없음. */
  readonly folderScreen?: (opener: HTMLElement, close: () => void) => ReactNode;
}) {
  const shortcuts: MessageMenuItem[] = [
    ...(onNotifications === undefined ? [] : [{ key: 'notifications', label: HEADER_MENU_COPY.notifications, onSelect: onNotifications }]),
    ...(onShortcuts === undefined ? [] : [{ key: 'shortcuts', label: HEADER_MENU_COPY.shortcuts, onSelect: onShortcuts }]),
    ...(folderScreen === undefined ? [] : [{ key: FOLDER_ITEM_KEY, label: SIDEBAR_FOLDER_COPY.moveToMenu, onSelect: () => undefined }]),
  ];
  const head: MessageMenuItem[] = [...shortcuts, ...bots.map((b, i) => ({ ...b, separatorBefore: i === 0 && shortcuts.length > 0 }))];
  const withDelete = (items: readonly MessageMenuItem[], openDelete: (() => void) | undefined): MessageMenuItem[] =>
    openDelete === undefined
      ? [...items]
      : [...items, { key: 'delete-channel', label: HEADER_MENU_COPY.deleteChannel, danger: true, separatorBefore: items.length > 0 && onLeave === undefined, onSelect: openDelete }];
  const withLeave = (openDelete: (() => void) | undefined) =>
    onLeave === undefined ? (
      <MenuButton folderScreen={folderScreen} items={withDelete(head, openDelete)} />
    ) : (
      <LeaveChannelControl
        onLeave={onLeave}
        renderTrigger={(openLeave) => (
          <MenuButton
            folderScreen={folderScreen}
            items={withDelete([...head, { key: 'leave', label: HEADER_MENU_COPY.leave, danger: true, separatorBefore: head.length > 0, onSelect: openLeave }], openDelete)}
          />
        )}
      />
    );
  if (deletion === undefined) return withLeave(undefined);
  return (
    <ConfirmChannelControl
      // 채널 전환 시 확인 Dialog의 open·실패 상태가 따라오지 않게 채널마다 새로 만든다(agy).
      key={deletion.channelId}
      copy={{ title: DELETE_CHANNEL_COPY.title, body: DELETE_CHANNEL_COPY.body(deletion.channelName), confirm: DELETE_CHANNEL_COPY.confirm }}
      onConfirm={deletion.onDelete}
      renderTrigger={withLeave}
    />
  );
}
