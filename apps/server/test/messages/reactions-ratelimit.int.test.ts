import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REACTION_WRITES_PER_MINUTE } from '../../src/shared.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { send } from './msg-int-harness.js';

/** FR-MSG-11 / TRD R3.13 §5: 계정별 반응 쓰기 상한(60초 창). 주입 시계로 창을 넘기며 고정 sleep은 쓰지 않는다. 참고 출처: 일반 관념. */
let ctx: ConvIntContext;
let now = 0;

beforeEach(async () => {
  now = Date.now();
  ctx = await setupConvInt({ clock: () => now });
});

afterEach(async () => {
  await teardownConvInt(ctx);
});

describe('메시지 반응 레이트 리밋', () => {
  it(`FR-MSG-11 분당 ${REACTION_WRITES_PER_MINUTE}회 초과 쓰기는 429 rate_limited·저장 0, 다른 계정은 영향 없고 창이 지나면 다시 허용`, async () => {
    const a = await as(ctx.app, 'a');
    const b = await as(ctx.app, 'b');
    const general = await createChannel(ctx.app, a, 'general');
    await req(ctx.app, 'POST', `/api/conversations/${general}/join`, b);
    const root = await send(ctx.app, a, general, { body: '원문' });
    const path = (emoji: string): string => `/api/messages/${root.id}/reactions/${encodeURIComponent(emoji)}`;
    const rows = async (): Promise<number> => (await ctx.schema.pool.query('SELECT 1 FROM message_reactions WHERE message_id = $1', [root.id])).rowCount ?? -1;
    const changes = async (): Promise<number> =>
      (await ctx.schema.pool.query("SELECT 1 FROM conversation_changes WHERE message_id = $1 AND op = 'react'", [root.id])).rowCount ?? -1;

    // 추가·제거를 번갈아 정확히 상한만큼 쓴다(모두 성공, 마지막은 제거라 행 0).
    for (let i = 0; i < REACTION_WRITES_PER_MINUTE; i += 1) {
      const res = await req(ctx.app, i % 2 === 0 ? 'PUT' : 'DELETE', path('👍'), a);
      expect(res.statusCode).toBe(200);
    }
    expect(await rows()).toBe(0);
    const changesBefore = await changes();
    expect(changesBefore).toBe(REACTION_WRITES_PER_MINUTE);

    const over = await req(ctx.app, 'PUT', path('🔥'), a);
    expect(over.statusCode).toBe(429);
    expect(over.json<{ error: { code: string } }>().error.code).toBe('rate_limited');
    expect(await rows()).toBe(0);
    expect(await changes()).toBe(changesBefore);
    // 제거도 같은 상한을 쓴다.
    expect((await req(ctx.app, 'DELETE', path('👍'), a)).statusCode).toBe(429);

    // 계정별 창: B는 영향이 없다.
    expect((await req(ctx.app, 'PUT', path('🔥'), b)).statusCode).toBe(200);
    expect(await rows()).toBe(1);

    // 창 안(59.999초)은 계속 거부, 창을 넘기면 허용.
    now += 59_000;
    expect((await req(ctx.app, 'PUT', path('🔥'), a)).statusCode).toBe(429);
    now += 1_001;
    expect((await req(ctx.app, 'PUT', path('🔥'), a)).statusCode).toBe(200);
    expect(await rows()).toBe(2);
  });
});
