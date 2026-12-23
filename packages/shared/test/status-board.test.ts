import { describe, expect, it } from 'vitest';
import { wsServerFrameSchema } from '../src/realtime.js';
import {
  STATUS_BOARD_BODY_MAX_BYTES,
  STATUS_BOARD_DISMISS_TTL_MS,
  STATUS_BOARD_DISMISSED_MAX,
  STATUS_BOARD_ERROR_CODES,
  STATUS_BOARD_FOCUS_CLAIMS_PER_MINUTE,
  STATUS_BOARD_FOCUS_OUTCOMES,
  STATUS_BOARD_FOCUS_PENDING_MAX,
  STATUS_BOARD_FOCUS_RESULTS,
  STATUS_BOARD_FOCUS_WAIT_MS,
  STATUS_BOARD_FOCUS_WAITERS_MAX,
  STATUS_BOARD_ITEM_STATES,
  STATUS_BOARD_ITEMS_MAX,
  STATUS_BOARD_OPEN_STATES,
  STATUS_BOARD_PUTS_PER_MINUTE,
  STATUS_BOARD_STALE_MS,
  statusBoardDismissRequestSchema,
  statusBoardFocusClaimResponseSchema,
  statusBoardFocusRequestSchema,
  statusBoardFocusResponseSchema,
  statusBoardFocusResultRequestSchema,
  statusBoardListResponseSchema,
  statusBoardPutRequestSchema,
  statusBoardPutResponseSchema,
  statusBoardSchema,
  statusBoardUpdatedFrameSchema,
} from '../src/status-board.js';

const ID = '11111111-1111-4111-8111-111111111111';
const item = { id: 'run-1', state: 'running', group: '레인', label: '작업 하나' } as const;
const request = { title: 'Jarvis 진행 현황', items: [item], generated_at: '2026-12-13T00:00:00.000Z' };
const board = { ...request, bot_user_id: ID, revision: 1, updated_at: '2026-12-13T00:00:01.000Z' };

