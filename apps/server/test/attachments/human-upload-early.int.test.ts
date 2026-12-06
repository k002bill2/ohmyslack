import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { ATTACHMENT_DOC_MAX_BYTES } from '../../src/shared.js';
import type { Session } from '../auth/members-int-harness.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { counts, png, upload } from './att-harness.js';

/**
 * SR-D2-01: 사람 업로드도 봇 경로처럼 body를 받기 **전**(onRequest)에 대화 write 접근을 판정한다.
 * 비참여·삭제 대화로 25 MiB Content-Length 헤더만 보내도 404가 먼저 와야 한다(수정 전: body를 기다리다 타임아웃).
 */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const EARLY_MS = 2000;

/** 25 MiB Content-Length 헤더만 보내고 body는 보내지 않는다. EARLY_MS 안에 응답이 오면 상태 코드, 아니면 'timeout'. */
function headersOnly(port: number, session: Session, conversationId: string): Promise<number | 'timeout'> {
  return new Promise((resolve) => {
    const r = httpRequest({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: `/api/attachments?conversation_id=${conversationId}`,
      headers: {
        host: HOST,
        origin: ORIGIN,
        cookie: `${SESSION_COOKIE}=${session.token}`,
        'x-csrf-token': session.csrf,
        'content-type': 'application/pdf',
        'content-length': String(ATTACHMENT_DOC_MAX_BYTES),
      },
    });
    const timer = setTimeout(() => {
      r.destroy();
      resolve('timeout');
    }, EARLY_MS);
    r.on('response', (res) => {
      clearTimeout(timer);
      res.resume();
      r.destroy();
      resolve(res.statusCode ?? 0);
    });
    r.on('error', () => undefined);
    r.flushHeaders();
  });
}

async function listen(c: ConvIntContext): Promise<number> {
  await c.app.listen({ port: 0, host: '127.0.0.1' });
  return (c.app.server.address() as AddressInfo).port;
}

describe('사람 업로드 — body 수신 전 대화 판정(SR-D2-01)', () => {
  it('비참여 대화와 삭제된 대화로 25 MiB 헤더만 보내면 body를 기다리지 않고 404가 먼저 오고 저장 0이다', async () => {
    ctx = await setupConvInt();
    const c = ctx;
    const a = await as(c.app, 'a');
    const outsider = await as(c.app, 'c');
    const channel = await createChannel(c.app, a, 'early');
    const doomed = await createChannel(c.app, a, 'doomed');
    await c.schema.pool.query('UPDATE conversations SET deleted_at = now(), deleted_by = $2 WHERE id = $1', [doomed, c.ids.a]);
    const port = await listen(c);

    expect(await headersOnly(port, outsider, channel)).toBe(404);
    expect(await headersOnly(port, a, doomed)).toBe(404);
    expect(await counts(c.schema)).toEqual({ meta: 0, blobs: 0 });
  });

  it('참여 중인 대화 업로드는 그대로 201이고 나간 뒤에는 404다', async () => {
    ctx = await setupConvInt();
    const c = ctx;
    const a = await as(c.app, 'a');
    const b = await as(c.app, 'b');
    const channel = await createChannel(c.app, a, 'normal');
    expect((await req(c.app, 'POST', `/api/conversations/${channel}/join`, b)).statusCode).toBe(200);
    expect((await upload(c.app, b, channel, png(), 'image/png')).statusCode).toBe(201);
    expect((await req(c.app, 'DELETE', `/api/conversations/${channel}/membership`, b)).statusCode).toBe(204);
    expect((await upload(c.app, b, channel, png(), 'image/png')).statusCode).toBe(404);
    expect((await counts(c.schema)).meta).toBe(1);
  });
});
