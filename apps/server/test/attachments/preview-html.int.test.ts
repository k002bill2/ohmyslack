import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { createPgPreviewStore } from '../../src/modules/attachments/preview-repo.js';
import { RENDER_CSP, RENDER_ERROR_TEXT } from '../../src/modules/attachments/preview-routes.js';
import type { ConversionInput, ConversionResult, PreviewConverter } from '../../src/modules/attachments/preview-worker.js';
import type { Session } from '../auth/members-int-harness.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { PREVIEW_HTML_MAX_BYTES } from '../../src/shared.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { png } from './att-harness.js';
import { getPreview, readyPages, settle, taggedPdf, uploadPdf } from './preview-harness.js';

/**
 * FR-OPS-10 HTML 정화 렌더(ADR-005 §7 D1 원안 복귀, TRD §6-1-2 (2)·(5)·(7), DEV_DESIGN 6-8-3 T-05·T-06 서버 몫). 변환기는 가짜 —
 * 서버가 `sanitize-html` 필터로 작업을 만들고, 결과를 `attachment_html_renders`에만 저장하며, `/render`가 정화 바이트만 sandbox 헤더로 내는지 본다.
 * 정화 자체는 preview-html-real(PREVIEW_REAL=1).
 */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const SANITIZED = Buffer.from('<!doctype html><meta charset="utf-8"><p style="display:grid">정화된 본문</p>', 'utf8');

function scripted(result: (input: ConversionInput) => ConversionResult): { converter: PreviewConverter; calls: ConversionInput[] } {
  const calls: ConversionInput[] = [];
  return { calls, converter: async (input) => (calls.push(input), result(input)) };
}

const htmlOrPages = (input: ConversionInput): ConversionResult =>
  input.filter === 'sanitize-html' ? { kind: 'html', html: SANITIZED } : readyPages(1);

const IFRAME = { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' } as const;

/** /render 오류(리뷰 P3 #3): 상태 코드 그대로, 본문은 모든 오류에서 같은 사람용 한 줄 text/plain, sandbox CSP 유지. */
function expectRenderError(res: LightMyRequestResponse, status: number, label = ''): void {
  expect(res.statusCode, label).toBe(status);
  expect(res.headers['content-type'], label).toBe('text/plain; charset=utf-8');
  expect(res.body, label).toBe(RENDER_ERROR_TEXT);
  expect(res.headers['content-security-policy'], label).toBe(RENDER_CSP);
  expect(res.headers['cache-control'], label).toBe('no-store');
  expect(res.headers['x-content-type-options'], label).toBe('nosniff');
}

function render(app: FastifyInstance, session: Session | undefined, id: string, fetchMeta: Record<string, string> = IFRAME): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = { host: HOST, origin: ORIGIN, ...fetchMeta };
  if (session !== undefined) headers['cookie'] = `${SESSION_COOKIE}=${session.token}`;
  return app.inject({ method: 'GET', url: `/api/attachments/${id}/render`, headers });
}

const uploadHtml = (app: FastifyInstance, s: Session, channel: string): Promise<string> =>
  uploadPdf(app, s, channel, Buffer.from(`<!doctype html><p>원본 ${randomUUID()}</p><script>x()</script>`), 'page.html', 'application/octet-stream');