describe('봇 상태판 계약', () => {
  it('FR-BOT-12 상수·상태 집합(미완료 = done 제외)', () => {
    expect([STATUS_BOARD_ITEMS_MAX, STATUS_BOARD_BODY_MAX_BYTES, STATUS_BOARD_PUTS_PER_MINUTE, STATUS_BOARD_STALE_MS]).toEqual([50, 32_768, 30, 600_000]);
    expect(STATUS_BOARD_OPEN_STATES).toEqual(STATUS_BOARD_ITEM_STATES.filter((s) => s !== 'done'));
    expect(STATUS_BOARD_ERROR_CODES).toEqual({ linkInvalid: 'status_board_link_invalid', rateLimited: 'status_board_rate_limited' });
  });

  it('FR-BOT-12 PUT 본문: 항목 50개 통과·51개 거부, strict로 여분 키 거부', () => {
    const items = (n: number) => Array.from({ length: n }, (_, i) => ({ ...item, id: `r${i}` }));
    expect(statusBoardPutRequestSchema.safeParse({ ...request, items: items(STATUS_BOARD_ITEMS_MAX) }).success).toBe(true);
    expect(statusBoardPutRequestSchema.safeParse({ ...request, items: items(STATUS_BOARD_ITEMS_MAX + 1) }).success).toBe(false);
    expect(statusBoardPutRequestSchema.safeParse({ ...request, extra: 1 }).success).toBe(false);
    expect(statusBoardPutRequestSchema.safeParse({ ...request, items: [{ ...item, extra: 1 }] }).success).toBe(false);
    expect(statusBoardPutRequestSchema.safeParse({ ...request, items: [{ ...item, link: { conversation_id: ID, extra: 1 } }] }).success).toBe(false);
  });

  it('FR-BOT-12 항목 길이·상태·link 형식', () => {
    const one = (patch: Record<string, unknown>) => statusBoardPutRequestSchema.safeParse({ ...request, items: [{ ...item, ...patch }] }).success;
    expect(one({ label: 'l'.repeat(120), detail: 'd'.repeat(200), group: 'g'.repeat(24), id: 'i'.repeat(64) })).toBe(true);
    expect(one({ label: 'l'.repeat(121) })).toBe(false);
    expect(one({ detail: 'd'.repeat(201) })).toBe(false);
    expect(one({ group: '' })).toBe(false);
    expect(one({ state: 'unknown' })).toBe(false);
    expect(one({ link: { conversation_id: 'not-uuid' } })).toBe(false);
    expect(one({ link: { conversation_id: ID, message_id: 'nope' } })).toBe(false);
    expect(one({ link: { conversation_id: ID, message_id: ID }, started_at: '2026-12-13T00:00:00.000Z', ended_at: '2026-12-13T00:01:00.000Z' })).toBe(true);
    expect(statusBoardPutRequestSchema.safeParse({ ...request, title: 't'.repeat(41) }).success).toBe(false);
    expect(statusBoardPutRequestSchema.safeParse({ ...request, generated_at: '어제' }).success).toBe(false);
  });

  it('FR-BOT-12 목록 응답·WS status_board.updated 프레임(board null = 삭제)', () => {
    expect(statusBoardListResponseSchema.parse({ boards: [board] }).boards).toEqual([board]);
    expect(statusBoardSchema.safeParse({ ...board, revision: -1 }).success).toBe(false);
    const frame = { type: 'status_board.updated', bot_user_id: ID, board };
    const deleted = { type: 'status_board.updated', bot_user_id: ID, board: null };
    expect(statusBoardUpdatedFrameSchema.parse(frame)).toEqual(frame);
    expect(wsServerFrameSchema.parse(frame)).toEqual(frame);
    expect(wsServerFrameSchema.parse(deleted)).toEqual(deleted);
    expect(wsServerFrameSchema.safeParse({ type: 'status_board.updated', bot_user_id: ID }).success).toBe(false);
  });

  it('FR-BOT-12 문자열 필드 NUL·짝 없는 서로게이트 거부, 서로게이트 쌍(이모지) 허용', () => {
    const nul = String.fromCodePoint(0);
    const high = String.fromCharCode(0xd800);
    const low = String.fromCharCode(0xdc00);
    const one = (patch: Record<string, unknown>) => statusBoardPutRequestSchema.safeParse({ ...request, items: [{ ...item, ...patch }] }).success;
    for (const field of ['id', 'group', 'label', 'detail']) {
      expect(one({ [field]: `a${nul}b` })).toBe(false);
      expect(one({ [field]: `a${high}b` })).toBe(false);
      expect(one({ [field]: `a${low}` })).toBe(false);
      expect(one({ [field]: `${low}${high}` })).toBe(false);
    }
    expect(statusBoardPutRequestSchema.safeParse({ ...request, title: `t${nul}` }).success).toBe(false);
    expect(statusBoardPutRequestSchema.safeParse({ ...request, title: high }).success).toBe(false);
    expect(one({ label: '완료 🎉', detail: '👍🏽 확인', group: '🚀', id: 'run-🧪' })).toBe(true);
    expect(statusBoardPutRequestSchema.safeParse({ ...request, title: '🎉 진행' }).success).toBe(true);
  });

  it('SB-COPY-1 FR-BOT-12 항목 copy(선택): 1–16자 통과, 0자·17자·NUL·짝 없는 서로게이트 거부, 필드 없음 통과', () => {
    const one = (patch: Record<string, unknown>) => statusBoardPutRequestSchema.safeParse({ ...request, items: [{ ...item, ...patch }] }).success;
    expect(one({ copy: '%' })).toBe(true);
    expect(one({ copy: '%cd6a' })).toBe(true);
    expect(one({ copy: 'c'.repeat(16) })).toBe(true);
    expect(one({ copy: '' })).toBe(false);
    expect(one({ copy: 'c'.repeat(17) })).toBe(false);
    expect(one({ copy: `#95${String.fromCodePoint(0)}d2` })).toBe(false);
    expect(one({ copy: `#95${String.fromCharCode(0xd800)}` })).toBe(false);
    expect(one({ copy: 1234 })).toBe(false);
    expect(one({})).toBe(true);
    const withCopy = { ...board, items: [{ ...item, copy: '#95d2' }] };
    expect(statusBoardListResponseSchema.parse({ boards: [withCopy] }).boards[0]?.items[0]?.copy).toBe('#95d2');
  });
});

