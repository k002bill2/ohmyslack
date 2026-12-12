import { afterEach, describe, expect, it } from 'vitest';
import { LOG_CANARIES } from '../../../../tools/log-canaries.js';
import { SEARCH_RATE_PER_MIN } from '../../src/shared.js';
import { setupBotListener, teardownBotListener, http, type BotListenerContext } from '../bots/bot-listener-harness.js';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { send } from '../messages/msg-int-harness.js';
import { errorCode, search, searchRaw } from './search-int-harness.js';

/** FR-OPS-06 / TRD R3.39 상한·검사 순서·봇 리스너·로그. 참고 출처: 일반 관념(메신저 메시지 검색). */
let ctx: ConvIntContext | undefined;
let bot: BotListenerContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  await teardownBotListener(bot);
  ctx = undefined;
  bot = undefined;
});

describe('검색 상한·경계', () => {
  it('SEARCH-SRV-08 계정별 분당 상한 초과 429 search_rate_limited + Retry-After, 검사 순서 401 → 400 → 429, 다른 계정·창 경과 후 회복', async () => {
    let now = Date.parse('2026-12-13T00:00:00.000Z');
    ctx = await setupConvInt({ clock: () => now });
    const c = ctx;
    const a = await as(c.app, 'a');
    const b = await as(c.app, 'b');
    // 400은 버킷을 소비하지 않는다.
    for (let i = 0; i < 5; i += 1) expect((await searchRaw(c, a, { q: '' })).statusCode).toBe(400);
    for (let i = 0; i < SEARCH_RATE_PER_MIN; i += 1) {
      now += 100;
      await search(c, a, { q: '상한' });
    }
    now += 100;
    const limited = await searchRaw(c, a, { q: '상한' });
    expect(limited.statusCode).toBe(429);
    expect(errorCode(limited)).toBe('search_rate_limited');
    const retryAfter = Number(limited.headers['retry-after']);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect((await searchRaw(c, a, { q: '' })).statusCode).toBe(400);
    expect((await searchRaw(c, undefined, { q: '상한' })).statusCode).toBe(401);
    expect((await searchRaw(c, b, { q: '상한' })).statusCode).toBe(200);
    now += retryAfter * 1000;
    expect((await searchRaw(c, a, { q: '상한' })).statusCode).toBe(200);
  });

  it('SEARCH-SRV-09 봇 리스너에는 검색 라우트가 없다(봇 토큰 404), 메인 리스너는 Bearer를 세션으로 보지 않는다(401)', async () => {
    bot = await setupBotListener();
    const onBot = await http(bot.botPort, 'GET', '/api/search?q=x', { authorization: `Bearer ${bot.token}` });
    expect(onBot.status).toBe(404);
    expect(bot.botApp.printRoutes().includes('search')).toBe(false);
    const onMain = await searchRaw(bot.conv, undefined, { q: 'x' });
    expect(onMain.statusCode).toBe(401);
    const main = await bot.conv.app.inject({ method: 'GET', url: '/api/search?q=x', headers: { host: 'ohmy.test', authorization: `Bearer ${bot.token}` } });
    expect(main.statusCode).toBe(401);
  });

  it('SEARCH-SRV-10 검색어 카나리아로 검색해도 앱 로그에 검색어·본문이 0건(라우트 패턴만)', async () => {
    const lines: string[] = [];
    ctx = await setupConvInt({ logger: { log: (fields) => lines.push(JSON.stringify(fields)) } });
    const a = await as(ctx.app, 'a');
    const general = await createChannel(ctx.app, a, 'general');
    const canary = LOG_CANARIES['search_query'] ?? '';
    expect(canary).not.toBe('');
    await send(ctx.app, a, general, { body: `본문 ${canary}` });
    const res = await search(ctx, a, { q: canary });
    expect(res.results).toHaveLength(1);
    expect((await searchRaw(ctx, a, { q: `${canary} `.repeat(30) })).statusCode).toBe(400);
    const searchLines = lines.filter((l) => l.includes('/api/search'));
    expect(searchLines.length).toBeGreaterThanOrEqual(2);
    expect(lines.join('\n')).not.toContain(canary);
  });
});
