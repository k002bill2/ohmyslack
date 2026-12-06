import Fastify from 'fastify';
import { connect, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HttpError, toHttpError } from '../../src/http/errors.js';
import { humanUploadGuards, registerUploadRoute } from '../../src/modules/attachments/routes.js';
import type { AttachmentsService } from '../../src/modules/attachments/index.js';
import { createHumanUploadLimiter, HUMAN_UPLOAD_BYTES_PER_DAY, type HumanUploadLimiter } from '../../src/modules/attachments/upload-limits.js';
import { ATTACHMENT_DOC_MAX_BYTES } from '../../src/shared.js';

/**
 * 사람 업로드 상한 판정은 본문 전(onRequest)에 선언 길이로만 한다(SR-D-02 재설계): Content-Length 없으면 411, 25 MiB 초과 413,
 * 일 잔여 초과 429(기록 없음), 허용이면 선언 바이트를 즉시 기록(뒤의 415·중단에도 환불 없음). 어떤 끊김에도 프로세스는 살아 있다.
 */
interface Spy {
  readonly limiter: HumanUploadLimiter;
  readonly taken: number[];
}

function spyOn(limiter: HumanUploadLimiter): Spy {
  const taken: number[] = [];
  return {
    taken,
    limiter: {
      ...limiter,
      take: (userId, bytes) => {
        const decision = limiter.take(userId, bytes);
        if (decision.ok) taken.push(bytes);
        return decision;
      },
    },
  };
}

const crashes: unknown[] = [];
const onCrash = (error: unknown): void => {
  crashes.push(error);
};
let closer: (() => Promise<void>) | undefined;

beforeEach(() => {
  crashes.length = 0;
  process.on('uncaughtException', onCrash);
  process.on('unhandledRejection', onCrash);
});

afterEach(async () => {
  process.off('uncaughtException', onCrash);
  process.off('unhandledRejection', onCrash);
  await closer?.();
  closer = undefined;
});

