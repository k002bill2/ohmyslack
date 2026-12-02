import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REACTION_WRITES_PER_MINUTE, SAVED_WRITES_PER_MINUTE } from '../../src/shared.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { send } from './msg-int-harness.js';

/** FR-MSG-12 / TRD R3.14 §5: 계정별 저장 쓰기 상한(60초 창, 버킷 saved — 반응과 분리). 주입 시계로 창을 넘긴다. 참고 출처: 일반 관념. */
let ctx: ConvIntContext;
let now = 0;

beforeEach(async () => {
  now = Date.now();
  ctx = await setupConvInt({ clock: () => now });
});

afterEach(async () => {
  await teardownConvInt(ctx);
});

describe('저장 레이트 리밋', () => {
  it('FR-MSG-12 저장 쓰기 상한 초과는 429 rate_limited·저장 0, 반응 버킷과 분리, 다른 계정 영향 없음, 창이 지나면 다시 허용', async () => {
    const a = await as(ctx.app, 'a');
    const b = await as(ctx.app, 'b');
    const general = await createChannel(ctx.app, a, 'general');
    await req(ctx.app, 'POST', `/api/conversations/${general}/join`, b);
    const root = await send(ctx.app, a, general, { body: '원문' });
    const other = await send(ctx.app, a, general, { body: '다른 글' });
    const path = (id: string): string => `/api/messages/${id}/saved`;
    const rows = async (): Promise<number> => (await ctx.schema.pool.query('SELECT 1 FROM saved_messages WHERE user_id = $1', [ctx.ids.a])).rowCount ?? -1;

    for (let i = 0; i < SAVED_WRITES_PER_MINUTE; i += 1) {
      expect((await req(ctx.app, i % 2 === 0 ? 'PUT' : 'DELETE', path(root.id), a)).statusCode).toBe(200);
    }
    expect(await rows()).toBe(0);
    const over = await req(ctx.app, 'PUT', path(other.id), a);
    expect(over.statusCode).toBe(429);
    expect(over.json<{ error: { code: string } }>().error.code).toBe('rate_limited');
    expect(await rows()).toBe(0);
    expect((await req(ctx.app, 'DELETE', path(root.id), a)).statusCode).toBe(429);

    // 반응 버킷은 별도다(저장 상한을 다 써도 반응은 허용).
    expect(REACTION_WRITES_PER_MINUTE).toBeGreaterThan(0);
    expect((await req(ctx.app, 'PUT', `/api/messages/${root.id}/reactions/${encodeURIComponent('👍')}`, a)).statusCode).toBe(200);
    // 계정별 창: B는 영향 없다.
    expect((await req(ctx.app, 'PUT', path(other.id), b)).statusCode).toBe(200);

    now += 59_000;
    expect((await req(ctx.app, 'PUT', path(other.id), a)).statusCode).toBe(429);
    now += 1_001;
    expect((await req(ctx.app, 'PUT', path(other.id), a)).statusCode).toBe(200);
    expect(await rows()).toBe(1);
  });
});
