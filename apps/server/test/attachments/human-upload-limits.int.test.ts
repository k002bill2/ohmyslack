import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { HUMAN_UNBOUND_MAX_BYTES, HUMAN_UPLOAD_BYTES_PER_DAY, HUMAN_UNBOUND_MAX_COUNT, HUMAN_UPLOADS_PER_MINUTE } from '../../src/modules/attachments/upload-limits.js';
import { ATTACHMENT_DOC_MAX_BYTES, ATTACHMENTS_PER_MESSAGE_MAX } from '../../src/shared.js';
import type { Session } from '../auth/members-int-harness.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { png, upload, uploadedId } from './att-harness.js';

/**
 * SR-D-02: 사람 업로드 사용자별 상한 — (a) 건수(분)·바이트(일) limiter, (b) 미결속 첨부 개수·바이트. 초과는 429·저장 0,
 * 다른 사용자는 독립, 메시지에 결속하면 미결속 한도가 돌아온다.
 */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

async function stored(c: ConvIntContext, userId: string): Promise<number> {
  const res = await c.schema.pool.query<{ n: number }>('SELECT count(*)::int AS n FROM attachments WHERE uploader_id = $1', [userId]);
  return res.rows[0]?.n ?? 0;
}

async function bindAll(c: ConvIntContext, session: Session, channel: string, ids: readonly string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += ATTACHMENTS_PER_MESSAGE_MAX) {
    const sent = await req(c.app, 'POST', `/api/conversations/${channel}/messages`, session, {
      client_message_id: randomUUID(),
      body: '첨부',
      attachment_ids: ids.slice(i, i + ATTACHMENTS_PER_MESSAGE_MAX),
    });
    expect(sent.statusCode).toBe(201);
  }
}

async function uploadMany(c: ConvIntContext, session: Session, channel: string, n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) ids.push(await uploadedId(c.app, session, channel, png(), 'image/png'));
  return ids;
}

/** 큰 문서를 실제로 올리는 대신 미결속 메타 행을 바이트 상한까지 채운다(판정 대상은 저장된 byte_size 합). 넣은 행 수. */
async function fillUnboundBytes(c: ConvIntContext, channel: string, userId: string): Promise<number> {
  const rows = HUMAN_UNBOUND_MAX_BYTES / ATTACHMENT_DOC_MAX_BYTES;
  for (let i = 0; i < rows; i += 1) {
    await c.schema.pool.query(
      `INSERT INTO attachments (id, conversation_id, uploader_id, mime, byte_size, sha256, filename, has_macros, created_at, expires_at)
       VALUES ($1, $2, $3, 'application/pdf', $4, 'x', 'big.pdf', false, now(), now() + interval '90 days')`,
      [randomUUID(), channel, userId, ATTACHMENT_DOC_MAX_BYTES],
    );
  }
  return rows;
}

/** Content-Length 없이(chunked) 실제 소켓으로 올린다. 응답 상태 코드. */
function chunkedUpload(port: number, session: Session, conversationId: string, bytes: Buffer): Promise<number> {
  return new Promise((resolve, reject) => {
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
        'content-type': 'image/png',
        'transfer-encoding': 'chunked',
      },
    });
    r.on('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    r.on('error', reject);
    r.end(bytes);
  });
}

/** Content-Length 없이(chunked) `bytes`만큼 보내는 사용자별 일 바이트 정산 검증용: 상태 코드만 돌려준다(413이면 서버가 끊으므로 소켓 오류는 무시). */
function chunkedStatus(port: number, session: Session, conversationId: string, bytes: Buffer): Promise<number> {
  return chunkedUpload(port, session, conversationId, bytes).catch(() => 0);
}

async function shared(): Promise<{ c: ConvIntContext; a: Session; b: Session; channel: string }> {
  ctx = await setupConvInt();
  const c = ctx;
  const a = await as(c.app, 'a');
  const b = await as(c.app, 'b');
  const channel = await createChannel(c.app, a, 'limits');
  expect((await req(c.app, 'POST', `/api/conversations/${channel}/join`, b)).statusCode).toBe(200);
  return { c, a, b, channel };
}

