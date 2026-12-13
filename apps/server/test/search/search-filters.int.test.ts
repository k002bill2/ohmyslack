import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import { LOG_CANARIES } from '../../../../tools/log-canaries.js';
import { SEARCH_RATE_PER_MIN, SEARCH_TOTAL_CAP, searchResponseSchema, type SearchResponse } from '../../src/shared.js';
import type { SearchStore } from '../../src/modules/search/index.js';
import type { SearchPageRequest } from '../../src/modules/search/store.js';
import type { Session } from '../auth/members-int-harness.js';
import { setupBotListener, teardownBotListener, http, type BotListenerContext } from '../bots/bot-listener-harness.js';
import { as, createChannel, openDm, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { errorCode, search, searchRaw } from './search-int-harness.js';

/** FR-OPS-06 2단계 / TRD R3.41 검색 필터(대화·작성자·날짜 KST). 참고 출처: 일반 관념(메신저 메시지 검색). */
let ctx: ConvIntContext;
let now = 0;
let seq = 1000;

beforeEach(async () => {
  now = Date.parse('2026-12-13T00:00:00.000Z');
  seq = 1000;
  ctx = await setupConvInt({ clock: () => now });
});

afterEach(async () => {
  await teardownConvInt(ctx);
});

const ok = (res: LightMyRequestResponse): void => {
  expect(res.statusCode, res.body).toBeGreaterThanOrEqual(200);
  expect(res.statusCode, res.body).toBeLessThan(300);
};

/** 메시지 시각을 직접 정해 넣는다(레이트리밋 시계와 분리). */
async function put(conversationId: string, authorId: string, body: string, createdAt: string): Promise<string> {
  seq += 1;
  const id = randomUUID();
  await ctx.schema.pool.query(
    'INSERT INTO messages (id, conversation_id, seq, author_id, client_message_id, body, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [id, conversationId, seq, authorId, randomUUID(), body, createdAt],
  );
  return id;
}

/** 버킷 창(분당 30)을 넘기지 않게 시계를 2초씩 밀고 검색. */
async function find(who: Session, query: Readonly<Record<string, string>>): Promise<SearchResponse> {
  now += 2_001;
  return search(ctx, who, query);
}

const ids = async (who: Session, query: Readonly<Record<string, string>>): Promise<Set<string>> =>
  new Set((await find(who, query)).results.map((h) => h.message_id));

async function raw(who: Session | undefined, query: Readonly<Record<string, string>>): Promise<LightMyRequestResponse> {
  now += 2_001;
  return searchRaw(ctx, who, query);
}

async function rawUrl(who: Session | undefined, qs: string): Promise<LightMyRequestResponse> {
  now += 2_001;
  return req(ctx.app, 'GET', `/api/search?${qs}`, who);
}

/** 두 채널(a·b 참여) + a 전용 채널 + a–c DM. */
async function world(): Promise<{ a: Session; b: Session; c: Session; general: string; random: string; secret: string; dm: string }> {
  const a = await as(ctx.app, 'a');
  const b = await as(ctx.app, 'b');
  const c = await as(ctx.app, 'c');
  const general = await createChannel(ctx.app, a, 'general');
  const random = await createChannel(ctx.app, a, 'random');
  const secret = await createChannel(ctx.app, a, 'secret');
  for (const id of [general, random]) ok(await req(ctx.app, 'POST', `/api/conversations/${id}/join`, b));
  const dmRes = await openDm(ctx.app, a, ctx.ids.c);
  ok(dmRes);
  return { a, b, c, general, random, secret, dm: dmRes.json<{ id: string }>().id };
}

describe('검색 필터 결과 집합', () => {
  it('FR-OPS-06 SEARCH3-SRV-04 대화·작성자·날짜 단독과 조합 = 조건 AND, 필터 없음 = 1단계 결과', async () => {
    const w = await world();
    const ga = await put(w.general, ctx.ids.a, '필터키워드 일반 a', '2026-12-01T03:00:00Z');
    const gb = await put(w.general, ctx.ids.b, '필터키워드 일반 b', '2026-12-10T03:00:00Z');
    const ra = await put(w.random, ctx.ids.a, '필터키워드 랜덤 a', '2026-12-10T03:00:00Z');
    const rb = await put(w.random, ctx.ids.b, '필터키워드 랜덤 b', '2026-11-20T03:00:00Z');
    await put(w.general, ctx.ids.a, '다른낱말 일반', '2026-12-10T03:00:00Z');
    const q = '필터키워드';
    expect(await ids(w.b, { q })).toEqual(new Set([ga, gb, ra, rb]));
    expect(await ids(w.b, { q, conversation_id: w.general })).toEqual(new Set([ga, gb]));
    expect(await ids(w.b, { q, conversation_id: w.general.toUpperCase() })).toEqual(new Set([ga, gb]));
    expect(await ids(w.b, { q, author_id: ctx.ids.a })).toEqual(new Set([ga, ra]));
    expect(await ids(w.b, { q, after: '2026-12-05' })).toEqual(new Set([gb, ra]));
    expect(await ids(w.b, { q, before: '2026-11-30' })).toEqual(new Set([rb]));
    expect(await ids(w.b, { q, after: '2026-11-21', before: '2026-12-09' })).toEqual(new Set([ga]));
    expect(await ids(w.b, { q, conversation_id: w.random, author_id: ctx.ids.a })).toEqual(new Set([ra]));
    expect(await ids(w.b, { q, conversation_id: w.general, author_id: ctx.ids.b, after: '2026-12-10', before: '2026-12-10' })).toEqual(new Set([gb]));
    expect(await ids(w.b, { q, conversation_id: w.general, author_id: ctx.ids.b, before: '2026-12-09' })).toEqual(new Set());
    expect(await ids(w.b, { q, after: '2099-01-01' })).toEqual(new Set());
    expect(await ids(w.b, { q, after: '0001-01-01', before: '9999-12-31' })).toEqual(new Set([ga, gb, ra, rb]));
  });

  it('SEARCH3-SRV-05 KST 하루 경계: 23:59:59.999+09:00 포함·다음날 00:00+09:00 제외, UTC 날짜와 다른 시각', async () => {
    const w = await world();
    const prevLast = await put(w.general, ctx.ids.a, '경계키워드 전날 끝', '2026-12-12T23:59:59.999+09:00');
    const dayStart = await put(w.general, ctx.ids.a, '경계키워드 0시', '2026-12-13T00:00:00+09:00');
    const utcPrev = await put(w.general, ctx.ids.a, '경계키워드 UTC 전날 KST 당일', '2026-12-12T20:00:00Z');
    const dayLast = await put(w.general, ctx.ids.a, '경계키워드 끝', '2026-12-13T23:59:59.999+09:00');
    const nextStart = await put(w.general, ctx.ids.a, '경계키워드 다음날 0시', '2026-12-14T00:00:00+09:00');
    const utcSame = await put(w.general, ctx.ids.a, '경계키워드 UTC 당일 KST 다음날', '2026-12-13T16:00:00Z');
    const q = '경계키워드';
    expect(await ids(w.a, { q, after: '2026-12-13', before: '2026-12-13' })).toEqual(new Set([dayStart, utcPrev, dayLast]));
    expect(await ids(w.a, { q, before: '2026-12-12' })).toEqual(new Set([prevLast]));
    expect(await ids(w.a, { q, after: '2026-12-14' })).toEqual(new Set([nextStart, utcSame]));
    expect(await ids(w.a, { q, after: '2026-12-13' })).toEqual(new Set([dayStart, utcPrev, dayLast, nextStart, utcSame]));
  });
});

describe('검색 필터 입력 오류', () => {
  it('SEARCH3-SRV-06 형식·달력·after>before·반복 파라미터 → 400 invalid_filter, q 오류 우선 invalid_query, 401 먼저, 400은 버킷 미소비', async () => {
    const w = await world();
    const bad: Record<string, string>[] = [
      { q: '오류', conversation_id: 'x' },
      { q: '오류', conversation_id: '' },
      { q: '오류', author_id: '1234' },
      { q: '오류', after: '2026-02-30' },
      { q: '오류', before: '2026/12/13' },
      { q: '오류', before: '0000-01-01' },
      { q: '오류', after: '2026-12-14', before: '2026-12-13' },
    ];
    for (const query of bad) {
      const res = await raw(w.a, query);
      expect(res.statusCode, JSON.stringify(query)).toBe(400);
      expect(errorCode(res)).toBe('invalid_filter');
    }
    for (const qs of [
      `q=x&conversation_id=${w.general}&conversation_id=${w.general}`,
      `q=x&author_id=${ctx.ids.a}&author_id=${ctx.ids.b}`,
      'q=x&after=2026-12-01&after=2026-12-02',
      'q=x&before=2026-12-01&before=2026-12-01',
    ]) {
      const res = await rawUrl(w.a, qs);
      expect(res.statusCode, qs).toBe(400);
      expect(errorCode(res)).toBe('invalid_filter');
    }
    for (const query of [{ q: '', conversation_id: 'x' }, { q: '오류', limit: '0', after: 'x' }, { q: '오류', from: 'x', after: 'x' }]) {
      const res = await raw(w.a, query);
      expect(res.statusCode, JSON.stringify(query)).toBe(400);
      expect(errorCode(res)).toBe('invalid_query');
    }
    expect((await rawUrl(w.a, 'q=a&q=b&after=x')).statusCode).toBe(400);
    expect(errorCode(await rawUrl(w.a, 'q=a&q=b&after=x'))).toBe('invalid_query');
    expect((await raw(undefined, { q: '오류', after: 'x' })).statusCode).toBe(401);
    // 위 400들은 버킷을 쓰지 않았다 — 분당 상한까지 모두 성공하고, 그다음 429. 429 중에도 필터 오류는 400.
    const frozen = now + 120_000;
    for (let i = 0; i < SEARCH_RATE_PER_MIN; i += 1) {
      now = frozen + i;
      expect((await searchRaw(ctx, w.a, { q: '오류', conversation_id: w.general })).statusCode).toBe(200);
    }
    now = frozen + SEARCH_RATE_PER_MIN;
    expect((await searchRaw(ctx, w.a, { q: '오류', conversation_id: w.general })).statusCode).toBe(429);
    const during = await searchRaw(ctx, w.a, { q: '오류', after: 'x' });
    expect([during.statusCode, errorCode(during)]).toEqual([400, 'invalid_filter']);
  });
});

describe('검색 필터 권한(존재 오라클 없음)', () => {
  it('SEARCH3-SRV-07 비참여·없는·탈퇴·삭제 대화 id, 비참여 대화에만 쓴 작성자 → 200·0건, 참여자는 같은 id로 결과', async () => {
    const w = await world();
    const secretMsg = await put(w.secret, ctx.ids.a, '권한필터 비밀', '2026-12-10T03:00:00Z');
    const dmMsg = await put(w.dm, ctx.ids.c, '권한필터 DM c', '2026-12-10T03:00:00Z');
    const generalMsg = await put(w.general, ctx.ids.a, '권한필터 일반', '2026-12-10T03:00:00Z');
    const q = '권한필터';
    const zero = async (who: Session, query: Record<string, string>): Promise<void> => {
      const res = await find(who, query);
      expect([res.results.length, res.total, res.total_capped, res.next_cursor], JSON.stringify(query)).toEqual([0, 0, false, null]);
    };
    await zero(w.b, { q, conversation_id: w.secret });
    await zero(w.b, { q, conversation_id: w.dm });
    await zero(w.b, { q, conversation_id: randomUUID() });
    await zero(w.b, { q, author_id: ctx.ids.c });
    await zero(w.b, { q, author_id: randomUUID() });
    expect(await ids(w.a, { q, conversation_id: w.secret })).toEqual(new Set([secretMsg]));
    expect(await ids(w.c, { q, author_id: ctx.ids.c })).toEqual(new Set([dmMsg]));
    expect(await ids(w.b, { q, conversation_id: w.general })).toEqual(new Set([generalMsg]));
    ok(await req(ctx.app, 'DELETE', `/api/conversations/${w.general}/membership`, w.b));
    await zero(w.b, { q, conversation_id: w.general });
    ok(await req(ctx.app, 'DELETE', `/api/conversations/${w.secret}`, w.a));
    await zero(w.a, { q, conversation_id: w.secret });
  });

  it('SEARCH3-SRV-08 total·total_capped는 필터 적용 후 값', async () => {
    const w = await world();
    await ctx.schema.pool.query(
      `INSERT INTO messages (id, conversation_id, seq, author_id, client_message_id, body, created_at)
       SELECT gen_random_uuid(), $1, 5000 + g, $2, gen_random_uuid(), '총수키워드 ' || g, timestamptz '2026-12-01T00:00:00Z' + g * interval '1 second'
       FROM generate_series(1, $3::int) g`,
      [w.general, ctx.ids.a, SEARCH_TOTAL_CAP + 5],
    );
    for (let i = 0; i < 7; i += 1) await put(w.random, ctx.ids.b, `총수키워드 랜덤 ${i}`, '2026-12-10T03:00:00Z');
    const all = await find(w.b, { q: '총수키워드' });
    expect([all.total, all.total_capped]).toEqual([SEARCH_TOTAL_CAP, true]);
    const inRandom = await find(w.b, { q: '총수키워드', conversation_id: w.random, limit: '3' });
    expect([inRandom.total, inRandom.total_capped, inRandom.results.length]).toEqual([7, false, 3]);
    const byB = await find(w.b, { q: '총수키워드', author_id: ctx.ids.b });
    expect([byB.total, byB.total_capped]).toEqual([7, false]);
    const dated = await find(w.b, { q: '총수키워드', conversation_id: w.general, before: '2026-12-01' });
    // 1005개 모두 2026-12-01T00:00:01Z–00:16:45Z = KST 12-01 09시대 — before=12-01에 전부 포함(상한), after=12-02엔 0건.
    expect([dated.total, dated.total_capped]).toEqual([SEARCH_TOTAL_CAP, true]);
    const kstFirst = await find(w.b, { q: '총수키워드', conversation_id: w.general, after: '2026-12-02' });
    expect([kstFirst.total, kstFirst.total_capped]).toEqual([0, false]);
  });
});

describe('검색 필터 커서', () => {
  const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');

  it('SEARCH3-SRV-09 커서는 q·정렬·필터에 묶인다(다르면 400 invalid_query), 지문 없는 옛 커서는 필터 없는 요청에서만 유효', async () => {
    const w = await world();
    const made: string[] = [];
    for (let i = 0; i < 4; i += 1) made.push(await put(w.general, ctx.ids.a, `커서필터 ${i}`, `2026-12-1${i}T03:00:00Z`));
    await put(w.random, ctx.ids.a, '커서필터 랜덤', '2026-12-05T03:00:00Z');
    const base = { q: '커서필터', sort: 'newest', limit: '1', conversation_id: w.general, after: '2026-12-01' } as const;
    const first = await find(w.a, base);
    const cursor = first.next_cursor ?? '';
    expect(cursor).not.toBe('');
    const mismatched: Record<string, string>[] = [
      { q: '커서필터', sort: 'newest', limit: '1', cursor },
      { ...base, cursor, conversation_id: w.random },
      { ...base, cursor, author_id: ctx.ids.a },
      { ...base, cursor, after: '2026-12-02' },
      { ...base, cursor, before: '2026-12-31' },
      { ...base, cursor, q: '커서필터 0' },
      { ...base, cursor, sort: 'relevance' },
    ];
    for (const query of mismatched) {
      const res = await raw(w.a, query);
      expect(res.statusCode, JSON.stringify(query)).toBe(400);
      expect(errorCode(res)).toBe('invalid_query');
    }
    const second = await find(w.a, { ...base, cursor, conversation_id: w.general.toUpperCase() });
    expect(second.results.map((h) => h.message_id)).toEqual([made[2]]);

    // 필터 없는 요청의 새 커서도 필터를 더하면 400.
    const plain = await find(w.a, { q: '커서필터', sort: 'newest', limit: '1' });
    const plainCursor = plain.next_cursor ?? '';
    expect((await raw(w.a, { q: '커서필터', sort: 'newest', limit: '1', cursor: plainCursor, conversation_id: w.general })).statusCode).toBe(400);
    expect((await find(w.a, { q: '커서필터', sort: 'newest', limit: '1', cursor: plainCursor })).results).toHaveLength(1);

    // 1단계(지문 없는) 커서: 필터 없는 요청에서만 유효.
    const top = plain.results[0];
    const legacy = b64({ s: 'n', t: String(Date.parse(top?.created_at ?? '') * 1000), i: top?.message_id });
    const legacyPage = await find(w.a, { q: '커서필터', sort: 'newest', limit: '1', cursor: legacy });
    expect(legacyPage.results.map((h) => h.message_id)).toEqual([made[2]]);
    const legacyFiltered = await raw(w.a, { q: '커서필터', sort: 'newest', limit: '1', cursor: legacy, conversation_id: w.general });
    expect([legacyFiltered.statusCode, errorCode(legacyFiltered)]).toEqual([400, 'invalid_query']);
  });

  it('SEARCH3-SRV-10 필터 적용 중 관련도·최신순 전 페이지 = 기대 순서(중복·누락 0), 같은 시각은 id로 끊는다', async () => {
    const w = await world();
    const made: { id: string; at: number; phrase: boolean }[] = [];
    for (let i = 0; i < 13; i += 1) {
      const at = Date.parse('2026-12-10T00:00:00Z') + Math.floor(i / 3) * 60_000;
      const phrase = i % 2 === 0;
      const body = phrase ? `페이지 경계 ${i}` : `경계 사이 페이지 ${i}`;
      made.push({ id: await put(w.general, i % 4 === 0 ? ctx.ids.b : ctx.ids.a, body, new Date(at).toISOString()), at, phrase });
    }
    for (let i = 0; i < 5; i += 1) await put(w.random, ctx.ids.a, `페이지 경계 랜덤 ${i}`, '2026-12-10T00:00:30Z');
    const byRecent = (x: (typeof made)[number], y: (typeof made)[number]): number => y.at - x.at || (y.id < x.id ? -1 : y.id > x.id ? 1 : 0);
    const newest = [...made].sort(byRecent).map((m) => m.id);
    const relevance = [...made].sort((x, y) => Number(y.phrase) - Number(x.phrase) || byRecent(x, y)).map((m) => m.id);
    const pages = async (sort: 'relevance' | 'newest', limit: number): Promise<string[]> => {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let p = 0; p < 50; p += 1) {
        const res: SearchResponse = await find(w.b, { q: '페이지 경계', sort, limit: String(limit), conversation_id: w.general, ...(cursor === null ? {} : { cursor }) });
        expect(res.total).toBe(made.length);
        seen.push(...res.results.map((h) => h.message_id));
        cursor = res.next_cursor;
        if (cursor === null) return seen;
      }
      throw new Error('페이지가 끝나지 않음');
    };
    for (const limit of [4, 5]) {
      expect(await pages('newest', limit)).toEqual(newest);
      expect(await pages('relevance', limit)).toEqual(relevance);
    }
  });
});

