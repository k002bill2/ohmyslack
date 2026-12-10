import { afterEach, describe, expect, it } from 'vitest';
import { loadPreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { createDockerConverter, probePreviewAvailable } from '../../src/modules/attachments/preview-worker.js';
import { attachmentPreviewResponseSchema, PREVIEW_MAX_PAGES } from '../../src/shared.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { fakeConverter, getPreview, previewRows, readyPages, settle, taggedPdf, uploadPdf } from './preview-harness.js';

/** FR-OPS-10 S2 지정 테스트(DEV_DESIGN 6-8-3 PDF 행, 정본: TRD §6-1-2 (2)·(3)·(5)). 변환기는 가짜(실변환은 preview-real, PREVIEW_REAL=1). */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const ATTACHMENT_CSP = "sandbox; default-src 'none'; frame-ancestors 'none'";

describe('첨부 미리보기 PDF(FR-OPS-10 S2)', () => {
  it('FR-OPS-10 PDF 미리보기는 첫 요청에 202 이후 ready와 페이지 목록을 돌려주고 페이지 상한 초과는 truncated이며 암호 PDF는 encrypted로 캐시된다', async () => {
    const fake = fakeConverter((tag) =>
      tag === 'long' ? readyPages(PREVIEW_MAX_PAGES, true) : tag === 'enc' ? { kind: 'failed', code: 'encrypted' } : tag === 'bad' ? { kind: 'failed', code: 'conversion_failed' } : readyPages(2),
    );
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'pdfs');
    const doc = await uploadPdf(c.app, a, channel, taggedPdf('two'));

    // 1) 첫 요청 202(Retry-After 1), 작업 중 재조회도 202 — 같은 첨부는 작업 하나(변환 1회).
    const first = await getPreview(c.app, a, doc);
    expect(first.statusCode).toBe(202);
    expect(first.headers['retry-after']).toBe('1');
    expect(first.headers['cache-control']).toBe('no-store');
    expect(attachmentPreviewResponseSchema.parse(first.json())).toEqual({ status: 'pending' });
    expect((await getPreview(c.app, a, doc)).statusCode).toBe(202);
    expect(await previewRows(c.schema)).toEqual({ previews: 0, pages: 0 });
    fake.open();
    const ready = await settle(c.app, a, doc);
    expect(ready.statusCode).toBe(200);
    expect(attachmentPreviewResponseSchema.parse(ready.json())).toEqual({
      status: 'ready',
      page_count: 2,
      truncated: false,
      pages: [
        { page_no: 1, width: 1131, height: 1600 },
        { page_no: 2, width: 1131, height: 1600 },
      ],
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.filter).toBe('pdf');

    // 2) 페이지 PNG: image/png·inline·nosniff·no-store·첨부 sandbox CSP(frame-ancestors 'none' — T-07). 바이트는 저장한 그대로.
    const page = await getPreview(c.app, a, doc, '/pages/2');
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toBe('image/png');
    expect(page.headers['content-disposition']).toBe('inline');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['content-security-policy']).toBe(ATTACHMENT_CSP);
    expect(page.rawPayload.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    // T-10: 쪽 번호는 1..page_count 정수 표기만 — 0·21·1e3·01·-1·범위 밖(3)은 404.
    for (const n of ['0', '21', '1e3', '01', '-1', '3', '1.0', 'x']) expect((await getPreview(c.app, a, doc, `/pages/${n}`)).statusCode, n).toBe(404);
    // 캐시 재조회: 변환 0회 추가.
    expect((await getPreview(c.app, a, doc)).statusCode).toBe(200);
    expect(fake.calls).toHaveLength(1);

    // 3) 페이지 상한 초과 → ready + truncated(앞 20쪽만).
    const long = await uploadPdf(c.app, a, channel, taggedPdf('long'));
    expect((await getPreview(c.app, a, long)).statusCode).toBe(202);
    const longReady = attachmentPreviewResponseSchema.parse((await settle(c.app, a, long)).json());
    expect(longReady).toMatchObject({ status: 'ready', page_count: PREVIEW_MAX_PAGES, truncated: true });
    expect(longReady.status === 'ready' && longReady.pages.length).toBe(PREVIEW_MAX_PAGES);

    // 4) 암호 PDF → unavailable encrypted, DB 캐시(재요청에 변환 0). 변환 실패도 캐시.
    for (const [tag, code] of [['enc', 'encrypted'], ['bad', 'conversion_failed']] as const) {
      const id = await uploadPdf(c.app, a, channel, taggedPdf(tag));
      expect((await getPreview(c.app, a, id)).statusCode).toBe(202);
      const done = await settle(c.app, a, id);
      expect(done.statusCode).toBe(200);
      expect(done.json()).toEqual({ status: 'unavailable', code });
      const calls = fake.calls.length;
      expect((await getPreview(c.app, a, id)).json()).toEqual({ status: 'unavailable', code });
      expect(fake.calls).toHaveLength(calls);
      const row = await c.schema.pool.query('SELECT status, failure_code, page_count, truncated FROM attachment_previews WHERE attachment_id = $1', [id]);
      expect(row.rows).toEqual([{ status: 'failed', failure_code: code, page_count: null, truncated: false }]);
      expect((await getPreview(c.app, a, id, '/pages/1')).statusCode).toBe(404);
    }

    // 5) 서버 변환 대상이 아닌 형식(텍스트)은 unsupported — 저장·변환 0.
    const textId = await uploadPdf(c.app, a, channel, Buffer.from('hello'), 'note.txt', 'text/plain');
    const before = fake.calls.length;
    expect((await getPreview(c.app, a, textId)).json()).toEqual({ status: 'unavailable', code: 'unsupported' });
    expect(fake.calls).toHaveLength(before);
    expect((await c.schema.pool.query('SELECT 1 FROM attachment_previews WHERE attachment_id = $1', [textId])).rowCount).toBe(0);

    // 6) 비참여자·없는 ID 404(존재 은닉).
    const outsider = await as(c.app, 'c');
    expect((await getPreview(c.app, outsider, doc)).statusCode).toBe(404);
    expect((await getPreview(c.app, outsider, doc, '/pages/1')).statusCode).toBe(404);
    expect((await getPreview(c.app, a, '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  });

  it('Docker를 쓸 수 없으면(존재하지 않는 docker 경로) 503 preview_unavailable이고 캐시하지 않으며 다운로드는 그대로다', async () => {
    const config = { ...loadPreviewConfig({ PREVIEW_DOCKER_BIN: '/nonexistent/ohmyslack/docker' }) };
    const available = await probePreviewAvailable(config);
    expect(available).toBe(false);
    ctx = await setupConvInt({ preview: { converter: createDockerConverter(config), available } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'nodocker');
    const doc = await uploadPdf(c.app, a, channel, taggedPdf('two'));
    const res = await getPreview(c.app, a, doc);
    expect(res.statusCode).toBe(503);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('preview_unavailable');
    expect(await previewRows(c.schema)).toEqual({ previews: 0, pages: 0 });
    expect((await req(c.app, 'GET', `/api/attachments/${doc}`, a)).statusCode).toBe(200);
    // 가용성 true로 기동했는데 실행 중 docker가 사라진 경우: 작업은 unavailable로 끝나고 캐시 0 → 짧은 기억 동안 503(새 작업 0, review P3-2).
    await teardownConvInt(ctx);
    ctx = await setupConvInt({ preview: { converter: createDockerConverter(config), available: true } });
    const a2 = await as(ctx.app, 'a');
    const ch2 = await createChannel(ctx.app, a2, 'vanished');
    const doc2 = await uploadPdf(ctx.app, a2, ch2, taggedPdf('two'));
    expect((await getPreview(ctx.app, a2, doc2)).statusCode).toBe(202);
    expect((await settle(ctx.app, a2, doc2)).statusCode).toBe(503);
    expect(await previewRows(ctx.schema)).toEqual({ previews: 0, pages: 0 });
    // 옵션이 없으면(기본) 라우트는 있고 503(기능 꺼짐과 같은 응답).
    const plain = await setupConvInt();
    try {
      const a3 = await as(plain.app, 'a');
      const ch3 = await createChannel(plain.app, a3, 'plain');
      const png1 = await uploadPdf(plain.app, a3, ch3, taggedPdf('two'));
      expect((await getPreview(plain.app, a3, png1)).statusCode).toBe(503);
      expect(plain.app.accessRoutes.filter((r) => r.url.startsWith('/api/attachments/') && r.url.includes('/preview')).map((r) => `${r.method} ${r.url}`).sort()).toEqual([
        'GET /api/attachments/:id/preview',
        'GET /api/attachments/:id/preview/pages/:n',
        'HEAD /api/attachments/:id/preview',
        'HEAD /api/attachments/:id/preview/pages/:n',
        'POST /api/attachments/:id/preview/snapshot',
      ]);
    } finally {
      await teardownConvInt(plain);
    }
  });
});
