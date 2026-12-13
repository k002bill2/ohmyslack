import { useEffect, useRef } from 'react';
import { STATUS_BOARD_COPY } from '../../ui/copy.js';
import { STATUS_BOARD_ANNOUNCE_MIN_MS, type StatusSummary } from './summarize.js';

const textOf = (s: Pick<StatusSummary, 'open' | 'alert'>) =>
  s.open === 0 ? STATUS_BOARD_COPY.announceNone : s.alert > 0 ? STATUS_BOARD_COPY.announceAlert(s.open, s.alert) : STATUS_BOARD_COPY.announce(s.open);

/**
 * 진행 현황 단일 낭독기(UI_STATES §2-24-7): 미완료 수(open) 변화만, `STATUS_BOARD_ANNOUNCE_MIN_MS` 안의 변화를 모아 마지막 값 1회.
 * AppShell 한 곳에서만 부른다(낭독기 1개). `active` = 「`/status` 보임 || 레이어 펼침」 — 꺼져 있는 동안은 낭독 0이고 기준 값만 따라가므로,
 * 켜지는 순간의 값은 낭독하지 않는다. 마지막 낭독 값과 같으면 0.
 */
export function useStatusBoardAnnouncer(summary: Pick<StatusSummary, 'open' | 'alert'>, announce: (text: string) => void, active: boolean): void {
  const latest = useRef(summary);
  latest.current = summary;
  const spokenOpen = useRef(summary.open);
  const spokenText = useRef(textOf(summary));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announceRef = useRef(announce);
  announceRef.current = announce;

  useEffect(() => {
    if (!active) {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      spokenOpen.current = latest.current.open;
      spokenText.current = textOf(latest.current);
      return;
    }
    if (summary.open === spokenOpen.current || timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      const text = textOf(latest.current);
      if (latest.current.open === spokenOpen.current && text === spokenText.current) return;
      spokenOpen.current = latest.current.open;
      spokenText.current = text;
      announceRef.current(text);
    }, STATUS_BOARD_ANNOUNCE_MIN_MS);
  }, [summary.open, active]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
}
