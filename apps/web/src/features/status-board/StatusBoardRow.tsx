import { useId } from 'react';
import type { StatusBoardItemView } from '../../data';
import { STATUS_BOARD_COPY } from '../../ui/copy.js';
import { StateGlyph } from './icons.js';
import { StatusRowCopyChip } from './StatusRowCopyChip.js';
import { fullTime, itemTime } from './summarize.js';

export interface StatusBoardRowProps {
  readonly botUserId: string;
  readonly item: StatusBoardItemView;
  readonly now: number;
  /** 이동 대상(목록에 있고 나가지 않은 대화일 때만). null이면 비링크 행(탭 정류장 0). */
  readonly href: string | null;
  readonly onOpen: (href: string, item: { readonly botUserId: string; readonly itemId: string }) => void;
}

/** 링크 대상: link가 있고 그 대화가 목록에 있고 `left !== true`일 때만(§2-24-3 링크 행). */
export function itemHref(item: StatusBoardItemView, reachable: (conversationId: string) => boolean): string | null {
  const link = item.link;
  if (link === undefined || !reachable(link.conversationId)) return null;
  const path = `/c/${encodeURIComponent(link.conversationId)}`;
  return link.messageId === undefined ? path : `${path}#message-${link.messageId}`;
}

/**
 * 진행 현황 행 1개(UI_STATES §2-24-3 구성 6) — `/status`와 (2단계) 레이어가 같이 쓴다.
 * 모든 문자열은 텍스트 노드로만(마크다운·링크 자동 인식·HTML 0). 그리드 = 글리프 · label(+detail) · 시각.
 * 링크 행은 stretched link: `<a>`는 상태 이름 + label만 감싸고 `::after`가 행 전체를 덮는다.
 * detail·시각은 `aria-describedby`로 링크 설명에 들어간다(링크 밖 컨트롤이 링크 이름에 섞이지 않게).
 */
export function StatusBoardRow({ botUserId, item, now, href, onOpen }: StatusBoardRowProps) {
  const time = itemTime(item, now);
  const baseId = useId();
  const hasDetail = item.detail !== undefined && item.detail !== '';
  const hasCopy = item.copy !== undefined && item.copy !== '';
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
    <li className="status-row" data-status-item={item.id} data-status-bot={botUserId}>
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
          {(hasDetail || hasCopy) && (
            <span className="status-row-sub">
              {hasDetail && (
                <span className="status-row-detail" id={detailId} title={item.detail}>
                  {item.detail}
                </span>
              )}
              {hasCopy && <StatusRowCopyChip code={item.copy ?? ''} />}
            </span>
          )}
        </span>
        <span className="status-row-time">
          {time !== null && (
            <time id={timeId} dateTime={time.iso} title={fullTime(time.iso)}>
              {time.text}
            </time>
          )}
        </span>
      </div>
    </li>
  );
}
