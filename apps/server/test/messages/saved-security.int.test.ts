import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SAVED_WRITES_PER_MINUTE } from '../../src/shared.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { send } from './msg-int-harness.js';

/** FR-MSG-12 보안 검토(SEC-r1): 존재 은폐 판정(404)이 레이트 리밋(429)보다 먼저, cursor 범위 밖은 DB 호출 전 400. 참고 출처: 일반 관념. */
let ctx: ConvIntContext;
let now = 0;

beforeEach(async () => {
  now = Date.now();
  ctx = await setupConvInt({ clock: () => now });
});

afterEach(async () => {
  await teardownConvInt(ctx);
});

const path = (id: string): string => `/api/messages/${id}/saved`;

describe('저장 존재 은폐 순서', () => {
  it('FR-MSG-12 리밋 소진 후에도 삭제·없는·비참여 메시지 PUT/DELETE는 404, 접근 가능한 메시지만 429', async () => {
    const a = await as(ctx.app, 'a');
    const b = await as(ctx.app, 'b');
    const general = await createChannel(ctx.app, a, 'general');
    await req(ctx.app, 'POST', `/api/conversations/${general}/join`, b);
    const live = await send(ctx.app, a, general, { body: '살아 있음' });
    const gone = await send(ctx.app, a, general, { body: '지울 글' });
    expect((await req(ctx.app, 'DELETE', `/api/messages/${gone.id}`, a)).statusCode).toBe(200);
    const secret = await createChannel(ctx.app, a, 'secret');
    const hidden = await send(ctx.app, a, secret, { body: 'b는 비참여' });

    for (let i = 0; i < SAVED_WRITES_PER_MINUTE; i += 1) {
      expect((await req(ctx.app, i % 2 === 0 ? 'PUT' : 'DELETE', path(live.id), b)).statusCode).toBe(200);
    }
    for (const method of ['PUT', 'DELETE'] as const) {
      for (const id of [gone.id, randomUUID(), hidden.id]) {
        const res = await req(ctx.app, method, path(id), b);
        expect({ method, status: res.statusCode, code: res.json<{ error: { code: string } }>().error.code }).toEqual({ method, status: 404, code: 'not_found' });
      }
      expect((await req(ctx.app, method, path(live.id), b)).statusCode).toBe(429);
    }
  });

  it('FR-MSG-12 404 탐색은 버킷 소비가 경로와 무관하게 같다(없는 UUID·삭제 메시지 60회 뒤 접근 가능 메시지 상태 동일 — 소비 비대칭 오라클 0)', async () => {
    const a = await as(ctx.app, 'a');
    const b = await as(ctx.app, 'b');
    const general = await createChannel(ctx.app, a, 'general');
    await req(ctx.app, 'POST', `/api/conversations/${general}/join`, b);
    const live = await send(ctx.app, a, general, { body: '살아 있음' });
    const gone = await send(ctx.app, a, general, { body: '지울 글' });
    expect((await req(ctx.app, 'DELETE', `/api/messages/${gone.id}`, a)).statusCode).toBe(200);
    const missing = randomUUID();
    for (let i = 0; i < SAVED_WRITES_PER_MINUTE; i += 1) {
      expect((await req(ctx.app, 'PUT', path(missing), a)).statusCode).toBe(404);
      expect((await req(ctx.app, 'PUT', path(gone.id), b)).statusCode).toBe(404);
    }
    const afterMissing = (await req(ctx.app, 'PUT', path(live.id), a)).statusCode;
    const afterDeleted = (await req(ctx.app, 'PUT', path(live.id), b)).statusCode;
    expect({ afterMissing, afterDeleted }).toEqual({ afterMissing: 200, afterDeleted: 200 });
  });
});

describe('저장 cursor 범위', () => {
  const MAX_MICROS = 253402300799999999n; // 9999-12-31T23:59:59.999999Z
  const cursor = (micros: string): string => Buffer.from(`${micros}:${randomUUID()}`, 'utf8').toString('base64url');

  it('FR-MSG-12 signed bigint·timestamp 범위 밖 cursor는 400 invalid_request(500 0), 경계 안은 200', async () => {
    const a = await as(ctx.app, 'a');
    for (const micros of ['9999999999999999999', '9223372036854775808', (MAX_MICROS + 1n).toString(), '-1']) {
      const res = await req(ctx.app, 'GET', `/api/saved?cursor=${cursor(micros)}`, a);
      expect({ micros, status: res.statusCode }).toEqual({ micros, status: 400 });
      expect(res.json<{ error: { code: string } }>().error.code).toBe('invalid_request');
    }
    for (const micros of ['0', MAX_MICROS.toString()]) {
      const res = await req(ctx.app, 'GET', `/api/saved?cursor=${cursor(micros)}`, a);
      expect({ micros, status: res.statusCode }).toEqual({ micros, status: 200 });
    }
  });
});
