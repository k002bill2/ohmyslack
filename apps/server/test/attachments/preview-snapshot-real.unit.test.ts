import { describe, expect, it } from 'vitest';
import { loadPreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { PREVIEW_DEADLINE_MS, PREVIEW_MAX_PAGES, PREVIEW_OUTPUT_MAX_BYTES, PREVIEW_PAGE_MAX_BYTES, PREVIEW_SNAPSHOT_MAX_EDGE_PX } from '../../src/shared.js';
import { dashboardLikeSample, modernCssMockup } from './fixtures/html-samples.js';
import { inContainer, leftovers, measure } from './preview-real-harness.js';

/**
 * 좁은 화면 HTML 스냅샷 실변환(`PREVIEW_REAL=1`일 때만 — CI 제외, ADR-005 §7 D1-a, TRD §6-1-2 (8)): 운영 변환기·운영 docker 플래그로
 * 실제 이미지에서 `sanitize-html` → `html-snap`을 잇는다. CSP 탐침은 다층 방어 확인(운영 경로 입력은 정화본뿐).
 */
const REAL = process.env['PREVIEW_REAL'] === '1';
const CS = '<meta charset="utf-8">';

async function sanitizedOf(html: string): Promise<Buffer> {
  const m = await measure(loadPreviewConfig(process.env), Buffer.from(html, 'utf8'), 'sanitize-html');
  if (m.result.kind !== 'html') throw new Error(`정화 실패: ${JSON.stringify(m.result)}`);
  return m.result.html;
}

/** 정화 전 원본 탐침(스파이크 probe와 같은 종류): JS가 돌면 본문 끝에 표지 글자 + 긴 블록(쪽 수 증가), file iframe, 외부 자원. */
const PROBE = `${CS}<!doctype html><html><head><link rel="stylesheet" href="http://198.51.100.1/x.css"><style>@import url(http://198.51.100.1/i.css);body{background:url(http://198.51.100.1/bg.png)}</style></head>
<body><p>탐침 본문</p><img src="http://198.51.100.1/i.png"><iframe src="file:///etc/hostname"></iframe>
<script>document.body.insertAdjacentHTML('beforeend','<p>JS-RAN-SNAP</p><div style="height:40000px"></div>')</script></body></html>`;

describe.skipIf(!REAL)('좁은 화면 HTML 스냅샷 실변환(PREVIEW_REAL=1, S6 이미지)', () => {
  it('정화 → html-snap: 대형·소형 표본 모두 ready, 쪽 = 1920×2700(PREVIEW_SNAPSHOT_MAX_EDGE_PX, DPR 1.5), 장당 ≤ 4 MiB·총 ≤ 출력 상한, 실행 마감 안, 잔여 컨테이너 0', { timeout: 600_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 표본 | 정화 B | 쪽 | truncated | 첫 쪽 | 장당 최대 B | 총 B | 시간(ms) |', '|---|---|---|---|---|---|---|---|'];
    for (const [name, html] of Object.entries({ small: modernCssMockup(), big: dashboardLikeSample(2 * 1024 * 1024) })) {
      const clean = await sanitizedOf(html);
      const m = await measure(config, clean, 'html-snap');
      expect(m.result.kind, name).toBe('ready');
      if (m.result.kind !== 'ready') continue;
      const first = m.result.pages[0];
      const total = m.result.pages.reduce((sum, page) => sum + page.png.length, 0);
      rows.push(`| ${name} | ${clean.length} | ${m.result.pages.length} | ${m.result.truncated} | ${first?.width}×${first?.height} | ${m.maxPageBytes} | ${total} | ${m.ms} |`);
      expect(m.result.pages.every((page) => page.width === 1920 && page.height === PREVIEW_SNAPSHOT_MAX_EDGE_PX), name).toBe(true);
      expect(m.maxPageBytes, name).toBeLessThanOrEqual(PREVIEW_PAGE_MAX_BYTES);
      expect(total, name).toBeLessThanOrEqual(PREVIEW_OUTPUT_MAX_BYTES);
      expect(m.ms, name).toBeLessThan(PREVIEW_DEADLINE_MS);
    }
    console.info(rows.join('\n'));
    expect(leftovers(config)).toEqual([]);
  });

  it('보안 회귀 표본(SNAP-SEC-01·I1, docprev-snap-sec): 약 64 B 거대 높이 → 안쪽 마감 timeout(저장 0 — 서버가 고정 비용 기록), 문서 @page !important → 20쪽 truncated·긴 변 스냅샷 상한(2700) 유지', { timeout: 240_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 표본 | 원본 B | 결과 | 쪽 | 긴 변 최대 | 시간(ms) |', '|---|---|---|---|---|---|'];
    const tall = '<div style="height:30000000px;width:10px;background:#000"></div>';
    const tallRun = await measure(config, await sanitizedOf(tall), 'html-snap');
    rows.push(`| s15_tall_max | ${tall.length} | ${tallRun.result.kind} | - | - | ${tallRun.ms} |`);
    expect(tallRun.result.kind).toBe('timeout');
    expect(tallRun.ms).toBeLessThan(PREVIEW_DEADLINE_MS + 5000);
    const page = '<style>@page{size:200px 200px !important;margin:0}</style><div style="height:6000px;width:150px;background:#333"></div>';
    const pageRun = await measure(config, await sanitizedOf(page), 'html-snap');
    expect(pageRun.result.kind).toBe('ready');
    if (pageRun.result.kind === 'ready') {
      const edge = Math.max(...pageRun.result.pages.map((p) => Math.max(p.width, p.height)));
      rows.push(`| s06_page_important | ${page.length} | ready | ${pageRun.result.pages.length}${pageRun.result.truncated ? '(truncated)' : ''} | ${edge} | ${pageRun.ms} |`);
      expect(pageRun.result.pages).toHaveLength(PREVIEW_MAX_PAGES);
      expect(pageRun.result.truncated).toBe(true);
      expect(edge).toBeLessThanOrEqual(PREVIEW_SNAPSHOT_MAX_EDGE_PX);
      expect(pageRun.maxPageBytes).toBeLessThanOrEqual(PREVIEW_PAGE_MAX_BYTES);
    }
    console.info(rows.join('\n'));
    expect(leftovers(config)).toEqual([]);
  });

  it('정화기 고정 접두로 시작하지 않는 입력(정화본이 아님)은 렌더 없이 conversion_failed', { timeout: 120_000 }, async () => {
    const m = await measure(loadPreviewConfig(process.env), Buffer.from('<!doctype html><p>정화 안 된 입력</p>', 'utf8'), 'html-snap');
    expect(m.result).toEqual({ kind: 'failed', code: 'conversion_failed' });
  });

  it('CSP 주입(다층 방어): 정화 전 원본 탐침도 JS 미실행(쪽 1·표지 글자 0)·file iframe 미표시 — 같은 탐침을 CSP 없이 그리면 JS가 돈다(대조)', { timeout: 300_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const m = await measure(config, Buffer.from(PROBE, 'utf8'), 'html-snap');
    expect(m.result.kind).toBe('ready');
    if (m.result.kind === 'ready') expect(m.result.pages.length).toBe(1);
    const withCsp = await inContainer(config, config.image, { 'in.bin': PROBE },
      '/opt/docconv/preview.sh html-snap >/dev/null 2>&1; h=$(cat /etc/hostname); t=$(pdftotext /work/pdf/in.pdf - 2>/dev/null); printf "pdf=%s js=%s host=%s\\n" "$(test -s /work/pdf/in.pdf && echo 1 || echo 0)" "$(printf %s "$t" | grep -c JS-RAN-SNAP)" "$(printf %s "$t" | grep -c "$h")"');
    expect(withCsp).toBe('pdf=1 js=0 host=0');
    const control = await inContainer(config, config.image, { 'in.bin': PROBE },
      'export HOME=/work; cp /in/in.bin /work/p.html; chromium --headless --no-sandbox --disable-gpu --user-data-dir=/work/prof --no-pdf-header-footer --print-to-pdf=/work/c.pdf file:///work/p.html >/dev/null 2>&1; h=$(cat /etc/hostname); t=$(pdftotext /work/c.pdf - 2>/dev/null); printf "js=%s host=%s\\n" "$(printf %s "$t" | grep -c JS-RAN-SNAP)" "$(printf %s "$t" | grep -c "$h")"');
    expect(control).toBe('js=1 host=1');
    expect(leftovers(config)).toEqual([]);
  });
});
