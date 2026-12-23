import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { LOG_CANARIES } from '../../../../tools/log-canaries.js';
import { STATUS_BOARD_BODY_MAX_BYTES, STATUS_BOARD_PUTS_PER_MINUTE, statusBoardListResponseSchema, statusBoardPutResponseSchema, type StatusBoard, type WsServerFrame } from '../../src/shared.js';
import { as, createChannel, req } from '../conversations/conv-int-harness.js';
import { http } from '../bots/bot-listener-harness.js';
import { connectedBot } from '../bots/bot-ws-harness.js';
import { subscribe, type WsClient } from '../realtime/ws-int-harness.js';
import { boardBody, botCall, openWs, setupStboard, teardownStboard, type StboardContext } from './status-board-harness.js';

/** 봇 상태판 서버 계약(TRD §2·§3·§4·§5 R3.42, PRD FR-BOT-12, ADR-008). 각 it 제목 = 수용 기준 ID(DEV_DESIGN 6-10). */
let ctx: StboardContext;

beforeAll(async () => {
  ctx = await setupStboard();
});

afterAll(async () => {
  await teardownStboard(ctx);
});

beforeEach(async () => {
  // 봇별 60초 버킷을 비우고 상태판을 지운다(테스트 간 독립).
  ctx.clock.now += 120_000;
  expect((await botCall(ctx, 'DELETE')).status).toBe(204);
});

const boardFrames = (ws: WsClient): Extract<WsServerFrame, { type: 'status_board.updated' }>[] =>
  ws.frames.filter((f): f is Extract<WsServerFrame, { type: 'status_board.updated' }> => f.type === 'status_board.updated');

async function list(email: 'a' | 'b'): Promise<StatusBoard[]> {
  const res = await req(ctx.app, 'GET', '/api/status-boards', await as(ctx.app, email));
  expect(res.statusCode).toBe(200);
  return statusBoardListResponseSchema.parse(res.json()).boards;
}

async function put(body: unknown = boardBody()): Promise<StatusBoard> {
  const res = await botCall(ctx, 'PUT', body);
  expect(res.status).toBe(200);
  // PUT 응답 = board + dismissed(이 파일의 항목에는 dismiss 플래그가 없으므로 항상 []).
  const { dismissed, ...board } = statusBoardPutResponseSchema.parse(res.json);
  expect(dismissed).toEqual([]);
  return board;
}

/** 한 봇의 버킷을 상한까지 채운다(모두 200). */
async function exhaustBucket(): Promise<void> {
  for (let i = 0; i < STATUS_BOARD_PUTS_PER_MINUTE; i += 1) await put();
}

it("FR-BOT-12 STBOARD-S-01 PUT 200 + owner GET에만 보인다", async () => {
  const board = await put();
  expect(board).toMatchObject({ bot_user_id: ctx.bot.botUserId, revision: 1, title: 'Jarvis 진행 현황' });
  expect(board.updated_at).toBe(new Date(ctx.clock.now).toISOString());
  // owner 판정은 봇 /me의 owner_user_id와 같은 출처다.
  const me = await http(ctx.botPort, 'GET', '/api/bot/v1/me', { authorization: `Bearer ${ctx.token}` });
  expect(me.json.owner_user_id).toBe(ctx.ids.a);
  expect(await list('a')).toEqual([board]);
});

it("STBOARD-S-02 다른 사람 GET은 빈 목록", async () => {
  await put();
  expect(await list('b')).toEqual([]);
  const res = await req(ctx.app, 'GET', '/api/status-boards', await as(ctx.app, 'b'));
  expect(res.json()).toEqual({ boards: [] });
  expect((await req(ctx.app, 'GET', '/api/status-boards')).statusCode).toBe(401);
});

