import { createPortal } from 'react-dom';
import { Dialog } from '../../ui/Dialog.js';
import { CANCEL_LABEL } from '../../ui/copy.js';
import type { SidebarMenuProps } from './SidebarMenu.js';

/**
 * 사이드바 폴더·채널 메뉴의 compact·터치 모양(§2-22-3 compact 행): 메시지 액션 시트와 같은 `Dialog` 전체 폭 시트.
 * 항목·순서·aria-disabled 규칙은 SidebarMenu와 같다. 고르면 시트를 먼저 닫고(Dialog가 연 요소로 포커스 복귀) 동작을 실행한다.
 * 연 요소에 포커스가 있어야 Dialog가 복귀 대상으로 잡는다 — 여는 쪽이 열기 전에 연 요소에 포커스를 둔다(터치 누르기는 포커스를 옮기지 않는다).
 */
export function SidebarSheet({ label, group, items, leadItems = [], onClose }: SidebarMenuProps) {
  const run = (disabled: boolean, onSelect: () => void) => {
    if (disabled) return;
    onClose();
    onSelect();
  };
  const grouped = group !== undefined && group.items.length > 0;
  return createPortal(
    <Dialog title={label} onClose={onClose}>
      <div className="msg-action-sheet sidebar-sheet">
        {leadItems.length > 0 && (
          <div className="msg-sheet-items">
            {leadItems.map((item) => (
              <button
                key={item.key}
                type="button"
                className="msg-sheet-item"
                {...(item.ariaDisabled === true ? { 'aria-disabled': true } : {})}
                onClick={() => run(item.ariaDisabled === true, item.onSelect)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
        {grouped && (
          <div role="group" aria-label={group.label} className="msg-sheet-items sidebar-sheet-group">
            {group.items.map((item) => (
              <button key={item.key} type="button" className="msg-sheet-item" aria-pressed={item.checked} onClick={() => run(false, item.onSelect)}>
                <span className="sidebar-menu-name">{item.label}</span>
                <span className="sidebar-menu-check" aria-hidden="true">
                  {item.checked ? '✓' : ''}
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="msg-sheet-items">
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              className={item.danger === true ? 'msg-sheet-item msg-sheet-danger' : 'msg-sheet-item'}
              {...(item.ariaDisabled === true ? { 'aria-disabled': true } : {})}
              onClick={() => run(item.ariaDisabled === true, item.onSelect)}
            >
              {item.label}
            </button>
          ))}
          <button type="button" className="msg-sheet-item msg-sheet-cancel" onClick={onClose}>
            {CANCEL_LABEL}
          </button>
        </div>
      </div>
    </Dialog>,
    document.body,
  );
}