describe('검색 필터와 기존 동작', () => {
  it('SEARCH3-SRV-11 NFD 본문은 필터와 함께 NFC 검색어로 찾힌다', async () => {
    const w = await world();
    const nfdId = await put(w.general, ctx.ids.a, `새 ${'위젯'.normalize('NFD')}을 추가`, '2026-12-13T01:00:00Z');
    await put(w.random, ctx.ids.a, '새 위젯을 추가', '2026-12-13T01:00:00Z');
    const res = await find(w.a, { q: '위젯', conversation_id: w.general, after: '2026-12-13', before: '2026-12-13' });
    expect(res.results.map((h) => h.message_id)).toEqual([nfdId]);
    expect(res.results[0]?.matches).toEqual([{ start: 2, length: '위젯'.normalize('NFD').length }]);
  });

  it('SEARCH3-SRV-12 봇 리스너에는 필터를 붙여도 검색 라우트가 없다(404)', async () => {
    let bot: BotListenerContext | undefined;
    try {
      bot = await setupBotListener();
      const onBot = await http(bot.botPort, 'GET', `/api/search?q=x&conversation_id=${randomUUID()}&after=2026-12-01`, { authorization: `Bearer ${bot.token}` });
      expect(onBot.status).toBe(404);
    } finally {
      await teardownBotListener(bot);
    }
  });
});

