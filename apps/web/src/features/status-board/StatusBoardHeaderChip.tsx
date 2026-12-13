import { COLLAPSED_LABEL_SEPARATOR, STATUS_BOARD_COPY } from '../../ui/copy.js';
import { ActivityIcon } from './icons.js';
import type { StatusSummary } from './summarize.js';
import './status-board.css';

export interface StatusBoardHeaderChipProps {
  readonly summary: Pick<StatusSummary, 'open' | 'alert'>;
  readonly onOpen: () => void;
  /** 배지 상한(사이드바 `BADGE_CAP`) — 호출자가 넘긴다(기능 폴더 순환 import 0). */
  readonly cap: number;
}

/**
 * compact 대화 머리 칩(UI_STATES §2-24-21): 글리프 + 미완료 수(`alert ≥ 1`이면 `.is-alert` + 「!」 접두).
 * 접근 이름 = 사이드바 「진행 현황」 행과 같은 문장. 수 변화는 접근 이름만 바뀐다(낭독 0 — 단일 낭독기만).
 * `open = 0`이면 렌더 0(`alert`는 `open`의 부분집합).
 */
export function StatusBoardHeaderChip({ summary, onOpen, cap }: StatusBoardHeaderChipProps) {
  const { open, alert } = summary;
  if (open === 0) return null;
  const tail = alert > 0 ? STATUS_BOARD_COPY.badgeLabelAlert(open, alert) : STATUS_BOARD_COPY.badgeLabel(open);
  return (
    <a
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