const count = async (c: ConvIntContext, table: 'attachment_html_renders' | 'attachment_previews', id: string): Promise<number> =>
  Number((await c.schema.pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table} WHERE attachment_id = $1`, [id])).rows[0]?.n);

describe('첨부 HTML 정화 렌더(FR-OPS-10, ADR-005 §7 D1)', () => {
  it('FR-OPS-10 PREVIEW_HTML_MAX_BYTES 초과 HTML은 잘라 렌더하지 않는다 — 작업 0·저장 0으로 매번 unavailable too_large, 정확히 상한이면 정화 작업', async () => {
    const fake = scripted(htmlOrPages);
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'html-big');
    const body = (size: number): Buffer => Buffer.concat([Buffer.from('<!doctype html><p>'), Buffer.alloc(size - 18, 0x61)]);
    const over = await uploadPdf(c.app, a, channel, body(PREVIEW_HTML_MAX_BYTES + 1), 'over.html', 'application/octet-stream');
    for (let i = 0; i < 2; i += 1) {
      const res = await getPreview(c.app, a, over);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'unavailable', code: 'too_large' });
    }
    expect(fake.calls).toHaveLength(0);
    expect(await count(c, 'attachment_html_renders', over)).toBe(0);
    expect((await render(c.app, a, over)).statusCode).toBe(404);
    const exact = await uploadPdf(c.app, a, channel, body(PREVIEW_HTML_MAX_BYTES), 'exact.html', 'application/octet-stream');
    expect((await getPreview(c.app, a, exact)).statusCode).toBe(202);
    expect((await settle(c.app, a, exact)).json()).toEqual({ status: 'rendered', snapshot: { status: 'none' } });
    expect(fake.calls.map((call) => call.filter)).toEqual(['sanitize-html']);
  });

  it('FR-OPS-10 HTML은 sanitize-html 작업 → rendered, /render는 같은 출처 iframe 요청에만 정화 바이트를 sandbox CSP·no-store·nosniff·no-referrer·DNS prefetch 끔으로 inline 응답한다', async () => {
    const fake = scripted(htmlOrPages);
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'html');
    const id = await uploadHtml(c.app, a, channel);
    expect((await c.schema.pool.query('SELECT mime FROM attachments WHERE id = $1', [id])).rows[0]).toEqual({ mime: 'text/html' });
    // 정화 전에는 본문 없음(404).
    expect((await render(c.app, a, id)).statusCode).toBe(404);
    expect((await getPreview(c.app, a, id)).statusCode).toBe(202);
    const done = await settle(c.app, a, id);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toEqual({ status: 'rendered', snapshot: { status: 'none' } });
    expect(fake.calls.map((call) => call.filter)).toEqual(['sanitize-html']);
    expect([await count(c, 'attachment_html_renders', id), await count(c, 'attachment_previews', id)]).toEqual([1, 0]);
    // 캐시: 다시 물어도 재변환 0.
    expect((await getPreview(c.app, a, id)).json()).toEqual({ status: 'rendered', snapshot: { status: 'none' } });
    expect(fake.calls).toHaveLength(1);

    const ok = await render(c.app, a, id);
    expect(ok.statusCode).toBe(200);
    expect(ok.rawPayload.equals(SANITIZED)).toBe(true);
    expect(ok.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(ok.headers['content-security-policy']).toBe(RENDER_CSP);
    expect(RENDER_CSP).toBe("sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'");
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.headers['referrer-policy']).toBe('no-referrer');
    expect(ok.headers['x-dns-prefetch-control']).toBe('off');
    expect(ok.headers['content-disposition']).toBe('inline');
    expect(ok.headers['x-frame-options']).toBeUndefined();
    // 페이지 PNG 경로는 HTML에 없다.
    expect((await getPreview(c.app, a, id, '/pages/1')).statusCode).toBe(404);
  });

  it('FR-OPS-10 /render 접근·Fetch Metadata: 미인증 401, 비참여자 404(존재 은닉), 최상위 열기·다른 출처·헤더 없음 404, HTML이 아닌 첨부·없는 id 404 — 오류 응답은 같은 text/plain 한 줄 + sandbox CSP', async () => {
    const fake = scripted(htmlOrPages);
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const d = await as(c.app, 'd');
    const channel = await createChannel(c.app, a, 'html-access');
    const id = await uploadHtml(c.app, a, channel);
    await getPreview(c.app, a, id);
    expect((await settle(c.app, a, id)).json()).toEqual({ status: 'rendered', snapshot: { status: 'none' } });
    expectRenderError(await render(c.app, undefined, id), 401, '미인증');
    expectRenderError(await render(c.app, d, id), 404, '비참여자');
    expectRenderError(await render(c.app, a, randomUUID()), 404, '없는 id');
    for (const meta of [{}, { 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-origin' }, { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-site' }, { 'sec-fetch-dest': 'iframe' }]) {
      expectRenderError(await render(c.app, a, id, meta), 404, JSON.stringify(meta));
    }
    const pdf = await uploadPdf(c.app, a, channel, taggedPdf('p'));
    expect((await settle(c.app, a, pdf)).json()).toMatchObject({ status: 'ready' });
    expectRenderError(await render(c.app, a, pdf), 404, 'HTML 아닌 첨부');
  });

  it('FR-OPS-10 S4가 남긴 HTML PNG 캐시 행은 읽지 않는다(/preview는 정화 작업·/pages 404), 정화 실패는 conversion_failed로 캐시, 메시지 삭제 때 정화 결과도 함께 지운다', async () => {
    let fail = false;
    const fake = scripted((input) => (fail ? { kind: 'failed', code: 'conversion_failed' } : htmlOrPages(input)));
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'html-life');
    const legacy = await uploadHtml(c.app, a, channel);
    // 운영 S4 잔여 재현: 같은 첨부에 PNG ready 행이 이미 있다.
    expect(await createPgPreviewStore(c.schema.pool).saveIfAlive(legacy, { status: 'ready', truncated: false, pages: [{ pageNo: 1, width: 10, height: 10, png: png(10, 10) }] }, new Date())).toBe(true);
    expect((await getPreview(c.app, a, legacy, '/pages/1')).statusCode).toBe(404);
    expect((await getPreview(c.app, a, legacy)).statusCode).toBe(202);
    expect((await settle(c.app, a, legacy)).json()).toEqual({ status: 'rendered', snapshot: { status: 'none' } });

    fail = true;
    const broken = await uploadHtml(c.app, a, channel);
    await getPreview(c.app, a, broken);
    expect((await settle(c.app, a, broken)).json()).toEqual({ status: 'unavailable', code: 'conversion_failed' });
    expect((await getPreview(c.app, a, broken)).json()).toEqual({ status: 'unavailable', code: 'conversion_failed' });
    expect(fake.calls.filter((call) => call.filter === 'sanitize-html')).toHaveLength(2);
    expect((await render(c.app, a, broken)).statusCode).toBe(404);

    const posted = await req(c.app, 'POST', `/api/conversations/${channel}/messages`, a, { client_message_id: randomUUID(), body: 'x', attachment_ids: [legacy] });
    expect(posted.statusCode).toBe(201);
    const messageId = posted.json<{ message: { id: string } }>().message.id;
    expect((await req(c.app, 'DELETE', `/api/messages/${messageId}`, a)).statusCode).toBe(200);
    expect([await count(c, 'attachment_html_renders', legacy), await count(c, 'attachment_previews', legacy)]).toEqual([0, 0]);
    // rendered 뒤 원본이 지워지면(만료·삭제) iframe 안에는 JSON 대신 같은 한 줄(리뷰 P3 #3).
    expectRenderError(await render(c.app, a, legacy), 404, '삭제 뒤');
  });

  it('FR-OPS-10 킬 스위치(PREVIEW_ENABLED=false): 정화 캐시가 있어도 /render는 503 preview_unavailable', async () => {
    const fake = scripted(htmlOrPages);
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true, enabled: false } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'html-off');
    const id = await uploadHtml(c.app, a, channel);
    expect(await createPgPreviewStore(c.schema.pool).saveHtmlIfAlive(id, { status: 'ready', html: SANITIZED }, new Date())).toBe(true);
    expectRenderError(await render(c.app, a, id), 503, '킬 스위치');
    expect(fake.calls).toHaveLength(0);
  });
});