it("STBOARD-S-03 봇 아닌 토큰·사람 세션으로 PUT 불가(사람 리스너 쓰기 = 항목 확인·Orca에서 보기 2개)", async () => {
  expect((await botCall(ctx, 'PUT', boardBody(), null)).status).toBe(401);
  expect((await botCall(ctx, 'PUT', boardBody(), 'omsb_not-a-real-token')).status).toBe(401);
  expect((await botCall(ctx, 'DELETE', undefined, null)).status).toBe(401);
  const owner = await as(ctx.app, 'a');
  expect((await req(ctx.app, 'PUT', '/api/bot/v1/status-board', owner, boardBody())).statusCode).toBe(404);
  expect((await req(ctx.app, 'PUT', '/api/status-boards', owner, boardBody())).statusCode).toBe(404);
  expect((await req(ctx.app, 'DELETE', '/api/status-boards', owner)).statusCode).toBe(404);
  // 사람 리스너 = GET + 항목 확인(dismiss, ADR-008 §7)·Orca에서 보기(focus, §8) 2개, 봇 리스너 = PUT/DELETE + focus claim/result(GET 목록 0).
  const mainRoutes = ctx.app.accessRoutes.filter((r) => r.url.includes('status-board')).map((r) => `${r.method} ${r.url} ${r.access}`);
  expect(mainRoutes.sort()).toEqual(['GET /api/status-boards account', 'HEAD /api/status-boards account', 'POST /api/status-boards/:bot_user_id/dismiss account', 'POST /api/status-boards/:bot_user_id/focus account']);
  const botRoutes = (ctx.botApp.botAccessRoutes ?? []).filter((r) => r.url.includes('status-board')).map((r) => `${r.method} ${r.url}`);
  expect(botRoutes.sort()).toEqual(['DELETE /api/bot/v1/status-board', 'POST /api/bot/v1/status-board/focus/claim', 'POST /api/bot/v1/status-board/focus/result', 'PUT /api/bot/v1/status-board']);
  expect((await http(ctx.botPort, 'GET', '/api/bot/v1/status-boards', { authorization: `Bearer ${ctx.token}` })).status).toBe(404);
  expect(await list('a')).toEqual([]);
});

it("STBOARD-S-04 스키마 위반 400·51개 400·본문 상한 413", async () => {
  const invalid: unknown[] = [
    { items: [], generated_at: '2026-12-13T00:00:00.000Z' },
    { ...boardBody(), extra: 1 },
    boardBody({ title: '' }),
    boardBody({ items: [{ id: 'x', state: 'running', group: 'g', label: 'l'.repeat(121) }] }),
    boardBody({ items: [{ id: 'x', state: 'unknown' as 'running', group: 'g', label: 'l' }] }),
    boardBody({ items: [{ id: 'x', state: 'done', group: 'g', label: 'l', link: { conversation_id: 'not-uuid' } }] }),
    boardBody({ generated_at: '어제' }),
  ];
  for (const body of invalid) {
    const res = await botCall(ctx, 'PUT', body);
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('invalid_request');
  }
  const many = Array.from({ length: 51 }, (_, i) => ({ id: `r${i}`, state: 'done' as const, group: '최근 종결', label: `항목 ${i}` }));
  expect(Buffer.byteLength(JSON.stringify(boardBody({ items: many })))).toBeLessThan(STATUS_BOARD_BODY_MAX_BYTES);
  const fiftyOne = await botCall(ctx, 'PUT', boardBody({ items: many }));
  expect([fiftyOne.status, fiftyOne.json.error.code]).toEqual([400, 'invalid_request']);
  expect((await put(boardBody({ items: many.slice(0, 50) }))).items).toHaveLength(50);
  const big = JSON.stringify({ ...boardBody(), pad: 'x'.repeat(STATUS_BOARD_BODY_MAX_BYTES) });
  const tooLarge = await botCall(ctx, 'PUT', big);
  expect([tooLarge.status, tooLarge.json.error.code]).toEqual([413, 'payload_too_large']);
  expect((await list('a'))[0]?.items).toHaveLength(50);
});

