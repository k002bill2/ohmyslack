import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { LOG_CANARIES } from '../../../../tools/log-canaries.js';
import { STATUS_BOARD_DISMISS_TTL_MS, STATUS_BOARD_DISMISSED_MAX, statusBoardListResponseSchema, statusBoardPutResponseSchema, type StatusBoard, type StatusBoardPutRequest, type StatusBoardPutResponse, type WsServerFrame } from '../../src/shared.js';
import { as, req } from '../conversations/conv-int-harness.js';
import type { WsClient } from '../realtime/ws-int-harness.js';
import { boardBody, botCall, openWs, setupStboard, teardownStboard, type StboardContext } from './status-board-harness.js';

/** 상태판 항목 「확인」(dismiss) 서버 계약(TRD §2 `_dismissed`·§3 dismiss 라우트·PUT 응답·§5 상한, PRD FR-BOT-12, ADR-008 개정). 각 it 제목 = 수용 기준 ID(DEV_DESIGN 6-10-4). */
let ctx: StboardContext;

beforeAll(async () => {
  ctx = await setupStboard();
});

afterAll(async () => {
  await teardownStboard(ctx);
});

beforeEach(async () => {
  ctx.clock.now += 120_000;
  expect((await botCall(ctx, 'DELETE')).status).toBe(204);
});

type Item = StatusBoardPutRequest['items'][number];
const fail = (id: string, dismiss = true): Item => ({ id, state: 'failed', group: '실패', label: `실패 ${id}`, detail: '사유: 요약', ...(dismiss ? { dismiss: true as const } : {}) });
const twoItems = (): StatusBoardPutRequest => boardBody({ items: [fail('fail:#95d2%a'), fail('plain', false)] });
const A = 'fail:#95d2%a';

async function put(body: unknown): Promise<StatusBoardPutResponse> {
  const res = await botCall(ctx, 'PUT', body);
  expect(res.status).toBe(200);
  return statusBoardPutResponseSchema.parse(res.json);
}

async function dismiss(itemId: unknown, who: 'a' | 'b' = 'a', bot: string = ctx.bot.botUserId) {
  return req(ctx.app, 'POST', `/api/status-boards/${bot}/dismiss`, await as(ctx.app, who), { item_id: itemId });
}

async function list(): Promise<StatusBoard[]> {
  const res = await req(ctx.app, 'GET', '/api/status-boards', await as(ctx.app, 'a'));
  expect(res.statusCode).toBe(200);
  expect(res.body).not.toContain('_dismissed');
  return statusBoardListResponseSchema.parse(res.json()).boards;
}

async function storedDoc(): Promise<Record<string, unknown>> {
  const res = await ctx.schema.pool.query<{ doc: Record<string, unknown> }>('SELECT doc FROM status_boards WHERE bot_user_id = $1', [ctx.bot.botUserId]);
  return res.rows[0]?.doc ?? {};
}

type BoardFrame = Extract<WsServerFrame, { type: 'status_board.updated' }>;
const boardFrames = (ws: WsClient): BoardFrame[] => ws.frames.filter((f): f is BoardFrame => f.type === 'status_board.updated');

it('SBD-AC-01 dismiss 플래그가 있는 항목만 204, 없는 항목·남의 봇·없는 항목·상태판 없음은 같은 404', async () => {
  await put(twoItems());
  const extra = await ctx.botService.createBot({ displayName: 'Empty Bot', slug: `empty-${randomUUID().slice(0, 8)}` });
  const notFound = [await dismiss('plain'), await dismiss(A, 'b'), await dismiss('nope'), await dismiss(A, 'a', extra.botUserId), await dismiss(A, 'a', randomUUID())];
  // 같은 응답: 상태 404·code not_found·키 집합 동일(request_id만 요청마다 다르다).
  for (const res of notFound) expect([res.statusCode, res.json().error.code, Object.keys(res.json().error).sort()]).toEqual([404, 'not_found', ['code', 'request_id']]);
  expect((await list())[0]?.revision).toBe(1);
  // 판정 순서: 401(미인증) → 403(CSRF) → 400(본문·bot_user_id 형식) → 404 → 204.
  expect((await req(ctx.app, 'POST', `/api/status-boards/${ctx.bot.botUserId}/dismiss`, undefined, { item_id: A })).statusCode).toBe(401);
  const owner = await as(ctx.app, 'a');
  expect((await req(ctx.app, 'POST', `/api/status-boards/${ctx.bot.botUserId}/dismiss`, { ...owner, csrf: 'wrong' }, { item_id: A })).statusCode).toBe(403);
  for (const bad of [await dismiss(''), await dismiss('x'.repeat(65)), await dismiss(1), await dismiss(A, 'a', 'not-a-uuid'), await req(ctx.app, 'POST', `/api/status-boards/${ctx.bot.botUserId}/dismiss`, owner, { item_id: A, extra: 1 })]) {
    expect([bad.statusCode, bad.json().error.code]).toEqual([400, 'invalid_request']);
  }
  const ok = await dismiss(A, 'a', ctx.bot.botUserId.toUpperCase());
  expect([ok.statusCode, ok.body]).toEqual([204, '']);
  // 멱등: 이미 보류 중이면 204(변화 0).
  expect((await dismiss(A)).statusCode).toBe(204);
  expect((await list())[0]?.revision).toBe(2);
});

