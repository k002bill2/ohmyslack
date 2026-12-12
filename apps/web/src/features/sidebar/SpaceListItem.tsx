import { useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import type { Space } from '../../data';
import { BotBadge, withBotLabel } from '../../ui/BotBadge.js';
import { isSplitName, NameParts } from '../../ui/NameParts.js';
import { COLLAPSED_LABEL_SEPARATOR, LEFT_CHANNEL_COPY } from '../../ui/copy.js';
import { SIDEBAR_FOLDER_COPY } from './copy.js';
import { EllipsisIcon } from './icons.js';
import { useLongPress } from '../conversation';
import { UnreadBadge, mentionLabel, threadDotLabel } from './UnreadBadge.js';

/** 채널 메뉴 열기(§2-22-6): 연 요소와 (우클릭이면) 누른 자리. */
export type OpenRowMenu = (spaceId: string, opener: HTMLElement, at?: { readonly x: number; readonly y: number }) => void;

/**
 * 행·폴더 머리의 메뉴 열기 핸들러. 항상 메뉴 키(Shift+F10·ContextMenu)·우클릭(§2-22-9).
 * `sheet`(compact·터치)면 길게 누르기(500ms, 메시지와 같은 값)도 = 메뉴 — 브라우저 contextmenu가 안 뜨는 기기(iOS PWA)에서도 열린다.
 * 안드로이드는 길게 누르기와 contextmenu가 함께 올 수 있다 — 둘 다 같은 메뉴 상태를 여는 멱등 호출(자리 `at` 포함)이다.
 */
export function useMenuHandlers(sheet: boolean, enabled: boolean, open: (opener: HTMLElement, at?: { readonly x: number; readonly y: number }) => void) {
  const opener = useRef<HTMLElement | null>(null);
  const press = useLongPress(sheet && enabled, (at) => {
    if (opener.current !== null) open(opener.current, at);
  });
  const keys = menuKeyHandlers(open);
  if (!enabled) return {};
  if (!sheet) return keys;
  return {
    ...press,
    onKeyDown: keys.onKeyDown,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      opener.current = e.currentTarget;
      press.onPointerDown?.(e);
    },
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      press.onContextMenu?.(e);
      keys.onContextMenu(e);
    },
  };
}

/** 행에서 메뉴 키(Shift+F10·ContextMenu)·우클릭이면 메뉴를 연다(§2-22-9). */
export function menuKeyHandlers(open: (opener: HTMLElement, at?: { readonly x: number; readonly y: number }) => void) {
  return {
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault();
        open(e.currentTarget);
      }
    },
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault();
      open(e.currentTarget, { x: e.clientX, y: e.clientY });
    },
  };
}

/** 접힘 상태 항목 이름: 이름 + 상태(디자인 §7-2 "접힘 상태는 각 항목 aria-label에 이름+상태 포함"). */
export function collapsedLabel(space: Space): string {
  const parts = [withBotLabel(space.name, space.bot === true)];
  if (space.mentionCount > 0) parts.push(mentionLabel(space.mentionCount));
  if (space.unreadThreadCount > 0) parts.push(threadDotLabel(space.unreadThreadCount));
  return parts.join(COLLAPSED_LABEL_SEPARATOR);
}

/** CMP-03 SpaceListItem — 굵게(unread)·배지(멘션)·점(새 답글) 세 표시는 독립(UI_STATES §2-3). */
export function SpaceListItem({ space, selected, collapsed, onSelect, onRejoin, onMenu, menuButton, sheet = false, dnd }: {
  readonly space: Space;
  readonly selected: boolean;
  readonly collapsed: boolean;
  /** compact(≤640) 전체 화면 공간 목록(시안 04): 헤더 제목 「공간」 + 카드형 섹션. 없으면 false. */
  readonly compact?: boolean;
  readonly onSelect: (id: string) => void;
  readonly onRejoin?: (id: string) => void;
  /** 채널 메뉴(사이드바 폴더, §2-22-6). 없으면 메뉴 없음. */
  readonly onMenu?: OpenRowMenu;
  /** 행 「⋯」(정밀 포인터 hover·포커스 때만 보임, tabindex -1). 폴더가 1개 이상일 때만. */
  readonly menuButton?: boolean;
  /** compact·터치: 길게 누르기 = 채널 메뉴(시트). */
  readonly sheet?: boolean;
  /** 끌기 표시(§2-22-16-3): 원래 자리 = source, 터치로 들림 = lifted. */
  readonly dnd?: 'source' | 'lifted';
}) {
  const menuKeys = useMenuHandlers(sheet, onMenu !== undefined, (opener, at) => onMenu?.(space.id, opener, at));
  const left = space.left === true;
  // QA D3: 비활성 DM 상대는 이름만 말줄임, 「(비활성)」은 항상 보이고 전체 이름은 title로.
  const split = !collapsed && isSplitName(space.name, space.peerInactiveName);
  // 펼친 채널 행만 # 글리프·들여쓰기(UI_STATES §2-3, 영환님 2026-12-13). 접힌 레일·DM은 기존 점.
  const hash = space.kind === 'channel' && !collapsed;
  const classes = ['space-item', hash ? 'space-channel' : '', selected ? 'space-selected' : '', space.unreadCount > 0 ? 'space-unread' : '', left ? 'space-left' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <li>
      <button
        type="button"
        className={classes}
        data-space-id={space.id}
        aria-current={selected ? 'page' : undefined}
        aria-label={collapsed ? collapsedLabel(space) : undefined}
        title={collapsed ? space.name : undefined}
        {...(collapsed ? { 'data-initial': Array.from(space.name)[0] ?? '' } : {})}
        {...(dnd === undefined ? {} : { 'data-dnd': dnd })}
        onClick={() => onSelect(space.id)}
        {...menuKeys}
      >
        {hash ? (
          <span className="space-status" data-glyph="hash" aria-hidden="true">
            #
          </span>
        ) : (
          <span className="space-status" aria-hidden="true" />
        )}
        <span className={collapsed ? 'visually-hidden' : split ? 'space-name name-split' : 'space-name'} title={split ? space.name : undefined}>
          <NameParts label={space.name} inactiveName={space.peerInactiveName} />
        </span>
        {space.bot === true && !collapsed && <BotBadge />}
        {space.unreadThreadCount > 0 && (
          <span className="thread-dot" role="img" aria-label={threadDotLabel(space.unreadThreadCount)}>
            ↳
          </span>
        )}
        <UnreadBadge count={space.mentionCount} />
      </button>
      {onMenu !== undefined && menuButton === true && !collapsed && (
        <button
          type="button"
          className="icon-button space-row-menu"
          tabIndex={-1}
          aria-haspopup="menu"
          aria-label={SIDEBAR_FOLDER_COPY.channelMenuLabel(space.name)}
          title={SIDEBAR_FOLDER_COPY.channelMenuLabel(space.name)}
          onClick={(e) => {
            const row = e.currentTarget.parentElement?.querySelector<HTMLElement>('.space-item');
            onMenu(space.id, row ?? e.currentTarget);
          }}
        >
          <EllipsisIcon />
        </button>
      )}
      {left && onRejoin && !collapsed && (
        <button type="button" className="btn btn-secondary space-rejoin" onClick={() => onRejoin(space.id)}>
          {LEFT_CHANNEL_COPY.rejoinRow}
        </button>
      )}
    </li>
  );
}