/** 첫 page 호출만 보류하고 받은 요청을 기록하는 저장소. */
function heldStore(): { store: SearchStore; pages: SearchPageRequest[]; counts: unknown[]; entered: Promise<void>; finish: () => void } {
  let enter = (): void => undefined;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  let finish = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const pages: SearchPageRequest[] = [];
  const counts: unknown[] = [];
  const store: SearchStore = {
    page: async (request) => {
      pages.push(request);
      if (pages.length === 1) {
        enter();
        await held;
      }
      return [];
    },
    count: (_userId, _terms, _cap, filters) => {
      counts.push(filters);
      return Promise.resolve(0);
    },
  };
  return { store, pages, counts, entered, finish: () => finish() };
}

describe('검색 필터 동시 상한', () => {
  it('SEARCH3-SRV-13 필터 검색도 계정당 동시 1건(429·Retry-After 1), 동시 중 필터 오류는 400, 필터는 page·count에 같은 값으로 전달', async () => {
    await teardownConvInt(ctx);
    const held = heldStore();
    ctx = await setupConvInt({ clock: () => now, searchStore: held.store });
    const a = await as(ctx.app, 'a');
    const conv = randomUUID();
    const first = searchRaw(ctx, a, { q: '보류', conversation_id: conv, after: '2026-12-13' });
    await held.entered;
    const busy = await searchRaw(ctx, a, { q: '보류', author_id: ctx.ids.a });
    expect([busy.statusCode, errorCode(busy), busy.headers['retry-after']]).toEqual([429, 'search_rate_limited', '1']);
    const invalid = await searchRaw(ctx, a, { q: '보류', after: '2026-13-01' });
    expect([invalid.statusCode, errorCode(invalid)]).toEqual([400, 'invalid_filter']);
    held.finish();
    expect((await first).statusCode).toBe(200);
    const expected = { conversationId: conv, createdFromSeconds: Date.parse('2026-12-13T00:00:00+09:00') / 1000 };
    expect(held.pages.map((p) => p.filters)).toEqual([expected]);
    expect(held.counts).toEqual([expected]);
    const plain = await searchRaw(ctx, a, { q: '보류' });
    expect(searchResponseSchema.parse(plain.json()).results).toEqual([]);
    expect(held.counts.at(-1)).toEqual({});
  });
});

