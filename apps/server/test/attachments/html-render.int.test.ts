import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { attachmentDisposition } from '../../src/modules/attachments/filename.js';
import { RENDER_CSP } from '../../src/modules/attachments/preview-routes.js';
import { createPgAttachmentsStore } from '../../src/modules/attachments/repo.js';
import { ATTACHMENT_CSP } from '../../src/modules/attachments/routes.js';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { ATTACHMENT_FILENAME_HEADER, PREVIEW_TEXT_MAX_BYTES } from '../../src/shared.js';
import type { Session } from '../auth/members-int-harness.js';
import { bot, http, setupBotListener, teardownBotListener, type BotListenerContext } from '../bots/bot-listener-harness.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { download, HTML, png, uploadedId } from './att-harness.js';

/**
 * 첨부 HTML 렌더 경로(TRD §6-1-2 (7), §5-1 S6-1): `GET /api/attachments/{id}/render`는 판정 MIME text/html만 200이고
 * 응답에서만 전역 CSP를 sandbox·frame-ancestors 'self'로 대체한다. 사람 세션·메인 리스너 전용(봇 리스너 등록 0).
 * 참고 출처: 일반 관념(파일 미리보기 뷰어).
 */
let ctx: ConvIntContext | undefined;
let lc: BotListenerContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
  if (lc !== undefined) await teardownBotListener(lc);
  lc = undefined;
});

const OCTET = 'application/octet-stream';
const FFFD = String.fromCodePoint(0xfffd);

function docUpload(app: FastifyInstance, session: Session, conversationId: string, bytes: Buffer, name: string): Promise<LightMyRequestResponse> {
  return app.inject({
    method: 'POST',
    url: `/api/attachments?conversation_id=${conversationId}`,
    headers: {
      host: HOST,
      origin: ORIGIN,
      cookie: `${SESSION_COOKIE}=${session.token}`,
      'x-csrf-token': session.csrf,
      'content-type': OCTET,
      [ATTACHMENT_FILENAME_HEADER]: encodeURIComponent(name),
    },
    payload: bytes,
  });
}

/** 업로드 후 첨부 ID. `mime`을 주면 저장(판정) MIME이 그 값인지 함께 확인한다. */
async function docId(app: FastifyInstance, session: Session, conversationId: string, bytes: Buffer, name: string, mime?: string): Promise<string> {
  const res = await docUpload(app, session, conversationId, bytes, name);
  expect(res.statusCode, `${name} ${res.body}`).toBe(201);
  const body = res.json<{ attachment_id: string; attachment: { mime: string } }>();
  if (mime !== undefined) expect(body.attachment.mime, name).toBe(mime);
  return body.attachment_id;
}

/** 웹 뷰어 iframe이 보내는 Fetch Metadata(TRD §6-1-2 (2)). */
const IFRAME_SAME_ORIGIN: Readonly<Record<string, string>> = { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' };

function render(
  app: FastifyInstance,
  session: Session | undefined,
  id: string,
  fetchMeta: Readonly<Record<string, string>> = IFRAME_SAME_ORIGIN,
): Promise<LightMyRequestResponse> {
  const cookie = session === undefined ? {} : { cookie: `${SESSION_COOKIE}=${session.token}` };
  return app.inject({ method: 'GET', url: `/api/attachments/${id}/render`, headers: { host: HOST, origin: ORIGIN, ...cookie, ...fetchMeta } });
}

function expectRenderHeaders(res: LightMyRequestResponse): void {
  expect(res.statusCode, res.body).toBe(200);
  expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
  expect(res.headers['x-dns-prefetch-control']).toBe('off');
  expect(res.headers['content-disposition']).toBe('inline');
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.headers['referrer-policy']).toBe('no-referrer');
  expect(res.headers['content-security-policy']).toBe(RENDER_CSP);
}

function expectNotFound(res: LightMyRequestResponse, label: string): void {
  expect(res.statusCode, label).toBe(404);
  expect(res.json<{ error: { code: string } }>().error.code, label).toBe('not_found');
  expect(res.headers['x-dns-prefetch-control'], label).toBe('off');
}