async function start(spy: Spy, status = 200): Promise<number> {
  const app = Fastify();
  app.setErrorHandler((error, request, reply) => {
    const http = toHttpError(error);
    void reply.code(http.statusCode).send({ error: { code: http.code, request_id: request.id } });
  });
  const guards = humanUploadGuards({ assertUnboundRoom: async () => undefined } as unknown as AttachmentsService, spy.limiter);
  app.addHook('onRequest', async (request) => {
    request.auth = { user: { id: 'u1' } } as never;
  });
  registerUploadRoute(app, '/up', { access: 'account', onRequest: [guards.admit], preHandler: [] }, async (_request, reply) => {
    if (status !== 200) throw new HttpError(status, 'unsupported_media_type');
    return reply.send({ ok: true });
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  closer = () => app.close();
  return (app.server.address() as AddressInfo).port;
}

interface Raw {
  readonly socket: Socket;
  /** 첫 응답의 상태 코드(응답 없이 닫히면 0). */
  readonly status: Promise<number>;
  readonly headers: Promise<string>;
}

/** 원시 소켓으로 요청 머리만 보낸다. 본문은 호출자가 직접 쓴다. */
function open(port: number, head: Record<string, string>): Raw {
  const socket = connect(port, '127.0.0.1');
  socket.on('error', () => undefined);
  let buffered = '';
  const headers = new Promise<string>((resolve) => {
    socket.on('data', (chunk: Buffer) => {
      buffered += chunk.toString('latin1');
      if (buffered.includes('\r\n\r\n')) resolve(buffered);
    });
    socket.on('close', () => resolve(buffered));
  });
  const status = headers.then((text) => Number(/^HTTP\/1\.1 (\d{3})/.exec(text)?.[1] ?? 0));
  const lines = Object.entries({ host: '127.0.0.1', 'content-type': 'image/png', ...head }).map(([k, v]) => `${k}: ${v}`);
  socket.write(['POST /up HTTP/1.1', ...lines, '', ''].join('\r\n'));
  return { socket, status, headers };
}

const settle = (ms = 50): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 정상 업로드 하나: 서버가 살아 있으면 200. */
async function healthy(port: number): Promise<number> {
  const raw = open(port, { 'content-length': '4', connection: 'close' });
  raw.socket.write('abcd');
  return raw.status;
}

describe('사람 업로드 본문 전 판정(선언 길이)', () => {
  it('Content-Length 없는(chunked) 업로드는 본문 전 411 length_required·Connection: close이고 사용량을 기록하지 않는다', async () => {
    const spy = spyOn(createHumanUploadLimiter());
    const port = await start(spy);
    const raw = open(port, { 'transfer-encoding': 'chunked' });
    const head = await raw.headers;
    expect(await raw.status).toBe(411);
    expect(head.toLowerCase()).toContain('connection: close');
    expect(head).toContain('length_required');
    raw.socket.destroy();
    expect(spy.taken).toEqual([]);
  });

  it('선언 길이가 25 MiB를 넘으면 본문을 보내지 않아도 413이고 기록하지 않는다', async () => {
    const spy = spyOn(createHumanUploadLimiter());
    const port = await start(spy);
    const raw = open(port, { 'content-length': String(ATTACHMENT_DOC_MAX_BYTES + 1) });
    expect(await raw.status).toBe(413);
    raw.socket.destroy();
    expect(spy.taken).toEqual([]);
  });

  it('형식이 잘못된 Content-Length는 본문을 받지 않고 거절된다(Node 파서 400이 먼저, admit의 411은 방어용)', async () => {
    const spy = spyOn(createHumanUploadLimiter());
    const port = await start(spy);
    const raw = open(port, { 'content-length': '1e3' });
    expect([400, 411]).toContain(await raw.status);
    raw.socket.destroy();
    expect(spy.taken).toEqual([]);
  });

  it('일 잔여를 넘는 선언 길이는 본문 전 429·기록 없음, 잔여 이내는 허용되고 선언 바이트만큼 기록된다', async () => {
    let now = 1_000_000;
    const limiter = createHumanUploadLimiter(() => now);
    expect(limiter.take('u1', HUMAN_UPLOAD_BYTES_PER_DAY - 10).ok).toBe(true);
    now += 1;
    const spy = spyOn(limiter);
    const port = await start(spy);

    const over = open(port, { 'content-length': '11' });
    expect(await over.status).toBe(429);
    over.socket.destroy();
    expect(spy.taken).toEqual([]);

    const fits = open(port, { 'content-length': '10', connection: 'close' });
    fits.socket.write('0123456789');
    expect(await fits.status).toBe(200);
    expect(spy.taken).toEqual([10]);
    expect(limiter.take('u1', 1).ok).toBe(false);
  });

  it('허용 뒤 처리기가 415로 끝나도 선언 바이트는 기록된 채 남는다', async () => {
    const spy = spyOn(createHumanUploadLimiter());
    const port = await start(spy, 415);
    const raw = open(port, { 'content-length': '6', connection: 'close' });
    raw.socket.write('abcdef');
    expect(await raw.status).toBe(415);
    expect(spy.taken).toEqual([6]);
  });
});

describe('업로드 연결이 어떻게 끝나도 프로세스는 살아 있다', () => {
  it('선언 길이만큼 다 보내지 않고 끊어도 서버는 다음 업로드를 받는다(선언 바이트는 기록)', async () => {
    const spy = spyOn(createHumanUploadLimiter());
    const port = await start(spy);
    const raw = open(port, { 'content-length': '100000' });
    raw.socket.write(Buffer.alloc(1000, 1));
    await settle();
    raw.socket.destroy();
    await settle(100);
    expect(await healthy(port)).toBe(200);
    expect(spy.taken[0]).toBe(100000);
    expect(crashes).toEqual([]);
  });

  it('선언보다 많이 보내도 서버는 다음 업로드를 받는다', async () => {
    const spy = spyOn(createHumanUploadLimiter());
    const port = await start(spy);
    const raw = open(port, { 'content-length': '10' });
    raw.socket.write(Buffer.alloc(64 * 1024, 0x41));
    await settle(100);
    raw.socket.destroy();
    await settle(100);
    expect(await healthy(port)).toBe(200);
    expect(crashes).toEqual([]);
  });

  it('413 응답 뒤에도 계속 보내다 끊어도 서버는 다음 업로드를 받는다', async () => {
    const spy = spyOn(createHumanUploadLimiter());
    const port = await start(spy);
    const raw = open(port, { 'content-length': String(ATTACHMENT_DOC_MAX_BYTES + 1) });
    expect(await raw.status).toBe(413);
    for (let i = 0; i < 8 && !raw.socket.destroyed; i += 1) raw.socket.write(Buffer.alloc(256 * 1024, 0x41));
    await settle(100);
    raw.socket.destroy();
    await settle(100);
    expect(await healthy(port)).toBe(200);
    expect(crashes).toEqual([]);
  });

  it('25 MiB를 넘는 chunked 본문을 보내다 끊어도 서버는 다음 업로드를 받는다', async () => {
    const spy = spyOn(createHumanUploadLimiter());
    const port = await start(spy);
    const raw = open(port, { 'transfer-encoding': 'chunked' });
    const chunk = Buffer.alloc(1024 * 1024, 0x41);
    const frame = Buffer.concat([Buffer.from(`${chunk.length.toString(16)}\r\n`), chunk, Buffer.from('\r\n')]);
    for (let i = 0; i < 27 && !raw.socket.destroyed; i += 1) {
      raw.socket.write(frame);
      await settle(5);
    }
    await settle(100);
    raw.socket.destroy();
    await settle(200);
    expect(await healthy(port)).toBe(200);
    expect(crashes).toEqual([]);
  });
});
