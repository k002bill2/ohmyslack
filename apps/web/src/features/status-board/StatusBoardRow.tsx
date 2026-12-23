import { useId, useRef } from 'react';
import type { StatusBoardItemView } from '../../data';
import { STATUS_BOARD_COPY } from '../../ui/copy.js';
import { StateGlyph } from './icons.js';
import { StatusRowCopyChip } from './StatusRowCopyChip.js';
import { StatusRowDismissButton, StatusRowNote, useRowDismiss, type StatusDismissHandler } from './StatusRowDismiss.js';
import { StatusRowFocus, isFocusableLane, type LaneFocus } from './StatusRowFocus.js';
import { fullTime, itemTime } from './summarize.js';

export interface StatusBoardRowProps {
  readonly botUserId: string;
  readonly item: StatusBoardItemView;
  readonly now: number;
  /** 이동 대상(목록에 있고 나가지 않은 대화일 때만). null이면 비링크 행(탭 정류장 0). */
  readonly href: string | null;
  readonly onOpen: (href: string, item: { readonly botUserId: string; readonly itemId: string }) => void;
  /** 「확인」(dismiss) 요청 — `/status`만 넘긴다(레이어·머리 칩은 없음 → 버튼 0, UI_STATES §2-24-22). */
  readonly onDismiss?: StatusDismissHandler;
  /** 「확인」 404(이미 정리됨) 뒤 목록 재조회 1회. */
  readonly onDismissGone?: () => void;
  /** 「Orca에서 보기」 상태·누름 — `/status`만 넘긴다(레이어 없음 → 버튼 0, UI_STATES §2-24-24). */
  readonly laneFocus?: LaneFocus;
}

/** 링크 대상: link가 있고 그 대화가 목록에 있고 `left !== true`일 때만(§2-24-3 링크 행). */
export function itemHref(item: StatusBoardItemView, reachable: (conversationId: string) => boolean): string | null {
  const link = item.link;
  if (link === undefined || !reachable(link.conversationId)) return null;
  const path = `/c/${encodeURIComponent(link.conversationId)}`;
  return link.messageId === undefined ? path : `${path}#message-${link.messageId}`;
}

/** 번호 칩이 있는 항목(UI_STATES §2-24-3 구성 6 — 비링크 행도 칩이 탭 정류장). */
export const hasCopy = (item: StatusBoardItemView): boolean => item.copy !== undefined && item.copy !== '';

/** STF3 대체 순서 대상: 링크 행 또는 번호 칩이 있는 행. */
export const isFocusableItem = (item: StatusBoardItemView, reachable: (conversationId: string) => boolean): boolean =>
  itemHref(item, reachable) !== null || hasCopy(item);

/** STF3 포커스 대상(현재 DOM): 그 항목 링크 → 없으면 그 항목 번호 칩. */
export function rowFocusTarget(root: ParentNode, key: { readonly botUserId: string; readonly itemId: string }): HTMLElement | null {
  const row = `[data-status-bot="${CSS.escape(key.botUserId)}"][data-status-item="${CSS.escape(key.itemId)}"]`;
  return root.querySelector<HTMLElement>(`${row} .status-row-link`) ?? root.querySelector<HTMLElement>(`${row} .status-row-copy`);
}

/**
 * 진행 현황 행 1개(UI_STATES §2-24-3 구성 6) — `/status`와 (2단계) 레이어가 같이 쓴다.
 * 모든 문자열은 텍스트 노드로만(마크다운·링크 자동 인식·HTML 0). 그리드 = 글리프 · label(+detail) · 시각.
 * 링크 행은 stretched link: `<a>`는 상태 이름 + label만 감싸고 `::after`가 행 전체를 덮는다.
 * detail·시각은 `aria-describedby`로 링크 설명에 들어간다(링크 밖 컨트롤이 링크 이름에 섞이지 않게).
 */
export function StatusBoardRow({ botUserId, item, now, href, onOpen, onDismiss, onDismissGone, laneFocus }: StatusBoardRowProps) {
  const time = itemTime(item, now);
  const baseId = useId();
  const li = useRef<HTMLLIElement>(null);
  const dismissable = item.dismiss === true && onDismiss !== undefined;
  const dismiss = useRowDismiss(onDismiss, dismissable, botUserId, item.id, () => {
    // 404로 버튼이 사라지기 전: 버튼에 있던 포커스를 같은 항목 링크 → 번호 칩 → 상태판 h2로(STF3, body 금지).
    const el = li.current;
    const active = document.activeElement;
    if (el !== null && active instanceof HTMLElement && active.matches('.status-row-dismiss') && el.contains(active)) {
      const target = rowFocusTarget(el.parentElement ?? el, { botUserId, itemId: item.id }) ?? el.closest('[data-status-board]')?.querySelector<HTMLElement>('h2');
      target?.focus({ preventScroll: true });
    }
    onDismissGone?.();
  });
  const withButton = dismissable && dismiss.state.kind !== 'gone';
  const focus = isFocusableLane(item) ? laneFocus : undefined;
  const noteId = `${baseId}-note`;
  const hasDetail = item.detail !== undefined && item.detail !== '';
  const withCopy = hasCopy(item);
  const detailId = `${baseId}-detail`;
  const timeId = `${baseId}-time`;
  const describedBy = [hasDetail ? detailId : null, time !== null ? timeId : null].filter((v) => v !== null).join(' ');
  const title = (
    <>
      <span className="visually-hidden">{`${STATUS_BOARD_COPY.state[item.state]}${STATUS_BOARD_COPY.stateSeparator}`}</span>
      <span className="status-row-label" title={item.label}>
        {item.label}
      </span>
    </>
  );
  return (
    <li ref={li} className="status-row" data-status-item={item.id} data-status-bot={botUserId}>
      <div className="status-row-body">
        <span className={`status-row-glyph is-${item.state}`}>
          <StateGlyph state={item.state} />
        </span>
        <span className="status-row-main">
          {href === null ? (
            title
          ) : (
            <a
              className="status-row-link"
              href={href}
              aria-describedby={describedBy === '' ? undefined : describedBy}
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                onOpen(href, { botUserId, itemId: item.id });
              }}
            >
              {title}
            </a>
          )}
          {(hasDetail || withCopy) && (
            <span className="status-row-sub">
              {hasDetail && (
                <span className="status-row-detail" id={detailId} title={item.detail}>
                  {item.detail}
                </span>
              )}
              {withCopy && <StatusRowCopyChip code={item.copy ?? ''} />}
            </span>
          )}
          {dismissable && <StatusRowNote id={noteId} state={dismiss.state} />}
        </span>
        <span className={withButton || focus !== undefined ? 'status-row-time status-row-end' : 'status-row-time'}>
          {time !== null && (
            <time id={timeId} dateTime={time.iso} title={fullTime(time.iso)}>
              {time.text}
            </time>
          )}
          {focus !== undefined && (
            <StatusRowFocus label={item.label} state={focus.stateOf(botUserId, item.id)} noteId={`${baseId}-focus`} onClick={() => focus.press(botUserId, item.id)} />
          )}
          {withButton && <StatusRowDismissButton label={item.label} state={dismiss.state} noteId={noteId} onClick={dismiss.start} />}
        </span>
      </div>
    </li>
  );
}
