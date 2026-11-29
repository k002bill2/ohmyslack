import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { attachmentDisposition } from '../../src/modules/attachments/filename.js';
import { ATTACHMENT_CSP } from '../../src/modules/attachments/routes.js';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { ATTACHMENT_FILENAME_HEADER } from '../../src/shared.js';
import type { Session } from '../auth/members-int-harness.js';
import { http, setupBotListener, teardownBotListener, type BotListenerContext } from '../bots/bot-listener-harness.js';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { counts, download, HTML, SVG } from './att-harness.js';

/**
 * file-types-ext(TRD §6-1-1 R3.6 확장): 텍스트 계열 HTML·JSON·XML·YAML·로그·소스 코드 업로드 → 저장 → 사람·봇 다운로드 헤더.
 * 보안 핵심: text/html·application/xml은 어떤 라우트에서도 활성 콘텐츠 Content-Type으로 나가지 않는다
 * (사람 = octet-stream, 봇 = text/plain; charset=utf-8) + attachment + sandbox CSP + nosniff(THREAT_MODEL TM-ATT-12).
 * 참고 출처: 일반 관념(IANA media types), 저장소 내부 문서.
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
const XML = Buffer.from('<?xml version="1.0"?><!DOCTYPE a><a xmlns:h="http://www.w3.org/1999/xhtml"><h:script>alert(1)</h:script></a>');

/** [파일명, 바이트, 저장 MIME, 봇 응답 Content-Type] */
const CASES = [
  ['page.html', HTML, 'text/html', 'text/plain; charset=utf-8'],
  ['old.htm', HTML, 'text/html', 'text/plain; charset=utf-8'],
  ['data.json', Buffer.from('{"a":[1,2]}'), 'application/json', 'application/json; charset=utf-8'],
  ['feed.xml', XML, 'application/xml', 'text/plain; charset=utf-8'],
  ['conf.yaml', Buffer.from('a: 1\n'), 'application/yaml', 'application/yaml; charset=utf-8'],
  ['ci.yml', Buffer.from('on: push\n'), 'application/yaml', 'application/yaml; charset=utf-8'],
  ['server.log', Buffer.from('INFO ok\n'), 'text/plain', 'text/plain; charset=utf-8'],
  ['report.py', Buffer.from('print("안녕")\n'), 'text/plain', 'text/plain; charset=utf-8'],
  ['app.tsx', Buffer.from('export const A = () => null;\n'), 'text/plain', 'text/plain; charset=utf-8'],
] as const;

function docUpload(app: FastifyInstance, session: Session, conversationId: string, bytes: Buffer, name: string, declared = OCTET): Promise<LightMyRequestResponse> {
  return app.inject({
    method: 'POST',
    url: `/api/attachments?conversation_id=${conversationId}`,
    headers: {
      host: HOST,
      origin: ORIGIN,
      cookie: `${SESSION_COOKIE}=${session.token}`,
      'x-csrf-token': session.csrf,
      'content-type': declared,
      [ATTACHMENT_FILENAME_HEADER]: encodeURIComponent(name),
    },
    payload: bytes,
  });
}

describe('텍스트 계열 확장 — 사람 업로드·다운로드', () => {
  it.each(CASES)('%s → 201(mime %s), GET·HEAD 모두 octet-stream + attachment + sandbox CSP + nosniff + no-store', async (name, bytes, mime) => {
    ctx = await setupConvInt();
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'text');
    const up = await docUpload(c.app, a, channel, bytes, name);
    expect(up.statusCode, up.body).toBe(201);
    const body = up.json<{ attachment_id: string; attachment: { mime: string; filename: string; has_macros: boolean } }>();
    expect(body.attachment).toMatchObject({ mime, filename: name, has_macros: false });
    const head = await c.app.inject({ method: 'HEAD', url: `/api/attachments/${body.attachment_id}`, headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${a.token}` } });
    for (const res of [await download(c.app, a, body.attachment_id), head]) {
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe(OCTET);
      expect(String(res.headers['content-type'])).not.toMatch(/html|xml/u);
      expect(res.headers['content-disposition']).toBe(attachmentDisposition(name));
      expect(res.headers['content-security-policy']).toBe(ATTACHMENT_CSP);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });

  it('브라우저 선언 그대로(text/html·application/json)도 판정 MIME과 같으면 201, 판정과 다른 선언은 415', async () => {
    ctx = await setupConvInt();
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'declared');
    expect((await docUpload(c.app, a, channel, HTML, 'page.html', 'text/html; charset=utf-8')).statusCode).toBe(201);
    expect((await docUpload(c.app, a, channel, Buffer.from('{}'), 'a.json', 'application/json')).statusCode).toBe(201);
    expect((await docUpload(c.app, a, channel, HTML, 'page.html', 'image/png')).statusCode).toBe(415);
  });

  it('svg·xhtml·env·실행 파일은 415 unsupported_media_type이고 저장 0, 응답에 파일명·본문 없음', async () => {
    ctx = await setupConvInt();
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'excluded');
    const before = await counts(c.schema);
    for (const [name, bytes] of [
      ['icon.svg', SVG],
      ['page.xhtml', HTML],
      ['prod.env', Buffer.from('SECRET=x\n')],
      ['run.exe', Buffer.from('MZ text only\n')],
      ['setup.bat', Buffer.from('echo hi\n')],
    ] as const) {
      const res = await docUpload(c.app, a, channel, bytes, name);
      expect(res.statusCode, name).toBe(415);
      expect(res.json<{ error: { code: string } }>().error.code).toBe('unsupported_media_type');
      expect(res.body).not.toContain(name.split('.')[0]);
      expect(res.body).not.toContain('SECRET');
    }
    expect(await counts(c.schema)).toEqual(before);
  });
});

describe('텍스트 계열 확장 — 봇 다운로드 Content-Type', () => {
  it('봇 라우트: json·yaml·plain은 원래 mime + charset, html·xml은 text/plain; charset=utf-8(활성 콘텐츠 해석 차단), attachment + sandbox CSP + nosniff 유지', async () => {
    lc = await setupBotListener();
    const dm = lc.bot.dmConversationId;
    for (const [name, bytes, mime, type] of CASES) {
      const up = await http(
        lc.botPort,
        'POST',
        `/api/bot/v1/attachments?conversation_id=${dm}`,
        { authorization: `Bearer ${lc.token}`, 'content-type': OCTET, [ATTACHMENT_FILENAME_HEADER]: name },
        bytes,
      );
      expect(up.status, name).toBe(201);
      expect((up.json.attachment as { mime: string }).mime).toBe(mime);
      const id = up.json.attachment_id as string;
      const res = await http(lc.botPort, 'GET', `/api/bot/v1/attachments/${id}`, { authorization: `Bearer ${lc.token}` });
      expect(res.status, name).toBe(200);
      expect(res.headers['content-type'], name).toBe(type);
      expect(String(res.headers['content-type'])).not.toMatch(/html|xml/u);
      expect(String(res.headers['content-disposition'])).toMatch(/^attachment; filename="/u);
      expect(res.headers['content-security-policy']).toBe(ATTACHMENT_CSP);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    }
  });
});