it("STBOARD-S-05 link 대화에 봇 미참여 400(없는 uuid와 같은 응답)", async () => {
  const owner = await as(ctx.app, 'a');
  const channel = await createChannel(ctx.app, owner, `stboard-${randomUUID().slice(0, 8)}`);
  const linked = (conversationId: string) => boardBody({ items: [{ id: 'q', state: 'attention', group: '요청', label: '확인 필요', link: { conversation_id: conversationId } }] });
  const notMember = await botCall(ctx, 'PUT', linked(channel));
  const missing = await botCall(ctx, 'PUT', linked(randomUUID()));
  expect(notMember.status).toBe(400);
  expect(notMember.json.error.code).toBe('status_board_link_invalid');
  expect([missing.status, missing.json.error.code]).toEqual([notMember.status, notMember.json.error.code]);
  expect(await list('a')).toEqual([]);
  // 봇이 활성 멤버인 대화(owner–봇 DM)는 통과. message_id는 형식만 검증(존재 확인 0).
  const ok = await put(boardBody({ items: [{ id: 'q', state: 'attention', group: '요청', label: '확인 필요', link: { conversation_id: ctx.bot.dmConversationId, message_id: randomUUID() } }] }));
  expect(ok.items[0]?.link?.conversation_id).toBe(ctx.bot.dmConversationId);
});

it("STBOARD-S-06 레이트리밋 429 + Retry-After", async () => {
  await exhaustBucket();
  const limited = await botCall(ctx, 'PUT', boardBody({ title: '바뀐 제목' }));
  expect(limited.status).toBe(429);
  expect(limited.json.error.code).toBe('status_board_rate_limited');
  expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  expect((await list('a'))[0]?.title).toBe('Jarvis 진행 현황');
  // 창이 지나면 다시 허용된다.
  ctx.clock.now += 61_000;
  expect((await put(boardBody({ title: '바뀐 제목' }))).title).toBe('바뀐 제목');
});

it("STBOARD-S-07 내용 불변 PUT은 revision 불변·프레임 0·updated_at 갱신", async () => {
  const ws = await openWs(ctx, (await as(ctx.app, 'a')).token);
  const first = await put();
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.board?.revision === first.revision);
  ctx.clock.now += 5_000;
  // 키 순서·generated_at만 다른 같은 내용 → 불변.
  const same = await put({ generated_at: '2026-12-13T00:00:05.000Z', items: [{ label: '작업 하나', group: '레인', state: 'running', id: 'run-1' }], title: 'Jarvis 진행 현황' });
  expect(same.revision).toBe(first.revision);
  expect(same.generated_at).toBe(first.generated_at);
  expect(Date.parse(same.updated_at)).toBe(Date.parse(first.updated_at) + 5_000);
  expect((await list('a'))[0]).toEqual(same);
  // 배리어: 내용 변경 프레임이 도착했을 때 불변 PUT 프레임은 0이어야 한다(연결별 직렬 큐).
  const changed = await put(boardBody({ title: '새 제목' }));
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.board?.revision === changed.revision);
  expect(boardFrames(ws).map((f) => f.board?.revision)).toEqual([first.revision, changed.revision]);
});

it("STBOARD-S-08 내용 변경은 revision+1·owner 사람 연결에만 프레임 1회", async () => {
  const ownerSession = await as(ctx.app, 'a');
  const ws1 = await openWs(ctx, ownerSession.token);
  const ws2 = await openWs(ctx, (await as(ctx.app, 'a')).token);
  const other = await openWs(ctx, (await as(ctx.app, 'b')).token);
  const botWs = await connectedBot(ctx.botPort, ctx.token);
  ctx.clients.push(botWs);
  const first = await put();
  const second = await put(boardBody({ items: [{ id: 'run-1', state: 'done', group: '레인', label: '작업 하나', ended_at: '2026-12-13T00:01:00.000Z' }] }));
  expect(second.revision).toBe(first.revision + 1);
  for (const ws of [ws1, ws2]) {
    await ws.waitFor((f) => f.type === 'status_board.updated' && f.board?.revision === second.revision);
    expect(boardFrames(ws)).toEqual([
      { type: 'status_board.updated', bot_user_id: ctx.bot.botUserId, board: first },
      { type: 'status_board.updated', bot_user_id: ctx.bot.botUserId, board: second },
    ]);
  }
  // 배리어: 큐에 뒤따르는 구독 응답(다른 사용자 = 비멤버 not_found, 봇 = DM ACK)이 온 뒤에도 상태판 프레임 0.
  await subscribe(other, ctx.bot.dmConversationId);
  await subscribe(botWs, ctx.bot.dmConversationId);
  expect(boardFrames(other)).toEqual([]);
  expect(boardFrames(botWs)).toEqual([]);
});

