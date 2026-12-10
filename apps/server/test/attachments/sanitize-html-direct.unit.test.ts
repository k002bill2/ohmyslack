import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { attackSamples, dashboardLikeSample, dataUrlDesyncSamples, FORBIDDEN_OUTPUT, withoutNamespaces } from './fixtures/html-samples.js';

/**
 * 정화기 직접 실행(리뷰 P3 #4): Docker 없이 `docker/docconv/sanitize_html.py`를 python3 ≥ 3.11로 그대로 실행해 `pnpm verify`·CI에서도
 * 공격 표본·멱등·재조립 불변식(HTML-SEC-01)을 잡는다. 실제 이미지(3.11.2)·운영 docker 플래그 실측은 preview-html-real(PREVIEW_REAL=1) 몫.
 * python3 ≥ 3.11이 없으면 skip(단 CI에서는 실패 — 게이트가 조용히 사라지지 않게). 판정은 불변식만(버전마다 다를 수 있는 html.parser 경계 동작은 정확한 바이트로 단언하지 않는다).
 * 참고 출처: 일반 관념(CSS 토큰화).
 */
const SCRIPT = resolve(import.meta.dirname, '../../../../docker/docconv/sanitize_html.py');

function findPython(): string | undefined {
  for (const cmd of ['python3.11', 'python3.12', 'python3.13', 'python3']) {
    const r = spawnSync(cmd, ['-I', '-S', '-B', '-c', 'import sys; print(int(sys.version_info >= (3, 11)))'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === '1') return cmd;
  }
  return undefined;
}

const PYTHON = findPython();
const CI_WITHOUT_PYTHON = PYTHON === undefined && Boolean(process.env['CI']);
const work = PYTHON === undefined ? '' : mkdtempSync(join(tmpdir(), 'sanitize-direct-'));
let seq = 0;

afterAll(() => {
  if (work !== '') rmSync(work, { recursive: true, force: true });
});

function sanitize(input: string | Buffer): string {
  if (PYTHON === undefined) throw new Error('python3 >= 3.11 없음');
  seq += 1;
  const inFile = join(work, `in-${seq}.bin`);
  const outDir = mkdtempSync(join(work, 'out-'));
  writeFileSync(inFile, input);
  const r = spawnSync(PYTHON, ['-I', '-S', '-B', SCRIPT, inFile, outDir], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`sanitize_html.py 종료 ${String(r.status)}: ${r.stderr}`);
  return readFileSync(join(outDir, 'index.html'), 'utf8');
}

/** 마크업만(태그·속성 + <style> 본문). 텍스트 노드는 이스케이프된 글자라 요청을 만들지 않는다(preview-html-real과 같은 판정). */
function markupOf(raw: string): string {
  const html = withoutNamespaces(raw);
  const styles: string[] = [];
  const tags = html.replace(/<style>([\s\S]*?)<\/style>/g, (_m, css: string) => {
    styles.push(css);
    return '<style></style>';
  });
  return tags.replace(/>[^<]*/g, '>') + '\n' + styles.join('\n');
}

const ENTITY: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** 브라우저가 읽는 형태: 엔티티(svg <style>·속성 값) → CSS 이스케이프를 한 번씩 푼다. */
function browserView(css: string, entities: boolean): string {
  const decoded = entities
    ? css.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));?/gi, (m, hex?: string, dec?: string, name?: string) =>
        hex !== undefined ? String.fromCodePoint(parseInt(hex, 16)) : dec !== undefined ? String.fromCodePoint(Number(dec)) : (ENTITY[(name ?? '').toLowerCase()] ?? m),
      )
    : css;
  return decoded.replace(/\\(?:([0-9a-f]{1,6})[ \t\n\r\f]?|(.))/gis, (_m, hex?: string, ch?: string) =>
    hex !== undefined ? String.fromCodePoint(Math.min(parseInt(hex, 16) || 0xfffd, 0x10ffff)) : (ch ?? ''),
  );
}

