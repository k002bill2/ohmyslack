import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { parseSanitizerOutput } from '../../src/modules/attachments/preview-output.js';
import { PREVIEW_HTML_MAX_BYTES, PREVIEW_HTML_OUTPUT_MAX_BYTES, PREVIEW_TEXT_MAX_BYTES } from '../../src/shared.js';
import { tarOf } from './preview-fixtures.js';

/** 정화 컨테이너 출력 판정(TRD §6-1-2 (7)) — 서버는 HTML을 파싱하지 않고 tar 항목·상한·UTF-8만 본다. 컨테이너 출력은 신뢰하지 않는다. */
const info = (): Buffer => Buffer.from('html=1\n', 'latin1');
const page = Buffer.from('<meta charset="utf-8"><p>정화됨</p>', 'utf8');

describe('parseSanitizerOutput', () => {
  it('info(html=1 한 줄) + index.html → html(바이트 그대로, 항목 순서 무관)', () => {
    expect(parseSanitizerOutput(tarOf([{ name: 'info', data: info() }, { name: 'index.html', data: page }]))).toEqual({ kind: 'html', html: page });
    expect(parseSanitizerOutput(tarOf([{ name: 'index.html', data: page }, { name: 'info', data: info() }]))).toEqual({ kind: 'html', html: page });
  });

  it('항목 위반(누락·추가·링크·이름)·info 형식·빈 본문·UTF-8 아님·상한 초과는 conversion_failed', () => {
    const failed = { kind: 'failed', code: 'conversion_failed' };
    const cases: Buffer[] = [
      tarOf([{ name: 'index.html', data: page }]),
      tarOf([{ name: 'info', data: info() }]),
      tarOf([{ name: 'info', data: info() }, { name: 'index.html', data: page }, { name: 'p-1.png', data: page }]),
      tarOf([{ name: 'info', data: info() }, { name: 'index.html', type: '2', linkname: '/etc/passwd' }]),
      tarOf([{ name: 'info', data: Buffer.from('html=1\ntruncated=1\n') }, { name: 'index.html', data: page }]),
      tarOf([{ name: 'info', data: Buffer.from('html=0\n') }, { name: 'index.html', data: page }]),
      tarOf([{ name: 'info', data: Buffer.from('pdf=1\npages=1\nencrypted=0\n') }, { name: 'index.html', data: page }]),
      tarOf([{ name: 'info', data: info() }, { name: 'index.html', data: Buffer.alloc(0) }]),
      tarOf([{ name: 'info', data: info() }, { name: 'index.html', data: Buffer.from([0x3c, 0x70, 0x3e, 0xff, 0xfe]) }]),
      tarOf([{ name: 'info', data: info() }, { name: 'index.html', data: Buffer.alloc(PREVIEW_HTML_OUTPUT_MAX_BYTES + 1, 0x61) }]),
      Buffer.from('not a tar'),
    ];
    for (const [i, tar] of cases.entries()) expect(parseSanitizerOutput(tar), String(i)).toEqual(failed);
  });

  it('상한 경계: index.html이 정확히 PREVIEW_HTML_OUTPUT_MAX_BYTES면 통과 — 출력 상한 ≥ 입력 상한, 입력 상한은 원문 텍스트 상한과 분리(더 큼)', () => {
    const big = Buffer.alloc(PREVIEW_HTML_OUTPUT_MAX_BYTES, 0x61);
    const r = parseSanitizerOutput(tarOf([{ name: 'info', data: info() }, { name: 'index.html', data: big }]));
    expect(r.kind).toBe('html');
    expect(PREVIEW_HTML_OUTPUT_MAX_BYTES).toBeGreaterThanOrEqual(PREVIEW_HTML_MAX_BYTES);
    expect(PREVIEW_HTML_MAX_BYTES).toBeGreaterThan(PREVIEW_TEXT_MAX_BYTES);
  });
});

describe('docconv 정화기 상수·호출(정본 대조)', () => {
  it('sanitize_html.py MAX_INPUT_BYTES = shared PREVIEW_HTML_MAX_BYTES, preview.sh는 격리 플래그(-I -S -B)·절대 경로로 부른다', async () => {
    const py = await readFile(new URL('../../../../docker/docconv/sanitize_html.py', import.meta.url), 'utf8');
    expect(/^MAX_INPUT_BYTES = (\d+)$/m.exec(py)?.[1]).toBe(String(PREVIEW_HTML_MAX_BYTES));
    const sh = await readFile(new URL('../../../../docker/docconv/preview.sh', import.meta.url), 'utf8');
    expect(sh).toContain('/usr/bin/python3.11 -I -S -B /opt/docconv/sanitize_html.py "$IN" "$OUT"');
    expect(sh).not.toContain('StarWriter');
  });
});
