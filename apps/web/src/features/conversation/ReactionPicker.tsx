import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { REACTION_DISTINCT_MAX } from '../../../../../packages/shared/src/index.js';
import { REACTION_COPY } from '../../ui/copy.js';
import { atLimit, hasEmoji, isMine, PICKER_ORDER, type Reactions } from './reactions.js';

export interface ReactionPickerProps {
  readonly variant: 'popover' | 'sheet';
  readonly reactions: Reactions | undefined;
  readonly selfId: string | undefined;
  readonly onPick: (emoji: string) => void;
  /** popover만: 닫기(Esc·Tab·바깥 누르기). sheet는 Dialog가 Esc를 맡는다. */
  readonly onClose?: () => void;
  /** 닫을 때 포커스를 돌려줄 요소(연 버튼). 사라졌으면 `fallbackFocus`. */
  readonly returnFocus?: RefObject<HTMLElement | null>;
  readonly fallbackFocus?: RefObject<HTMLElement | null>;
  /** 키보드 열 수(popover = 8열, sheet는 auto-fill이라 호출자가 넘긴다). */
  readonly columns?: number;
}

const PAGE_ROWS = 3;
const MAX_PROP = '--reaction-picker-max';

/**
 * §2-15 선택기 「배치」: 스크롤 영역(목록·스레드 패널) 아래로 넘치면 위로 펼치고(data-flip="up"),
 * 위로도 넘치면 더 넓은 쪽에 두고 높이를 남은 공간으로 줄인다(그리드 세로 스크롤). 값은 CSSOM 사용자 속성(CSP).
 */
export function placePopover(el: HTMLElement): void {
  const scroller = el.closest('.message-list, .thread-panel');
  delete el.dataset['flip'];
  el.style.removeProperty(MAX_PROP);
  if (scroller === null) return;
  const area = scroller.getBoundingClientRect();
  const down = el.getBoundingClientRect();
  if (down.bottom <= area.bottom) return;
  el.dataset['flip'] = 'up';
  const up = el.getBoundingClientRect();
  if (up.top >= area.top) return;
  const below = area.bottom - down.top;
  const above = up.bottom - area.top;
  if (below > above) delete el.dataset['flip'];
  el.style.setProperty(MAX_PROP, `${Math.max(0, Math.floor(Math.max(below, above)))}px`);
}

/** APG grid 이동(§2-15-3). 처리하지 않는 키면 null. */
export function gridMove(key: string, index: number, total: number, cols: number, ctrl: boolean): number | null {
  const row = Math.floor(index / cols);
  const last = total - 1;
  switch (key) {
    case 'ArrowRight':
      return Math.min(last, index + 1);
    case 'ArrowLeft':
      return Math.max(0, index - 1);
    case 'ArrowDown':
      return index + cols <= last ? index + cols : index;
    case 'ArrowUp':
      return index - cols >= 0 ? index - cols : index;
    case 'Home':
      return ctrl ? 0 : row * cols;
    case 'End':
      return ctrl ? last : Math.min(last, row * cols + cols - 1);
    case 'PageDown':
      return Math.min(last, index + cols * PAGE_ROWS);
    case 'PageUp':
      return Math.max(0, index - cols * PAGE_ROWS);
    default:
      return null;
  }
}

/** CMP-36 ReactionPicker — 비모달 popover(`role="dialog"`) 안 `role="grid"`, roving tabindex. */
export function ReactionPicker({ variant, reactions, selfId, onPick, onClose, returnFocus, fallbackFocus, columns = 8 }: ReactionPickerProps) {
  const [active, setActive] = useState(0);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const noteId = useId();
  const full = atLimit(reactions);
  const rows: string[][] = [];
  for (let i = 0; i < PICKER_ORDER.length; i += columns) rows.push(PICKER_ORDER.slice(i, i + columns) as string[]);

  const restore = () => {
    const target = returnFocus?.current;
    if (target?.isConnected === true) target.focus();
    else fallbackFocus?.current?.focus();
  };
  const close = () => {
    restore();
    onClose?.();
  };
  const choose = (emoji: string) => {
    if (full && !hasEmoji(reactions, emoji)) return;
    if (variant === 'popover') restore();
    onPick(emoji);
  };

  // 배치는 열린 동안만 계산한다 — 창 크기 변경과, 그 뒤 목록이 하단 고정으로 스크롤해 앵커가 움직일 때 재계산.
  useLayoutEffect(() => {
    const el = root.current;
    if (variant !== 'popover' || el === null) return;
    const scroller = el.closest('.message-list, .thread-panel');
    const place = () => placePopover(el);
    place();
    window.addEventListener('resize', place);
    scroller?.addEventListener('scroll', place, { passive: true });
    return () => {
      window.removeEventListener('resize', place);
      scroller?.removeEventListener('scroll', place);
    };
  }, [variant]);

  useEffect(() => {
    cells.current[0]?.focus();
  }, []);

  useEffect(() => {
    if (variant !== 'popover') return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && root.current?.contains(e.target) === true) return;
      onClose?.();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [variant, onClose]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (variant === 'popover' && (e.key === 'Escape' || e.key === 'Tab')) {
      e.preventDefault();
      close();
      return;
    }
    const next = gridMove(e.key, active, PICKER_ORDER.length, columns, e.ctrlKey || e.metaKey);
    if (next === null) return;
    e.preventDefault();
    setActive(next);
    const cell = cells.current[next];
    cell?.focus();
    cell?.scrollIntoView?.({ block: 'nearest' });
  };

  return (
    <div ref={root} className={`reaction-picker reaction-picker-${variant}`} {...(variant === 'popover' ? { role: 'dialog', 'aria-label': REACTION_COPY.picker } : {})} onKeyDown={onKeyDown}>
      {full && (
        <p id={noteId} className="reaction-picker-note">
          {REACTION_COPY.limit(REACTION_DISTINCT_MAX)}
        </p>
      )}
      <div role="grid" aria-label={REACTION_COPY.picker} className="reaction-grid" {...(full ? { 'aria-describedby': noteId } : {})}>
        {rows.map((row, r) => (
          <div role="row" key={r} className="reaction-row">
            {row.map((emoji, c) => {
              const index = r * columns + c;
              const disabled = full && !hasEmoji(reactions, emoji);
              return (
                <div role="gridcell" key={emoji} aria-selected={isMine(reactions, emoji, selfId)}>
                  <button
                    ref={(el) => {
                      cells.current[index] = el;
                    }}
                    type="button"
                    className="reaction-cell"
                    tabIndex={index === active ? 0 : -1}
                    {...(disabled ? { 'aria-disabled': true } : {})}
                    onFocus={() => setActive(index)}
                    onClick={() => choose(emoji)}
                  >
                    {emoji}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