it('SBD-SEC-01 dismiss 본문 1 KiB 초과는 413 payload_too_large(본문 수신 단계라 401보다 먼저)', async () => {
  const url = `/api/status-boards/${ctx.bot.botUserId}/dismiss`;
  const big = { item_id: 'x'.repeat(1025) };
  const over = await req(ctx.app, 'POST', url, await as(ctx.app, 'a'), big);
  expect([over.statusCode, over.json().error.code]).toEqual([413, 'payload_too_large']);
  expect((await req(ctx.app, 'POST', url, undefined, big)).statusCode).toBe(413);
});

it('SBD-AC-02 dismiss 후 저장 문서·GET·프레임에서 그 항목이 빠지고 revision이 1 오른다(updated_at 불변, 프레임 1회)', async () => {
  const ws = await openWs(ctx, (await as(ctx.app, 'a')).token);
  const first = await put(twoItems());
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.board?.revision === 1);
  ctx.clock.now += 5_000;
  expect((await dismiss(A)).statusCode).toBe(204);
  const doc = await storedDoc();
  expect((doc.items as Item[]).map((i) => i.id)).toEqual(['plain']);
  expect(doc._dismissed).toEqual([{ id: A, at: new Date(ctx.clock.now).toISOString() }]);
  const [board] = await list();
  expect(board?.items.map((i) => i.id)).toEqual(['plain']);
  expect([board?.revision, board?.updated_at]).toEqual([2, first.updated_at]);
  const frame = await ws.waitFor((f) => f.type === 'status_board.updated' && f.board?.revision === 2);
  expect(frame).toEqual({ type: 'status_board.updated', bot_user_id: ctx.bot.botUserId, board });
  // 멱등 재요청은 프레임 0 — 배리어: 다음 내용 변경 프레임이 도착했을 때 프레임 revision = [1, 2, 3].
  expect((await dismiss(A)).statusCode).toBe(204);
  const changed = await put(boardBody({ title: '바뀜', items: [fail(A), fail('plain', false)] }));
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.board?.revision === changed.revision);
  expect(boardFrames(ws).map((f) => f.board?.revision)).toEqual([1, 2, 3]);
  expect(JSON.stringify(boardFrames(ws))).not.toContain('_dismissed');
});

it('SBD-AC-02 로그는 이벤트명만(item 문자열·label·detail 0)', async () => {
  const canary = LOG_CANARIES['body'] ?? '';
  expect(canary).not.toBe('');
  const id = canary.slice(0, 64);
  await put(boardBody({ items: [{ id, state: 'failed', group: canary.slice(0, 24), label: canary.slice(0, 120), detail: canary.slice(0, 200), dismiss: true }] }));
  const from = ctx.lines.length;
  expect((await dismiss(id)).statusCode).toBe(204);
  expect((await dismiss(id)).statusCode).toBe(204);
  expect((await dismiss(`${id.slice(0, 60)}none`)).statusCode).toBe(404);
  const lines = ctx.lines.slice(from);
  expect(lines.join('\n')).not.toContain(canary.slice(0, 24));
  const events = lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === 'status_board_dismiss');
  expect(events).toEqual([{ event: 'status_board_dismiss' }]);
});