it("STBOARD-S-09 DELETE 204 멱등 + 프레임 board:null", async () => {
  const ws = await openWs(ctx, (await as(ctx.app, 'a')).token);
  const board = await put();
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.board !== null);
  const del = await botCall(ctx, 'DELETE');
  expect([del.status, del.json]).toEqual([204, undefined]);
  expect(await ws.waitFor((f) => f.type === 'status_board.updated' && f.board === null)).toEqual({ type: 'status_board.updated', bot_user_id: ctx.bot.botUserId, board: null });
  expect(await list('a')).toEqual([]);
  expect((await botCall(ctx, 'DELETE')).status).toBe(204);
  const again = await put();
  expect(again.revision).toBe(1);
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.board !== null && boardFrames(ws).indexOf(f) > 1);
  expect(boardFrames(ws).map((f) => (f.board === null ? null : f.board.revision))).toEqual([board.revision, null, again.revision]);
});

it("STBOARD-S-10 봇 비활성·삭제 후 GET에서 제외", async () => {
  const pool = ctx.schema.pool;
  const extra = await ctx.botService.createBot({ displayName: 'Second Bot', slug: 'second-bot' });
  const extraToken = (await ctx.botService.issueToken(extra.botUserId, 'adapter')).token;
  await put();
  expect((await botCall(ctx, 'PUT', boardBody({ title: '둘째' }), extraToken)).status).toBe(200);
  expect((await list('a')).map((b) => b.bot_user_id)).toEqual([ctx.bot.botUserId, extra.botUserId].sort());
  // 비활성화 트랜잭션이 행을 지운다.
  await ctx.botService.disableBot(extra.botUserId);
  const rows = await pool.query('SELECT 1 FROM status_boards WHERE bot_user_id = $1', [extra.botUserId]);
  expect(rows.rowCount).toBe(0);
  expect((await list('a')).map((b) => b.bot_user_id)).toEqual([ctx.bot.botUserId]);
  // 읽기 필터: 행이 남은 비활성 봇(CLI 밖 수동 비활성화)도 GET에서 제외.
  await pool.query('INSERT INTO status_boards (bot_user_id, doc, revision, updated_at) VALUES ($1, $2::jsonb, 1, now())', [extra.botUserId, JSON.stringify(boardBody())]);
  expect((await list('a')).map((b) => b.bot_user_id)).toEqual([ctx.bot.botUserId]);
  // 실삭제: users 행 삭제 시 FK CASCADE로 함께 삭제.
  const ghost = randomUUID();
  await pool.query("INSERT INTO users (id, email_norm, display_name, password_hash, status, kind) VALUES ($1, $2, 'Ghost', NULL, 'active', 'bot')", [ghost, `ghost-${ghost}@bot.invalid`]);
  await pool.query('INSERT INTO status_boards (bot_user_id, doc, revision, updated_at) VALUES ($1, $2::jsonb, 1, now())', [ghost, JSON.stringify(boardBody())]);
  await pool.query('DELETE FROM users WHERE id = $1', [ghost]);
  expect((await pool.query('SELECT 1 FROM status_boards WHERE bot_user_id = $1', [ghost])).rowCount).toBe(0);
});

