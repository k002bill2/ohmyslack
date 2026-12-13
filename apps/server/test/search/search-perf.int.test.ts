import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { search } from './search-int-harness.js';

/**
 * SEARCH-SRV-13 성능 측정(opt-in `SEARCH_PERF=1`, 일반 CI 제외). 메시지 100k행(한국어·영문 혼합, 대화 20개, 작성자 2명 교대,
 * 1분 간격 약 69일)에서 2글자 한국어·4글자·2단어 질의 + 2단계 필터(대화 1개·작성자·30일·조합, R3.41) 각 20회(예열 1회 제외)의
 * p50/p95 ms(total 계산 포함). 기준 p95 ≤ 300ms(ADR-007) — 넘으면 보고(PERF_GAP), 인덱스 추가는 하지 않는다.
 */
const ROWS = 100_000;
const CONVERSATIONS = 20;
const RUNS = 20;
type Filters = 'none' | 'conversation' | 'author' | 'days30' | 'combo';
const QUERIES: readonly { readonly label: string; readonly q: string; readonly filters: Filters }[] = [
  { label: '2글자 한국어', q: '위젯', filters: 'none' },
  { label: '4글자', q: '대시보드', filters: 'none' },
  { label: '2단어', q: '배포 완료', filters: 'none' },
  { label: '필터: 대화 1개', q: '위젯', filters: 'conversation' },
  { label: '필터: 작성자', q: '위젯', filters: 'author' },
  { label: '필터: 30일', q: '위젯', filters: 'days30' },
  { label: '필터: 대화+작성자+30일', q: '위젯', filters: 'combo' },
];
/** 1분 간격 시드(2026-01-01 + g분)의 가운데 30일(KST 달력). */
const DAYS30 = { after: '2026-01-20', before: '2026-02-18' } as const;

const WORDS = [
  '위젯', '대시보드', '배포', '완료', '회의', '일정', '검토', '문서', '서버', '로그', '테스트', '디자인', '사이드바', '알림', '스레드',
  'deploy', 'review', 'release', 'APFS', 'snapshot', 'backup', 'build', 'merge', 'commit', 'issue', 'meeting', 'design', 'sidebar',
  '오늘', '내일', '확인', '부탁', '정리', '공유', '수정', '추가', '삭제', '요청', '진행', '보고', '고객', '데이터', '분석', 'okay',
];

let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const pct = (sorted: readonly number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? NaN;

describe.skipIf(process.env['SEARCH_PERF'] !== '1')('검색 성능(opt-in)', () => {
  it('SEARCH-SRV-13 SEARCH2-HARD-09 100k행 p50/p95 측정(기준 p95 ≤ 300ms는 보고로 판정)', async () => {
    let now = Date.parse('2026-12-13T00:00:00.000Z');
    ctx = await setupConvInt({ clock: () => now });
    const c = ctx;
    const a = await as(c.app, 'a');
    const convs: string[] = [];
    for (let i = 0; i < CONVERSATIONS; i += 1) convs.push(await createChannel(c.app, a, `perf-${i}`));
    const n = WORDS.length;
    await c.schema.pool.query(
      `INSERT INTO messages (id, conversation_id, seq, author_id, client_message_id, body, created_at)
       SELECT gen_random_uuid(), ($1::uuid[])[1 + (g % $3::int)], 1000 + g, CASE WHEN g % 2 = 0 THEN $2::uuid ELSE $7::uuid END, gen_random_uuid(),
         ($4::text[])[1 + floor(random() * $5::int)::int] || ' ' || ($4::text[])[1 + floor(random() * $5::int)::int] || ' '
           || ($4::text[])[1 + floor(random() * $5::int)::int] || ' 메시지 본문 ' || g || ' ' || ($4::text[])[1 + floor(random() * $5::int)::int]
           || ' 일반 텍스트 sample text',
         timestamptz '2026-01-01' + g * interval '1 minute'
       FROM generate_series(1, $6::int) g`,
      [convs, c.ids.a, CONVERSATIONS, WORDS, n, ROWS, c.ids.b],
    );
    await c.schema.pool.query('ANALYZE messages');
    const rows: string[] = [];
    const filterOf: Readonly<Record<Filters, Readonly<Record<string, string>>>> = {
      none: {},
      conversation: { conversation_id: convs[0] ?? '' },
      author: { author_id: c.ids.b },
      days30: DAYS30,
      combo: { conversation_id: convs[1] ?? '', author_id: c.ids.b, ...DAYS30 },
    };
    for (const { label, q, filters } of QUERIES) {
      const query = { q, ...filterOf[filters] };
      now += 3_000;
      await search(c, a, query);
      const samples: number[] = [];
      let total = 0;
      for (let i = 0; i < RUNS; i += 1) {
        now += 3_000;
        const started = performance.now();
        const res = await search(c, a, query);
        samples.push(performance.now() - started);
        total = res.total;
      }
      const sorted = [...samples].sort((x, y) => x - y);
      rows.push(`| ${label} | ${q} | ${total} | ${pct(sorted, 50).toFixed(1)} | ${pct(sorted, 95).toFixed(1)} |`);
      expect(samples).toHaveLength(RUNS);
    }
    process.stdout.write(`SEARCH_PERF_TABLE\n| 질의 | q | total | p50 ms | p95 ms |\n|---|---|---|---|---|\n${rows.join('\n')}\n`);
  }, 600_000);
});
