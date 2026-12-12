import { useEffect, useRef, type ReactNode } from 'react';
import { SearchIcon } from '../sidebar';
import { SEARCH_COPY } from './copy.js';

/** 접힌 사이드바·compact 머리의 검색 아이콘 버튼(G-225 「검색」). 사이드바 아이콘 버튼 리셋 규칙을 그대로 쓴다. */
export function SearchIconButton({ onClick, expanded }: { readonly onClick: () => void; readonly expanded?: boolean }) {
  return (
    <button
      type="button"
      className="icon-button sidebar-icon-action sidebar-search-button"
      aria-label={SEARCH_COPY.openButton}
      title={SEARCH_COPY.openButton}
      aria-keyshortcuts="Control+K Meta+K"
      {...(expanded === undefined ? {} : { 'aria-expanded': expanded })}
      onClick={onClick}
    >
      <SearchIcon />
    </button>
  );
}

export interface SearchRailProps {
  readonly open: boolean;
  readonly onOpen: () => void;
  /** 닫기. `focusButton`: Esc 2회째 → 아이콘 버튼으로(SF10). */
  readonly onClose: (focusButton: boolean) => void;
  readonly children: ReactNode;
}

/** 접힌 사이드바(72px) 진입(★D3): 아이콘 버튼 + 레일 옆 비모달 팝오버(`.search-popover`). 바깥 클릭 → 닫힘. */
export function SearchRail({ open, onOpen, onClose, children }: SearchRailProps) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && host.current?.contains(e.target) === true) return;
      onClose(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, onClose]);
  return (
    <div ref={host} className="search-rail">
      <SearchIconButton onClick={open ? () => onClose(true) : onOpen} expanded={open} />
      {open && <div className="search-popover">{children}</div>}
    </div>
  );
}
