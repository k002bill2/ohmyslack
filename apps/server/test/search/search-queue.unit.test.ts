import { afterEach, describe, expect, it, vi } from 'vitest';
import { SEARCH_RATE_PER_MIN } from '../../src/shared.js';
import { createSearchService, type SearchStore } from '../../src/modules/search/index.js';
import { SEARCH_STATEMENT_TIMEOUT_MS } from '../../src/modules/search/repo.js';
import { SEARCH_QUEUE_WAIT_MS } from '../../src/modules/search/service.js';
import type { SearchInput } from '../../src/modules/search/service.js';
import { searchFingerprint } from '../../src/modules/search/filters.js';

/** TRD R3.40: 계정당 「실행 1 + 대기 1」(최신 우선). 참고 출처: 일반 관념(메신저 메시지 검색). */
const INPUT: SearchInput = { terms: ['위젯'], phrase: '위젯', sort: 'relevance', limit: 20, filters: {}, fingerprint: searchFingerprint('위젯', 'relevance', {}) };

/** page 호출마다 보류 — release(i)로 i번째 호출을 끝낸다. calls = 실제 실행된 조회 수. */
function gatedStore() {
  const gates: (() => void)[] = [];
  const entered: (() => void)[] = [];
  const arrivals: Promise<void>[] = [];
  const nextArrival = () => {
    arrivals.push(new Promise<void>((resolve) => entered.push(resolve)));
  };
  nextArrival();
  let calls = 0;
  const store: SearchStore = {
    page: () => {
      const i = calls;
      calls += 1;
      nextArrival();
      entered[i]?.();
      return new Promise((resolve) => gates.push(() => resolve([])));
    },
    count: () => Promise.resolve(0),
  };
  return { store, calls: () => calls, entered: (i: number) => arrivals[i]!, release: (i: number) => gates[i]?.() };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('검색 계정당 실행 1 + 대기 1', () => {
  it('SEARCH2-HARD-01 실행 중 새 요청은 대기 후 실행, 대기 중 더 새 요청이 오면 기존 대기자는 밀려나 429·Retry-After 1(버킷 미소비)', async () => {
    const g = gatedStore();
    const service = createSearchService({ store: g.store, clock: () => 0, queueWaitMs: 10_000 });
    const first = service.search('a', INPUT);
    await g.entered(0);
    const second = service.search('a', INPUT);
    await flush();
    const third = service.search('a', INPUT);
    expect(await second).toEqual({ kind: 'rate_limited', retryAfterSeconds: 1 });
    expect(g.calls()).toBe(1);
    g.release(0);
    expect((await first).kind).toBe('ok');
    await g.entered(1);
    g.release(1);
    expect((await third).kind).toBe('ok');
    expect(g.calls()).toBe(2);
    // 실행된 2건만 버킷을 썼다 — 남은 횟수가 모두 성공하고 그다음이 버킷 429.
    for (let i = 0; i < SEARCH_RATE_PER_MIN - 2; i += 1) {
      const run = service.search('a', INPUT);
      await g.entered(2 + i);
      g.release(2 + i);
      expect((await run).kind).toBe('ok');
    }
    const limited = await service.search('a', INPUT);
    expect(limited.kind).toBe('rate_limited');
    expect(limited.kind === 'rate_limited' && limited.retryAfterSeconds).toBeGreaterThan(1);
  });

  it('SEARCH2-HARD-01 대기 상한을 넘기면 429·Retry-After 1, 그 요청은 실행되지 않음', async () => {
    const g = gatedStore();
    const service = createSearchService({ store: g.store, clock: () => 0, queueWaitMs: 20 });
    const first = service.search('a', INPUT);
    await g.entered(0);
    expect(await service.search('a', INPUT)).toEqual({ kind: 'rate_limited', retryAfterSeconds: 1 });
    g.release(0);
    await first;
    expect(g.calls()).toBe(1);
  });

  it('SEARCH2-HARD-01 대기자의 연결이 끊기면 실행 0·자리 반납 — 다음 요청은 실행 중 검색 뒤 바로 실행', async () => {
    const g = gatedStore();
    const service = createSearchService({ store: g.store, clock: () => 0, queueWaitMs: 10_000 });
    const first = service.search('a', INPUT);
    await g.entered(0);
    let abandon = (): void => undefined;
    const second = service.search('a', INPUT, (listener) => {
      abandon = listener;
    });
    await flush();
    abandon();
    expect(await second).toEqual({ kind: 'rate_limited', retryAfterSeconds: 1 });
    g.release(0);
    await first;
    expect(g.calls()).toBe(1);
    const next = service.search('a', INPUT);
    await g.entered(1);
    g.release(1);
    expect((await next).kind).toBe('ok');
  });

  it('SEARCH2-HARD-01 넘겨받은 대기자가 버킷 429면 자리를 비운다(다음 계정 요청이 막히지 않음)', async () => {
    const g = gatedStore();
    const service = createSearchService({ store: g.store, clock: () => 0, queueWaitMs: 10_000 });
    for (let i = 0; i < SEARCH_RATE_PER_MIN - 1; i += 1) {
      const run = service.search('a', INPUT);
      await g.entered(i);
      g.release(i);
      await run;
    }
    const last = service.search('a', INPUT);
    await g.entered(SEARCH_RATE_PER_MIN - 1);
    const queued = service.search('a', INPUT);
    await flush();
    g.release(SEARCH_RATE_PER_MIN - 1);
    await last;
    const out = await queued;
    expect(out.kind === 'rate_limited' && out.retryAfterSeconds).toBeGreaterThan(1);
    // 자리가 비었으므로 대기 없이 바로 버킷 판정(429 RA > 1) — 대기 상한까지 묶이지 않는다.
    const again = await service.search('a', INPUT);
    expect(again.kind === 'rate_limited' && again.retryAfterSeconds).toBeGreaterThan(1);
    expect(g.calls()).toBe(SEARCH_RATE_PER_MIN);
  });

  it('SEARCH2-HARD-11 기본 대기 상한은 실행 상한 + 여유 — 앞 검색이 실행 상한 직후 끝나도 대기자는 429가 아니라 실행', async () => {
    vi.useFakeTimers();
    const g = gatedStore();
    const service = createSearchService({ store: g.store, clock: () => 0 });
    expect(SEARCH_QUEUE_WAIT_MS).toBeGreaterThan(SEARCH_STATEMENT_TIMEOUT_MS);
    const first = service.search('a', INPUT);
    await g.entered(0);
    let settled = false;
    const second = service.search('a', INPUT).then((out) => {
      settled = true;
      return out;
    });
    await vi.advanceTimersByTimeAsync(SEARCH_STATEMENT_TIMEOUT_MS + 100);
    expect(settled).toBe(false);
    g.release(0);
    await first;
    await g.entered(1);
    g.release(1);
    expect((await second).kind).toBe('ok');
    expect(g.calls()).toBe(2);
  });

  it('SEARCH2-HARD-12 대기 진입 전에 이미 끊긴 요청은 실행·버킷 소비 없이 반환하고 살아 있는 대기자를 밀어내지 않는다', async () => {
    const g = gatedStore();
    const service = createSearchService({ store: g.store, clock: () => 0, queueWaitMs: 10_000 });
    const first = service.search('a', INPUT);
    await g.entered(0);
    const live = service.search('a', INPUT);
    await flush();
    // 이미 끊김: 라우트가 리스너를 등록하는 순간 곧바로 부른다.
    const gone = await service.search('a', INPUT, (listener) => listener());
    expect(gone).toEqual({ kind: 'rate_limited', retryAfterSeconds: 1 });
    g.release(0);
    await first;
    await g.entered(1);
    g.release(1);
    expect((await live).kind).toBe('ok');
    expect(g.calls()).toBe(2);
    // 끊긴 요청은 버킷을 쓰지 않았다 — 실행된 2건 외 남은 횟수가 모두 성공.
    for (let i = 0; i < SEARCH_RATE_PER_MIN - 2; i += 1) {
      const run = service.search('a', INPUT);
      await g.entered(2 + i);
      g.release(2 + i);
      expect((await run).kind).toBe('ok');
    }
  });
});
