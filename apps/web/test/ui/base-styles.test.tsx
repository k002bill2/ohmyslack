// @vitest-environment node
/**
 * 전역 기본·로그인 전 화면 CSS 계약(DESIGN_REFERENCE §3-2, SCR-01·SCR-02). jsdom은 시각 상태를 못 보므로 소스 계약만 고정한다.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PUBLIC_SHELL, buildPrecacheEntries } from '../../vite.config.js';
import { mediaQueries, tokens } from '../../src/ui/tokens.js';

/** WCAG 2.x 대비(tools/check-design-tokens.ts와 같은 식 — 패키지 경계 밖이라 import하지 않는다). */
function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}
function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const src = (rel: string) => readFileSync(fileURLToPath(new URL(`../../src/${rel}`, import.meta.url)), 'utf8');

describe('base.css', () => {
  const css = src('ui/base.css');

  it('Pretendard Variable @font-face 1개를 swap·가변 굵기로 선언한다', () => {
    expect(css.match(/@font-face/g)).toHaveLength(1);
    expect(css).toContain('font-family: "Pretendard Variable"');
    expect(css).toContain('url("/fonts/PretendardVariable.woff2") format("woff2-variations")');
    expect(css).toContain('url("/fonts/PretendardVariable.woff2") format("woff2")');
    expect(css).toContain('font-weight: 45 920');
    expect(css).toContain('font-display: swap');
  });

  it('html·body에 토큰 배경·글자색·글꼴과 color-scheme을 건다', () => {
    const rule = /html,\s*body\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    for (const decl of [
      'background: var(--bg-app)',
      'color: var(--text)',
      'font-family: var(--font-sans)',
      '-webkit-text-size-adjust: 100%',
      'color-scheme: light dark',
    ]) expect(rule).toContain(decl);
  });

  it('main.tsx가 토큰 CSS 다음에 base.css를 import한다', () => {
    const main = src('main.tsx');
    expect(main.indexOf("import './ui/base.css'")).toBeGreaterThan(main.indexOf("import 'virtual:tokens.css'"));
  });
});