describe('첨부 HTML 렌더 경로(FR-OPS-10)', () => {
  it('FR-OPS-10 HTML 렌더 경로는 판정 MIME이 text/html일 때만 200이고 sandbox CSP·frame-ancestors self·nosniff·no-store로 응답하며 비참여자는 404이고 봇 리스너에는 없다', async () => {
    lc = await setupBotListener();
    const app = lc.conv.app;
    const a = await as(app, 'a');
    const channel = await createChannel(app, a, 'render');

    expect(RENDER_CSP).toBe("sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'");
    const page = await docId(app, a, channel, HTML, 'page.html', 'text/html');
    for (const [name, bytes] of [['page.html', HTML], ['old.htm', HTML]] as const) {
      const id = name === 'page.html' ? page : await docId(app, a, channel, bytes, name, 'text/html');
      const res = await render(app, a, id);
      expectRenderHeaders(res);
      expect(res.rawPayload.equals(bytes), name).toBe(true);
    }

    // 판정 MIME이 text/html이 아니면(텍스트·CSV·JSON·이미지) 404.
    for (const [name, bytes, mime] of [
      ['notes.txt', Buffer.from('<!doctype html><p>x</p>\n'), 'text/plain'],
      ['table.csv', Buffer.from('a,b\n1,2\n'), 'text/csv'],
      ['data.json', Buffer.from('{"a":1}'), 'application/json'],
    ] as const) {
      expectNotFound(await render(app, a, await docId(app, a, channel, bytes, name, mime)), name);
    }
    expectNotFound(await render(app, a, await uploadedId(app, a, channel, png(), 'image/png')), 'png');

    // 비참여자 404, 미인증 401, 없는 ID 404.
    expectNotFound(await render(app, await as(app, 'c'), page), 'non-participant');
    expect((await render(app, undefined, page)).statusCode).toBe(401);
    expectNotFound(await render(app, a, randomUUID()), 'random');

    // 봇 리스너: 등록 0, 봇이 올린 HTML에도 /render 경로 없음(다운로드는 그대로 200).
    expect((lc.botApp.botAccessRoutes ?? []).some((r) => r.url.endsWith('/render'))).toBe(false);
    const up = await http(
      lc.botPort,
      'POST',
      `/api/bot/v1/attachments?conversation_id=${lc.bot.dmConversationId}`,
      { authorization: `Bearer ${lc.token}`, 'content-type': OCTET, [ATTACHMENT_FILENAME_HEADER]: 'page.html' },
      HTML,
    );
    expect(up.status).toBe(201);
    const botFile = up.json.attachment_id as string;
    const botDl = await bot(lc, 'GET', `attachments/${botFile}`);
    expect(botDl.status).toBe(200);
    expect(botDl.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect((await bot(lc, 'GET', `attachments/${botFile}/render`)).status).toBe(404);

    // 같은 HTML의 다운로드 경로는 바뀌지 않는다: 첨부 sandbox CSP + attachment.
    const dl = await download(app, a, page);
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-security-policy']).toBe(ATTACHMENT_CSP);
    expect(dl.headers['content-disposition']).toBe(attachmentDisposition('page.html'));
    expect(dl.headers['content-type']).toBe(OCTET);
  });

  it('렌더 경로는 접근 판정 뒤 Sec-Fetch-Dest iframe·Sec-Fetch-Site same-origin 요청만 200이고 그 밖은 404다(T-05)', async () => {
    ctx = await setupConvInt();
    const a = await as(ctx.app, 'a');
    const channel = await createChannel(ctx.app, a, 'render-fetch-meta');
    const page = await docId(ctx.app, a, channel, HTML, 'page.html', 'text/html');

    expectRenderHeaders(await render(ctx.app, a, page, IFRAME_SAME_ORIGIN));
    for (const [label, meta] of [
      ['document+same-origin', { 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-origin' }],
      ['iframe+cross-site', { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' }],
      ['iframe+same-site', { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-site' }],
      ['iframe+none', { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'none' }],
      ['frame+same-origin', { 'sec-fetch-dest': 'frame', 'sec-fetch-site': 'same-origin' }],
      ['dest만', { 'sec-fetch-dest': 'iframe' }],
      ['site만', { 'sec-fetch-site': 'same-origin' }],
      ['헤더 없음', {}],
    ] as const) {
      expectNotFound(await render(ctx.app, a, page, meta), label);
    }

    // 순서 = 접근 판정 → 렌더 판정: 미인증은 헤더와 무관하게 401, 비참여자는 헤더가 맞아도 404(존재 은닉).
    expect((await render(ctx.app, undefined, page, {})).statusCode).toBe(401);
    expect((await render(ctx.app, undefined, page)).statusCode).toBe(401);
    const c = await as(ctx.app, 'c');
    expectNotFound(await render(ctx.app, c, page), 'non-participant iframe');
    expectNotFound(await render(ctx.app, c, page, {}), 'non-participant 헤더 없음');
  });

  it('1 MiB를 넘는 HTML은 앞 PREVIEW_TEXT_MAX_BYTES 안에서 UTF-8 문자를 쪼개지 않고 자른다', async () => {
    ctx = await setupConvInt();
    const a = await as(ctx.app, 'a');
    const channel = await createChannel(ctx.app, a, 'render-big');
    // 상한 경계가 3바이트 문자 '가'의 가운데에 걸리도록 ASCII를 MAX - 1 바이트까지 채운다.
    const head = Buffer.concat([HTML, Buffer.alloc(PREVIEW_TEXT_MAX_BYTES - 1 - HTML.length, 0x61)]);
    const original = Buffer.concat([head, Buffer.from('가'.repeat(100))]);
    const res = await render(ctx.app, a, await docId(ctx.app, a, channel, original, 'big.html', 'text/html'));
    expectRenderHeaders(res);
    const body = res.rawPayload;
    expect(body.length).toBeLessThan(PREVIEW_TEXT_MAX_BYTES);
    expect(body.length).toBe(PREVIEW_TEXT_MAX_BYTES - 1);
    expect(original.subarray(0, body.length).equals(body)).toBe(true);
    expect(body.toString('utf8')).not.toContain(FFFD);

    // HEAD도 같은 판정·같은 경로(S1-03): iframe Fetch Metadata면 200·렌더 헤더, 없으면 404.
    const id = await docId(ctx.app, a, channel, original, 'big2.html', 'text/html');
    const headRes = await ctx.app.inject({ method: 'HEAD', url: `/api/attachments/${id}/render`, headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${a.token}`, ...IFRAME_SAME_ORIGIN } });
    expect(headRes.statusCode).toBe(200);
    expect(headRes.headers['content-security-policy']).toBe(RENDER_CSP);
    expect(headRes.rawPayload.length).toBe(0);
    const headDenied = await ctx.app.inject({ method: 'HEAD', url: `/api/attachments/${id}/render`, headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${a.token}` } });
    expect(headDenied.statusCode).toBe(404);
  });

  it('FR-OPS-10 저장소 bytesPrefix는 실DB에서 요청 길이만 돌려주고 파일보다 길면 전체, 없는 blob은 undefined다(S1-01)', async () => {
    ctx = await setupConvInt();
    const a = await as(ctx.app, 'a');
    const channel = await createChannel(ctx.app, a, 'render-prefix');
    const original = Buffer.concat([HTML, Buffer.from('가'.repeat(1000))]);
    const id = await docId(ctx.app, a, channel, original, 'p.html', 'text/html');
    const store = createPgAttachmentsStore(ctx.schema.pool);
    const cut = await store.bytesPrefix(id, 10);
    expect(cut?.length).toBe(10);
    expect(cut?.equals(original.subarray(0, 10))).toBe(true);
    expect((await store.bytesPrefix(id, original.length + 100))?.equals(original)).toBe(true);
    expect(await store.bytesPrefix(randomUUID(), 10)).toBeUndefined();
  });

  it('렌더 경로가 아닌 API 응답은 전역 CSP(frame-ancestors none)를 그대로 쓴다', async () => {
    ctx = await setupConvInt();
    const a = await as(ctx.app, 'a');
    const res = await req(ctx.app, 'GET', '/api/me', a);
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    expect(String(res.headers['content-security-policy'])).not.toContain("frame-ancestors 'self'");
  });
});
