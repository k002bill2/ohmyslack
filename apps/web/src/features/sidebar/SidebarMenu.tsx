import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';

export interface SidebarMenuItem {
  readonly key: string;
  readonly label: string;
  readonly danger?: boolean;
  readonly separatorBefore?: boolean;
  /** 포커스는 받되 실행 0(`aria-disabled`, §2-22-4 위치 학습). */
  readonly ariaDisabled?: boolean;
  readonly onSelect: () => void;
}

export interface SidebarMenuGroup {
  readonly label: string;
  readonly items: readonly { readonly key: string; readonly label: string; readonly checked: boolean; readonly onSelect: () => void }[];
}

export interface SidebarMenuProps {
  readonly label: string;
  /** `menuitemradio` 그룹(채널 메뉴 「폴더로 이동」). 없으면 평면 메뉴. */
  readonly group?: SidebarMenuGroup;
  readonly items: readonly SidebarMenuItem[];
  /** 그룹 앞 1구획(채널 메뉴 「위로/아래로 이동」 — §2-22-16-6, G-221). */
  readonly leadItems?: readonly SidebarMenuItem[];
  /** 연 요소 — 위치 기준이자 닫힐 때 포커스 복귀 대상(FF1). */
  readonly opener: HTMLElement;
  /** 우클릭 자리(없으면 연 요소 아래). */
  readonly at?: { readonly x: number; readonly y: number };
  readonly onClose: () => void;
}

/**
 * 사이드바 폴더·채널 메뉴(§2-22-4·§2-22-6) — 메시지 메뉴(MessageMenu)와 같은 APG menu 규칙: 열리면 첫 항목 포커스,
 * ↑↓·Home·End(순환), Esc·Tab·바깥 누르기로 닫기. 닫으면(선택 포함) 연 요소로 포커스를 먼저 돌려준 뒤 동작을 실행한다.
 * `menuitemradio`·그룹을 다뤄야 해서 메시지 메뉴 부품 대신 같은 계약의 사이드바 전용 부품을 둔다(B8 — 기능 폴더 내부 import 금지).
 */
export function SidebarMenu({ label, group, items, leadItems = [], opener, at, onClose }: SidebarMenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const entries = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"], [role="menuitemradio"]') ?? []);

  // 위치는 CSSOM 사용자 속성으로(CSP style-src 'self').
  useLayoutEffect(() => {
    const el = menu.current;
    if (el === null) return;
    const rect = opener.getBoundingClientRect();
    el.style.setProperty('--sidebar-menu-x', `${at?.x ?? rect.left}px`);
    el.style.setProperty('--sidebar-menu-y', `${at?.y ?? rect.bottom}px`);
  }, [opener, at]);

  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  useEffect(() => {
    entries()[0]?.focus();
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menu.current?.contains(target) === true || opener.contains(target)) return;
      latestClose.current();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, []);

  const close = () => {
    if (opener.isConnected) opener.focus();
    onClose();
  };
  const run = (disabled: boolean, onSelect: () => void) => {
    if (disabled) return;
    close();
    onSelect();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = entries();
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    const move = (next: number) => {
      e.preventDefault();
      list[(next + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') move(index + 1);
    else if (e.key === 'ArrowUp') move(index - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(list.length - 1);
    else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      close();
    }
    e.stopPropagation();
  };

  return (
    <div ref={menu} role="menu" aria-label={label} className="msg-menu sidebar-menu" onKeyDown={onKeyDown}>
      {leadItems.map((item) => (
        <div key={item.key} role="none" className="msg-menu-row">
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            {...(item.ariaDisabled === true ? { 'aria-disabled': true } : {})}
            className="msg-menu-item"
            onClick={() => run(item.ariaDisabled === true, item.onSelect)}
          >
            <span className="msg-menu-label">{item.label}</span>
          </button>
        </div>
      ))}
      {leadItems.length > 0 && group !== undefined && group.items.length > 0 && <div role="separator" className="msg-menu-separator" />}
      {group !== undefined && group.items.length > 0 && (
        <div role="group" aria-label={group.label} className="sidebar-menu-group">
          {group.items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitemradio"
              tabIndex={-1}
              aria-checked={item.checked}
              className="msg-menu-item"
              title={item.label}
              onClick={() => run(false, item.onSelect)}
            >
              <span className="msg-menu-label sidebar-menu-name">{item.label}</span>
              <span className="sidebar-menu-check" aria-hidden="true">
                {item.checked ? '✓' : ''}
              </span>
            </button>
          ))}
        </div>
      )}
      {items.map((item, i) => (
        <div key={item.key} role="none" className="msg-menu-row">
          {(item.separatorBefore === true || (i === 0 && group !== undefined && group.items.length > 0)) && <div role="separator" className="msg-menu-separator" />}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            {...(item.ariaDisabled === true ? { 'aria-disabled': true } : {})}
            className={item.danger === true ? 'msg-menu-item msg-menu-danger' : 'msg-menu-item'}
            onClick={() => run(item.ariaDisabled === true, item.onSelect)}
          >
            <span className="msg-menu-label">{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
