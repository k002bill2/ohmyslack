import Fastify from 'fastify';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { humanUploadGuards, registerUploadRoute } from '../../src/modules/attachments/routes.js';
import type { AttachmentsService } from '../../src/modules/attachments/index.js';
import type { HumanUploadLimiter } from '../../src/modules/attachments/upload-limits.js';

/** chunked 업로드의 일 바이트 정산: 어떻게 끝나든(정상·413·중단) 실제 받은 바이트가 한 번만 기록된다. */
interface Spy {
  readonly limiter: HumanUploadLimiter;
  readonly taken: number[];
  readonly recorded: number[];
}

function spyLimiter(): Spy {
  const taken: number[] = [];
  const recorded: number[] = [];
  const limiter: HumanUploadLimiter = {
    take: () => ({ ok: true }),
    takeBytes: (_u, bytes) => {
      taken.push(bytes);
      return { ok: true };
    },
    recordBytes: (_u, bytes) => {
      recorded.push(bytes);
    },
    checkBytes: () => ({ ok: true }),
  };
  return { limiter, taken, recorded };
}

let closer: (() => Promise<void>) | undefined;
afterEach(async () => {
  await closer?.();
  closer = undefined;
});

async function start(spy: Spy, limit: number): Promise<number> {
  const app = Fastify();
  const guards = humanUploadGuards({ assertUnboundRoom: async () => undefined } as unknown as AttachmentsService, spy.limiter);
  app.addHook('onRequest', async (request) => {
    request.auth = { user: { id: 'u1' } } as never;
  });
  registerUploadRoute(
    app,
    '/up',
    { access: 'account', onRequest: [guards.admit], preParsing: [guards.count], preHandler: [guards.settle] },
    async () => ({ ok: true }),
  );
  app.register(async () => undefined);
  await app.listen({ port: 0, host: '127.0.0.1' });
  closer = () => app.close();
  void limit;
  return (app.server.address() as AddressInfo).port;
}

function send(port: number, bytes: Buffer, abortAfter?: number): Promise<number> {
  return new Promise((resolve) => {
    const r = httpRequest({ host: '127.0.0.1', port, method: 'POST', path: '/up', headers: { 'content-type': 'image/png', 'transfer-encoding': 'chunked' } });
    r.on('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    r.on('error', () => resolve(0));
    if (abortAfter === undefined) r.end(bytes);
    else {
      r.write(bytes.subarray(0, abortAfter), () => setTimeout(() => { r.destroy(); resolve(0); }, 50));
    }
  });
}

const settled = (spy: Spy): number => spy.taken.length + spy.recorded.length;
const waitFor = async (fn: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 20));
};

describe('chunked 업로드 일 바이트 정산', () => {
  it('정상 업로드는 받은 길이로 한 번만 정산하고 종료 훅은 다시 기록하지 않는다', async () => {
    const spy = spyLimiter();
    const port = await start(spy, 0);
    expect(await send(port, Buffer.alloc(1000, 1))).toBe(200);
    await new Promise((r) => setTimeout(r, 100));
    expect(spy.taken).toEqual([1000]);
    expect(spy.recorded).toEqual([]);
  });

  it('25 MiB 초과로 413이면 settle에 못 닿아도 실제 받은 바이트(0이 아님)를 종료 시 한 번 기록한다', async () => {
    const spy = spyLimiter();
    const port = await start(spy, 0);
    expect(await send(port, Buffer.alloc(26 * 1024 * 1024, 1))).toBe(413);
    await waitFor(() => settled(spy) > 0);
    expect(spy.taken).toEqual([]);
    expect(spy.recorded).toHaveLength(1);
    expect(spy.recorded[0]).toBeGreaterThanOrEqual(25 * 1024 * 1024);
  });

  it('본문 도중 클라이언트가 끊어도 받은 바이트를 한 번 기록한다', async () => {
    const spy = spyLimiter();
    const port = await start(spy, 0);
    await send(port, Buffer.alloc(4096, 1), 4096);
    await waitFor(() => settled(spy) > 0);
    expect(spy.taken).toEqual([]);
    expect(spy.recorded).toEqual([4096]);
  });
});
