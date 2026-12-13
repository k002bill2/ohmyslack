/** CMP-34 환경설정 Dialog 크기(UI_STATES §2-10): wide·medium 확대, compact(≤640) 불변. 다른 CSS가 덮어쓰지 않는지 확인한다. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return name.endsWith('.css') ? [path] : [];
  });
}

/** 미디어 쿼리 밖(최상위) 규칙에서 `selector`의 `property` 마지막 선언 값. */
function topLevelDecl(css: string, selector: string, property: string): string | undefined {
  const media = css.indexOf('@media');
  const top = media === -1 ? css : css.slice(0, media);
  const re = new RegExp(`(^|\\n)${selector.replace('.', '\\.')} \\{([^}]*)\\}`, 'g');
  let value: string | undefined;
  for (const m of top.matchAll(re)) {
    for (const d of (m[2] ?? '').matchAll(new RegExp(`${property}:\\s*([^;]+);`, 'g'))) value = d[1]?.trim();
  }
  return value;
}

describe('CMP-34 환경설정 Dialog 크기', () => {
  const css = read('features/preferences/preferences.css');
  const compact = css.slice(css.indexOf('@media (width <= 640px)'));

  it('wide·medium: 본문 min(48rem, 100vw − 4×--space-6) · 최소 높이 min(22rem, 60vh) · 목록 12rem', () => {
    expect(topLevelDecl(css, '.preferences-body', 'inline-size')).toBe('min(48rem, calc(100vw - 4 * var(--space-6)))');
    expect(topLevelDecl(css, '.preferences-body', 'min-block-size')).toBe('min(22rem, 60vh)');
    expect(topLevelDecl(css, '.preferences-tabs', 'inline-size')).toBe('12rem');
  });

  it('compact(≤640)는 그대로 + 새 최소 높이가 새지 않는다(auto)', () => {
    expect(compact).toMatch(/\.preferences-body \{\s*flex-direction: column;\s*inline-size: auto;\s*min-block-size: auto;\s*\}/);
    expect(compact).toMatch(/\.preferences-tabs \{\s*flex-direction: row;\s*inline-size: auto;\s*overflow-x: auto;\s*\}/);
  });

  it('다른 CSS 파일은 환경설정 선택자를 선언하지 않는다(뒤에 불러온 파일이 덮어쓸 수 없음 — 공통 .dialog 규칙 불변)', () => {
    const others = cssFiles(SRC).filter((f) => !f.endsWith('preferences.css'));
    for (const f of others) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.preferences-(body|tabs)\b/);
  });

  it('멤버 관리 패널(환경설정 안): 「멤버 N명」 요약은 패널 제목 h1(--text-md)보다 작다 — /settings/members 기본 규칙은 그대로(QA D3)', () => {
    expect(topLevelDecl(css, '.preferences-panel .member-admin-count', 'font-size')).toBe('var(--text-sm)');
    expect(topLevelDecl(css, '.preferences-panel h1', 'font-size')).toBe('var(--text-md)');
    expect(topLevelDecl(read('features/members/members.css'), '.member-admin-count', 'font-size')).toBe('var(--text-xl)');
  });

  it('알림 패널 글자는 기본 본문 크기 토큰(--text-md), .push-settings는 pwa.css에서만 선언', () => {
    expect(topLevelDecl(read('features/pwa/pwa.css'), '.push-settings', 'font-size')).toBe('var(--text-md)');
    const others = cssFiles(SRC).filter((f) => !f.endsWith('pwa.css'));
    for (const f of others) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.push-settings\b/);
  });
});

describe('사이드바 하단 「환경설정」 버튼(QA D1)', () => {
  const refresh = read('features/layout/refresh.css');
  const rule = refresh.match(/\n\.sidebar-preferences \{([^}]*)\}/)?.[1] ?? '';

  it('버튼 UA 테두리·면·글꼴을 걷는다 — 글자 크기·hover는 .sidebar-saved 그대로(font 단축 속성 금지)', () => {
    expect(rule).toMatch(/border: 0;/);
    expect(rule).toMatch(/background: none;/);
    expect(rule).toMatch(/font-family: inherit;/);
    expect(rule).not.toMatch(/(^|\s)font:/);
    expect(rule).not.toMatch(/font-size/);
  });

  it('옛 계정 카드 사이드바 규칙(작은 글자 덮어쓰기)이 남지 않는다', () => {
    const all = cssFiles(SRC).map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(all).not.toMatch(/\.sidebar-account > :not\(\.account-card\)/);
    expect(all).not.toMatch(/\.sidebar-account > \.sidebar-preferences/);
    expect(all).not.toMatch(/\.sidebar\[data-collapsed='true'\] \.account-(card|meta)/);
  });
});
