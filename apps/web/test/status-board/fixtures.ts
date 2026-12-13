import type { StatusBoard } from '../../../../packages/shared/src/status-board.js';
import { U } from '../sync/fake-server.js';

export const BOT_A = U(501);
export const BOT_B = U(502);
export const BOT_DM = U(601);

/** 2026-12-13 15:00 KST. */
export const NOW = new Date('2026-12-13T06:00:00Z');
export const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();

export function board(extra: Partial<StatusBoard> = {}): StatusBoard {
  return {
    bot_user_id: BOT_A,
    title: 'Jarvis 진행 현황',
    revision: 1,
    updated_at: minutesAgo(3),
    generated_at: minutesAgo(3),
    items: [
      { id: 'r1', state: 'running', group: '레인', label: 'stboard-spec 명세 작성', detail: 'Designer · tier M', started_at: minutesAgo(12) },
      { id: 'r2', state: 'failed', group: '레인', label: '#a1b2 빌드 실패', started_at: minutesAgo(3) },
      { id: 'd1', state: 'done', group: '최근 종결', label: 'search2-int 병합', ended_at: '2026-12-13T05:42:00Z' },
    ],
    ...extra,
  };
}