describe('auth.css', () => {
  const css = src('features/auth/auth.css');

  it('features/auth 공개 API가 auth.css를 import한다', () => {
    expect(src('features/auth/index.ts')).toContain("import './auth.css'");
  });

  it('compact 경계는 tokens.ts mediaQueries.compact와 같다', () => {
    expect(css).toContain(`@media ${mediaQueries.compact} {`);
  });

  it('색은 토큰 변수만 쓴다(hex·rgb 리터럴 없음)', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(src('ui/base.css')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  // R4 시안 Login: 카드·입력 면은 slate1(--bg-app), 화면 바탕은 slate3(--bg-elevated — 앱 셸 ground와 같은 면).
  it('카드는 --bg-app(바탕 --bg-elevated), 제목 --text-xl, 입력·버튼 최소 44px, 오류 --danger-text, 링크 --accent-text', () => {
    expect(css).toMatch(/\.auth-card \{[^}]*background: var\(--bg-app\)/);
    expect(css).toMatch(/\.auth-screen \{[^}]*background: var\(--bg-elevated\)/);
    expect(css).toContain('font-size: var(--text-xl)');
    expect(css.match(/min-height: 44px/g)).toHaveLength(2);
    expect(css).toMatch(/\[role='alert'\][^{]*\{[^}]*color: var\(--danger-text\)/);
    expect(css).toMatch(/\.auth-card a \{[^}]*color: var\(--accent-text\)/);
  });
});

describe('auth.css 글자 대비(§7-1 1.4.3, 두 스킴)', () => {
  const css = src('features/auth/auth.css');
  const ratio = (scheme: 'light' | 'dark', fg: string, bg: string): number => {
    const colors: Readonly<Record<string, { readonly value: string } | undefined>> = tokens.colors[scheme];
    const a = colors[fg]?.value;
    const b = colors[bg]?.value;
    if (a === undefined || b === undefined) throw new Error(`${scheme} ${fg}/${bg} 토큰 없음`);
    return contrast(a, b);
  };

  // 시안 R5(아티팩트 7266210d 재반영): 채운 teal 버튼 — 라이트 teal11+순백 4.56, 다크 teal9+slate1 6.14.
  it('제출 버튼은 accent-strong 채운 면 위 on-accent-strong 글자다', () => {
    expect(css).toMatch(/button\[type='submit'\] \{[^}]*background: var\(--accent-strong\);\s*color: var\(--on-accent-strong\)/);
  });

  it.each(['light', 'dark'] as const)('%s: 카드·입력(bg-elevated·bg-app)·버튼 위 글자 4.5:1 이상', (scheme) => {
    for (const fg of ['--text', '--text-muted', '--danger-text', '--accent-text']) {
      expect(ratio(scheme, fg, '--bg-elevated')).toBeGreaterThanOrEqual(4.5);
      expect(ratio(scheme, fg, '--bg-app')).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(scheme, '--accent-text', '--accent-bg')).toBeGreaterThanOrEqual(4.5);
    expect(ratio(scheme, '--on-accent-strong', '--accent-strong')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('로고 심볼 CSS(ADR-009)', () => {
  const rule = (css: string, selector: string): string => {
    const start = css.indexOf(`\n${selector} {`);
    expect(start, selector).toBeGreaterThanOrEqual(0);
    return css.slice(start, css.indexOf('}', start));
  };

  it('사이드바 .app-mark: 28px(1.75rem) 박스 유지·타일 배경 없음 → 머리 높이 불변', () => {
    const mark = rule(src('features/layout/layout.css'), '.app-mark');
    expect(mark).toContain('width: 1.75rem;');
    expect(mark).toContain('height: 1.75rem;');
    expect(mark).not.toMatch(/background/);
    expect(rule(src('features/layout/layout.css'), '.app-mark img')).toContain('height: 20px;');
  });

  it('로그인 심볼은 높이 56px·폭 auto(비율 유지), 워드마크는 Pretendard 700 --text-xl --text 색', () => {
    const css = src('features/auth/auth.css');
    const symbol = rule(css, '.auth-symbol');
    expect(symbol).toContain('height: 56px;');
    expect(symbol).toContain('width: auto;');
    const wordmark = rule(css, '.auth-brand .auth-wordmark');
    expect(wordmark).toContain('font-size: var(--text-xl);');
    expect(wordmark).toContain('font-weight: 700;');
    expect(wordmark).toContain('color: var(--text);');
  });
});

describe('PUBLIC_SHELL precache 목록', () => {
  it('PUBLIC_SHELL에 로그인·사이드바 심볼 2종이 있고 원본 SVG(source·maskable-source)는 없다(ADR-009)', () => {
    expect(PUBLIC_SHELL).toContain('icons/symbol-light.svg');
    expect(PUBLIC_SHELL).toContain('icons/symbol-dark.svg');
    expect(PUBLIC_SHELL.filter((name) => /source\.svg$/.test(name))).toEqual([]);
  });

  it('manifest 아이콘은 모두 PUBLIC_SHELL에 있다(파일명 변경 시 누락 방지)', () => {
    const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../public/manifest.webmanifest', import.meta.url)), 'utf8')) as { icons: { src: string }[] };
    for (const { src: url } of manifest.icons) expect(PUBLIC_SHELL).toContain(url.slice(1));
  });
});

describe('폰트는 SW precache 대상이 아니다', () => {
  it('PUBLIC_SHELL에 fonts/ 항목이 없다', () => {
    expect(PUBLIC_SHELL.filter((name) => name.startsWith('fonts/'))).toEqual([]);
  });

  it('번들에 fonts/ 파일이 섞여도 목록에 넣지 않는다', () => {
    const entries = buildPrecacheEntries({ 'fonts/PretendardVariable.woff2': 'x', 'index.html': '<html>' }, {});
    expect(entries.map((e) => e.url)).toEqual(['/index.html']);
  });
});

describe('auth.css 오류 알림 면(시안 03 showError, W-11c)', () => {
  const css = src('features/auth/auth.css');
  /** srgb color-mix(p% a, b) — 채널별 선형 보간. */
  const mix = (a: string, b: string, p: number): string => {
    const ch = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
    const [ca, cb] = [ch(a), ch(b)];
    return `#${ca.map((v, i) => Math.round(v * p + (cb[i] ?? 0) * (1 - p)).toString(16).padStart(2, '0')).join('')}`;
  };

  it.each(['light', 'dark'] as const)('%s: danger-solid를 bg-app에 섞은 면 위 --danger-text 4.5:1 이상', (scheme) => {
    const m = /color-mix\(in srgb, var\(--danger-solid\) (\d+)%, var\(--bg-app\)\)/.exec(css);
    expect(m).not.toBeNull();
    const c = tokens.colors[scheme] as Readonly<Record<string, { readonly value: string } | undefined>>;
    const surface = mix(c['--danger-solid']?.value ?? '', c['--bg-app']?.value ?? '', Number(m?.[1]) / 100);
    expect(contrast(c['--danger-text']?.value ?? '', surface)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('auth.css 오류 아이콘 1개(Codex r1 P2)', () => {
  it('「!」 ::before는 직접 렌더한 p[role=alert]와 ErrorState 안 p에만 — ErrorState 루트(div[role=alert])에는 없다', () => {
    const css = src('features/auth/auth.css');
    const selectors = [...css.matchAll(/([^{}]+)\{[^}]*content: '!'/g)].map((m) => m[1] ?? '').join(' ');
    expect(selectors).toContain(".auth-card > p[role='alert']::before");
    expect(selectors).toContain('.auth-card .error-state > p::before');
    expect(selectors).not.toMatch(/\.auth-card > \[role='alert'\]::before/);
  });
});
