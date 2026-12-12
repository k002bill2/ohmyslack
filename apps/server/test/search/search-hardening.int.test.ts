import { afterEach, describe, expect, it } from 'vitest';
import { SEARCH_RATE_PER_MIN } from '../../src/shared.js';
import { createPgSearchStore } from '../../src/modules/search/index.js';
import { SearchTimeoutError } from '../../src/modules/search/store.js';
import { as, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { errorCode, search, searchRaw } from './search-int-harness.js';

/** 보안 SS-01①·SS-02(TRD R3.39): 검색어 NUL 거부, 검색 쿼리 트랜잭션 로컬 시간 상한. 참고 출처: 일반 관념(메신저 메시지 검색). */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

describe('검색 보안 하드닝', () => {
  it('SS-02 q에 NUL → 400 invalid_query(500 아님), 버킷 미소비', async () => {
    ctx = await setupConvInt();
    const c = ctx;
    const a = await as(c.app, 'a');
    const nul = String.fromCodePoint(0);
    for (let i = 0; i < 3; i += 1) {
      const res = await searchRaw(c, a, { q: `회${nul}의` });
      expect(res.statusCode).toBe(400);
      expect(errorCode(res)).toBe('invalid_query');
    }
    for (let i = 0; i < SEARCH_RATE_PER_MIN; i += 1) await search(c, a, { q: '회의' });
  });

  it('SS-01 시간 상한 초과(잠금 대기 포함) → SearchTimeoutError, 풀 연결 반환·statement_timeout은 트랜잭션 로컬', async () => {
    ctx = await setupConvInt();
    const pool = ctx.schema.pool;
    const store = createPgSearchStore(pool, { statementTimeoutMs: 200 });
    const before = (await pool.query<{ statement_timeout: string }>('SHOW statement_timeout')).rows[0]?.statement_timeout;
    const locker = await pool.connect();
    try {
      await locker.query('BEGIN');
      await locker.query('LOCK TABLE messages IN ACCESS EXCLUSIVE MODE');
      await expect(store.page({ userId: ctx.ids.a, terms: ['회의'], phrase: '회의', sort: 'relevance', limit: 5 })).rejects.toBeInstanceOf(SearchTimeoutError);
      await expect(store.count(ctx.ids.a, ['회의'], 10)).rejects.toBeInstanceOf(SearchTimeoutError);
      await locker.query('ROLLBACK');
    } finally {
      locker.release();
    }
    expect(pool.totalCount).toBe(pool.idleCount);
    expect(pool.waitingCount).toBe(0);
    const after = (await pool.query<{ statement_timeout: string }>('SHOW statement_timeout')).rows[0]?.statement_timeout;
    expect(after).toBe(before);
    expect(await store.count(ctx.ids.a, ['회의'], 10)).toBe(0);
  });

  it('SS-01 시간 상한 초과 → 503 search_timeout(본문·검색어 노출 0)', async () => {
    const timedOut = () => Promise.reject(new SearchTimeoutError());
    ctx = await setupConvInt({ searchStore: { page: timedOut, count: timedOut } });
    const a = await as(ctx.app, 'a');
    const res = await searchRaw(ctx, a, { q: '비밀검색어' });
    expect(res.statusCode).toBe(503);
    expect(errorCode(res)).toBe('search_timeout');
    expect(res.body.includes('비밀검색어')).toBe(false);
  });
});
