import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildBotApp, createBotEvents, createBotRateLimiter, createBotService, listenBot, type BotService, type CreatedBot } from '../../src/modules/bots/index.js';
import { createPgAuthStore } from '../../src/modules/auth/index.js';
import { createPgConversationsStore } from '../../src/modules/conversations/index.js';
import { createPgMembersStore } from '../../src/modules/members/index.js';
import { createPgMessagesStore } from '../../src/modules/messages/index.js';
import { createPgStatusBoardStore, type StatusBoardStore } from '../../src/modules/status-board/index.js';
import { createPgSyncStore } from '../../src/modules/sync/index.js';
import type { StatusBoardPutRequest } from '../../src/shared.js';
import { migratedSchema } from '../auth/bootstrap-harness.js';
import { addUser } from '../auth/members-int-harness.js';
import { http, type HttpResult } from '../bots/bot-listener-harness.js';
import { testApp } from '../support/auth-app.js';
import type { TestSchema } from '../support/test-db.js';
import { closeAll, connected, freePort, listen, type WsClient } from '../realtime/ws-int-harness.js';

/** 상태판 int 공통: 메인 앱(실제 포트, 사람 WS) + 봇 앱(같은 도메인 서비스·상태판 서비스) + 공유 가짜 시계·로그 수집. */
export interface StboardContext {
  readonly schema: TestSchema;
  readonly app: FastifyInstance;
  readonly botApp: FastifyInstance;
  readonly botService: BotService;
  readonly ids: Readonly<Record<'a' | 'b', string>>;
  readonly bot: CreatedBot;
  readonly token: string;
  readonly botPort: number;
  readonly base: string;
  readonly lines: string[];
  readonly clock: { now: number };
  readonly clients: WsClient[];
}

/** wrapStore: 실제 pg 저장소를 감싸 경합 지점에 훅을 거는 테스트(STBOARD-S-15·16). */
export async function setupStboard(options: { readonly wrapStore?: (store: StatusBoardStore) => StatusBoardStore } = {}): Promise<StboardContext> {
  const schema = await migratedSchema();
  await schema.pool.query("INSERT INTO workspaces (id, name, created_at) VALUES ($1, 'Home', now())", [randomUUID()]);
  const ids = { a: await addUser(schema, 'a@example.test', 'owner'), b: await addUser(schema, 'b@example.test', 'member') };
  const lines: string[] = [];
  const logger = { log: (fields: Readonly<Record<string, unknown>>) => void lines.push(JSON.stringify(fields)) };
  const clock = { now: Date.now() };
  const port = await freePort();
  const app = testApp({
    authStore: createPgAuthStore(schema.pool),
    membersStore: createPgMembersStore(schema.pool),
    conversationsStore: createPgConversationsStore(schema.pool),
    messagesStore: createPgMessagesStore(schema.pool),
    syncStore: createPgSyncStore(schema.pool),
    statusBoardStore: (options.wrapStore ?? ((store) => store))(createPgStatusBoardStore(schema.pool)),
    extraHosts: [`127.0.0.1:${port}`],
    logger,
    clock: () => clock.now,
  });
  await app.ready();
  const base = await listen(app, port);
  const botEvents = createBotEvents();
  const botService = createBotService({ pool: schema.pool, events: botEvents });
  const bot = await botService.createBot({ displayName: 'Board Bot', slug: 'board-bot' });
  const issued = await botService.issueToken(bot.botUserId, 'adapter');
  const services = app.domainServices;
  if (services?.statusBoards === undefined) throw new Error('상태판 서비스 없음');
  const botApp = buildBotApp({
    bots: botService,
    ...services,
    logger,
    clock: () => clock.now,
    limiter: createBotRateLimiter(() => clock.now),
    realtime: {
      syncStore: createPgSyncStore(schema.pool),
      conversationEvents: app.conversationEvents,
      messageEvents: app.messageEvents,
      readEvents: app.readEvents,
      botEvents,
    },
  });
  const botAddress = await listenBot(botApp, { HOST: '127.0.0.1' }, 0);
  return { schema, app, botApp, botService, ids, bot, token: issued.token, botPort: botAddress.port, base, lines, clock, clients: [] };
}

export async function teardownStboard(ctx: StboardContext | undefined): Promise<void> {
  if (ctx === undefined) return;
  closeAll(ctx.clients);
  await ctx.botApp.close();
  await ctx.app.close();
  await ctx.schema.drop();
}

export async function openWs(ctx: StboardContext, token: string): Promise<WsClient> {
  const client = await connected(ctx.base, { token });
  ctx.clients.push(client);
  return client;
}

/** 봇 리스너 요청. token=null이면 Authorization 없음. raw 문자열은 그대로 본문으로 보낸다. */
export function botCall(ctx: StboardContext, method: string, body?: unknown, token: string | null = ctx.token): Promise<HttpResult> {
  const headers: Record<string, string> = token === null ? {} : { authorization: `Bearer ${token}` };
  if (typeof body === 'string') {
    return http(ctx.botPort, method, '/api/bot/v1/status-board', { ...headers, 'content-type': 'application/json' }, Buffer.from(body));
  }
  return http(ctx.botPort, method, '/api/bot/v1/status-board', headers, body);
}

export function boardBody(overrides: Partial<StatusBoardPutRequest> = {}): StatusBoardPutRequest {
  return {
    title: 'Jarvis 진행 현황',
    items: [{ id: 'run-1', state: 'running', group: '레인', label: '작업 하나' }],
    generated_at: '2026-12-13T00:00:00.000Z',
    ...overrides,
  };
}
