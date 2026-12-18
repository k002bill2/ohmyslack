import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { ATTACHMENT_FILENAME_HEADER } from '../../src/shared.js';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { buildZip, pptxEntries, xlsxEntries } from './fixtures/zip-builder.js';

/** 내장 개체 매크로(TRD §6-1-1 (3) 「내장 개체」): 사람 업로드 응답·DB 행의 has_macros, MIME·확장자는 바깥 pptx 그대로. 합성 바이트. */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

describe('내장 개체 매크로 — 사람 업로드 경로', () => {
  it('무압축 내장 xlsm이 든 .pptx는 201 + has_macros=true(MIME pptx·파일명 유지), 매크로 없는 내장은 false', async () => {
    ctx = await setupConvInt();
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'docs');
    const inner = buildZip(xlsxEntries([{ name: 'xl/vbaProject.bin', data: Buffer.from('vba') }]));
    const cases = [
      { bytes: buildZip(pptxEntries([{ name: 'ppt/embeddings/a.xlsm', data: inner, method: 0 }])), name: 'deck.pptx', hasMacros: true },
      { bytes: buildZip(pptxEntries([{ name: 'ppt/embeddings/a.xlsx', data: buildZip(xlsxEntries()), method: 0 }])), name: 'plain.pptx', hasMacros: false },
    ];
    for (const k of cases) {
      const res = await c.app.inject({
        method: 'POST',
        url: `/api/attachments?conversation_id=${channel}`,
        headers: {
          host: HOST,
          origin: ORIGIN,
          cookie: `${SESSION_COOKIE}=${a.token}`,
          'x-csrf-token': a.csrf,
          'content-type': 'application/octet-stream',
          [ATTACHMENT_FILENAME_HEADER]: encodeURIComponent(k.name),
        },
        payload: k.bytes,
      });
      expect(res.statusCode, `${k.name} ${res.body}`).toBe(201);
      const body = res.json<{ attachment_id: string; attachment: Record<string, unknown> }>();
      expect(body.attachment, k.name).toMatchObject({ mime: PPTX, filename: k.name, has_macros: k.hasMacros });
      const row = await c.schema.pool.query<{ mime: string; has_macros: boolean }>('SELECT mime, has_macros FROM attachments WHERE id = $1', [body.attachment_id]);
      expect(row.rows[0], k.name).toEqual({ mime: PPTX, has_macros: k.hasMacros });
    }
  });
});
