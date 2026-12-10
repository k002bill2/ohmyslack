import { afterEach, describe, expect, it } from 'vitest';
import { attachmentPreviewResponseSchema } from '../../src/shared.js';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { buildOle, docTree, hwpTree, pptTree, xlsTree } from './fixtures/ole-builder.js';
import { buildZip, docxEntries, hwpxEntries, pptxEntries, xlsxEntries } from './fixtures/zip-builder.js';
import { fakeConverter, getPreview, previewRows, readyPages, settle, uploadPdf } from './preview-harness.js';

/**
 * FR-OPS-10 S3 지정 테스트(DEV_DESIGN 6-6 FR-OPS-10 Office 행, 정본: TRD §6-1-2 (1) S3 행·(3)). 대상 형식 = 업로드 판정 MIME(재판정 없음).
 * 변환기는 가짜 — 판정 MIME마다 서버가 고정 필터 이름(docker/docconv/preview.sh 화이트리스트)을 넘기는지만 본다. 실변환은 preview-office-real(PREVIEW_REAL=1).
 */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const vba = { name: 'word/vbaProject.bin', data: Buffer.from('vba') };
const OFFICE = [
  { name: 'memo.docx', bytes: buildZip(docxEntries()), mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', filter: 'docx', macros: false },
  { name: 'macro.docm', bytes: buildZip(docxEntries([vba])), mime: 'application/vnd.ms-word.document.macroEnabled.12', filter: 'docm', macros: true },
  { name: 'old.doc', bytes: buildOle(docTree()), mime: 'application/msword', filter: 'doc', macros: false },
  { name: 'sheet.xlsx', bytes: buildZip(xlsxEntries()), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filter: 'xlsx', macros: false },
  { name: 'macro.xlsm', bytes: buildZip(xlsxEntries([{ name: 'xl/vbaProject.bin', data: Buffer.from('vba') }])), mime: 'application/vnd.ms-excel.sheet.macroEnabled.12', filter: 'xlsm', macros: true },
  { name: 'old.xls', bytes: buildOle(xlsTree()), mime: 'application/vnd.ms-excel', filter: 'xls', macros: true },
  { name: 'deck.pptx', bytes: buildZip(pptxEntries()), mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', filter: 'pptx', macros: false },
  { name: 'macro.pptm', bytes: buildZip(pptxEntries([{ name: 'ppt/vbaProject.bin', data: Buffer.from('vba') }])), mime: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12', filter: 'pptm', macros: true },
  { name: 'old.ppt', bytes: buildOle(pptTree()), mime: 'application/vnd.ms-powerpoint', filter: 'ppt', macros: true },
] as const;

describe('첨부 미리보기 Office(FR-OPS-10 S3)', () => {
  it('FR-OPS-10 Office 문서는 매크로를 실행하지 않고 PNG 페이지로 변환되며 has_macros 문서도 미리보기에 매크로 표지가 붙는다', async () => {
    // 이 통합 테스트 범위: 판정 MIME마다 고정 필터 → ready·페이지(매크로 문서 포함, has_macros 그대로). HWP·HWPX·HTML은 아래 S4 it.
    // 매크로 미실행 = 실변환 preview-office-real(PREVIEW_REAL=1), 미리보기 머리 표지 = 웹 pdf-preview.test.tsx(DEV_DESIGN 6-8-3 S3 행).
    const fake = fakeConverter(() => readyPages(3), true);
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'office');

    for (const doc of OFFICE) {
      const id = await uploadPdf(c.app, a, channel, doc.bytes, doc.name, 'application/octet-stream');
      const meta = await c.schema.pool.query('SELECT mime, has_macros FROM attachments WHERE id = $1', [id]);
      expect(meta.rows[0], doc.name).toEqual({ mime: doc.mime, has_macros: doc.macros });
      const before = fake.calls.length;
      expect((await getPreview(c.app, a, id)).statusCode, doc.name).toBe(202);
      const ready = attachmentPreviewResponseSchema.parse((await settle(c.app, a, id)).json());
      expect(ready, doc.name).toMatchObject({ status: 'ready', page_count: 3, truncated: false });
      expect(fake.calls.slice(before).map((call) => call.filter), doc.name).toEqual([doc.filter]);
      expect((await getPreview(c.app, a, id, '/pages/3')).statusCode, doc.name).toBe(200);
    }
    expect(await previewRows(c.schema)).toEqual({ previews: OFFICE.length, pages: OFFICE.length * 3 });

  });

  it('FR-OPS-10 S4: HWP·HWPX(H2Orestart)·HTML(격리 PNG 렌더)도 판정 MIME → 고정 필터 hwp·hwpx·html로 변환하고, 그 밖 텍스트 계열은 unsupported', async () => {
    const fake = fakeConverter(() => readyPages(2), true);
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'hangul');
    const S4 = [
      { name: '문서.hwp', bytes: buildOle(hwpTree()), mime: 'application/x-hwp', filter: 'hwp' },
      { name: '문서.hwpx', bytes: buildZip(hwpxEntries()), mime: 'application/hwp+zip', filter: 'hwpx' },
      { name: 'page.html', bytes: Buffer.from('<!doctype html><p>안녕</p>'), mime: 'text/html', filter: 'html' },
    ] as const;
    for (const doc of S4) {
      const id = await uploadPdf(c.app, a, channel, doc.bytes, doc.name, 'application/octet-stream');
      const meta = await c.schema.pool.query('SELECT mime FROM attachments WHERE id = $1', [id]);
      expect(meta.rows[0], doc.name).toEqual({ mime: doc.mime });
      const before = fake.calls.length;
      expect((await getPreview(c.app, a, id)).statusCode, doc.name).toBe(202);
      expect(attachmentPreviewResponseSchema.parse((await settle(c.app, a, id)).json()), doc.name).toMatchObject({ status: 'ready', page_count: 2 });
      expect(fake.calls.slice(before).map((call) => call.filter), doc.name).toEqual([doc.filter]);
    }
    const textId = await uploadPdf(c.app, a, channel, Buffer.from('plain'), 'note.txt', 'application/octet-stream');
    const calls = fake.calls.length;
    expect((await getPreview(c.app, a, textId)).json()).toEqual({ status: 'unavailable', code: 'unsupported' });
    expect(fake.calls).toHaveLength(calls);
    expect(await previewRows(c.schema)).toEqual({ previews: S4.length, pages: S4.length * 2 });
  });
});
