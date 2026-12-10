import { describe, expect, it } from 'vitest';
import { loadPreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { PREVIEW_DEADLINE_MS, PREVIEW_HTML_MAX_BYTES, PREVIEW_HTML_OUTPUT_MAX_BYTES, PREVIEW_TEXT_MAX_BYTES } from '../../src/shared.js';
import { attackSamples, bomHtml, dashboardLikeSample, eucKrHtml, FORBIDDEN_OUTPUT, modernCssMockup, withoutNamespaces } from './fixtures/html-samples.js';
import { inContainer, leftovers, measure } from './preview-real-harness.js';

/**
 * HTML 허용 목록 정화 실측(`PREVIEW_REAL=1`일 때만 — CI 제외, ADR-005 §7 D1 원안 복귀): 운영 변환기(createDockerConverter)·운영 docker 플래그로
 * `preview.sh sanitize-html`을 실제 이미지에서 돌린다. 정본: TRD §6-1-2 (7), DEV_DESIGN 6-8-3 T-05·T-06, THREAT_MODEL TM-ATT-17·18.
 */
const REAL = process.env['PREVIEW_REAL'] === '1';

/** 마크업만(태그·속성 + <style> 본문, svg 네임스페이스 선언 제외). 텍스트 노드는 이스케이프된 글자라 요청을 만들지 않으므로 외부 URL 판정에서 뺀다(TRD §6-1-2 (7)). */
function markupOf(raw: string): string {
  const html = withoutNamespaces(raw);
  const styles: string[] = [];
  const tags = html.replace(/<style>([\s\S]*?)<\/style>/g, (_m, css: string) => {
    styles.push(css);
    return '<style></style>';
  });
  return tags.replace(/>[^<]*/g, '>') + '\n' + styles.join('\n');
}

async function sanitized(bytes: Buffer): Promise<{ html: string; ms: number; size: number }> {
  const config = loadPreviewConfig(process.env);
  const m = await measure(config, bytes, 'sanitize-html');
  if (m.result.kind !== 'html') throw new Error(`정화 실패: ${JSON.stringify(m.result)}`);
  return { html: m.result.html.toString('utf8'), ms: m.ms, size: m.result.html.length };
}

/** 정화 결과 종류·시간만(성공이 아닐 수 있는 상한·적대 입력 실측). */
async function outcome(bytes: Buffer): Promise<{ kind: string; ms: number; size: number }> {
  const m = await measure(loadPreviewConfig(process.env), bytes, 'sanitize-html');
  const kind = m.result.kind === 'failed' ? m.result.code : m.result.kind;
  return { kind, ms: m.ms, size: m.result.kind === 'html' ? m.result.html.length : 0 };
}

/** svg <style> 본문(정화 출력)에 '&'가 남지 않는다 — 브라우저가 svg 안 엔티티를 풀어 url(·@import를 재조립하지 못하게(\26 이스케이프). */
function svgStyleAmpersands(html: string): number {
  return [...html.matchAll(/<svg\b[^>]*>(?:(?!<\/svg>)[\s\S])*?<style>([\s\S]*?)<\/style>/g)].filter((m) => (m[1] ?? '').includes('&')).length;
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
      if (svgStyleAmpersands(first.html) > 0) hits.push('svg <style> &');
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
    expect(mock.html).toContain('<a href="#a">개요</a>');
    const attack = await sanitized(Buffer.from(attackSamples()['anchor'] + attackSamples()['cssUrls'] + attackSamples()['images'], 'utf8'));
    expect(attack.html).toContain('<a>외부 링크(클릭해도 탐색 0)</a>');
    expect(attack.html).toContain('url("data:image/png;base64,AAAA")');
    expect(attack.html).toContain('<img src="data:image/png;base64,iVBORw0KGgo=">');
    expect(attack.html).toContain('color:red');
  });

  it('svg 안전 부분집합·조각 참조(r2): 실문서 유형 생성 표본(> 1 MiB) — svg 도식·아이콘·marker·url(#…)·앵커·네임스페이스 유지, 외부 URL 0, 멱등, svg 위험 요소 제거', { timeout: 180_000 }, async () => {
    const src = dashboardLikeSample();
    expect(Buffer.byteLength(src)).toBeGreaterThan(PREVIEW_TEXT_MAX_BYTES);
    const out = await sanitized(Buffer.from(src, 'utf8'));
    const again = await sanitized(Buffer.from(out.html, 'utf8'));
    expect(again.html).toBe(out.html);
    const count = (s: string, needle: string) => s.split(needle).length - 1;
    for (const needle of ['<svg', '<path', '<circle', '<rect', '<line', '<text', '<marker', '<defs', 'href="#']) {
      expect(count(out.html, needle), needle).toBe(count(src, needle));
    }
    expect(count(out.html, 'marker-end="url(&quot;#dg-')).toBe(count(src, 'marker-end="url(#dg-'));
    expect(out.html).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(out.html).toContain('viewbox="0 0 320 80"');
    expect(out.html).toContain('display: grid');
    expect(out.html).toContain('position: sticky');
    expect(out.html).toContain('끝 표식: 마지막 단락');
    expect(FORBIDDEN_OUTPUT.filter((re) => re.test(markupOf(out.html))).map(String)).toEqual([]);
    expect(out.ms).toBeLessThan(PREVIEW_DEADLINE_MS);
    process.stdout.write(`PREVIEW_REAL 실문서 유형 표본: 입력 ${Buffer.byteLength(src)} B → 출력 ${out.size} B, ${out.ms} ms\n`);
    const svgOut = await sanitized(Buffer.from(Object.values(attackSamples()).filter((_v, i) => Object.keys(attackSamples())[i]?.startsWith('svg') || Object.keys(attackSamples())[i] === 'nsConfusion').join(''), 'utf8'));
    expect(svgOut.html).toContain('<rect class="a" width="10" height="10">');
    expect(svgOut.html).toContain('marker-end="url(&quot;#ok&quot;)"');
    expect(svgOut.html).toContain('<text>조각</text>');
    expect(svgOut.html).not.toMatch(/xmlns="http:\/\/evil/);
    expect(svgStyleAmpersands(svgOut.html)).toBe(0);
  });

  it('인코딩: EUC-KR 선언(cp949 — -I -S -B에서 코덱 적재)·UTF-8 BOM → UTF-8 출력, 1 MiB 초과도 자르지 않고 전부 정화(뒤쪽 스크립트도 제거)', { timeout: 180_000 }, async () => {
    const euc = await sanitized(eucKrHtml());
    expect(euc.html).toContain('EUC-KR 표본: 한글 가나다');
    expect(euc.html).not.toMatch(/charset=euc-kr/i);
    const bom = await sanitized(bomHtml());
    expect(bom.html).toContain('UTF-8 BOM 표본: 한글 라마바');
    expect(bom.html.charCodeAt(0)).not.toBe(0xfeff);
    const big = Buffer.concat([Buffer.from('<p>x'), Buffer.from('가'.repeat(Math.ceil(PREVIEW_TEXT_MAX_BYTES / 3) + 10), 'utf8'), Buffer.from('</p><script>fetch("https://late.example.invalid")</script><p>뒤쪽 표식</p>')]);
    const whole = await sanitized(big);
    expect(whole.html).toContain('뒤쪽 표식');
    expect(whole.html).not.toContain('late.example.invalid');
    expect(whole.html).not.toContain(String.fromCodePoint(0xfffd));
  });

  it('입력 상한(PREVIEW_HTML_MAX_BYTES): 정확히 상한인 현실 문서는 마감 안 성공·출력 ≤ 출력 상한, 1바이트 넘으면 정화 거부(잘린 HTML 렌더 0) — 적대 입력 시간 실측', { timeout: 600_000 }, async () => {
    const rows: string[] = ['| 입력 | 바이트 | 결과 | 출력 B | 시간(ms) |', '|---|---|---|---|---|'];
    const fit = (s: string, n: number): Buffer => {
      const b = Buffer.from(s, 'utf8');
      return b.length >= n ? Buffer.concat([b.subarray(0, n - 4), Buffer.from('</p>')]) : Buffer.concat([b, Buffer.alloc(n - b.length, 0x20)]);
    };
    const dash = fit(dashboardLikeSample(PREVIEW_HTML_MAX_BYTES), PREVIEW_HTML_MAX_BYTES);
    const cases: Array<[string, Buffer]> = [
      ['실문서 유형 생성 표본(상한 정확히)', dash],
      ['상한 + 1바이트', Buffer.concat([dash, Buffer.from(' ')])],
      ['전부 & (이스케이프 5배)', Buffer.alloc(PREVIEW_HTML_MAX_BYTES, '&')],
      ['닫히지 않은 <!--', Buffer.concat([Buffer.from('<p>a<!--'), Buffer.alloc(PREVIEW_HTML_MAX_BYTES - 8, 0x61)])],
      ['반복 `<a ` (닫히지 않은 태그)', Buffer.alloc(PREVIEW_HTML_MAX_BYTES, '<a ')],
      ['깊은 중첩 <div>', Buffer.alloc(PREVIEW_HTML_MAX_BYTES, '<div>')],
    ];
    const results = new Map<string, { kind: string; ms: number; size: number }>();
    for (const [name, bytes] of cases) {
      const r = await outcome(bytes);
      results.set(name, r);
      rows.push(`| ${name} | ${bytes.length} | ${r.kind} | ${r.size} | ${r.ms} |`);
    }
    process.stdout.write(`PREVIEW_REAL HTML 입력 상한 실측\n${rows.join('\n')}\n`);
    const real = results.get('실문서 유형 생성 표본(상한 정확히)');
    expect(real?.kind).toBe('html');
    expect(real?.ms).toBeLessThan(PREVIEW_DEADLINE_MS);
    expect(real?.size).toBeLessThanOrEqual(PREVIEW_HTML_OUTPUT_MAX_BYTES);
    expect(results.get('상한 + 1바이트')?.kind).toBe('conversion_failed');
    expect(results.get('전부 & (이스케이프 5배)')?.kind).toBe('conversion_failed');
    expect(leftovers(loadPreviewConfig(process.env))).toEqual([]);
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
