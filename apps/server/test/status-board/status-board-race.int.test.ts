import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { StatusBoardStore } from '../../src/modules/status-board/index.js';
import type { WsServerFrame } from '../../src/shared.js';
import { as, req } from '../conversations/conv-int-harness.js';
import type { WsClient } from '../realtime/ws-int-harness.js';
import { boardBody, botCall, openWs, setupStboard, teardownStboard, type StboardContext } from './status-board-harness.js';

/**
 * 상태판 저장 경합(TRD R3.42, THREAT_MODEL SB-6). 실제 pg 저장소를 감싸 경합 지점을 결정적으로 만든다:
 * - beforePut: 저장 트랜잭션 직전(토큰 가드·link 검증 통과 뒤)에 실행.
 * - afterPut: 저장이 COMMIT으로 끝난 직후 실행.
 * - gate: 설정돼 있으면 저장(put·remove)·목록 밖의 저장소 호출 첫 1건이 이 약속을 기다린다(COMMIT 뒤 추가 조회 지연).
 */
interface Hooks {
  beforePut?: (botUserId: string) => Promise<void>;
  afterPut?: (() => void) | undefined;
  gate?: Promise<void> | undefined;
}

let ctx: StboardContext;
let hooks: Hooks = {};

const WRITES = new Set<PropertyKey>(['put', 'remove', 'dismiss', 'listForOwner']);

function hooked(store: StatusBoardStore): StatusBoardStore {
  const put: StatusBoardStore['put'] = async (input) => {
    await hooks.beforePut?.(input.botUserId);
    const result = await store.put(input);
    hooks.afterPut?.();
    return result;
  };
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === 'put') return put;
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || WRITES.has(prop)) return value;
      return async (...args: unknown[]) => {
        const gate = hooks.gate;
        hooks.gate = undefined;
        if (gate !== undefined) await gate;
        return Reflect.apply(value, target, args);
      };
    },
  });
}

beforeAll(async () => {
  ctx = await setupStboard({ wrapStore: hooked });
});

afterAll(async () => {
  await teardownStboard(ctx);
});

beforeEach(async () => {
  hooks = {};
  ctx.clock.now += 120_000;
  expect((await botCall(ctx, 'DELETE')).status).toBe(204);
});

type BoardFrame = Extract<WsServerFrame, { type: 'status_board.updated' }>;
const boardFrames = (ws: WsClient, botUserId: string): BoardFrame[] =>
  ws.frames.filter((f): f is BoardFrame => f.type === 'status_board.updated' && f.bot_user_id === botUserId);

it("STBOARD-S-15 저장 직전 봇 비활성화가 커밋되면 PUT 401·행 0·프레임 0", async () => {
  const ws = await openWs(ctx, (await as(ctx.app, 'a')).token);
  const extra = await ctx.botService.createBot({ displayName: 'Race Bot', slug: 'race-bot' });
  const extraToken = (await ctx.botService.issueToken(extra.botUserId, 'adapter')).token;
  hooks.beforePut = async (botUserId) => {
    if (botUserId === extra.botUserId) await ctx.botService.disableBot(extra.botUserId);
  };
  const res = await botCall(ctx, 'PUT', boardBody(), extraToken);
  expect([res.status, res.json?.error?.code]).toEqual([401, 'unauthenticated']);
  const rows = await ctx.schema.pool.query('SELECT 1 FROM status_boards WHERE bot_user_id = $1', [extra.botUserId]);
  expect(rows.rowCount).toBe(0);
  // 배리어: 같은 owner에게 가는 다른 봇의 프레임이 도착한 뒤에도 비활성 봇 프레임 0.
  hooks = {};
  expect((await botCall(ctx, 'PUT', boardBody())).status).toBe(200);
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.bot_user_id === ctx.bot.botUserId);
  expect(boardFrames(ws, extra.botUserId)).toEqual([]);
});

it("STBOARD-S-16 PUT 커밋 직후 DELETE가 겹쳐도 owner의 마지막 프레임 = DB 최종 상태", async () => {
  const ws = await openWs(ctx, (await as(ctx.app, 'a')).token);
  const botId = ctx.bot.botUserId;
  expect((await botCall(ctx, 'PUT', boardBody())).status).toBe(200);
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.bot_user_id === botId && f.board?.revision === 1);
  // PUT(rev 2)이 COMMIT하자마자 DELETE를 시작하고, COMMIT 뒤의 저장소 조회는 DELETE가 끝날 때까지 지연한다.
  let deleting: Promise<{ status: number }> | undefined;
  hooks.afterPut = () => {
    hooks.afterPut = undefined;
    deleting = botCall(ctx, 'DELETE');
    hooks.gate = deleting.then(() => undefined);
  };
  const put = await botCall(ctx, 'PUT', boardBody({ title: '둘째' }));
  expect(put.status).toBe(200);
  expect((await deleting)?.status).toBe(204);
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.bot_user_id === botId && f.board === null);
  await ws.waitFor((f) => f.type === 'status_board.updated' && f.bot_user_id === botId && f.board?.revision === 2);
  const rows = await ctx.schema.pool.query('SELECT 1 FROM status_boards WHERE bot_user_id = $1', [botId]);
  expect(rows.rowCount).toBe(0);
  const revisions = boardFrames(ws, botId).map((f) => (f.board === null ? null : f.board.revision));
  expect(revisions).toEqual([1, 2, null]);
});

