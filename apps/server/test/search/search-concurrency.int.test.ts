import { afterEach, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import { SEARCH_RATE_PER_MIN } from '../../src/shared.js';
import type { SearchStore } from '../../src/modules/search/index.js';
import { SearchTimeoutError } from '../../src/modules/search/store.js';
import { as, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { errorCode, search, searchRaw } from './search-int-harness.js';

/** 보안 SS-01②(TRD R3.40): 계정당 「실행 1 + 대기 1」(최신 우선). 대기 순서·끊김 세부는 search-queue.unit.test.ts. 참고 출처: 일반 관념(메신저 메시지 검색). */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

/** 첫 page 호출만 보류하는 저장소(나머지는 즉시 빈 결과). finish로 첫 요청을 성공·예외로 끝낸다. */
function heldStore(): { store: SearchStore; entered: Promise<void>; finish: (error?: Error) => void; pages: () => number } {
  let enter = (): void => undefined;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  let finish: (error?: Error) => void = () => undefined;
  const held = new Promise<void>((resolve, reject) => {
    finish = (error) => (error === undefined ? resolve() : reject(error));
  });
  let first = true;
  let pages = 0;
  const store: SearchStore = {
    page: async () => {
      pages += 1;
      if (first) {
        first = false;
        enter();
        await held;
      }
      return [];
    },
    count: () => Promise.resolve(0),
  };
  return { store, entered, finish: (error) => finish(error), pages: () => pages };
}

const expectBusy = (res: LightMyRequestResponse): void => {
  expect(res.statusCode).toBe(429);
  expect(errorCode(res)).toBe('search_rate_limited');
  expect(res.headers['retry-after']).toBe('1');
};

/** 인증 가드(DB 세션 조회)를 지나 대기 자리에 들어갈 시간. */
const settle = (ms = 300) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('검색 계정당 실행 1 + 대기 1', () => {
  it('SEARCH2-HARD-01 진행 중 검색이 있으면 두 번째는 대기 후 200, 대기 중 세 번째가 오면 두 번째는 밀려나 429 search_rate_limited·Retry-After 1·버킷 미소비', async () => {
    const held = heldStore();
    ctx = await setupConvInt({ clock: () => Date.parse('2026-12-13T00:00:00.000Z'), searchStore: held.store });
    const c = ctx;
    const a = await as(c.app, 'a');
    const first = searchRaw(c, a, { q: '보류' });
    await held.entered;
    let thirdSent = false;
    // 두 번째는 즉시 거절되지 않고 대기하다가 세 번째에 밀려난다.
    const second = searchRaw(c, a, { q: '보류' }).then((res) => ({ res, afterThird: thirdSent }));
    await settle();
    thirdSent = true;
    const third = searchRaw(c, a, { q: '보류' });
    const displaced = await second;
    expect(displaced.afterThird).toBe(true);
    expectBusy(displaced.res);
    held.finish();
    expect((await first).statusCode).toBe(200);
    expect((await third).statusCode).toBe(200);
    expect(held.pages()).toBe(2);
    // 실행된 2건만 버킷을 썼다 — 남은 28회가 모두 성공하고 그다음이 버킷 429.
    for (let i = 0; i < SEARCH_RATE_PER_MIN - 2; i += 1) await search(c, a, { q: '보류' });
    const limited = await searchRaw(c, a, { q: '보류' });
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(1);
  });

  it('SEARCH2-HARD-01 대기가 상한(SEARCH_QUEUE_WAIT_MS 2.5초)을 넘기면 429·Retry-After 1, 그 요청은 실행되지 않음', async () => {
    const held = heldStore();
    ctx = await setupConvInt({ searchStore: held.store });
    const c = ctx;
    const a = await as(c.app, 'a');
    const first = searchRaw(c, a, { q: '대기' });
    await held.entered;
    expectBusy(await searchRaw(c, a, { q: '대기' }));
    held.finish();
    expect((await first).statusCode).toBe(200);
    expect(held.pages()).toBe(1);
  }, 10_000);

  it('SEARCH2-HARD-02 첫 요청이 끝나면 대기하던 같은 계정의 다음 요청이 실행돼 200', async () => {
    const held = heldStore();
    ctx = await setupConvInt({ searchStore: held.store });
    const c = ctx;
    const a = await as(c.app, 'a');
    const first = searchRaw(c, a, { q: '다음' });
    await held.entered;
    const second = searchRaw(c, a, { q: '다음' });
    await settle();
    expect(held.pages()).toBe(1);
    held.finish();
    expect((await first).statusCode).toBe(200);
    expect((await second).statusCode).toBe(200);
    expect(held.pages()).toBe(2);
  });

  it('SEARCH2-HARD-03 첫 요청이 503 타임아웃·예외로 끝나도 자리는 대기자에게 넘어간다', async () => {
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
      const second = searchRaw(c, a, { q: '해제' });
      await settle();
      held.finish(error);
      expect((await first).statusCode).toBe(status);
      expect((await second).statusCode).toBe(200);
      expect((await searchRaw(c, a, { q: '해제' })).statusCode).toBe(200);
      await teardownConvInt(ctx);
      ctx = undefined;
    }
  });

  it('SEARCH2-HARD-04 다른 계정의 검색은 영향 없음(대기 없이 200)', async () => {
    const held = heldStore();
    ctx = await setupConvInt({ searchStore: held.store });
    const c = ctx;
    const a = await as(c.app, 'a');
    const b = await as(c.app, 'b');
    const first = searchRaw(c, a, { q: '계정' });
    await held.entered;
    expect((await searchRaw(c, b, { q: '계정' })).statusCode).toBe(200);
    held.finish();
    expect((await first).statusCode).toBe(200);
  });
});