describe('사람 업로드 사용자별 상한(SR-D-02)', () => {
  it('1분 건수 상한+1번째 업로드는 429와 retry-after이고 저장되지 않으며 다른 사용자는 영향이 없다', async () => {
    const { c, a, b, channel } = await shared();
    // 미결속 한도에 먼저 걸리지 않도록 중간에 결속해 둔다.
    const first = await uploadMany(c, a, channel, HUMAN_UNBOUND_MAX_COUNT);
    await bindAll(c, a, channel, first);
    await uploadMany(c, a, channel, HUMAN_UPLOADS_PER_MINUTE - HUMAN_UNBOUND_MAX_COUNT);

    const over = await upload(c.app, a, channel, png(), 'image/png');
    expect(over.statusCode).toBe(429);
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    expect(await stored(c, c.ids.a)).toBe(HUMAN_UPLOADS_PER_MINUTE);

    expect((await upload(c.app, b, channel, png(), 'image/png')).statusCode).toBe(201);
  });

  it('미결속 개수 상한+1번째는 429·저장 0이고 다른 사용자는 독립이며 메시지에 결속하면 다시 올릴 수 있다', async () => {
    const { c, a, b, channel } = await shared();
    const ids = await uploadMany(c, a, channel, HUMAN_UNBOUND_MAX_COUNT);

    expect((await upload(c.app, a, channel, png(), 'image/png')).statusCode).toBe(429);
    expect(await stored(c, c.ids.a)).toBe(HUMAN_UNBOUND_MAX_COUNT);
    expect((await upload(c.app, b, channel, png(), 'image/png')).statusCode).toBe(201);

    await bindAll(c, a, channel, ids.slice(0, ATTACHMENTS_PER_MESSAGE_MAX));
    expect((await upload(c.app, a, channel, png(), 'image/png')).statusCode).toBe(201);
    expect(await stored(c, c.ids.a)).toBe(HUMAN_UNBOUND_MAX_COUNT + 1);
  });

  it('길이를 미리 알리지 않은(chunked) 업로드도 저장 트랜잭션 안 판정으로 미결속 바이트 상한을 넘으면 429·저장 0이다', async () => {
    const { c, a, channel } = await shared();
    await fillUnboundBytes(c, channel, c.ids.a);
    await c.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (c.app.server.address() as AddressInfo).port;
    expect(await chunkedUpload(port, a, channel, png())).toBe(429);
    expect(await stored(c, c.ids.a)).toBe(HUMAN_UNBOUND_MAX_BYTES / ATTACHMENT_DOC_MAX_BYTES);
  });

  it('25 MiB를 넘는 chunked 본문이 413으로 끝나도 받은 바이트가 일 상한에 정산되어 반복하면 다음 업로드가 429다', async () => {
    const { c, a, channel } = await shared();
    await c.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (c.app.server.address() as AddressInfo).port;
    const big = Buffer.alloc(ATTACHMENT_DOC_MAX_BYTES + 1024, 0x41);
    const rounds = Math.ceil(HUMAN_UPLOAD_BYTES_PER_DAY / ATTACHMENT_DOC_MAX_BYTES);
    for (let i = 0; i < rounds; i += 1) expect(await chunkedStatus(port, a, channel, big)).toBe(413);
    // 분당 건수(30)는 남아 있다: 거절 사유는 일 바이트 정산뿐이다.
    expect(await chunkedUpload(port, a, channel, png())).toBe(429);
    expect(await stored(c, c.ids.a)).toBe(0);
  }, 60_000);

  it('미결속 바이트 상한을 채운 사용자의 다음 업로드는 429·저장 0이고 다른 사용자는 201이다', async () => {
    const { c, a, b, channel } = await shared();
    const rows = await fillUnboundBytes(c, channel, c.ids.a);
    expect((await upload(c.app, a, channel, png(), 'image/png')).statusCode).toBe(429);
    expect(await stored(c, c.ids.a)).toBe(rows);
    expect((await upload(c.app, b, channel, png(), 'image/png')).statusCode).toBe(201);
  });
});
