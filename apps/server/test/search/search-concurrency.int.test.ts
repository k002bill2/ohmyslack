import { afterEach, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import { SEARCH_RATE_PER_MIN } from '../../src/shared.js';
import type { SearchStore } from '../../src/modules/search/index.js';
import { SearchTimeoutError } from '../../src/modules/search/store.js';
import { as, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { errorCode, search, searchRaw } from './search-int-harness.js';

/** 보안 SS-01②(TRD R3.40): 계정당 진행 중 검색 1건 상한. 참고 출처: 일반 관념(메신저 메시지 검색). */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

/** 첫 page 호출만 보류하는 저장소(나머지는 즉시 빈 결과). finish로 첫 요청을 성공·예외로 끝낸다. */
function heldStore(): { store: SearchStore; entered: Promise<void>; finish: (error?: Error) => void } {
  let enter = (): void => undefined;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  let finish: (error?: Error) => void = () => undefined;
  const held = new Promise<void>((resolve, reject) => {
    finish = (error) => (error === undefined ? resolve() : reject(error));
  });
  let first = true;
  const store: SearchStore = {
    page: async () => {
      if (first) {
        first = false;
        enter();
        await held;
      }
      return [];
    },
    count: () => Promise.resolve(0),
  };
  return { store, entered, finish: (error) => finish(error) };
}

const expectBusy = (res: LightMyRequestResponse): void => {
  expect(res.statusCode).toBe(429);
  expect(errorCode(res)).toBe('search_rate_limited');
  expect(res.headers['retry-after']).toBe('1');
};

describe('검색 계정당 동시 상한', () => {
  it('SEARCH2-HARD-01 같은 계정 진행 중 검색이 있으면 429 search_rate_limited·Retry-After 1, 동시 거절은 버킷 미소비', async () => {
    const held = heldStore();
    ctx = await setupConvInt({ clock: () => Date.parse('2026-12-13T00:00:00.000Z'), searchStore: held.store });
    const c = ctx;
    const a = await as(c.app, 'a');
    const first = searchRaw(c, a, { q: '보류' });
    await held.entered;
    for (let i = 0; i < SEARCH_RATE_PER_MIN; i += 1) expectBusy(await searchRaw(c, a, { q: '보류' }));
    held.finish();
    expect((await first).statusCode).toBe(200);
    // 첫 요청 1회만 버킷을 썼다 — 남은 29회가 모두 성공하고 그다음이 버킷 429.
    for (let i = 0; i < SEARCH_RATE_PER_MIN - 1; i += 1) await search(c, a, { q: '보류' });
    const limited = await searchRaw(c, a, { q: '보류' });
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(1);
  });

  it('SEARCH2-HARD-02 첫 요청이 끝나면 같은 계정의 다음 요청은 200', async () => {
    const held = heldStore();
    ctx = await setupConvInt({ searchStore: held.store });
    const c = ctx;
    const a = await as(c.app, 'a');
    const first = searchRaw(c, a, { q: '다음' });
    await held.entered;
    expectBusy(await searchRaw(c, a, { q: '다음' }));
    held.finish();
    expect((await first).statusCode).toBe(200);
    expect((await searchRaw(c, a, { q: '다음' })).statusCode).toBe(200);
  });

  it('SEARCH2-HARD-03 첫 요청이 503 타임아웃·예외로 끝나도 자리는 해제된다', async () => {
    for (const [error, status] of [
      [new SearchTimeoutError(), 503],
      [new Error('boom'), 500],
    ] as const) {
      const held = heldStore();
      ctx = await setupConvInt({ searchStore: held.store });
      const c = ctx;
      const a = await as(c.app, 'a');
      const first = searchRaw(c, a, { q: '해제' });
      await held.entered;
      expectBusy(await searchRaw(c, a, { q: '해제' }));
      held.finish(error);
      expect((await first).statusCode).toBe(status);
      expect((await searchRaw(c, a, { q: '해제' })).statusCode).toBe(200);
      await teardownConvInt(ctx);
      ctx = undefined;
    }
  });

  it('SEARCH2-HARD-04 다른 계정의 검색은 영향 없음', async () => {
    const held = heldStore();
    ctx = await setupConvInt({ searchStore: held.store });
    const c = ctx;
    const a = await as(c.app, 'a');
    const b = await as(c.app, 'b');
    const first = searchRaw(c, a, { q: '계정' });
    await held.entered;
    expect((await searchRaw(c, b, { q: '계정' })).statusCode).toBe(200);
    expectBusy(await searchRaw(c, a, { q: '계정' }));
    held.finish();
    expect((await first).statusCode).toBe(200);
  });
});
