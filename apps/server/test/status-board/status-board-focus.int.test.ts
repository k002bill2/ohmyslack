import { randomUUID } from 'node:crypto';
import { Agent, request as httpRequest, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { LOG_CANARIES } from '../../../../tools/log-canaries.js';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { redact } from '../../src/modules/ops/logger.js';
import type { StatusBoardStore } from '../../src/modules/status-board/index.js';
import {
  STATUS_BOARD_FOCUS_CLAIMS_PER_MINUTE,
  STATUS_BOARD_FOCUS_PENDING_MAX,
  STATUS_BOARD_FOCUS_RESULTS,
  STATUS_BOARD_FOCUS_WAIT_MS,
  statusBoardFocusClaimResponseSchema,
  statusBoardFocusResponseSchema,
  type StatusBoardFocusClaim,
  type StatusBoardPutRequest,
} from '../../src/shared.js';
import type { Session } from '../auth/members-int-harness.js';
import { http, type HttpResult } from '../bots/bot-listener-harness.js';
import { as, req } from '../conversations/conv-int-harness.js';
import { ORIGIN } from '../support/auth-app.js';
import { boardBody, botCall, setupStboard, teardownStboard, type StboardContext } from './status-board-harness.js';

/**
 * 상태판 항목 「Orca에서 보기」(focus) 서버 계약(TRD R3.51, PRD FR-BOT-12, ADR-008 §8). 각 it 제목 = 수용 기준 ID(DEV_DESIGN 6-10-5).
 * 사람 POST는 실제 소켓으로 보낸다(연결 끊김·종료는 inject로 재현되지 않는다).
 */
interface Hooks {
  /** owner 상태판 조회(사람 POST의 항목 판정) 직전. */
  beforeList?: () => Promise<void>;
  /** claim·result의 봇 활성·토큰 재확인 직전(토큰 가드 통과 뒤). */
  beforeActiveCheck?: (botUserId: string) => Promise<void>;
}

let ctx: StboardContext;
let owner: Session;
let hooks: Hooks = {};
/** 항목 판정까지 끝난(대기 등록 또는 거절된) 사람 POST 수. */
let judged = 0;

const hooked = (store: StatusBoardStore): StatusBoardStore => ({
  ...store,
  async listForOwner(userId) {
    await hooks.beforeList?.();
    const rows = await store.listForOwner(userId);
    // 서비스가 이어서 등록하는 마이크로태스크가 모두 끝난 뒤에 센다.
    setImmediate(() => (judged += 1));
    return rows;
  },
  async whileTokenLive(bot, run) {
    await hooks.beforeActiveCheck?.(bot.botUserId);
    return store.whileTokenLive(bot, run);
  },
});

beforeAll(async () => {
  ctx = await setupStboard({ wrapStore: hooked });
});

afterAll(async () => {
  await teardownStboard(ctx);
});

type Item = StatusBoardPutRequest['items'][number];
const lane = (id: string, patch: Partial<Item> = {}): Item => ({ id, state: 'running', group: '레인', label: `레인 ${id}`, focus: true, ...patch });
const A = 'run:#95d2%a';
const LANES = Array.from({ length: STATUS_BOARD_FOCUS_PENDING_MAX + 1 }, (_, i) => `lane-${i}`);

beforeEach(async () => {
  hooks = {};
  ctx.clock.now += 120_000;
  owner = await as(ctx.app, 'a');
  const items = [lane(A), ...LANES.map((id) => lane(id)), { ...lane('queued'), state: 'queued' as const }, { id: 'plain', state: 'running' as const, group: '레인', label: '플래그 없음' }];
  expect((await botCall(ctx, 'PUT', boardBody({ items }))).status).toBe(200);
  judged = 0;
});

async function until(what: string, check: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`시간 초과: ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

const focusPath = (bot = ctx.bot.botUserId): string => `/api/status-boards/${bot}/focus`;
const mainPort = (c: StboardContext = ctx): number => Number(new URL(c.base).port);
const humanHeaders = (session: Session): Record<string, string> => ({ origin: ORIGIN, cookie: `${SESSION_COOKIE}=${session.token}`, 'x-csrf-token': session.csrf });
const focus = (itemId: string): Promise<HttpResult> => http(mainPort(), 'POST', focusPath(), humanHeaders(owner), { item_id: itemId });

/** 사람 POST를 보내고 서버가 대기에 올릴 때까지 기다린다. */
async function waiting(itemId: string): Promise<{ readonly reply: Promise<HttpResult> }> {
  const before = judged;
  const reply = focus(itemId);
  await until('대기 등록', () => judged > before);
  return { reply };
}

const bearer = (token = ctx.token): Record<string, string> => ({ authorization: `Bearer ${token}` });
const claimRaw = (token = ctx.token): Promise<HttpResult> => http(ctx.botPort, 'POST', '/api/bot/v1/status-board/focus/claim', bearer(token));
const result = (body: unknown, token = ctx.token): Promise<HttpResult> => http(ctx.botPort, 'POST', '/api/bot/v1/status-board/focus/result', bearer(token), body);

async function claim(token = ctx.token): Promise<StatusBoardFocusClaim | null> {
  const res = await claimRaw(token);
  expect(res.status).toBe(200);
  return statusBoardFocusClaimResponseSchema.parse(res.json).request;
}

async function claimed(itemId: string): Promise<StatusBoardFocusClaim> {
  const got = await claim();
  expect(got?.item_id).toBe(itemId);
  if (got === null) throw new Error('claim 없음');
  return got;
}

const outcomeOf = (res: HttpResult): [number, string] => [res.status, statusBoardFocusResponseSchema.parse(res.json).outcome];
const errorOf = (res: { status: number; json: any }): [number, string, string[]] => [res.status, res.json.error.code, Object.keys(res.json.error).sort()]; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOT_FOUND = [404, 'not_found', ['code', 'request_id']];

async function extraBot(): Promise<{ readonly id: string; readonly token: string; readonly tokenId: string }> {
  const bot = await ctx.botService.createBot({ displayName: 'Extra Bot', slug: `extra-${randomUUID().slice(0, 8)}` });
  return { id: bot.botUserId, ...(await ctx.botService.issueToken(bot.botUserId, 'adapter')) };
}

/** 응답을 기다리다 끊을 수 있는 사람 POST. serverClosed = 서버 쪽 응답 소켓이 닫힘. */
function droppable(itemId: string): { readonly drop: (how?: 'destroy' | 'end') => void; readonly serverClosed: () => boolean } {
  let closed = false;
  ctx.app.server.once('request', (_request: unknown, response: ServerResponse) => response.once('close', () => (closed = true)));
  const body = JSON.stringify({ item_id: itemId });
  const port = mainPort();
  const client = httpRequest({ host: '127.0.0.1', port, method: 'POST', path: focusPath(), agent: false, headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...humanHeaders(owner) } });
  client.on('error', () => undefined);
  client.end(body);
  return { drop: (how = 'destroy') => void (how === 'end' ? client.socket?.end() : client.destroy()), serverClosed: () => closed };
}

it('SBFOCUS-AC-01 opened·ended·failed가 각각 기다리던 POST의 응답이 된다', async () => {
  for (const outcome of STATUS_BOARD_FOCUS_RESULTS) {
    const { reply } = await waiting(A);
    const got = await claimed(A);
    const sent = await result({ request_id: got.request_id, outcome });
    expect([sent.status, sent.json]).toEqual([204, undefined]);
    expect(outcomeOf(await reply)).toEqual([200, outcome]);
  }
});

it('SBFOCUS-AC-03 만료된 요청은 claim되지 않고 만료 뒤 result는 404, POST는 no_reply', async () => {
  const unclaimed = await waiting(A);
  ctx.clock.now += STATUS_BOARD_FOCUS_WAIT_MS;
  expect(await claim()).toBeNull();
  expect(outcomeOf(await unclaimed.reply)).toEqual([200, 'no_reply']);
  const taken = await waiting(A);
  const got = await claimed(A);
  ctx.clock.now += STATUS_BOARD_FOCUS_WAIT_MS;
  expect(errorOf(await result({ request_id: got.request_id, outcome: 'opened' }))).toEqual(NOT_FOUND);
  expect(outcomeOf(await taken.reply)).toEqual([200, 'no_reply']);
});

it('SBFOCUS-AC-03 claim의 expires_in_ms = claim 순간의 남은 수명(갓 만든 요청 12000, 10초 뒤 2000)', async () => {
  for (const [elapsed, left] of [[0, 12_000], [10_000, 2_000]] as const) {
    const { reply } = await waiting(A);
    ctx.clock.now += elapsed;
    const got = await claimed(A);
    expect(got.expires_in_ms).toBe(left);
    expect((await result({ request_id: got.request_id, outcome: 'opened' })).status).toBe(204);
    expect(outcomeOf(await reply)).toEqual([200, 'opened']);
  }
});

it('SBFOCUS-AC-04 owner 아님·다른 봇·상태판 없음·항목 없음·focus 없음·running 아님·비활성 봇은 모두 같은 404', async () => {
  const [empty, disabled] = [await extraBot(), await extraBot()];
  expect((await botCall(ctx, 'PUT', boardBody({ items: [lane(A)] }), disabled.token)).status).toBe(200);
  await ctx.botService.disableBot(disabled.id);
  // CLI 밖에서 행만 남은 비활성 봇도 같은 404(읽기 필터).
  await ctx.schema.pool.query('INSERT INTO status_boards (bot_user_id, doc, revision, updated_at) VALUES ($1, $2::jsonb, 1, now())', [disabled.id, JSON.stringify(boardBody({ items: [lane(A)] }))]);
  // b는 다른 워크스페이스의 owner지만 이 봇의 owner는 아니다.
  const otherWorkspace = randomUUID();
  await ctx.schema.pool.query("INSERT INTO workspaces (id, name, created_at) VALUES ($1, 'Other', now())", [otherWorkspace]);
  await ctx.schema.pool.query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')", [otherWorkspace, ctx.ids.b]);
  const ask = async (itemId: string, bot = ctx.bot.botUserId, session = owner) => {
    const res = await req(ctx.app, 'POST', focusPath(bot), session, { item_id: itemId });
    return errorOf({ status: res.statusCode, json: res.json() });
  };
  const answers = [await ask(A, undefined, await as(ctx.app, 'b')), await ask(A, empty.id), await ask(A, randomUUID()), await ask(A, disabled.id), await ask('nope'), await ask('plain'), await ask('queued')];
  await ctx.schema.pool.query('DELETE FROM workspace_members WHERE workspace_id = $1', [otherWorkspace]);
  await ctx.schema.pool.query('DELETE FROM workspaces WHERE id = $1', [otherWorkspace]);
  for (const answer of answers) expect(answer).toEqual(NOT_FOUND);
  expect(await claim()).toBeNull();
});

it('SBFOCUS-AC-05 판정 순서 403(Origin) → 413 → 401 → 403(CSRF) → 400', async () => {
  const send = async (session: Session | undefined, body: Record<string, unknown>, bot = ctx.bot.botUserId) => {
    const res = await req(ctx.app, 'POST', focusPath(bot), session, body);
    return [res.statusCode, res.json().error.code];
  };
  const big = { item_id: 'x'.repeat(1025) };
  expect(await send(undefined, big)).toEqual([413, 'payload_too_large']);
  expect(await send(owner, big)).toEqual([413, 'payload_too_large']);
  expect(await send(undefined, { item_id: A })).toEqual([401, 'unauthenticated']);
  expect(await send({ ...owner, csrf: 'wrong' }, { item_id: A })).toEqual([403, 'csrf_rejected']);
  // Origin은 본문 수신 전에 본다 — 큰 본문이어도 413이 아니라 403.
  for (const body of [{ item_id: A }, big]) {
    const crossOrigin = await http(mainPort(), 'POST', focusPath(), { ...humanHeaders(owner), origin: 'https://evil.test' }, body);
    expect([crossOrigin.status, crossOrigin.json.error.code]).toEqual([403, 'origin_rejected']);
  }
  for (const bad of [{}, { item_id: '' }, { item_id: 'x'.repeat(65) }, { item_id: 1 }, { item_id: A, extra: 1 }]) expect(await send(owner, bad)).toEqual([400, 'invalid_request']);
  expect(await send(owner, { item_id: A }, 'not-a-uuid')).toEqual([400, 'invalid_request']);
  expect(await claim()).toBeNull();
});

it('SBFOCUS-AC-05 봇 result 판정: 토큰 없음 401, 본문 초과 413, 스키마 위반 400', async () => {
  const path = '/api/bot/v1/status-board/focus/';
  const big = { request_id: randomUUID(), outcome: 'opened', pad: 'x'.repeat(1025) };
  for (const url of [`${path}claim`, `${path}result`]) expect((await http(ctx.botPort, 'POST', url, {}, big)).status).toBe(401);
  expect((await result(big)).json.error.code).toBe('payload_too_large');
  for (const bad of [{}, { request_id: 'x', outcome: 'opened' }, { request_id: randomUUID(), outcome: 'no_reply' }, { request_id: randomUUID(), outcome: 'opened', extra: 1 }]) {
    const res = await result(bad);
    expect([res.status, res.json.error.code]).toEqual([400, 'invalid_request']);
  }
});

it('SBFOCUS-AC-05 봇 claim은 본문·Content-Type 없이만: 빈 JSON 본문 400, 1 KiB 초과 413, 다른 형식 415 — 요청은 소비되지 않는다', async () => {
  const { reply } = await waiting(A);
  const send = async (type: string, body?: Buffer): Promise<[number, string]> => {
    const res = await http(ctx.botPort, 'POST', '/api/bot/v1/status-board/focus/claim', { ...bearer(), 'content-type': type }, body);
    return [res.status, res.json?.error?.code];
  };
  expect(await send('application/json')).toEqual([400, 'invalid_request']);
  expect(await send('application/json', Buffer.from(JSON.stringify({ pad: 'x'.repeat(1025) })))).toEqual([413, 'payload_too_large']);
  expect(await send('application/xml', Buffer.from('<a/>'))).toEqual([415, 'unsupported_media_type']);
  const got = await claimed(A);
  expect((await result({ request_id: got.request_id, outcome: 'opened' })).status).toBe(204);
  expect(outcomeOf(await reply)).toEqual([200, 'opened']);
});

it('SBFOCUS-AC-06 같은 항목을 동시에 2번 누르면 claim은 1건, 두 POST가 같은 결과', async () => {
  const replies = [focus(A), focus(A)];
  await until('두 요청 등록', () => judged === 2);
  const got = await claimed(A);
  expect(await claim()).toBeNull();
  expect((await result({ request_id: got.request_id.toUpperCase(), outcome: 'opened' })).status).toBe(204);
  expect((await Promise.all(replies)).map(outcomeOf)).toEqual([[200, 'opened'], [200, 'opened']]);
});

it('SBFOCUS-AC-07 연결이 끊긴 미수거 요청은 claim되지 않는다(실제 소켓) — 다른 사람이 기다리면 유지', async () => {
  const lone = droppable(A);
  await until('대기 등록', () => judged === 1);
  // 대조: 본문을 다 읽은 것은 끊김이 아니다 — 연결이 살아 있으면 claim된다(아래 두 번째 구간).
  expect(lone.serverClosed()).toBe(false);
  lone.drop();
  await until('서버 쪽 소켓 닫힘', lone.serverClosed);
  expect(await claim()).toBeNull();

  const dropped = droppable(A);
  await until('대기 등록', () => judged === 2);
  const { reply } = await waiting(A);
  dropped.drop();
  await until('서버 쪽 소켓 닫힘', dropped.serverClosed);
  const got = await claimed(A);
  expect((await result({ request_id: got.request_id, outcome: 'ended' })).status).toBe(204);
  expect(outcomeOf(await reply)).toEqual([200, 'ended']);
});

it('SBFOCUS-AC-07 항목 판정(DB 조회) 중에 끊긴 요청은 대기에 오르지 않는다', async () => {
  let release = (): void => undefined;
  let entered = false;
  hooks.beforeList = () => {
    entered = true;
    return new Promise<void>((resolve) => (release = resolve));
  };
  const lone = droppable(A);
  await until('판정 진입', () => entered);
  lone.drop();
  await until('서버 쪽 소켓 닫힘', lone.serverClosed);
  release();
  await until('판정 끝', () => judged === 1);
  expect(await claim()).toBeNull();
});

it('SBFOCUS-AC-07 인증(preHandler) 중에 끊긴 요청은 대기에 오르지 않는다', async () => {
  for (const how of ['destroy', 'end'] as const) {
    judged = 0;
    const locker = await ctx.schema.pool.connect();
    try {
      // 세션 조회를 막아 인증이 끝나기 전에 멈춘다(행 잠금은 SELECT를 막지 않아 테이블 잠금).
      await locker.query('BEGIN');
      await locker.query('LOCK TABLE sessions IN ACCESS EXCLUSIVE MODE');
      const pid = (await locker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid;
      const lone = droppable(A);
      const deadline = Date.now() + 3_000;
      let blocked = false;
      // pg_stat_activity는 트랜잭션 안에서 첫 조회로 고정되므로 잠근 연결이 아닌 다른 연결로 본다.
      while (!blocked && Date.now() < deadline) {
        blocked = (await ctx.schema.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).rows.length > 0;
      }
      expect([blocked, judged]).toEqual([true, 0]);
      lone.drop(how);
      await until('서버 쪽 소켓 닫힘', lone.serverClosed);
      expect(judged).toBe(0);
    } finally {
      await locker.query('ROLLBACK');
      locker.release();
    }
    await until('판정 끝', () => judged === 1);
    expect(await claim()).toBeNull();
  }
});

it('SBFOCUS-AC-08 9번째 대기는 429 + Retry-After, claim 121번째도 429', async () => {
  const waits = [];
  for (const id of LANES.slice(0, STATUS_BOARD_FOCUS_PENDING_MAX)) waits.push(await waiting(id));
  const over = await focus(LANES[STATUS_BOARD_FOCUS_PENDING_MAX] ?? '');
  expect([over.status, over.json.error.code, over.headers['retry-after']]).toEqual([429, 'status_board_rate_limited', '12']);
  // 오래된 것부터 1건씩.
  for (const [i, { reply }] of waits.entries()) {
    const got = await claimed(LANES[i] ?? '');
    expect((await result({ request_id: got.request_id, outcome: 'opened' })).status).toBe(204);
    expect(outcomeOf(await reply)).toEqual([200, 'opened']);
  }
  for (let i = STATUS_BOARD_FOCUS_PENDING_MAX; i < STATUS_BOARD_FOCUS_CLAIMS_PER_MINUTE; i += 1) expect(await claim()).toBeNull();
  const limited = await claimRaw();
  expect([limited.status, limited.json.error.code]).toEqual([429, 'status_board_rate_limited']);
  expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  // 버킷은 봇별이고 상태판 PUT 버킷과 따로 센다.
  expect(await claim((await extraBot()).token)).toBeNull();
  expect((await botCall(ctx, 'PUT', boardBody())).status).toBe(200);
});

it('SBFOCUS-AC-08 같은 항목을 기다리는 9번째 사람은 429 + Retry-After, 앞의 8명은 같은 결과', async () => {
  const replies = Array.from({ length: 8 }, () => focus(A));
  await until('8명 등록', () => judged === 8);
  const ninth = focus(A);
  await until('9번째 판정', () => judged === 9);
  const got = await claimed(A);
  expect((await result({ request_id: got.request_id, outcome: 'opened' })).status).toBe(204);
  const over = await ninth;
  expect([over.status, over.json.error?.code, over.headers['retry-after']]).toEqual([429, 'status_board_rate_limited', '12']);
  expect((await Promise.all(replies)).map(outcomeOf)).toEqual(Array.from({ length: 8 }, () => [200, 'opened']));
});

it('SBFOCUS-AC-09 다른 봇은 남의 요청을 claim·result할 수 없고, 모르는·끝난 id도 같은 404', async () => {
  const other = await extraBot();
  const { reply } = await waiting(A);
  expect(await claim(other.token)).toBeNull();
  const got = await claimed(A);
  const body = { request_id: got.request_id, outcome: 'failed' };
  expect(errorOf(await result(body, other.token))).toEqual(NOT_FOUND);
  expect(errorOf(await result({ ...body, request_id: randomUUID() }))).toEqual(NOT_FOUND);
  expect((await result({ ...body, outcome: 'opened' })).status).toBe(204);
  expect(outcomeOf(await reply)).toEqual([200, 'opened']);
  expect(errorOf(await result(body))).toEqual(NOT_FOUND);
});

it('SBFOCUS-AC-09 토큰 가드 뒤 봇 비활성화가 커밋되면 claim은 401이고 요청을 받지 못한다', async () => {
  const extra = await extraBot();
  expect((await botCall(ctx, 'PUT', boardBody({ items: [lane(A)] }), extra.token)).status).toBe(200);
  const reply = http(mainPort(), 'POST', focusPath(extra.id), humanHeaders(owner), { item_id: A });
  await until('대기 등록', () => judged === 1);
  hooks.beforeActiveCheck = async (botUserId) => {
    if (botUserId === extra.id) await ctx.botService.disableBot(extra.id);
  };
  const res = await claimRaw(extra.token);
  expect([res.status, res.json?.error?.code]).toEqual([401, 'unauthenticated']);
  expect(JSON.stringify(res.json)).not.toContain(A);
  // 남은 대기는 수명으로 끝난다(다른 봇의 claim이 만료를 정리한다).
  ctx.clock.now += STATUS_BOARD_FOCUS_WAIT_MS;
  expect(await claim()).toBeNull();
  expect(outcomeOf(await reply)).toEqual([200, 'no_reply']);
});

/** 새 봇의 상태판에 A를 올리고 사람 1명이 기다리게 한다. spare = 같은 봇의 다른 유효 토큰. */
async function botWithWaiter() {
  const extra = await extraBot();
  const spare = (await ctx.botService.issueToken(extra.id, 'spare')).token;
  expect((await botCall(ctx, 'PUT', boardBody({ items: [lane(A)] }), extra.token)).status).toBe(200);
  const before = judged;
  const reply = http(mainPort(), 'POST', focusPath(extra.id), humanHeaders(owner), { item_id: A });
  await until('대기 등록', () => judged > before);
  return { extra, spare, reply };
}
const UNAUTHENTICATED = [401, 'unauthenticated', ['code', 'request_id']];

it('SBFOCUS-AC-09 토큰 가드 뒤 토큰 폐기가 커밋되면 claim은 401이고 요청은 남아 같은 봇의 다른 토큰이 받는다', async () => {
  const { extra, spare, reply } = await botWithWaiter();
  hooks.beforeActiveCheck = async () => void (await ctx.botService.revokeToken(extra.tokenId));
  expect(errorOf(await claimRaw(extra.token))).toEqual(UNAUTHENTICATED);
  hooks = {};
  const got = await claim(spare);
  expect(got?.item_id).toBe(A);
  expect((await result({ request_id: got?.request_id, outcome: 'opened' }, spare)).status).toBe(204);
  expect(outcomeOf(await reply)).toEqual([200, 'opened']);
});

it('SBFOCUS-AC-09 진행 중인 토큰 폐기는 claim이 커밋을 기다린 뒤 401(폐기와 직렬화)', async () => {
  const { extra, spare, reply } = await botWithWaiter();
  const revoker = await ctx.schema.pool.connect();
  try {
    hooks.beforeActiveCheck = async () => {
      await revoker.query('BEGIN');
      await revoker.query('UPDATE bot_tokens SET revoked_at = now() WHERE id = $1', [extra.tokenId]);
    };
    let answered = false;
    const pending = claimRaw(extra.token).finally(() => (answered = true));
    const pid = (await revoker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid;
    let blocked = false;
    const deadline = Date.now() + 5_000;
    while (!blocked && !answered && Date.now() < deadline) {
      blocked = (await ctx.schema.pool.query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).rows.length > 0;
    }
    await revoker.query('COMMIT');
    expect(errorOf(await pending)).toEqual(UNAUTHENTICATED);
    expect(blocked).toBe(true);
  } finally {
    await revoker.query('ROLLBACK');
    revoker.release();
  }
  hooks = {};
  expect((await claim(spare))?.item_id).toBe(A);
  ctx.clock.now += STATUS_BOARD_FOCUS_WAIT_MS;
  expect(await claim()).toBeNull();
  expect(outcomeOf(await reply)).toEqual([200, 'no_reply']);
});

it('SBFOCUS-AC-09 토큰 가드 뒤 토큰 폐기가 커밋되면 result는 401이고 결과로 쓰이지 않는다', async () => {
  const { extra, spare, reply } = await botWithWaiter();
  const got = await claim(extra.token);
  hooks.beforeActiveCheck = async () => void (await ctx.botService.revokeToken(extra.tokenId));
  expect((await result({ request_id: got?.request_id, outcome: 'failed' }, extra.token)).status).toBe(401);
  hooks = {};
  expect((await result({ request_id: got?.request_id, outcome: 'opened' }, spare)).status).toBe(204);
  expect(outcomeOf(await reply)).toEqual([200, 'opened']);
});

it('SBFOCUS-AC-10 대기 중이거나 항목 판정 중인 POST가 있어도 app.close()는 1초 안에 끝난다(keep-alive 연결)', async () => {
  let release = (): void => undefined;
  let gated = false;
  let closingHooks: Hooks = {};
  let ready = 0;
  const own = await setupStboard({
    wrapStore: (store) => ({
      ...store,
      async listForOwner(userId) {
        await closingHooks.beforeList?.();
        const rows = await store.listForOwner(userId);
        setImmediate(() => (ready += 1));
        return rows;
      },
    }),
  });
  const agent = new Agent({ keepAlive: true });
  try {
    expect((await botCall(own, 'PUT', boardBody({ items: [lane(A), lane('lane-0')] }))).status).toBe(200);
    const headers = humanHeaders(await as(own.app, 'a'));
    const send = (itemId: string): Promise<{ status: number; body: string }> =>
      new Promise((resolve, reject) => {
        const port = mainPort(own);
        const body = JSON.stringify({ item_id: itemId });
        const client = httpRequest({ host: '127.0.0.1', port, method: 'POST', path: focusPath(own.bot.botUserId), agent, headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers } }, (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
        });
        client.on('error', reject);
        client.end(body);
      });
    const pending = send(A);
    await until('대기 등록', () => ready === 1);
    closingHooks = {
      beforeList: () => {
        gated = true;
        return new Promise<void>((resolve) => (release = resolve));
      },
    };
    const judging = send('lane-0');
    await until('판정 진입', () => gated);
    const started = performance.now();
    const closing = own.app.close();
    const first = await pending;
    release();
    const second = await judging;
    await closing;
    expect(performance.now() - started).toBeLessThan(1_000);
    for (const res of [first, second]) expect([res.status, JSON.parse(res.body)]).toEqual([200, { outcome: 'no_reply' }]);
  } finally {
    agent.destroy();
    await teardownStboard(own);
  }
});

it('SBFOCUS-AC-11 로그는 이벤트명과 결과 코드만(항목 id·request_id·label 0)', async () => {
  const canary = LOG_CANARIES['body'] ?? '';
  expect(canary).not.toBe('');
  const id = canary.slice(0, 64);
  expect((await botCall(ctx, 'PUT', boardBody({ items: [lane(id, { label: canary.slice(0, 120) })] }))).status).toBe(200);
  const from = ctx.lines.length;
  const replies = [(await waiting(id)).reply, (await waiting(id)).reply];
  const got = await claimed(id);
  expect((await result({ request_id: got.request_id, outcome: 'opened' })).status).toBe(204);
  await Promise.all(replies);
  expect((await result({ request_id: got.request_id, outcome: 'opened' })).status).toBe(404);
  expect((await focus(`${id.slice(0, 60)}none`)).status).toBe(404);
  const lines = ctx.lines.slice(from);
  expect(lines.join('\n')).not.toContain(canary.slice(0, 24));
  expect(lines.join('\n')).not.toContain(got.request_id);
  const events = lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === 'status_board_focus');
  // 기다린 사람이 2명이어도 요청 1건 = 1줄. 운영 로거의 허용 필드를 거쳐도 결과 코드가 남는다(B6).
  expect(events).toEqual([{ event: 'status_board_focus', error_code: 'opened' }]);
  expect(events.map((e) => redact(e))).toEqual(events);
});
