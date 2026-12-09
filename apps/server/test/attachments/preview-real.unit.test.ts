import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { loadPreviewConfig, PREVIEW_STALE_DIR_MS } from '../../src/modules/attachments/preview-config.js';
import { createDockerConverter, probePreviewAvailable, sweepPreviewContainers, type ConversionResult, type SpawnFn } from '../../src/modules/attachments/preview-worker.js';
import { PREVIEW_MAX_PAGES } from '../../src/shared.js';
import { corruptPdf, noisePdf, pdfOf, textPdf } from './preview-fixtures.js';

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

  it('SEC R-4·sec2-01 실측: 생성만 된 미리보기 컨테이너는 방금 만든 것이면 남고, PREVIEW_STALE_DIR_MS가 지난 시점의 정리는 지운다. 실행 중 공용 컨테이너는 그대로다', { timeout: 60_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const docker = (args: string[]): string => execFileSync(config.dockerBin, args, { encoding: 'utf8' });
    const before = docker(['ps', '--format', '{{.Names}}']).split('\n').filter(Boolean).sort();
    const name = `ohmyslack-preview-${randomBytes(16).toString('hex')}`;
    docker(['create', '--network', 'none', '--log-driver', 'none', '--name', name, config.image, 'true']);
    try {
      expect(docker(['ps', '-a', '--filter', `name=${name}`, '--format', '{{.Status}}'])).toMatch(/Created/);
      await sweepPreviewContainers(config);
      expect(docker(['ps', '-a', '--filter', `name=${name}`, '--format', '{{.Names}}']).trim()).toBe(name);
      await sweepPreviewContainers(config, { now: Date.now() + PREVIEW_STALE_DIR_MS + 5_000 });
      expect(docker(['ps', '-a', '--filter', `name=${name}`, '--format', '{{.Names}}']).trim()).toBe('');
      expect(docker(['ps', '--format', '{{.Names}}']).split('\n').filter(Boolean).sort()).toEqual(before);
    } finally {
      docker(['rm', '-f', name]);
    }
  });

  it('SEC-01 실측: 일반·고엔트로피·암호·손상·25쪽 표본의 상태·쪽 수·쪽당 PNG 크기(파서 상한 전, tar 머리에서 읽음)·시간', { timeout: 300_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const samples: Array<{ name: string; bytes: Buffer; expect: string }> = [
      { name: '일반 문서(텍스트 A4 3쪽)', bytes: textPdf(3), expect: 'ready' },
      { name: '빈 쪽(2쪽)', bytes: pdfOf(2), expect: 'ready' },
      { name: '고엔트로피(RGB 잡음 A4 1쪽)', bytes: noisePdf(), expect: 'conversion_failed' },
      { name: '암호 PDF(사용자 암호)', bytes: pdfOf(2, { user: 'pw', owner: 'owner' }), expect: 'encrypted' },
      { name: '손상 PDF', bytes: corruptPdf(), expect: 'conversion_failed' },
      { name: '25쪽 텍스트 PDF', bytes: textPdf(25), expect: 'ready' },
    ];
    const rows: string[] = ['| 표본 | 입력 바이트 | 상태 | 쪽 수 | 쪽당 최대 PNG 바이트 | 시간(ms) |', '|---|---|---|---|---|---|'];
    for (const sample of samples) {
      let raw: Buffer[] = [];
      const tee = ((command, args, options) => {
        const child = nodeSpawn(command, [...args], options);
        if (args[0] === 'run') child.stdout?.on('data', (chunk: Buffer) => raw.push(chunk));
        return child;
      }) as SpawnFn;
      raw = [];
      const started = performance.now();
      const result = await createDockerConverter(config, { spawn: tee })({ bytes: sample.bytes, filter: 'pdf' }, new AbortController().signal);
      const ms = Math.round(performance.now() - started);
      const sizes = tarPageSizes(Buffer.concat(raw));
      const s = summary(result);
      rows.push(`| ${sample.name} | ${sample.bytes.length} | ${s.status} | ${s.pageCount ?? sizes.length}${s.truncated === true ? '(truncated)' : ''} | ${Math.max(0, ...sizes)} | ${ms} |`);
      expect(s.status, sample.name).toBe(sample.expect);
    }
    process.stdout.write(`PREVIEW_REAL 쪽 크기 실측\n${rows.join('\n')}\n`);
  });
});

/** ustar 머리를 걸으며 p-*.png 항목 크기만 모은다(파서 상한과 무관한 실측용). */
function tarPageSizes(tar: Buffer): number[] {
  const sizes: number[] = [];
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString('latin1').replace(/\0.*$/s, '');
    const size = Number.parseInt(header.subarray(124, 136).toString('latin1').replace(/\0.*$/s, '').trim(), 8);
    if (name.startsWith('p-')) sizes.push(size);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return sizes;
}
