import { useEffect, useRef, useState } from 'react';
import { STATUS_BOARD_STALE_MS } from '../../../../../packages/shared/src/status-board.js';
import type { StatusBoardView } from '../../data';
import { isPastStale, STATUS_BOARD_TICK_MS } from './summarize.js';

const keyOf = (b: StatusBoardView) => `${b.botUserId}|${b.updatedAt}`;

export interface StatusLiveness {
  /** 표시 시계(상대 시각·끊김 판정 기준). */
  readonly now: number;
  /** 확인 GET 뒤에도 끊김인 상태판 bot id. */
  readonly stale: ReadonlySet<string>;
}

/**
 * 표시 시계 + 생존 확인(UI_STATES §2-24-1·§2-24-4, 새 폴링 0) — 화면(또는 2단계 레이어)이 보이는 동안만 돈다.
 * - `STATUS_BOARD_TICK_MS`마다 `now`만 다시 계산(요청 0). 숨은 탭에서는 타이머 0, 보이면 1회 즉시 계산 + 확인 GET 1회.
 * - 상태판의 로컬 경과가 `STATUS_BOARD_STALE_MS`를 처음 넘으면 확인 GET 1회(같은 updated_at에는 다시 0). 응답도 넘으면 끊김.
 * - 끊김 확정 상태판이 있으면 보이는 동안 `STATUS_BOARD_STALE_MS`마다 재확인 GET 1회(전체 목록 1요청).
 */
export function useStatusLiveness(boards: readonly StatusBoardView[] | undefined, refresh: () => Promise<void>): StatusLiveness {
  const [now, setNow] = useState(() => Date.now());
  const [visible, setVisible] = useState(() => !document.hidden);
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  const [checking, setChecking] = useState<ReadonlySet<string>>(() => new Set());
  const inFlight = useRef(false);
  const lastCheck = useRef<number | null>(null);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  const check = (keys: readonly string[]) => {
    if (inFlight.current) return;
    inFlight.current = true;
    lastCheck.current = Date.now();
    setChecking(new Set(keys));
    void refreshRef.current().finally(() => {
      inFlight.current = false;
      setChecking(new Set());
      setNow(Date.now());
    });
  };

  // 표시 시계: 보이는 동안만. 다음 끊김 경계가 tick보다 가까우면 그 시각에 맞춘다(「처음 넘는 순간」).
  const nextCrossing = (boards ?? [])
    .map((b) => Date.parse(b.updatedAt) + STATUS_BOARD_STALE_MS + 1 - now)
    .filter((ms) => ms > 0)
    .reduce((a, b) => Math.min(a, b), STATUS_BOARD_TICK_MS);
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => setNow(Date.now()), nextCrossing);
    return () => clearTimeout(timer);
  }, [now, nextCrossing, visible]);

  // 보임 전환: 1회 즉시 계산 + 확인 GET 1회. 숨김: 위 타이머는 다음 now 갱신 때 걸리지 않는다.
  useEffect(() => {
    const onVisibility = () => {
      setVisible(!document.hidden);
      setNow(Date.now());
      if (!document.hidden) check([]);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // 경계를 처음 넘은 상태판 → 확인 GET 1회. 끊김 확정이 있으면 STALE_MS마다 재확인 1회.
  useEffect(() => {
    if (boards === undefined || !visible) return;
    const crossing = boards.filter((b) => isPastStale(b, now) && !checked.has(keyOf(b))).map(keyOf);
    if (crossing.length > 0 && !inFlight.current) {
      setChecked((prev) => new Set([...prev, ...crossing]));
      check(crossing);
      return;
    }
    const anyStale = boards.some((b) => isPastStale(b, now) && checked.has(keyOf(b)));
    if (anyStale && lastCheck.current !== null && now - lastCheck.current >= STATUS_BOARD_STALE_MS) check([]);
  }, [boards, now, checked, visible]);

  const stale = new Set((boards ?? []).filter((b) => isPastStale(b, now) && checked.has(keyOf(b)) && !checking.has(keyOf(b))).map((b) => b.botUserId));
  return { now, stale };
}