/** 행 잠금을 기다리는 백엔드 수(이 테스트 DB). 잠금 대기가 기대 수가 될 때까지 폴링한다. */
async function waitForLockWaiters(n: number): Promise<void> {
  const deadline = Date.now() + 3_000;
  for (;;) {
    const res = await ctx.schema.pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%status_boards%'",
    );
    if ((res.rows[0]?.n ?? 0) >= n) return;
    if (Date.now() > deadline) throw new Error(`잠금 대기 ${n}건이 되지 않음`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

it("SBD-AC-03 dismiss 먼저 → PUT(같은 항목 재전송)은 dismissed=[id]·저장 items에 id 0", async () => {
  const botId = ctx.bot.botUserId;
  const item = { id: 'fail:order', state: 'failed' as const, group: '실패', label: '순서', dismiss: true as const };
  expect((await botCall(ctx, 'PUT', boardBody({ items: [item] }))).status).toBe(200);
  const owner = await as(ctx.app, 'a');
  const holder = await ctx.schema.pool.connect();
  let put: Awaited<ReturnType<typeof botCall>>;
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM status_boards WHERE bot_user_id = $1 FOR UPDATE', [botId]);
    const dismissing = req(ctx.app, 'POST', `/api/status-boards/${botId}/dismiss`, owner, { item_id: item.id });
    await waitForLockWaiters(1);
    const putting = botCall(ctx, 'PUT', boardBody({ items: [item] }));
    await waitForLockWaiters(2);
    await holder.query('COMMIT');
    const [dismissed, res] = await Promise.all([dismissing, putting]);
    expect(dismissed.statusCode).toBe(204);
    put = res;
  } finally {
    await holder.query('ROLLBACK').catch(() => undefined);
    holder.release();
  }
  expect(put.status).toBe(200);
  expect(put.json?.dismissed).toEqual([item.id]);
  const doc = (await ctx.schema.pool.query<{ doc: { items: { id: string }[] } }>('SELECT doc FROM status_boards WHERE bot_user_id = $1', [botId])).rows[0]?.doc;
  expect(doc?.items.map((i) => i.id)).toEqual([]);
});

it("SBD-AC-03 dismiss ∥ PUT은 같은 행 잠금(FOR UPDATE)으로 직렬화 — 보류 유실·항목 부활 0", async () => {
  const botId = ctx.bot.botUserId;
  const item = { id: 'fail:race', state: 'failed' as const, group: '실패', label: '경합', dismiss: true as const };
  expect((await botCall(ctx, 'PUT', boardBody({ items: [item] }))).status).toBe(200);
  const owner = await as(ctx.app, 'a');
  // 테스트 트랜잭션이 상태판 행을 잠근 동안 dismiss와 (같은 항목을 다시 보내는) PUT을 동시에 보낸다 — 둘 다 같은 행 잠금을 기다려야 한다.
  const holder = await ctx.schema.pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM status_boards WHERE bot_user_id = $1 FOR UPDATE', [botId]);
    // PUT이 먼저 줄을 선 뒤 dismiss가 줄을 선다(행 잠금 대기는 도착 순서 = PUT 커밋 → dismiss).
    const putting = botCall(ctx, 'PUT', boardBody({ title: '경합 중', items: [item] }));
    await waitForLockWaiters(1);
    const dismissing = req(ctx.app, 'POST', `/api/status-boards/${botId}/dismiss`, owner, { item_id: item.id });
    await waitForLockWaiters(2);
    await holder.query('COMMIT');
    const [dismissed, put] = await Promise.all([dismissing, putting]);
    expect([dismissed.statusCode, put.status]).toEqual([204, 200]);
  } finally {
    // 실패 경로에서 잠금을 쥔 채 풀에 돌아가지 않게 한다(COMMIT 뒤면 아무 일 없음).
    await holder.query('ROLLBACK').catch(() => undefined);
    holder.release();
  }
  // dismiss는 PUT이 커밋한 doc을 잠근 뒤 읽어야 한다: PUT의 제목 변경 보존(잠금 없이 먼저 읽으면 낡은 doc으로 덮어 유실), 항목 0, 보류에 id 1.
  const doc = (await ctx.schema.pool.query<{ doc: { title: string; items: { id: string }[]; _dismissed?: { id: string }[] } }>('SELECT doc FROM status_boards WHERE bot_user_id = $1', [botId])).rows[0]?.doc;
  expect(doc?.title).toBe('경합 중');
  expect(doc?.items.map((i) => i.id)).toEqual([]);
  expect(doc?._dismissed?.map((p) => p.id)).toEqual([item.id]);
});
