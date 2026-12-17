import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { LOG_CANARIES } from '../../../../tools/log-canaries.js';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { buildBotApp, createBotEvents, createBotService, listenBot } from '../../src/modules/bots/index.js';
import { createOpsLogger } from '../../src/modules/ops/logger.js';
import { createPgSyncStore } from '../../src/modules/sync/index.js';
import { ATTACHMENT_FILENAME_HEADER } from '../../src/shared.js';
import { http } from '../bots/bot-listener-harness.js';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { counts } from './att-harness.js';
import { buildZip, docxEntries } from './fixtures/zip-builder.js';

/**
 * 415 사유 로그(B6): 사람(`/api/attachments`)·봇(`/api/bot/v1/attachments`) 두 경로가 같은 판정·같은 서비스 로거로
 * `{ event: 'attachment_rejected', error_code }`를 남기고, 파일명 카나리아는 로그에 0건이다.
 */
const FILENAME = `${LOG_CANARIES.filename ?? 'canary'}.docx`;
const OCTET = 'application/octet-stream';
const ambiguous = (): Buffer => buildZip(docxEntries(), { extraEocd: true });

let ctx: ConvIntContext | undefined;
let botApp: FastifyInstance | undefined;

afterEach(async () => {
  await botApp?.close();
  await teardownConvInt(ctx);
  botApp = undefined;
  ctx = undefined;
});

async function setup(lines: string[]): Promise<ConvIntContext> {
  ctx = await setupConvInt({ logger: createOpsLogger((line) => lines.push(line)) });
  return ctx;
}

const rejected = (lines: readonly string[]): unknown[] =>
  lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((r) => r.event === 'attachment_rejected');

describe('attachment_rejected 로그 — 사람·봇 경로', () => {
  it('사람 업로드 415는 error_code 사유 한 줄을 남기고 파일명은 없다', async () => {
    const lines: string[] = [];
    const c = await setup(lines);
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'docs');
    const res = await c.app.inject({
      method: 'POST',
      url: `/api/attachments?conversation_id=${channel}`,
      headers: {
        host: HOST,
        origin: ORIGIN,
        cookie: `${SESSION_COOKIE}=${a.token}`,
        'x-csrf-token': a.csrf,
        'content-type': OCTET,
        [ATTACHMENT_FILENAME_HEADER]: encodeURIComponent(FILENAME),
      },
      payload: ambiguous(),
    });
    expect(res.statusCode).toBe(415);
    expect(rejected(lines)).toEqual([{ event: 'attachment_rejected', error_code: 'zip_eocd_multi' }]);
    expect(lines.join('\n')).not.toContain(LOG_CANARIES.filename);
    expect(await counts(c.schema)).toEqual({ meta: 0, blobs: 0 });
  });

  it('봇 업로드 415도 같은 사유 한 줄을 남기고 파일명은 없다', async () => {
    const lines: string[] = [];
    const c = await setup(lines);
    const bots = createBotService({ pool: c.schema.pool, events: createBotEvents() });
    const created = await bots.createBot({ displayName: 'Log Bot', slug: 'log-bot' });
    const issued = await bots.issueToken(created.botUserId, 'adapter');
    const services = c.app.domainServices;
    if (services === undefined) throw new Error('도메인 서비스 없음');
    const realtime = {
      syncStore: createPgSyncStore(c.schema.pool),
      conversationEvents: c.app.conversationEvents,
      messageEvents: c.app.messageEvents,
      readEvents: c.app.readEvents,
    };
    botApp = buildBotApp({ bots, ...services, logger: { log: () => undefined }, realtime });
    const port = (await listenBot(botApp, { HOST: '127.0.0.1' }, 0)).port;
    const res = await http(
      port,
      'POST',
      `/api/bot/v1/attachments?conversation_id=${created.dmConversationId}`,
      { authorization: `Bearer ${issued.token}`, 'content-type': OCTET, [ATTACHMENT_FILENAME_HEADER]: encodeURIComponent(FILENAME) },
      ambiguous(),
    );
    expect(res.status).toBe(415);
    expect(rejected(lines)).toEqual([{ event: 'attachment_rejected', error_code: 'zip_eocd_multi' }]);
    expect(lines.join('\n')).not.toContain(LOG_CANARIES.filename);
    expect(await counts(c.schema)).toEqual({ meta: 0, blobs: 0 });
  });
});
