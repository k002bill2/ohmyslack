import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import {
  buildBotApp,
  createBotEvents,
  createBotService,
  listenBot,
  type BotEvents,
  type BotRateLimiter,
  type BotService,
  type BotUploadProbe,
  type CreatedBot,
} from '../../src/modules/bots/index.js';
import { createPgSyncStore } from '../../src/modules/sync/index.js';
import { HOST } from '../support/auth-app.js';
import { setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { freePort } from '../realtime/ws-int-harness.js';

/** 봇 리스너 통합 테스트: 메인 앱 + 봇 앱을 실제 루프백 포트(0=임시)로 띄우고 node:http로 헤더를 그대로 보낸다. */
export interface BotListenerContext {
  readonly conv: ConvIntContext;
  readonly botApp: FastifyInstance;
  readonly service: BotService;
  readonly bot: CreatedBot;
  readonly token: string;
  readonly tokenId: string;
  readonly botPort: number;
  readonly mainPort: number;
  /** 봇 서비스가 발행하는 같은 프로세스 close 이벤트(봇 WS가 구독). */
  readonly botEvents: BotEvents;
}

export interface BotListenerOptions {
  /** true면 봇 WS가 같은 프로세스 close 이벤트를 구독하지 않는다(CLI 별도 프로세스 경로 = sweep만 재현). */
  readonly sweepOnly?: boolean;
  /** 봇 앱에 주입할 rate limiter(테스트가 사용량을 미리 채울 때). */
  readonly limiter?: BotRateLimiter;
  /** 봇 업로드 단계 신호·배리어(경쟁 순서 고정용). */
  readonly uploadProbe?: BotUploadProbe;
  /** true면 메인 앱이 사람 WS 접속을 받도록 실제 포트의 Host를 허용한다(사람 WS와 봇 WS를 나란히 관찰할 때). */
  readonly humanWs?: boolean;
}

export interface HttpResult {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export async function setupBotListener(options: BotListenerOptions = {}): Promise<BotListenerContext> {
  const mainWanted = options.humanWs === true ? await freePort() : 0;
  const conv = await setupConvInt(options.humanWs === true ? { extraHosts: [`127.0.0.1:${mainWanted}`] } : {});
  const botEvents = createBotEvents();
  const service = createBotService({ pool: conv.schema.pool, events: botEvents });
  const bot = await service.createBot({ displayName: 'Listener Bot', slug: 'listener-bot' });
  const issued = await service.issueToken(bot.botUserId, 'adapter');
  const services = conv.app.domainServices;
  if (services === undefined) throw new Error('도메인 서비스 없음');
  const realtime = {
    syncStore: createPgSyncStore(conv.schema.pool),
    conversationEvents: conv.app.conversationEvents,
    messageEvents: conv.app.messageEvents,
    readEvents: conv.app.readEvents,
    ...(options.sweepOnly === true ? {} : { botEvents }),
  };
  const botApp = buildBotApp({ bots: service, ...services, logger: { log: () => undefined }, realtime, ...(options.limiter === undefined ? {} : { limiter: options.limiter }), ...(options.uploadProbe === undefined ? {} : { uploadProbe: options.uploadProbe }) });
  const env = { HOST: '127.0.0.1' };
  const botAddress = await listenBot(botApp, env, 0);
  await conv.app.listen({ host: '127.0.0.1', port: mainWanted });
  const mainPort = (conv.app.server.address() as AddressInfo).port;
  return { conv, botApp, service, bot, token: issued.token, tokenId: issued.tokenId, botPort: botAddress.port, mainPort, botEvents };
}

export async function teardownBotListener(ctx: BotListenerContext | undefined): Promise<void> {
  await ctx?.botApp.close();
  await teardownConvInt(ctx?.conv);
}

export function http(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
): Promise<HttpResult> {
  // Buffer는 원시 바이트(첨부 업로드)로 그대로 보낸다 — Content-Type은 호출자가 headers로 준다.
  const raw = Buffer.isBuffer(body);
  const payload = body === undefined ? undefined : raw ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: { host: `127.0.0.1:${port}`, ...(payload === undefined || raw ? {} : { 'content-type': 'application/json' }), ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: unknown;
          try {
            json = text === '' ? undefined : JSON.parse(text);
          } catch {
            json = text;
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, json });
        });
      },
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** 봇 Bearer 요청. */
export function bot(ctx: BotListenerContext, method: string, path: string, body?: unknown, token = ctx.token): Promise<HttpResult> {
  return http(ctx.botPort, method, `/api/bot/v1/${path}`, { authorization: `Bearer ${token}` }, body);
}

/** 봇 첨부 업로드(원시 바이트, TRD §5-2 6항). */
export function botUpload(ctx: BotListenerContext, conversationId: string, bytes: Buffer, contentType: string, token = ctx.token): Promise<HttpResult> {
  return http(ctx.botPort, 'POST', `/api/bot/v1/attachments?conversation_id=${conversationId}`, { authorization: `Bearer ${token}`, 'content-type': contentType }, bytes);
}

/** 메인 리스너 요청(허용 Host). */
export function main(ctx: BotListenerContext, method: string, path: string, headers: Record<string, string> = {}): Promise<HttpResult> {
  return http(ctx.mainPort, method, path, { host: HOST, ...headers });
}

export async function count(ctx: BotListenerContext, sql: string, params: unknown[]): Promise<number> {
  const res = await ctx.conv.schema.pool.query<{ n: number }>(sql, params);
  return res.rows[0]?.n ?? -1;
}
