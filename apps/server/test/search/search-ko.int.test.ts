import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SEARCH_TOTAL_CAP } from '../../src/shared.js';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { send } from '../messages/msg-int-harness.js';
import { allPages, errorCode, hitIds, search, searchRaw } from './search-int-harness.js';

/** FR-OPS-06 / TRD R3.39 한국어 합성 평가·정렬·커서·입력 검증. 참고 출처: 일반 관념(메신저 메시지 검색). */
let ctx: ConvIntContext;
let now = 0;

beforeEach(async () => {
  now = Date.parse('2026-12-13T00:00:00.000Z');
  // 검색 1회마다 시계를 2.001초 밀어 계정별 60초 창 상한(30회)에 걸리지 않게 한다 — 상한 자체는 search-limits에서 판정.
  ctx = await setupConvInt({ clock: () => now });
});

afterEach(async () => {
  await teardownConvInt(ctx);
});

/** 합성 본문(키 → 본문). 「스레드」는 M1의 답글로 보낸다. */
const BODIES = {
  M1: '위젯',
  M2: '새 위젯을 추가했어요',
  M3: '대시보드 위젯화 작업',
  M4: '대시보드위젯 배치 완료',
  M5: 'APFS 볼륨 확인',
  M6: 'apfs snapshot 정리',
  M7: '할인율 100% 적용',
  M8: '파일명 a_b.txt',
  M9: '경로 C:\\temp\\x',
  M10: '배포 완료 🎉 축하',
  M11: '위 젯 띄어 쓴 말',
  M12: 'abc 100x 적용',
  M13: '파일명 aXb.txt',
  M14: '경로 C:tempx',
  M15: '스레드 답글 위젯',
} as const;
type Key = keyof typeof BODIES;

/** 한국어 합성 질의 세트(DEV_DESIGN SEARCH-SRV-02 표와 같은 목록). 기대 = 결과 ID 집합. */
const CASES: readonly { readonly q: string; readonly expected: readonly Key[]; readonly note: string }[] = [
  { q: '위젯', expected: ['M1', 'M2', 'M3', 'M4', 'M15'], note: '2글자 명사, 조사·접미 붙은 형태 포함' },
  { q: '위젯을', expected: ['M2'], note: '조사 붙은 질의' },
  { q: '위젯화', expected: ['M3'], note: '접미 붙은 질의' },
  { q: '대시보드 위젯', expected: ['M3', 'M4'], note: '혼합 AND(띄어쓰기 다른 본문 포함)' },
  { q: '대시보드위젯', expected: ['M4'], note: '붙여 쓴 구문' },
  { q: '위 젯', expected: ['M1', 'M2', 'M3', 'M4', 'M11', 'M15'], note: '띄어 쓴 질의 = 글자별 AND' },
  { q: 'APFS', expected: ['M5', 'M6'], note: '영문 대문자' },
  { q: 'apfs', expected: ['M5', 'M6'], note: '영문 소문자' },
  { q: 'ApFs 볼륨', expected: ['M5'], note: '대소문자 혼합 + 한국어 AND' },
  { q: '100%', expected: ['M7'], note: '% 리터럴(와일드카드 아님)' },
  { q: '%', expected: ['M7'], note: '% 단독' },
  { q: 'a_b', expected: ['M8'], note: '_ 리터럴(aXb 불일치)' },
  { q: '_', expected: ['M8'], note: '_ 단독' },
  { q: 'C:\\temp', expected: ['M9'], note: '역슬래시 리터럴(C:temp 불일치)' },
  { q: '🎉', expected: ['M10'], note: '이모지(서로게이트 쌍)' },
  { q: '축하 🎉', expected: ['M10'], note: '이모지 + 한국어 AND' },
  { q: '스레드 답글', expected: ['M15'], note: '스레드 답글 포함' },
  { q: '없는말', expected: [], note: '일치 없음' },
];

async function seed(): Promise<{ who: Awaited<ReturnType<typeof as>>; ids: Record<Key, string> }> {
  const a = await as(ctx.app, 'a');
  const general = await createChannel(ctx.app, a, 'general');
  const ids = {} as Record<Key, string>;
  for (const key of Object.keys(BODIES) as Key[]) {
    if (key === 'M15') continue;
    now += 1_000;
    ids[key] = (await send(ctx.app, a, general, { body: BODIES[key] })).id;
  }
  now += 1_000;
  ids.M15 = (await send(ctx.app, a, general, { body: BODIES.M15, thread_root_id: ids.M1 })).id;
  return { who: a, ids };
}

describe('한국어 합성 평가', () => {
  it('SEARCH-SRV-02 SEARCH-SRV-03 SEARCH2-HARD-08 합성 질의 세트 결과 ID 집합 일치(와일드카드 문자는 리터럴)', async () => {
    const { who, ids } = await seed();
    expect(CASES.length).toBeGreaterThanOrEqual(15);
    for (const c of CASES) {
      now += 2_001;
      const got = new Set(await hitIds(ctx, who, c.q));
      expect(got, `${c.q} (${c.note})`).toEqual(new Set(c.expected.map((k) => ids[k])));
    }
  });

  it('SEARCH-SRV-02 matches는 body의 UTF-16 오프셋(대소문자 무시·이모지), 관련도는 구문 연속 일치 우선', async () => {
    const { who, ids } = await seed();
    const apfs = await search(ctx, who, { q: 'apfs' });
    expect(apfs.results.find((h) => h.message_id === ids.M5)?.matches).toEqual([{ start: 0, length: 4 }]);
    now += 2_001;
    const emoji = await search(ctx, who, { q: '축하 🎉' });
    expect(emoji.results[0]?.matches).toEqual([
      { start: 6, length: 2 },
      { start: 9, length: 2 },
    ]);
    now += 2_001;
    // 「위 젯」: M11만 구문 연속 일치(+2) → 관련도 첫 행. 나머지는 최신순.
    const spaced = await search(ctx, who, { q: '위 젯' });
    expect(spaced.results[0]?.message_id).toBe(ids.M11);
    expect(spaced.results.slice(1).map((h) => h.message_id)).toEqual([ids.M15, ids.M4, ids.M3, ids.M2, ids.M1]);
    now += 2_001;
    const newest = await search(ctx, who, { q: '위 젯', sort: 'newest' });
    expect(newest.results.map((h) => h.message_id)).toEqual([ids.M15, ids.M11, ids.M4, ids.M3, ids.M2, ids.M1]);
    expect(newest.total).toBe(6);
    expect(newest.total_capped).toBe(false);
  });
});

