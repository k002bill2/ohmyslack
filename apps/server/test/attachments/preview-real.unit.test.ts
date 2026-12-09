import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { loadPreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { createDockerConverter, probePreviewAvailable, type ConversionResult } from '../../src/modules/attachments/preview-worker.js';
import { PREVIEW_MAX_PAGES } from '../../src/shared.js';
import { corruptPdf, pdfOf } from './preview-fixtures.js';

/**
 * 실변환(`PREVIEW_REAL=1`일 때만 — CI 제외, FR-OPS-10 보조 증거 아님). 로컬 Docker와 변환 이미지(`docker/docconv/build.sh`)가 필요하다.
 * 결과 표(상태·page_count·시간)를 stdout에 남긴다.
 */
const REAL = process.env['PREVIEW_REAL'] === '1';

function summary(result: ConversionResult): { status: string; pageCount: number | null; truncated: boolean | null } {
  if (result.kind === 'ready') return { status: 'ready', pageCount: result.pages.length, truncated: result.truncated };
  if (result.kind === 'failed') return { status: result.code, pageCount: null, truncated: null };
  return { status: result.kind, pageCount: null, truncated: null };
}

describe.skipIf(!REAL)('미리보기 실변환(PREVIEW_REAL=1)', () => {
  it('일반·암호·21쪽·손상 PDF를 격리 컨테이너에서 변환한다', { timeout: 300_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    expect(await probePreviewAvailable(config)).toBe(true);
    const convert = createDockerConverter(config);
    const samples: Array<{ name: string; bytes: Buffer; expect: string; pages?: number; truncated?: boolean }> = [
      { name: '일반 PDF(2쪽)', bytes: pdfOf(2), expect: 'ready', pages: 2, truncated: false },
      { name: '암호 PDF(사용자 암호)', bytes: pdfOf(2, { user: 'pw', owner: 'owner' }), expect: 'encrypted' },
      { name: '소유자 암호만 PDF', bytes: pdfOf(2, { user: '', owner: 'owner' }), expect: 'ready', pages: 2, truncated: false },
      { name: '21쪽 PDF', bytes: pdfOf(PREVIEW_MAX_PAGES + 1), expect: 'ready', pages: PREVIEW_MAX_PAGES, truncated: true },
      { name: '손상 PDF', bytes: corruptPdf(), expect: 'conversion_failed' },
    ];
    const rows: string[] = ['| 샘플 | 상태 | page_count | truncated | 시간(ms) |', '|---|---|---|---|---|'];
    for (const sample of samples) {
      const started = performance.now();
      const result = await convert({ bytes: sample.bytes, filter: 'pdf' }, new AbortController().signal);
      const ms = Math.round(performance.now() - started);
      const s = summary(result);
      rows.push(`| ${sample.name} | ${s.status} | ${s.pageCount ?? '-'} | ${s.truncated ?? '-'} | ${ms} |`);
      expect(s.status, sample.name).toBe(sample.expect);
      if (sample.pages !== undefined) expect(s.pageCount, sample.name).toBe(sample.pages);
      if (sample.truncated !== undefined) expect(s.truncated, sample.name).toBe(sample.truncated);
      if (result.kind === 'ready') for (const page of result.pages) expect(Math.max(page.width, page.height)).toBeLessThanOrEqual(1600);
    }
    process.stdout.write(`PREVIEW_REAL 결과\n${rows.join('\n')}\n`);
  });
});