it("STBOARD-S-11 로그에 label 원문 0", async () => {
  const canary = LOG_CANARIES['body'] ?? '';
  expect(canary).not.toBe('');
  const from = ctx.lines.length;
  await put(boardBody({ title: canary, items: [{ id: canary, state: 'failed', group: canary.slice(0, 24), label: canary, detail: canary }] }));
  expect((await botCall(ctx, 'PUT', boardBody({ title: canary, items: [{ id: 'x', state: 'done', group: 'g', label: `${canary}${'x'.repeat(120)}` }] }))).status).toBe(400);
  await list('a');
  expect((await botCall(ctx, 'DELETE')).status).toBe(204);
  const lines = ctx.lines.slice(from);
  expect(lines.join('\n')).not.toContain(canary);
  expect(lines.join('\n')).not.toContain(canary.slice(0, 24));
  const put200 = lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === 'status_board_put');
  expect(put200).toHaveLength(1);
  expect(Object.keys(put200[0] ?? {}).sort()).toEqual(['byte_size', 'event']);
});

it("STBOARD-S-12 판정 순서 401→413→400→429→400(link)", async () => {
  const big = JSON.stringify({ ...boardBody(), pad: 'x'.repeat(STATUS_BOARD_BODY_MAX_BYTES) });
  const badLink = boardBody({ items: [{ id: 'q', state: 'waiting', group: '요청', label: '대기', link: { conversation_id: randomUUID() } }] });
  // 401: 미인증이면 본문 상한보다 먼저.
  expect((await botCall(ctx, 'PUT', big, null)).status).toBe(401);
  // 413: 인증 뒤 본문 상한이 스키마보다 먼저.
  expect((await botCall(ctx, 'PUT', big)).status).toBe(413);
  await exhaustBucket();
  // 400(스키마): 버킷이 찼어도 스키마 위반이 먼저(버킷 미소비).
  const schema = await botCall(ctx, 'PUT', { title: 'x' });
  expect([schema.status, schema.json.error.code]).toEqual([400, 'invalid_request']);
  // 429: link 판정보다 먼저.
  const limited = await botCall(ctx, 'PUT', badLink);
  expect([limited.status, limited.json.error.code]).toEqual([429, 'status_board_rate_limited']);
  ctx.clock.now += 61_000;
  const link = await botCall(ctx, 'PUT', badLink);
  expect([link.status, link.json.error.code]).toEqual([400, 'status_board_link_invalid']);
});

it("STBOARD-S-13 푸시·sync·conversation_changes 변화 0", async () => {
  const pool = ctx.schema.pool;
  const counts = async () =>
    (
      await pool.query<{ changes: number; messages: number; push: number }>(
        'SELECT (SELECT count(*)::int FROM conversation_changes) AS changes, (SELECT count(*)::int FROM messages) AS messages, (SELECT count(*)::int FROM push_subscriptions) AS push',
      )
    ).rows[0];
  let created = 0;
  const off = ctx.app.messageEvents.on('created', () => {
    created += 1;
  });
  const before = await counts();
  const owner = await as(ctx.app, 'a');
  const syncBefore = await req(ctx.app, 'GET', '/api/sync?after=0', owner);
  await put();
  await put(boardBody({ title: '변경' }));
  expect((await botCall(ctx, 'DELETE')).status).toBe(204);
  const syncAfter = await req(ctx.app, 'GET', '/api/sync?after=0', owner);
  off();
  expect(await counts()).toEqual(before);
  expect(created).toBe(0);
  expect([syncAfter.statusCode, syncAfter.json()]).toEqual([syncBefore.statusCode, syncBefore.json()]);
});

it("STBOARD-S-14 NUL·짝 없는 서로게이트 문자열 400(버킷 미소비)", async () => {
  const nul = String.fromCodePoint(0);
  const lone = String.fromCharCode(0xd800);
  for (const label of [`앞${nul}뒤`, `앞${lone}뒤`]) {
    const res = await botCall(ctx, 'PUT', boardBody({ items: [{ id: 'x', state: 'running', group: 'g', label }] }));
    expect([res.status, res.json.error.code]).toEqual([400, 'invalid_request']);
  }
  const title = await botCall(ctx, 'PUT', boardBody({ title: `제목${nul}` }));
  expect([title.status, title.json.error.code]).toEqual([400, 'invalid_request']);
  // 버킷 미소비: 거절 3건 뒤에도 상한(30회)까지 모두 200.
  await exhaustBucket();
  expect(await list('a')).toHaveLength(1);
});
