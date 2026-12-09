import { afterEach, describe, expect, it } from 'vitest';
import { createPgPreviewStore } from '../../src/modules/attachments/preview-repo.js';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { png } from './att-harness.js';
import { fakeConverter, getPreview, previewRows, settle, taggedPdf, uploadPdf } from './preview-harness.js';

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
});
