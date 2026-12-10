import { afterEach, describe, expect, it } from 'vitest';
import { createPgPreviewStore } from '../../src/modules/attachments/preview-repo.js';
import { HUMAN_UPLOAD_BYTES_WINDOW_MS } from '../../src/modules/attachments/upload-limits.js';
import { PREVIEW_DAILY_BYTES_PER_USER, PREVIEW_ERROR_CODES, PREVIEW_FAILED_JOB_COST_BYTES, PREVIEW_OUTPUT_MAX_BYTES } from '../../src/shared.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { png } from './att-harness.js';
import { fakeConverter, getPreview, previewRows, readyPages, settle, taggedPdf, uploadPdf } from './preview-harness.js';

/** docprev-s2-fix1: docker 불가 짧은 기억(review P3-2)·판정 순서(QA P3·SEC-02)·일일 생성 바이트 상한(SEC-01). 정본: TRD §6-1-2 (3)·(4). */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const errorCode = (res: { json: <T>() => T }): string => res.json<{ error: { code: string } }>().error.code;

describe('미리보기 fix1(FR-OPS-10 S2)', () => {
  it('실행 중 docker가 꺼지면(unavailable) 짧은 기억 동안 503 preview_unavailable이고 새 작업을 만들지 않는다', async () => {
    const fake = fakeConverter(() => ({ kind: 'unavailable' }), true);
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'down');
    const one = await uploadPdf(c.app, a, channel, taggedPdf('one'));
    const two = await uploadPdf(c.app, a, channel, taggedPdf('two'));
    expect((await getPreview(c.app, a, one)).statusCode).toBe(202);
    const settled = await settle(c.app, a, one);
    expect(settled.statusCode).toBe(503);
    expect(errorCode(settled)).toBe('preview_unavailable');
    const other = await getPreview(c.app, a, two);
    expect(other.statusCode).toBe(503);
    expect(errorCode(other)).toBe('preview_unavailable');
    expect(fake.calls).toHaveLength(1);
    expect(await previewRows(c.schema)).toEqual({ previews: 0, pages: 0 });
  });

  /** 캐시를 직접 심는다(저장 경로 saveIfAlive 그대로): ready 1쪽 + encrypted. */
  async function seeded(options: { readonly available: boolean; readonly enabled?: boolean }): Promise<{ c: ConvIntContext; a: Awaited<ReturnType<typeof as>>; ready: string; enc: string; fresh: string }> {
    const fake = fakeConverter(() => ({ kind: 'unavailable' }), true);
    ctx = await setupConvInt({ preview: { converter: fake.converter, ...options } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'cached');
    const ready = await uploadPdf(c.app, a, channel, taggedPdf('ready'));
    const enc = await uploadPdf(c.app, a, channel, taggedPdf('enc'));
    const fresh = await uploadPdf(c.app, a, channel, taggedPdf('fresh'));
    const store = createPgPreviewStore(c.schema.pool);
    expect(await store.saveIfAlive(ready, { status: 'ready', truncated: false, pages: [{ pageNo: 1, width: 10, height: 10, png: png(10, 10) }] }, new Date())).toBe(true);
    expect(await store.saveIfAlive(enc, { status: 'failed', code: 'encrypted' }, new Date())).toBe(true);
    return { c, a, ready, enc, fresh };
  }

  it('판정 순서 「대상 형식 → DB 캐시 → 가용성」: docker를 쓸 수 없어도 이미 캐시된 ready·encrypted와 페이지 PNG는 그대로 응답한다(QA P3)', async () => {
    const { c, a, ready, enc, fresh } = await seeded({ available: false });
    const cached = await getPreview(c.app, a, ready);
    expect(cached.statusCode).toBe(200);
    expect(cached.json()).toEqual({ status: 'ready', page_count: 1, truncated: false, pages: [{ page_no: 1, width: 10, height: 10 }] });
    expect((await getPreview(c.app, a, ready, '/pages/1')).statusCode).toBe(200);
    expect((await getPreview(c.app, a, enc)).json()).toEqual({ status: 'unavailable', code: 'encrypted' });
    const uncached = await getPreview(c.app, a, fresh);
    expect(uncached.statusCode).toBe(503);
    expect(errorCode(uncached)).toBe('preview_unavailable');
  });

  it('PREVIEW_ENABLED=false면 캐시가 있어도 /preview·페이지 모두 503 preview_unavailable(SEC-02, enabled 기준)', async () => {
    const { c, a, ready, enc } = await seeded({ available: false, enabled: false });
    for (const res of [await getPreview(c.app, a, ready), await getPreview(c.app, a, ready, '/pages/1'), await getPreview(c.app, a, enc)]) {
      expect(res.statusCode).toBe(503);
      expect(errorCode(res)).toBe('preview_unavailable');
    }
  });

  it('사용자별 일일 미리보기 생성 바이트 상한(업로드 일 바이트와 같은 24시간 이동 창): 넘으면 새 작업 없이 429 preview_quota_exceeded + Retry-After, 캐시 조회는 무관(SEC-01)', async () => {
    expect(PREVIEW_DAILY_BYTES_PER_USER).toBe(500 * 1024 * 1024);
    expect(PREVIEW_ERROR_CODES).toContain('preview_quota_exceeded');
    let now = Date.now();
    const fake = fakeConverter(() => readyPages(1), true);
    ctx = await setupConvInt({ clock: () => now, preview: { converter: fake.converter, available: true, dailyBytesPerUser: 1 } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const b = await as(c.app, 'b');
    const channel = await createChannel(c.app, a, 'quota');
    const first = await uploadPdf(c.app, a, channel, taggedPdf('q1'));
    const second = await uploadPdf(c.app, a, channel, taggedPdf('q2'));
    expect((await settle(c.app, a, first)).statusCode).toBe(200);
    const over = await getPreview(c.app, a, second);
    expect(over.statusCode).toBe(429);
    expect(errorCode(over)).toBe('preview_quota_exceeded');
    expect(over.headers['retry-after']).toBe(String(Math.ceil(HUMAN_UPLOAD_BYTES_WINDOW_MS / 1000)));
    expect(fake.calls).toHaveLength(1);
    // 이미 캐시된 결과 조회는 상한과 무관.
    expect((await getPreview(c.app, a, first)).statusCode).toBe(200);
    // 다른 사용자는 자기 창(미결속 첨부는 업로더만 보므로 b는 자기 업로드로 확인).
    const res = await req(c.app, 'POST', `/api/conversations/${channel}/join`, b);
    expect(res.statusCode).toBe(200);
    const mine = await uploadPdf(c.app, b, channel, taggedPdf('b1'));
    expect((await getPreview(c.app, b, mine)).statusCode).toBe(202);
    expect((await settle(c.app, b, mine)).statusCode).toBe(200);
    const third = await uploadPdf(c.app, a, channel, taggedPdf('q3'));
    expect((await getPreview(c.app, a, third)).statusCode).toBe(429);
    // 창(24시간)이 지나면 다시 새 작업(미결속 유예가 지난 third 대신 새 업로드로 확인).
    now += HUMAN_UPLOAD_BYTES_WINDOW_MS;
    const fourth = await uploadPdf(c.app, a, channel, taggedPdf('q4'));
    expect((await getPreview(c.app, a, fourth)).statusCode).toBe(202);
  });

  it('SNAP-SEC-01 고정 비용(= stdout 상한)은 슬롯을 마감까지 붙잡은 timeout에만 기록 — 같은 사용자의 다음 새 작업은 429, 빠른 실패(conversion_failed)는 비용 0 → 다음 작업 202', async () => {
    expect(PREVIEW_FAILED_JOB_COST_BYTES).toBe(PREVIEW_OUTPUT_MAX_BYTES);
    for (const [tag, status, next] of [['slow', 504, 429], ['broken', 200, 202]] as const) {
      const fake = fakeConverter((t) => (t === 'slow' ? { kind: 'timeout' } : t === 'broken' ? { kind: 'failed', code: 'conversion_failed' } : readyPages(1)), true);
      ctx = await setupConvInt({ preview: { converter: fake.converter, available: true, dailyBytesPerUser: PREVIEW_FAILED_JOB_COST_BYTES } });
      const c = ctx;
      const a = await as(c.app, 'a');
      const channel = await createChannel(c.app, a, `cost-${tag}`);
      const first = await uploadPdf(c.app, a, channel, taggedPdf(tag));
      const second = await uploadPdf(c.app, a, channel, taggedPdf('ok'));
      expect((await getPreview(c.app, a, first)).statusCode, tag).toBe(202);
      expect((await settle(c.app, a, first)).statusCode, tag).toBe(status);
      const over = await getPreview(c.app, a, second);
      expect(over.statusCode, tag).toBe(next);
      if (next === 429) expect(errorCode(over), tag).toBe('preview_quota_exceeded');
      await teardownConvInt(ctx);
      ctx = undefined;
    }
  });
});