/** 정화기 CSS_AT_STATEMENT·CSS_FONT_FACE·CSS_FETCH_FUNC와 같은 패턴 — 정화 출력을 브라우저 형태로 풀어도 다시 매치되면 안 된다(재조립 불변식). */
const REASSEMBLED: readonly RegExp[] = [/@(?:import|namespace)\b/i, /@font-face\b/i, /(?:-[a-z]+-)?(?:image-set|image|src|url-prefix|domain|regexp|element|cross-fade|expression)\s*\(/i];

/** 출력의 CSS 조각: HTML <style> 본문(엔티티 안 풂), svg <style> 본문·style 속성·svg 표현 속성(엔티티 풂). */
function cssPieces(html: string): string[] {
  const pieces: string[] = [];
  for (const m of html.matchAll(/<style>([\s\S]*?)<\/style>/g)) {
    const before = html.slice(0, m.index);
    const inSvg = before.lastIndexOf('<svg') > before.lastIndexOf('</svg>');
    pieces.push(browserView(m[1] ?? '', inSvg));
  }
  for (const m of html.matchAll(/\s(?:style|fill|stroke|marker-start|marker-mid|marker-end|clip-path|mask)="([^"]*)"/g)) pieces.push(browserView(m[1] ?? '', true));
  return pieces;
}

/** HTML-SEC2-01: 따옴표 문맥을 무시하고 훑어도 url(은 url("#…")·url("data:image/…") 시작에만 있고, data URL 본문(첫 쉼표 뒤)에는 ( ) ; 따옴표·공백이 없다. */
function urlViolations(css: string): string[] {
  const bad: string[] = [];
  for (const m of css.matchAll(/url\s*\(/gi)) {
    const rest = css.slice((m.index ?? 0) + m[0].length);
    if (!/^"(?:#|data:image\/)/i.test(rest)) bad.push(`url( 위치: ${rest.slice(0, 40)}`);
  }
  for (const m of css.matchAll(/url\("data:image\/[^"]*"?/gi)) {
    const body = m[0].slice(m[0].indexOf(',') + 1);
    if (/[()';\s"\\]/.test(body.replace(/"$/, ''))) bad.push(`data URL 본문: ${m[0].slice(0, 60)}`);
  }
  return bad;
}

function urlInvariant(html: string): string[] {
  return cssPieces(html).flatMap(urlViolations);
}

function reassembled(html: string): string[] {
  return cssPieces(html).flatMap((css) => REASSEMBLED.filter((re) => re.test(css)).map((re) => `${String(re)} ← ${css.slice(0, 120)}`));
}

it.runIf(CI_WITHOUT_PYTHON)('CI에는 python3 ≥ 3.11이 있어야 한다(정화기 직접 실행 검사를 건너뛰지 않는다)', () => {
  throw new Error('CI에서 python3 >= 3.11을 찾지 못함 — 정화기 직접 실행 테스트가 실행되지 않는다. 러너에 python 3.11+를 설치한다');
});

describe.skipIf(PYTHON === undefined)(`정화기 직접 실행(${PYTHON ?? 'python3 >= 3.11 없음 — skip'})`, { timeout: 30_000 }, () => {
  it('공격 표본 T-05·T-06 + HTML-SEC-01 재조립 표본: 마크업 외부 URL·스크립트 0, 재조립 불변식(브라우저 형태로 풀어도 at-rule·가져오기 함수 0), 멱등', () => {
    for (const [name, html] of Object.entries(attackSamples())) {
      const first = sanitize(html);
      const hits = FORBIDDEN_OUTPUT.filter((re) => re.test(markupOf(first))).map(String);
      expect(hits, `${name}: ${first}`).toEqual([]);
      expect(reassembled(first), `${name}: ${first}`).toEqual([]);
      expect(urlInvariant(first), `${name} url 불변식: ${first}`).toEqual([]);
      expect(sanitize(first), `${name} 멱등`).toBe(first);
    }
  });

  it('HTML-SEC-01(SEC c05 원형): @im@import ;port "…"·@imp@import;ort \'…\' 재조립이 @import로 남지 않는다(문자열은 알 수 없는 at-rule 안에 남아 요청 0)', () => {
    const out = sanitize(`<style>@im@import ;port "http://127.0.0.1:47123/c05a";</style><style>@imp@import;ort 'http://127.0.0.1:47123/c05b';</style>`);
    expect(out).not.toMatch(/@import/i);
    expect(reassembled(out)).toEqual([]);
    expect(sanitize(out)).toBe(out);
  });

  it('HTML-SEC2-01(SEC v16–v18): 짝 없는 따옴표 뒤 url("data:image/…;background:url(//…);") — 본문 인코딩, 따옴표 문맥 무시 스캔에서도 외부 url( 0', () => {
    for (const name of ['dataUrlDesyncStyle', 'dataUrlDesyncAttr', 'dataUrlDesyncSvg'] as const) {
      const out = sanitize(dataUrlDesyncSamples()[name]);
      expect(urlInvariant(out), `${name}: ${out}`).toEqual([]);
      expect(out, name).toMatch(/data:image\/png,%3B[^"&]*%28/);
      expect(sanitize(out), `${name} 멱등`).toBe(out);
    }
  });

  it('data URL 의미 유지: 정상 data:image는 그대로, 본문 특수문자만 퍼센트 인코딩(base64는 변경 없음)', () => {
    const out = sanitize(`<style>.a{background:url(data:image/png;base64,AAAA)}.b{background:url("data:image/gif,a(b)c'd;e")}</style>`);
    expect(out).toContain('url("data:image/png;base64,AAAA")');
    expect(out).toContain('url("data:image/gif,a%28b%29c%27d%3Be")');
    expect(urlInvariant(out)).toEqual([]);
  });

  it('리뷰 P3 #1: 주석은 빈 문자열로 지워 정상 CSS를 보존(.a/**/.b → .a.b), 주석 재조립은 여전히 차단', () => {
    const ok = sanitize('<style>.a/**/.b{width:1}</style>');
    expect(ok).toContain('.a.b{width:1}');
    const out = sanitize('<style>@im/**/port url(http://127.0.0.1:1/x);u/**/rl(http://127.0.0.1:1/y);ur/**/l(#a)</style>');
    expect(reassembled(out)).toEqual([]);
    expect(urlInvariant(out)).toEqual([]);
    expect(out).not.toMatch(/@import|http:/i);
    expect(sanitize(out)).toBe(out);
  });

  it('리뷰3 P3 #2: 주석 제거로 토큰이 붙음(1/**/px → 1px) — 의도된 단순화, 브라우저 원문은 무효 선언', () => {
    expect(sanitize('<style>.a{width:1/**/px}</style>')).toContain('.a{width:1px}');
  });

  it('리뷰 P3 #2: 속성이 붙은 </style x>·</script x>·</title x> 뒤 본문을 잃지 않는다(브라우저와 같은 끝)', () => {
    const out = sanitize(attackSamples()['endTagAttrs']);
    for (const kept of ['스타일 뒤 본문', '스크립트 뒤 본문', '제목 뒤 본문', 'color:red']) expect(out, kept).toContain(kept);
    expect(out).not.toMatch(/fetch|<script|<title/i);
  });

  it('보존·멱등: 실문서 유형 표본(svg·marker url(#…)·앵커·CSS)은 개수 그대로, 다시 정화해도 같은 바이트', () => {
    const src = dashboardLikeSample(64 * 1024);
    const out = sanitize(src);
    const count = (s: string, needle: string) => s.split(needle).length - 1;
    for (const needle of ['<svg', '<path', '<marker', 'href="#']) expect(count(out, needle), needle).toBe(count(src, needle));
    expect(count(out, 'marker-end="url(&quot;#dg-')).toBe(count(src, 'marker-end="url(#dg-'));
    expect(out).toContain('display: grid');
    expect(reassembled(out)).toEqual([]);
    expect(sanitize(out)).toBe(out);
  });
});
