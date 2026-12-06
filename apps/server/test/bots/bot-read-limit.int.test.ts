import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { BOT_RATE_LIMITS, BOT_WS_BUSY_CLOSE, BOT_WS_MAX_CONNECTIONS, createBotRateLimiter, type BotRateLimiter } from '../../src/modules/bots/index.js';
import type { WsClient } from '../realtime/ws-int-harness.js';
import { bot, setupBotListener, teardownBotListener, type BotListenerContext } from './bot-listener-harness.js';
import { connectBot, connectedBot, subscribeBot } from './bot-ws-harness.js';

/** 봇 읽기 경로 토큰별 상한과 WS 동시 연결 상한(SECURITY_REVIEW 델타 SR-D-07). */
let lc: BotListenerContext | undefined;
let clients: WsClient[] = [];

afterEach(async () => {
  for (const c of clients) c.close();
  clients = [];
  await teardownBotListener(lc);
  lc = undefined;
});

/** 읽기 경로 6종(me·history·replies·sync·snapshot·read-state) 요청. */
function readRoutes(ctx: BotListenerContext, rootId: string): ReadonlyArray<(token?: string) => ReturnType<typeof bot>> {
  const dm = ctx.bot.dmConversationId;
  return [
    (t) => bot(ctx, 'GET', 'me', undefined, t),
    (t) => bot(ctx, 'GET', `conversations/${dm}/messages`, undefined, t),
    (t) => bot(ctx, 'GET', `messages/${rootId}/replies`, undefined, t),
    (t) => bot(ctx, 'GET', 'sync?after=0', undefined, t),
    (t) => bot(ctx, 'GET', `sync/snapshot?conversation_id=${dm}`, undefined, t),
    (t) => bot(ctx, 'PUT', 'read-state', { conversation_id: dm, last_read_seq: '1' }, t),
  ];
}

function fill(limiter: BotRateLimiter, tokenId: string, n: number): void {
  for (let i = 0; i < n; i += 1) limiter.take(tokenId, 'read');
}

describe('봇 읽기 경로 rate limit', () => {
  it('상한까지는 허용되고 상한+1번째 읽기는 429 + Retry-After', async () => {
    const limiter = createBotRateLimiter();
    lc = await setupBotListener({ limiter });
    fill(limiter, lc.tokenId, BOT_RATE_LIMITS.read - 1);
    expect((await bot(lc, 'GET', 'me')).status).toBe(200);
    const over = await bot(lc, 'GET', 'me');
    expect(over.status).toBe(429);
    expect(over.json.error.code).toBe('rate_limited');
    expect(Number(over.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(Number(over.headers['retry-after'])).toBeLessThanOrEqual(60);
  });

  it('snapshot은 분당 읽기 상한에서 제외된다(410 복구 계약): 601회 연속 호출이 429 없이 성공', async () => {
    const limiter = createBotRateLimiter();
    lc = await setupBotListener({ limiter });
    const url = `sync/snapshot?conversation_id=${lc.bot.dmConversationId}`;
    for (let i = 0; i <= BOT_RATE_LIMITS.read; i += 1) expect((await bot(lc, 'GET', url)).status).toBe(200);
  });

  it('상한을 넘으면 me·history·replies·sync·read-state는 429이고 snapshot은 계속 200, 다른 토큰은 그대로 200', async () => {
    const limiter = createBotRateLimiter();
    lc = await setupBotListener({ limiter });
    const created = await bot(lc, 'POST', `conversations/${lc.bot.dmConversationId}/messages`, { client_message_id: randomUUID(), body: 'root' });
    expect(created.status).toBe(201);
    const routes = readRoutes(lc, created.json.message.id as string);
    const snapshotCall = routes[4];
    const other = await lc.service.issueToken(lc.bot.botUserId, 'second');
    fill(limiter, lc.tokenId, BOT_RATE_LIMITS.read);
    for (const call of routes) {
      const res = await call();
      if (call === snapshotCall) {
        expect(res.status).toBe(200);
        continue;
      }
      expect(res.status).toBe(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    }
    for (const call of routes) expect([200, 204]).toContain((await call(other.token)).status);
  });

  it('읽기 상한 소진이 메시지 생성(어댑터 답장)을 막지 않는다', async () => {
    const limiter = createBotRateLimiter();
    lc = await setupBotListener({ limiter });
    fill(limiter, lc.tokenId, BOT_RATE_LIMITS.read);
    expect((await bot(lc, 'GET', 'me')).status).toBe(429);
    const sent = await bot(lc, 'POST', `conversations/${lc.bot.dmConversationId}/messages`, { client_message_id: randomUUID(), body: 'reply' });
    expect(sent.status).toBe(201);
  });
});

/** 연결을 열고 구독 ACK가 오면 'ok', 그 전에 서버가 닫으면 닫힘 코드. */
async function tryConnect(ctx: BotListenerContext, token: string): Promise<{ client: WsClient; outcome: 'ok' | number }> {
  const client = await connectedBot(ctx.botPort, token);
  clients.push(client);
  const outcome = await Promise.race([
    client.closed.then((c) => c.code),
    subscribeBot(client, ctx.bot.dmConversationId).then(() => 'ok' as const),
  ]);
  return { client, outcome };
}

describe('봇 WS 동시 연결 상한', () => {
  it('토큰당 상한+1번째 연결은 재시도 권고 코드로 닫히고 기존 연결은 유지된다', async () => {
    lc = await setupBotListener();
    const open: WsClient[] = [];
    for (let i = 0; i < BOT_WS_MAX_CONNECTIONS; i += 1) {
      const r = await tryConnect(lc, lc.token);
      expect(r.outcome).toBe('ok');
      open.push(r.client);
    }
    const extra = await tryConnect(lc, lc.token);
    expect(extra.outcome).toBe(BOT_WS_BUSY_CLOSE);
    for (const c of open) expect(c.socket.readyState).toBe(WebSocket.OPEN);
    const ack = await subscribeBot(open[0] as WsClient, lc.bot.dmConversationId);
    expect(ack.type).toBe('conversation.subscribed');
  });

  it('다른 토큰은 독립이고, 연결이 끊기면 자리가 다시 난다(재연결)', async () => {
    lc = await setupBotListener();
    const open: WsClient[] = [];
    for (let i = 0; i < BOT_WS_MAX_CONNECTIONS; i += 1) open.push((await tryConnect(lc, lc.token)).client);
    const other = await lc.service.issueToken(lc.bot.botUserId, 'second');
    expect((await tryConnect(lc, other.token)).outcome).toBe('ok');
    const first = open[0] as WsClient;
    first.close();
    await first.closed;
    let outcome: 'ok' | number = 0;
    for (let attempt = 0; attempt < 20 && outcome !== 'ok'; attempt += 1) outcome = (await tryConnect(lc, lc.token)).outcome;
    expect(outcome).toBe('ok');
  });

  it('토큰 없는 연결은 여전히 거부된다', async () => {
    lc = await setupBotListener();
    expect(await connectBot(lc.botPort, undefined)).toBe('rejected');
  });
});
