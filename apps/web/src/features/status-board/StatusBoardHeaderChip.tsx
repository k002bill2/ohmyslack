import { useLayoutEffect, useRef } from 'react';
import { COLLAPSED_LABEL_SEPARATOR, STATUS_BOARD_COPY } from '../../ui/copy.js';
import { ActivityIcon } from './icons.js';
import type { StatusSummary } from './summarize.js';
import './status-board.css';

export interface StatusBoardHeaderChipProps {
  /** 호출자는 `open ≥ 1`일 때만 렌더한다(`alert`는 `open`의 부분집합) — 0이 되면 언마운트돼 아래 포커스 이전이 돈다. */
  readonly summary: Pick<StatusSummary, 'open' | 'alert'>;
  readonly onOpen: () => void;
  /** 배지 상한(사이드바 `BADGE_CAP`) — 호출자가 넘긴다(기능 폴더 순환 import 0). */
  readonly cap: number;
}

/**
 * compact 대화 머리 칩(UI_STATES §2-24-21): 글리프 + 미완료 수(`alert ≥ 1`이면 `.is-alert` + 「!」 접두).
 * 접근 이름 = 사이드바 「진행 현황」 행과 같은 문장. 수 변화는 접근 이름만 바뀐다(낭독 0 — 단일 낭독기만).
 * 칩이 사라질 때 포커스가 칩에 있었으면 같은 머리의 「대화 더보기」(없으면 「뒤로」)로 옮긴다(§2-24-6 — body 금지).
 */
export function StatusBoardHeaderChip({ summary, onOpen, cap }: StatusBoardHeaderChipProps) {
  const { open, alert } = summary;
  const self = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    const el = self.current;
    return () => {
      if (el === null || document.activeElement !== el) return;
      const header = el.closest('header');
      (header?.querySelector<HTMLElement>('.header-menu > button') ?? header?.querySelector<HTMLElement>('.conversation-back'))?.focus({ preventScroll: true });
    };
  }, []);
  const tail = alert > 0 ? STATUS_BOARD_COPY.badgeLabelAlert(open, alert) : STATUS_BOARD_COPY.badgeLabel(open);
  return (
    <a
      ref={self}
      href="/status"
      className={alert > 0 ? 'conversation-status-chip is-alert' : 'conversation-status-chip'}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <ActivityIcon />
      <span className="conversation-status-count" aria-hidden="true">
        {alert > 0 ? STATUS_BOARD_COPY.alertMark : ''}
        {open > cap ? `${cap}+` : open}
      </span>
      <span className="visually-hidden">{`${STATUS_BOARD_COPY.title}${COLLAPSED_LABEL_SEPARATOR}${tail}`}</span>
    </a>
  );
}
