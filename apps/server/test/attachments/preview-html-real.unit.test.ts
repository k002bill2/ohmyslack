import { describe, expect, it } from 'vitest';
import { loadPreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { PREVIEW_DEADLINE_MS, PREVIEW_HTML_OUTPUT_MAX_BYTES, PREVIEW_TEXT_MAX_BYTES } from '../../src/shared.js';
import { attackSamples, bomHtml, eucKrHtml, FORBIDDEN_OUTPUT, modernCssMockup } from './fixtures/html-samples.js';
import { inContainer, leftovers, measure } from './preview-real-harness.js';

/**
 * HTML 허용 목록 정화 실측(`PREVIEW_REAL=1`일 때만 — CI 제외, ADR-005 §7 D1 원안 복귀): 운영 변환기(createDockerConverter)·운영 docker 플래그로
 * `preview.sh sanitize-html`을 실제 이미지에서 돌린다. 정본: TRD §6-1-2 (7), DEV_DESIGN 6-8-3 T-05·T-06, THREAT_MODEL TM-ATT-17·18.
 */
const REAL = process.env['PREVIEW_REAL'] === '1';

/** 마크업만(태그·속성 + <style> 본문). 텍스트 노드는 이스케이프된 글자라 요청을 만들지 않으므로 외부 URL 판정에서 뺀다(TRD §6-1-2 (7)). */
function markupOf(html: string): string {
  const styles: string[] = [];
  const tags = html.replace(/<style>([\s\S]*?)<\/style>/g, (_m, css: string) => {
    styles.push(css);
    return '<style></style>';
  });
  return tags.replace(/>[^<]*/g, '>') + '\n' + styles.join('\n');
}

async function sanitized(bytes: Buffer): Promise<{ html: string; truncated: boolean; ms: number; size: number }> {
  const config = loadPreviewConfig(process.env);
  const m = await measure(config, bytes, 'sanitize-html');
  if (m.result.kind !== 'html') throw new Error(`정화 실패: ${JSON.stringify(m.result)}`);
  return { html: m.result.html.toString('utf8'), truncated: m.result.truncated, ms: m.ms, size: m.result.html.length };
}

describe.skipIf(!REAL)('HTML 허용 목록 정화(PREVIEW_REAL=1, S5 이미지)', () => {
  it('공격 표본 T-05·T-06 — 마크업(속성·CSS) 외부 URL 0·스크립트 0·위험 요소 0, 다시 정화해도 같은 바이트(멱등), 실행 마감 안, 잔여 컨테이너 0', { timeout: 600_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 표본 | 입력 B | 출력 B | 시간(ms) | 금지 패턴 | 멱등 |', '|---|---|---|---|---|---|'];
    for (const [name, html] of Object.entries(attackSamples())) {
      const first = await sanitized(Buffer.from(html, 'utf8'));
      const second = await sanitized(Buffer.from(first.html, 'utf8'));
      const markup = markupOf(first.html);
      const hits = FORBIDDEN_OUTPUT.filter((re) => re.test(markup)).map(String);
      if (/<script/i.test(first.html)) hits.push('<script(본문)');
      rows.push(`| ${name} | ${Buffer.byteLength(html)} | ${first.size} | ${first.ms} | ${hits.length === 0 ? '0' : hits.join(' ')} | ${second.html === first.html ? '같음' : '다름'} |`);
      expect(hits, `${name}: ${first.html}`).toEqual([]);
      expect(second.html, name).toBe(first.html);
      expect(first.ms, name).toBeLessThan(PREVIEW_DEADLINE_MS);
      expect(first.html.startsWith('<meta charset="utf-8">') || first.html.startsWith('<!doctype html><meta charset="utf-8">'), name).toBe(true);
    }
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL HTML 정화 공격 표본\n${rows.join('\n')}\n`);
  });

  it('보존: 링크 텍스트·data:image(png) img·안전한 CSS(flex·grid·position·변수·dialog open)는 남는다', { timeout: 120_000 }, async () => {
    const mock = await sanitized(Buffer.from(modernCssMockup(), 'utf8'));
    for (const kept of ['<!doctype html>', 'display: grid', 'grid-template-columns: repeat(3, minmax(0, 1fr))', 'position: fixed', 'position: absolute', '--accent: #3b6fd8', 'var(--gap)', 'color-mix(in srgb, var(--accent) 15%, white)', '<dialog open>', '<table>', '프로젝트 대시보드', 'repeating-linear-gradient']) {
      expect(mock.html, kept).toContain(kept);
    }
    expect(mock.html).not.toMatch(/href=/);
    expect(mock.html).toContain('<a>개요</a>');
    const attack = await sanitized(Buffer.from(attackSamples()['anchor'] + attackSamples()['cssUrls'] + attackSamples()['images'], 'utf8'));
    expect(attack.html).toContain('<a>외부 링크(클릭해도 탐색 0)</a>');
    expect(attack.html).toContain('url("data:image/png;base64,AAAA")');
    expect(attack.html).toContain('<img src="data:image/png;base64,iVBORw0KGgo=">');
    expect(attack.html).toContain('color:red');
  });

  it('인코딩: EUC-KR 선언(cp949 — -I -S -B에서 코덱 적재)·UTF-8 BOM → UTF-8 출력, 1 MiB 초과는 UTF-8 경계에서 잘라 truncated', { timeout: 180_000 }, async () => {
    const euc = await sanitized(eucKrHtml());
    expect(euc.html).toContain('EUC-KR 표본: 한글 가나다');
    expect(euc.html).not.toMatch(/charset=euc-kr/i);
    const bom = await sanitized(bomHtml());
    expect(bom.html).toContain('UTF-8 BOM 표본: 한글 라마바');
    expect(bom.html.charCodeAt(0)).not.toBe(0xfeff);
    // 「가」(3바이트)를 1 MiB 경계에 걸치게: 앞 1바이트 + 반복 → 상한 지점이 글자 가운데.
    const big = Buffer.concat([Buffer.from('<p>x'), Buffer.from('가'.repeat(Math.ceil(PREVIEW_TEXT_MAX_BYTES / 3) + 10), 'utf8'), Buffer.from('</p><script>fetch("https://late.example.invalid")</script>')]);
    const cut = await sanitized(big);
    expect(cut.truncated).toBe(true);
    expect(cut.html).not.toContain('late.example.invalid');
    expect(cut.html).not.toContain(String.fromCodePoint(0xfffd));
    expect(cut.size).toBeLessThanOrEqual(PREVIEW_HTML_OUTPUT_MAX_BYTES);
    const small = await sanitized(Buffer.from('<p>작음</p>'));
    expect(small.truncated).toBe(false);
  });

  it('최악 확장(1 MiB 전부 &) — 출력 ≤ PREVIEW_HTML_OUTPUT_MAX_BYTES로 성공', { timeout: 120_000 }, async () => {
    const amp = await sanitized(Buffer.alloc(PREVIEW_TEXT_MAX_BYTES, '&'));
    expect(amp.size).toBe(PREVIEW_TEXT_MAX_BYTES * 5 + '<meta charset="utf-8">'.length);
    expect(amp.size).toBeLessThanOrEqual(PREVIEW_HTML_OUTPUT_MAX_BYTES);
  });

  it('S4-SEC-01 해소: HTML은 LibreOffice를 타지 않는다 — preview.sh html 필터 없음(64), body background=file:// 은 정화 출력에서 제거', { timeout: 120_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const out = await inContainer(config, config.image, { 'in.bin': Buffer.from('<p>x</p>') }, '/opt/docconv/preview.sh html >/dev/null 2>&1; echo rc=$?');
    expect(out).toBe('rc=64');
    const bg = await sanitized(Buffer.from(attackSamples()['bodyBackground'], 'utf8'));
    expect(bg.html).toContain('<body bgcolor="#ffffff">');
    expect(bg.html).not.toMatch(/background|file:/i);
    expect(leftovers(config)).toEqual([]);
  });
});