describe('정렬·커서', () => {
  it('SEARCH-SRV-04 관련도·최신순 모두 페이지 경계 중복·누락 0(같은 created_at 동률은 id DESC)', async () => {
    const a = await as(ctx.app, 'a');
    const general = await createChannel(ctx.app, a, 'general');
    const made: { id: string; at: number; phrase: boolean }[] = [];
    for (let i = 0; i < 25; i += 1) {
      if (i % 3 === 0) now += 1_000; // 3개씩 같은 시각 → 동률
      const phrase = i % 2 === 0;
      const body = phrase ? `페이지 경계 ${i}` : `경계 ${i} 페이지`;
      made.push({ id: (await send(ctx.app, a, general, { body })).id, at: now, phrase });
    }
    const byRecent = (x: (typeof made)[number], y: (typeof made)[number]): number => y.at - x.at || (y.id < x.id ? -1 : y.id > x.id ? 1 : 0);
    const newestOrder = [...made].sort(byRecent).map((m) => m.id);
    const relevanceOrder = [...made].sort((x, y) => Number(y.phrase) - Number(x.phrase) || byRecent(x, y)).map((m) => m.id);
    for (const limit of [4, 7]) {
      now += 2_001;
      expect(await allPages(ctx, a, '페이지 경계', 'newest', limit)).toEqual(newestOrder);
      now += 2_001 * 10;
      expect(await allPages(ctx, a, '페이지 경계', 'relevance', limit)).toEqual(relevanceOrder);
      now += 2_001 * 10;
    }
  });

  it('SEARCH-SRV-05 SEARCH-SRV-06 잘못된 커서·19자리 숫자 커서·정렬 불일치 커서·입력 위반은 400 invalid_query(500 아님)', async () => {
    const a = await as(ctx.app, 'a');
    const general = await createChannel(ctx.app, a, 'general');
    for (let i = 0; i < 3; i += 1) await send(ctx.app, a, general, { body: `커서 ${i}` });
    const first = await search(ctx, a, { q: '커서', limit: '1' });
    expect(first.next_cursor).not.toBeNull();
    const id = first.results[0]?.message_id ?? '';
    const b64 = (v: unknown): string => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');
    const bad: Record<string, string>[] = [
      { q: '커서', cursor: 'garbage!' },
      { q: '커서', cursor: b64({ s: 'n', t: '9999999999999999999', i: id }), sort: 'newest' },
      { q: '커서', cursor: b64({ s: 'r', sc: 1, t: '9999999999999999999', i: id }) },
      { q: '커서', cursor: first.next_cursor ?? '', sort: 'newest' },
      { q: '' },
      { q: '   ' },
      { q: 'x'.repeat(101) },
      { q: 'a b c d e f g h i' },
      { q: '커서', sort: 'oldest' },
      { q: '커서', limit: '0' },
      { q: '커서', limit: '51' },
      { q: '커서', limit: 'abc' },
      {},
    ];
    for (const query of bad) {
      now += 2_001;
      const res = await searchRaw(ctx, a, query);
      expect(res.statusCode, JSON.stringify(query)).toBe(400);
      expect(errorCode(res)).toBe('invalid_query');
    }
    now += 2_001;
    const second = await search(ctx, a, { q: '커서', limit: '1', cursor: first.next_cursor ?? '' });
    expect(second.results).toHaveLength(1);
    expect(second.results[0]?.message_id).not.toBe(id);
  });

  it('SEARCH-SRV-11 total은 SEARCH_TOTAL_CAP까지 세고 넘으면 total_capped', async () => {
    const a = await as(ctx.app, 'a');
    const general = await createChannel(ctx.app, a, 'general');
    const author = ctx.ids.a;
    await ctx.schema.pool.query(
      `INSERT INTO messages (id, conversation_id, seq, author_id, client_message_id, body, created_at)
       SELECT gen_random_uuid(), $1, 1000 + g, $2, gen_random_uuid(), '상한키워드 ' || g, now() FROM generate_series(1, $3::int) g`,
      [general, author, SEARCH_TOTAL_CAP + 1],
    );
    const over = await search(ctx, a, { q: '상한키워드', limit: '50' });
    expect([over.total, over.total_capped, over.results.length]).toEqual([SEARCH_TOTAL_CAP, true, 50]);
    await ctx.schema.pool.query("DELETE FROM messages WHERE conversation_id = $1 AND body = '상한키워드 1'", [general]);
    now += 2_001;
    const exact = await search(ctx, a, { q: '상한키워드' });
    expect([exact.total, exact.total_capped]).toEqual([SEARCH_TOTAL_CAP, false]);
  });
});