it('SBD-AC-03 봇이 같은 항목을 다시 PUT해도 보류 중이면 저장되지 않고 응답 dismissed에 들어 있다', async () => {
  await put(twoItems());
  expect((await dismiss(A)).statusCode).toBe(204);
  const again = await put({ ...twoItems(), generated_at: '2026-12-13T00:00:09.000Z' });
  expect(again.items.map((i) => i.id)).toEqual(['plain']);
  expect(again.dismissed).toEqual([A]);
  // 거른 뒤 내용이 dismiss 직후와 같으므로 revision 불변.
  expect(again.revision).toBe(2);
  expect((await list())[0]?.items.map((i) => i.id)).toEqual(['plain']);
  expect((await storedDoc())._dismissed).toEqual([expect.objectContaining({ id: A })]);
});

it('SBD-AC-04 봇이 그 id를 빼고 PUT하면 보류에서 지워지고 다음 응답 dismissed에 없다', async () => {
  await put(twoItems());
  expect((await dismiss(A)).statusCode).toBe(204);
  const released = await put(boardBody({ items: [fail('plain', false)] }));
  expect(released.dismissed).toEqual([]);
  expect(released.revision).toBe(2);
  expect((await storedDoc())._dismissed).toBeUndefined();
  // 해제 뒤에는 같은 id가 다시 오면 새 항목으로 저장된다.
  const back = await put(twoItems());
  expect([back.items.map((i) => i.id), back.dismissed, back.revision]).toEqual([[A, 'plain'], [], 3]);
});

it('SBD-AC-05 보류는 24h 후 만료, 상한 50', async () => {
  await put(twoItems());
  expect((await dismiss(A)).statusCode).toBe(204);
  ctx.clock.now += STATUS_BOARD_DISMISS_TTL_MS - 1;
  expect((await put(twoItems())).dismissed).toEqual([A]);
  // 정각: 마지막으로 거르고 dismissed로 알린 뒤 보류에서 지운다(계약 순서 거르기 → 해제 → 만료).
  ctx.clock.now += 1;
  const expiring = await put(twoItems());
  expect([expiring.items.map((i) => i.id), expiring.dismissed]).toEqual([['plain'], [A]]);
  expect((await storedDoc())._dismissed).toBeUndefined();
  const expired = await put(twoItems());
  expect([expired.items.map((i) => i.id), expired.dismissed]).toEqual([[A, 'plain'], []]);
  // 상한: 보류 50개가 찬 상태에서 하나 더 확인하면 가장 오래된 것이 빠진다.
  const full = Array.from({ length: STATUS_BOARD_DISMISSED_MAX }, (_, i) => ({ id: `old-${i}`, at: new Date(ctx.clock.now - 1_000 + i).toISOString() }));
  await ctx.schema.pool.query("UPDATE status_boards SET doc = doc || jsonb_build_object('_dismissed', $2::jsonb) WHERE bot_user_id = $1", [ctx.bot.botUserId, JSON.stringify(full)]);
  expect((await dismiss(A)).statusCode).toBe(204);
  const kept = (await storedDoc())._dismissed as { id: string }[];
  expect(kept).toHaveLength(STATUS_BOARD_DISMISSED_MAX);
  expect([kept[0]?.id, kept.at(-1)?.id]).toEqual(['old-1', A]);
});

it('SBD-AC-06 예약 키는 어떤 읽기 응답에도 나오지 않고, 봇 PUT 본문의 예약 키는 400', async () => {
  const ws = await openWs(ctx, (await as(ctx.app, 'a')).token);
  const reserved = await botCall(ctx, 'PUT', { ...twoItems(), _dismissed: [{ id: A, at: new Date(ctx.clock.now).toISOString() }] });
  expect([reserved.status, reserved.json.error.code]).toEqual([400, 'invalid_request']);
  await put(twoItems());
  expect((await dismiss(A)).statusCode).toBe(204);
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.board?.revision === 2);
  const res = await botCall(ctx, 'PUT', twoItems());
  expect(JSON.stringify(res.json)).not.toContain('_dismissed');
  expect(Object.keys(res.json as object).sort()).toEqual(['bot_user_id', 'dismissed', 'generated_at', 'items', 'revision', 'title', 'updated_at']);
  await list();
  expect(JSON.stringify(boardFrames(ws))).not.toContain('_dismissed');
  expect((await storedDoc())._dismissed).toBeDefined();
  // DELETE는 보류도 함께 지운다.
  expect((await botCall(ctx, 'DELETE')).status).toBe(204);
  const fresh = await put(twoItems());
  expect([fresh.items.map((i) => i.id), fresh.dismissed, fresh.revision]).toEqual([[A, 'plain'], [], 1]);
});
