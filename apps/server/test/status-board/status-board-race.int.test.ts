import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { StatusBoardStore } from '../../src/modules/status-board/index.js';
import type { WsServerFrame } from '../../src/shared.js';
import { as } from '../conversations/conv-int-harness.js';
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

const WRITES = new Set<PropertyKey>(['put', 'remove', 'listForOwner']);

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