describe('상태판 항목 「확인」(dismiss) 계약', () => {
  it('SBD-AC-05 상수: 보류 상한 50·만료 24h', () => {
    expect([STATUS_BOARD_DISMISSED_MAX, STATUS_BOARD_DISMISS_TTL_MS]).toEqual([50, 86_400_000]);
  });

  it('SBD-AC-01 항목 dismiss 플래그는 true만 허용(없으면 통과)', () => {
    const one = (patch: Record<string, unknown>) => statusBoardPutRequestSchema.safeParse({ ...request, items: [{ ...item, ...patch }] }).success;
    expect(one({ dismiss: true })).toBe(true);
    expect(one({})).toBe(true);
    expect(one({ dismiss: false })).toBe(false);
    expect(one({ dismiss: 'true' })).toBe(false);
    expect(statusBoardListResponseSchema.parse({ boards: [{ ...board, items: [{ ...item, dismiss: true }] }] }).boards[0]?.items[0]?.dismiss).toBe(true);
  });

  it('SBD-AC-01 dismiss 요청 본문: item_id 1–64자 strict, NUL·짝 없는 서로게이트 거부', () => {
    expect(statusBoardDismissRequestSchema.safeParse({ item_id: 'fail:#95d2%x' }).success).toBe(true);
    expect(statusBoardDismissRequestSchema.safeParse({ item_id: 'i'.repeat(64) }).success).toBe(true);
    expect(statusBoardDismissRequestSchema.safeParse({ item_id: 'i'.repeat(65) }).success).toBe(false);
    expect(statusBoardDismissRequestSchema.safeParse({ item_id: '' }).success).toBe(false);
    expect(statusBoardDismissRequestSchema.safeParse({ item_id: `a${String.fromCodePoint(0)}` }).success).toBe(false);
    expect(statusBoardDismissRequestSchema.safeParse({ item_id: String.fromCharCode(0xd800) }).success).toBe(false);
    expect(statusBoardDismissRequestSchema.safeParse({ item_id: 'x', extra: 1 }).success).toBe(false);
    expect(statusBoardDismissRequestSchema.safeParse({}).success).toBe(false);
  });

  it('SBD-AC-03 PUT 응답 = board + dismissed(상한 50, strict)', () => {
    expect(statusBoardPutResponseSchema.parse({ ...board, dismissed: [] }).dismissed).toEqual([]);
    expect(statusBoardPutResponseSchema.parse({ ...board, dismissed: ['run-1'] }).dismissed).toEqual(['run-1']);
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`);
    expect(statusBoardPutResponseSchema.safeParse({ ...board, dismissed: ids(STATUS_BOARD_DISMISSED_MAX) }).success).toBe(true);
    expect(statusBoardPutResponseSchema.safeParse({ ...board, dismissed: ids(STATUS_BOARD_DISMISSED_MAX + 1) }).success).toBe(false);
    expect(statusBoardPutResponseSchema.safeParse(board).success).toBe(false);
    expect(statusBoardPutResponseSchema.safeParse({ ...board, dismissed: [], extra: 1 }).success).toBe(false);
  });

  it('SBD-AC-06 예약 키 _dismissed는 PUT 본문·board·프레임에서 거부(strict)', () => {
    const reserved = [{ id: 'run-1', at: '2026-12-13T00:00:00.000Z' }];
    expect(statusBoardPutRequestSchema.safeParse({ ...request, _dismissed: reserved }).success).toBe(false);
    expect(statusBoardSchema.safeParse({ ...board, _dismissed: reserved }).success).toBe(false);
    expect(statusBoardUpdatedFrameSchema.safeParse({ type: 'status_board.updated', bot_user_id: ID, board: { ...board, _dismissed: reserved } }).success).toBe(false);
  });
});

describe('상태판 항목 「Orca에서 보기」(focus) 계약', () => {
  it('SBFOCUS-AC-12 상수: 대기 12초·봇당 대기 8건·요청당 대기자 8명·claim 120회/분, 결과 코드 집합', () => {
    expect([STATUS_BOARD_FOCUS_WAIT_MS, STATUS_BOARD_FOCUS_PENDING_MAX, STATUS_BOARD_FOCUS_WAITERS_MAX, STATUS_BOARD_FOCUS_CLAIMS_PER_MINUTE]).toEqual([12_000, 8, 8, 120]);
    expect(STATUS_BOARD_FOCUS_RESULTS).toEqual(['opened', 'ended', 'failed']);
    expect(STATUS_BOARD_FOCUS_OUTCOMES).toEqual(['opened', 'ended', 'failed', 'no_reply']);
  });

  it('SBFOCUS-AC-12 항목 focus 플래그는 true만 허용(없으면 통과, 상태 제한 없음)', () => {
    const one = (patch: Record<string, unknown>) => statusBoardPutRequestSchema.safeParse({ ...request, items: [{ ...item, ...patch }] }).success;
    expect(one({ focus: true })).toBe(true);
    expect(one({ focus: true, state: 'done' })).toBe(true);
    expect(one({})).toBe(true);
    for (const focus of [false, 'true', 1, null]) expect(one({ focus })).toBe(false);
    expect(statusBoardListResponseSchema.parse({ boards: [{ ...board, items: [{ ...item, focus: true }] }] }).boards[0]?.items[0]?.focus).toBe(true);
  });

  it('SBFOCUS-AC-12 사람 요청·응답 스키마 strict(item_id는 항목 id와 같은 형식)', () => {
    const ask = (body: unknown) => statusBoardFocusRequestSchema.safeParse(body).success;
    expect([ask({ item_id: 'run:#95d2%x' }), ask({ item_id: 'i'.repeat(64) })]).toEqual([true, true]);
    for (const bad of [{}, { item_id: '' }, { item_id: 'i'.repeat(65) }, { item_id: 1 }, { item_id: `a${String.fromCodePoint(0)}` }, { item_id: 'x', extra: 1 }]) expect(ask(bad)).toBe(false);
    const answer = (body: unknown) => statusBoardFocusResponseSchema.safeParse(body).success;
    for (const outcome of STATUS_BOARD_FOCUS_OUTCOMES) expect(answer({ outcome })).toBe(true);
    for (const bad of [{}, { outcome: 'ok' }, { outcome: 'opened', item_id: 'x' }]) expect(answer(bad)).toBe(false);
  });

  it('SBFOCUS-AC-12 봇 claim 응답·result 본문 스키마 strict(no_reply는 봇이 보낼 수 없음)', () => {
    const claim = (body: unknown) => statusBoardFocusClaimResponseSchema.safeParse(body).success;
    expect([claim({ request: null }), claim({ request: { request_id: ID, item_id: 'run-1', expires_in_ms: 2_000 } })]).toEqual([true, true]);
    const got = { request_id: ID, item_id: 'run-1', expires_in_ms: 2_000 };
    for (const bad of [{}, { request: { ...got, request_id: 'x' } }, { request: { ...got, handle: 'h' } }, { request: null, extra: 1 }]) expect(claim(bad)).toBe(false);
    const result = (body: unknown) => statusBoardFocusResultRequestSchema.safeParse(body).success;
    for (const outcome of STATUS_BOARD_FOCUS_RESULTS) expect(result({ request_id: ID, outcome })).toBe(true);
    for (const bad of [{ request_id: ID, outcome: 'no_reply' }, { request_id: 'x', outcome: 'opened' }, { outcome: 'opened' }, { request_id: ID }, { request_id: ID, outcome: 'opened', detail: 'x' }]) expect(result(bad)).toBe(false);
  });

  it('SBFOCUS-AC-12 claim 응답 expires_in_ms는 정수 1~12000만(누락·0·소수·상한 초과 거부)', () => {
    const claim = (patch: Record<string, unknown>) => statusBoardFocusClaimResponseSchema.safeParse({ request: { request_id: ID, item_id: 'run-1', ...patch } }).success;
    for (const expires_in_ms of [1, STATUS_BOARD_FOCUS_WAIT_MS]) expect(claim({ expires_in_ms })).toBe(true);
    expect(claim({})).toBe(false);
    for (const expires_in_ms of [0, -1, 1.5, STATUS_BOARD_FOCUS_WAIT_MS + 1, '2000', null]) expect(claim({ expires_in_ms })).toBe(false);
  });
});
