import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import type { PreviewConverter } from '../../src/modules/attachments/preview-worker.js';
import { attachmentPreviewResponseSchema } from '../../src/shared.js';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { HOST } from '../support/auth-app.js';
import { buildOle, hwpTree } from './fixtures/ole-builder.js';
import { buildZip, hwpxEntries } from './fixtures/zip-builder.js';
import { getPreview, readyPages, settle, uploadPdf } from './preview-harness.js';

/**
 * FR-OPS-10 S4 지정 테스트(DEV_DESIGN 6-8-3 S4 행 → 6-6 이관, 정본: TRD §6-1-2 (1) HWP 행·(3) 성공 판정). 대상 형식 = 업로드 판정 MIME(재판정 없음).
 * 변환기는 가짜 — 판정 MIME이 고정 필터 hwp·hwpx로 가는지, 변환 실패가 conversion_failed로 캐시되고 원본 다운로드는 그대로인지 본다.
 * H2Orestart 실변환·암호·손상 표본은 preview-hwp-html-real(PREVIEW_REAL=1).
 */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

/** 내용에 이 표식이 있으면 변환 실패(H2Orestart가 열지 못한 문서와 같은 결과). */
const BROKEN = Buffer.from('BROKEN-HWP');

describe('첨부 미리보기 한글(FR-OPS-10 S4)', () => {
  it('FR-OPS-10 한글 문서는 H2Orestart 확장으로 PNG 페이지로 변환되고 변환 실패는 conversion_failed로 원본 받기만 남는다', async () => {
    const filters: string[] = [];
    const converter: PreviewConverter = async (input) => {
      filters.push(input.filter);
      return input.bytes.includes(BROKEN) ? { kind: 'failed', code: 'conversion_failed' } : readyPages(2);
    };
    ctx = await setupConvInt({ preview: { converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'hangul-s4');

    for (const [name, bytes, filter] of [
      ['공문.hwp', buildOle(hwpTree()), 'hwp'],
      ['보고서.hwpx', buildZip(hwpxEntries()), 'hwpx'],
    ] as const) {
      const id = await uploadPdf(c.app, a, channel, bytes, name, 'application/octet-stream');
      const before = filters.length;
      expect((await getPreview(c.app, a, id)).statusCode, name).toBe(202);
      expect(attachmentPreviewResponseSchema.parse((await settle(c.app, a, id)).json()), name).toMatchObject({ status: 'ready', page_count: 2, truncated: false });
      expect(filters.slice(before), name).toEqual([filter]);
      expect((await getPreview(c.app, a, id, '/pages/2')).statusCode, name).toBe(200);
    }

    // 변환 실패: unavailable conversion_failed(캐시 — 재조회해도 변환 0), 페이지 404, 원본 다운로드 200(「원본 받기」만 남음).
    const broken = buildZip(hwpxEntries([{ name: 'Contents/broken.xml', data: BROKEN }]));
    const id = await uploadPdf(c.app, a, channel, broken, '깨진.hwpx', 'application/octet-stream');
    expect((await settle(c.app, a, id)).json()).toEqual({ status: 'unavailable', code: 'conversion_failed' });
    const calls = filters.length;
    expect((await getPreview(c.app, a, id)).json()).toEqual({ status: 'unavailable', code: 'conversion_failed' });
    expect(filters).toHaveLength(calls);
    expect((await getPreview(c.app, a, id, '/pages/1')).statusCode).toBe(404);
    const original = await c.app.inject({ method: 'GET', url: `/api/attachments/${id}`, headers: { host: HOST, cookie: `${SESSION_COOKIE}=${a.token}` } });
    expect(original.statusCode).toBe(200);
    expect(original.rawPayload.equals(broken)).toBe(true);
  });
});
