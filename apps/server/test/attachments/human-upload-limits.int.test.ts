import { randomUUID } from 'node:crypto';
import { connect, type AddressInfo, type Socket } from 'node:net';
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

/** 실제 소켓으로 요청 머리를 보낸다(본문은 호출자가 쓴다). 첫 응답의 상태 코드(응답 없이 닫히면 0). */
function openUpload(port: number, session: Session, conversationId: string, head: Record<string, string>): { socket: Socket; status: Promise<number> } {
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => undefined);
  let text = '';
  const status = new Promise<number>((resolve) => {
    socket.on('data', (chunk: Buffer) => {
      text += chunk.toString('latin1');
      const m = /^HTTP\/1\.1 (\d{3})/.exec(text);
      if (m) resolve(Number(m[1]));
    });
    socket.on('close', () => resolve(0));
  });
  const headers = { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${session.token}`, 'x-csrf-token': session.csrf, 'content-type': 'image/png', ...head };
  const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
  socket.write([`POST /api/attachments?conversation_id=${conversationId} HTTP/1.1`, ...lines, '', ''].join('\r\n'));
  return { socket, status };
}

/** 선언 길이만큼 PNG가 아닌 바이트를 끝까지 보낸다: 본문 전 판정을 통과하면 처리기가 415로 거절한다(선언 바이트는 기록된 채). 상태 코드. */
async function declareFull(port: number, session: Session, conversationId: string, bytes: number): Promise<number> {
  const raw = openUpload(port, session, conversationId, { 'content-length': String(bytes), connection: 'close' });
  raw.socket.write(Buffer.alloc(bytes, 0));
  const status = await raw.status;
  raw.socket.destroy();
  return status;
}

async function listen(c: ConvIntContext): Promise<number> {
  await c.app.listen({ port: 0, host: '127.0.0.1' });
  return (c.app.server.address() as AddressInfo).port;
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

  it('Content-Length 없는(chunked) 업로드는 본문 전 411이고 저장 0, 일 사용량을 쓰지 않는다', async () => {
    const { c, a, channel } = await shared();
    const port = await listen(c);
    const days = Math.floor(HUMAN_UPLOAD_BYTES_PER_DAY / ATTACHMENT_DOC_MAX_BYTES);
    for (let i = 0; i < 3; i += 1) {
      const raw = openUpload(port, a, channel, { 'transfer-encoding': 'chunked' });
      expect(await raw.status).toBe(411);
      raw.socket.destroy();
    }
    expect(await stored(c, c.ids.a)).toBe(0);
    // 일 사용량이 그대로면 25 MiB 선언 ×(일 상한/25 MiB)번이 모두 허용된다.
    for (let i = 0; i < days; i += 1) expect(await declareFull(port, a, channel, ATTACHMENT_DOC_MAX_BYTES)).toBe(415);
    expect((await upload(c.app, a, channel, png(), 'image/png')).statusCode).toBe(429);
    expect(await stored(c, c.ids.a)).toBe(0);
  }, 120_000);

  it('25 MiB를 넘는 선언 길이는 본문을 보내지 않아도 413이고 저장 0이다', async () => {
    const { c, a, channel } = await shared();
    const port = await listen(c);
    const raw = openUpload(port, a, channel, { 'content-length': String(ATTACHMENT_DOC_MAX_BYTES + 1) });
    expect(await raw.status).toBe(413);
    raw.socket.destroy();
    expect(await stored(c, c.ids.a)).toBe(0);
    expect((await upload(c.app, a, channel, png(), 'image/png')).statusCode).toBe(201);
  });

  it('허용된 선언 바이트는 415로 끝나도 일 사용량에 남아, 잔여 이내는 201이고 잔여를 넘는 선언은 본문 전 429(기록 없음)다', async () => {
    const { c, a, b, channel } = await shared();
    const port = await listen(c);
    const rounds = Math.floor(HUMAN_UPLOAD_BYTES_PER_DAY / ATTACHMENT_DOC_MAX_BYTES) - 1;
    for (let i = 0; i < rounds; i += 1) expect(await declareFull(port, a, channel, ATTACHMENT_DOC_MAX_BYTES)).toBe(415);
    const left = HUMAN_UPLOAD_BYTES_PER_DAY - rounds * ATTACHMENT_DOC_MAX_BYTES;
    const small = png();
    expect((await upload(c.app, a, channel, small, 'image/png')).statusCode).toBe(201);
    const over = openUpload(port, a, channel, { 'content-length': String(left - small.length + 1) });
    expect(await over.status).toBe(429);
    over.socket.destroy();
    expect(await stored(c, c.ids.a)).toBe(1);
    // 바로 앞 429는 기록되지 않았다: 잔여에 정확히 맞는 선언은 여전히 허용되고(415), 그 뒤로는 잔여가 없다.
    expect(await declareFull(port, a, channel, left - small.length)).toBe(415);
    expect((await upload(c.app, a, channel, png(), 'image/png')).statusCode).toBe(429);
    expect((await upload(c.app, b, channel, png(), 'image/png')).statusCode).toBe(201);
  }, 120_000);

  it('업로드 연결이 덜 보내고 끊기·더 보내기·413 뒤 계속 보내다 끊기로 끝나도 같은 서버가 다음 업로드를 201로 받는다', async () => {
    const crashes: unknown[] = [];
    const onCrash = (error: unknown): void => {
      crashes.push(error);
    };
    process.on('uncaughtException', onCrash);
    process.on('unhandledRejection', onCrash);
    try {
      const { c, a, channel } = await shared();
      const port = await listen(c);
      const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

      const short = openUpload(port, a, channel, { 'content-length': '100000' });
      short.socket.write(Buffer.alloc(1000, 0x41));
      await pause(100);
      short.socket.destroy();

      const long = openUpload(port, a, channel, { 'content-length': '10' });
      long.socket.write(Buffer.alloc(64 * 1024, 0x41));
      await pause(100);
      long.socket.destroy();

      const big = openUpload(port, a, channel, { 'content-length': String(ATTACHMENT_DOC_MAX_BYTES + 1) });
      expect(await big.status).toBe(413);
      for (let i = 0; i < 8 && !big.socket.destroyed; i += 1) big.socket.write(Buffer.alloc(256 * 1024, 0x41));
      await pause(100);
      big.socket.destroy();
      await pause(200);

      expect((await upload(c.app, a, channel, png(), 'image/png')).statusCode).toBe(201);
      expect(crashes).toEqual([]);
    } finally {
      process.off('uncaughtException', onCrash);
      process.off('unhandledRejection', onCrash);
    }
  }, 30_000);

  it('미결속 바이트 상한을 채운 사용자의 다음 업로드는 429·저장 0이고 다른 사용자는 201이다', async () => {
    const { c, a, b, channel } = await shared();
    const rows = await fillUnboundBytes(c, channel, c.ids.a);
    expect((await upload(c.app, a, channel, png(), 'image/png')).statusCode).toBe(429);
    expect(await stored(c, c.ids.a)).toBe(rows);
    expect((await upload(c.app, b, channel, png(), 'image/png')).statusCode).toBe(201);
  });
});
