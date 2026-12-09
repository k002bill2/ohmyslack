import { afterEach, describe, expect, it } from 'vitest';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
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
});
