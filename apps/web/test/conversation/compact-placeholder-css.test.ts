// @vitest-environment node
/**
 * compact 본문 작성기 placeholder 1줄 고정(결정 3의 compact 예외, 2026-12-06): 빈 입력란 1줄 + 줄 간격 --space-1.
 * jsdom은 레이아웃이 없어 소스 규칙만 고정한다(voice-line-css.test.ts와 같은 방식). 참고 출처: 일반 관념.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const cssFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return path.endsWith('.css') ? [path] : [];
  });
/** 최상위·@media 안 규칙 모두 — 선택자 목록과 본문 쌍. */
const rulesOf = (css: string) =>
  [...strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: (m[1] ?? '').split(',').map((s) => s.trim()),
    body: m[2] ?? '',
  }));
const refresh = readFileSync(join(SRC, 'features/layout/refresh.css'), 'utf8');
const MAIN = ".app-shell[data-layout='compact'] [data-composer='main'] > .composer";
const GAP = /(^|;|\s)gap\s*:\s*([^;]+);?/u;

describe('compact 본문 작성기 한 줄 placeholder CSS', () => {
  it('compact 본문 작성기 gap의 마지막 선언은 var(--space-1)', () => {
    const gaps = rulesOf(refresh)
      .filter((r) => r.selectors.includes(MAIN))
      .map((r) => GAP.exec(r.body)?.[2]?.trim())
      .filter((v): v is string => v !== undefined);
    expect(gaps.at(-1)).toBe('var(--space-1)');
  });

  it('다른 CSS 파일에는 compact 본문 작성기만 겨누는 gap 선언이 없다(뒤 파일이 덮지 않음)', () => {
    const others = cssFiles(SRC)
      .filter((f) => !f.endsWith('refresh.css'))
      .flatMap((f) => rulesOf(readFileSync(f, 'utf8')))
      .filter((r) => r.selectors.some((s) => s.includes("[data-composer='main']") && /\.composer$/u.test(s)) && GAP.test(r.body));
    expect(others).toEqual([]);
  });

  it('빈 입력란(:placeholder-shown)은 한 줄 — white-space: nowrap, overflow: hidden', () => {
    const shown = rulesOf(refresh).filter((r) => r.selectors.some((s) => s.includes(':placeholder-shown')));
    expect(shown.length).toBeGreaterThan(0);
    const main = shown.filter((r) => r.selectors.includes(`${MAIN} .composer-input:placeholder-shown`));
    expect(main.at(-1)?.body).toMatch(/white-space\s*:\s*nowrap/u);
    expect(main.at(-1)?.body).toMatch(/overflow\s*:\s*hidden/u);
    // 스레드 작성기·compact 밖에는 걸리지 않는다.
    for (const r of shown) for (const s of r.selectors) {
      expect(s).not.toContain("[data-composer='thread']");
      expect(s).toContain("[data-layout='compact'] [data-composer='main']");
    }
  });
});