describe('검색 필터 로그', () => {
  it('SEARCH3-SRV-14 필터 값(대화·작성자 id·날짜)과 잘못된 필터 값 카나리아가 앱 로그에 0건', async () => {
    await teardownConvInt(ctx);
    const lines: string[] = [];
    ctx = await setupConvInt({ clock: () => now, logger: { log: (fields) => lines.push(JSON.stringify(fields)) } });
    const w = await world();
    const canary = LOG_CANARIES['search_query'] ?? '';
    expect(canary).not.toBe('');
    await put(w.general, ctx.ids.b, '로그필터 본문', '2031-07-19T03:00:00Z');
    const res = await find(w.a, { q: '로그필터', conversation_id: w.general, author_id: ctx.ids.b, after: '2031-07-19', before: '2031-07-19' });
    expect(res.results).toHaveLength(1);
    for (const key of ['conversation_id', 'author_id', 'after', 'before']) {
      const bad = await raw(w.a, { q: '로그필터', [key]: canary });
      expect([bad.statusCode, errorCode(bad)]).toEqual([400, 'invalid_filter']);
    }
    const searchLines = lines.filter((l) => l.includes('/api/search'));
    expect(searchLines.length).toBeGreaterThanOrEqual(5);
    const joined = searchLines.join('\n');
    for (const value of [w.general, ctx.ids.b, '2031-07-19', canary, '로그필터']) expect(joined).not.toContain(value);
    expect(lines.join('\n')).not.toContain(canary);
  });
});
