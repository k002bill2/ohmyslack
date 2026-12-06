import { afterEach, describe, expect, it } from 'vitest';
import { BOT_WS_BUSY_CLOSE, BOT_WS_MAX_CONNECTIONS } from '../../src/modules/bots/index.js';
import type { WsClient } from '../realtime/ws-int-harness.js';
import { bot, setupBotListener, teardownBotListener, type BotListenerContext } from './bot-listener-harness.js';
import { connectBot, connectedBot, subscribeBot } from './bot-ws-harness.js';

/** 봇 읽기 경로 상한 없음 회귀와 WS 동시 연결 상한(SECURITY_REVIEW 델타 SR-D-07). */
let lc: BotListenerContext | undefined;
let clients: WsClient[] = [];

afterEach(async () => {
  for (const c of clients) c.close();
  clients = [];
  await teardownBotListener(lc);
  lc = undefined;
});

describe('봇 읽기 경로는 분당 상한이 없다(회귀)', () => {
  it('같은 토큰 700회 읽기(me·sync·history)가 전부 2xx', async () => {
    lc = await setupBotListener();
    const dm = lc.bot.dmConversationId;
    const calls = [() => bot(lc as BotListenerContext, 'GET', 'me'), () => bot(lc as BotListenerContext, 'GET', 'sync?after=0'), () => bot(lc as BotListenerContext, 'GET', `conversations/${dm}/messages`)];
    for (let i = 0; i < 700; i += 1) {
      const res = await (calls[i % calls.length] as () => ReturnType<typeof bot>)();
      expect(res.status, `읽기 #${i}`).toBeLessThan(300);
    }
  }, 60_000);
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
