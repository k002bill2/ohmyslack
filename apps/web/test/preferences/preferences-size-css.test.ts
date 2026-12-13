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

  const wide = css.slice(css.indexOf('@media (width > 640px)'), css.indexOf('@media (width <= 640px)'));

  it('wide·medium: 본문 폭 min(48rem, 100vw − 4×--space-6) · 높이 고정 min(32rem, 90vh − 7rem)(패널 max 해제) · 목록 12rem', () => {
    expect(topLevelDecl(css, '.preferences-body', 'inline-size')).toBe('min(48rem, calc(100vw - 4 * var(--space-6)))');
    expect(topLevelDecl(css, '.preferences-body', 'min-block-size')).toBeUndefined();
    expect(topLevelDecl(css, '.preferences-panel', 'max-block-size')).toBeUndefined();
    expect(topLevelDecl(css, '.preferences-tabs', 'inline-size')).toBe('12rem');
    expect(wide).toMatch(/\.preferences-body \{ block-size: min\(32rem, calc\(90vh - 7rem\)\); min-block-size: 0; \}/);
    expect(wide).toMatch(/\.preferences-panel \{ max-block-size: none; \}/);
  });

  it('compact(≤640): 높이 고정 min(32rem, 90vh − 6rem) + 탭 2열 격자, 가로 스크롤 탭 줄 없음', () => {
    expect(compact).toMatch(/\.preferences-body \{\s*flex-direction: column;\s*inline-size: auto;\s*\}/);
    expect(compact).toMatch(/\.preferences-body \{ block-size: min\(32rem, calc\(90vh - 6rem\)\); \}/);
    expect(compact).toMatch(/\.preferences-tabs \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: var\(--space-1\); overflow: visible; flex: none; \}/);
    expect(compact).toMatch(/\.preferences-tab \{ white-space: normal;/);
    expect(compact).not.toMatch(/overflow-x/);
    expect(compact).not.toMatch(/flex-direction: row/);
    expect(css).not.toMatch(/min\(22rem, 60vh\)/);
  });

  it('선택 탭 막대 3px --accent-strong: 세로 탭은 왼쪽, compact는 아래', () => {
    const top = css.slice(0, css.indexOf('@media'));
    expect(top).toMatch(/\.preferences-tab\[aria-selected='true'\] \{ box-shadow: inset 3px 0 0 var\(--accent-strong\); \}/);
    expect(compact).toMatch(/\.preferences-tab\[aria-selected='true'\] \{ box-shadow: inset 0 -3px 0 var\(--accent-strong\); \}/);
  });

  it('탭 아이콘 16px, 24 격자 글리프는 stroke-width 2.25(16px에서 1.5px)', () => {
    expect(css).toMatch(/\.preferences-tab svg \{ flex: none; width: 16px; height: 16px; \}/);
    expect(css).toMatch(/\.preferences-tab svg\[viewBox='0 0 24 24'\] \{ stroke-width: 2\.25; \}/);
  });

  it('다른 CSS 파일은 환경설정 선택자를 선언하지 않는다(뒤에 불러온 파일이 덮어쓸 수 없음 — 공통 .dialog 규칙 불변)', () => {
    const others = cssFiles(SRC).filter((f) => !f.endsWith('preferences.css'));
    for (const f of others) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.preferences-(body|tabs)\b/);
  });

  it('패널 머리: h3와 컴포넌트 h1(기기·멤버 공통 .member-admin-title)이 같은 44px·--text-lg 상자, 「멤버 N명」(--text-md)은 머리보다 작다 — /settings/members 기본 규칙은 그대로(QA D3)', () => {
    const head = css.match(/\.preferences-panel-title,\n\.preferences-panel h1\.member-admin-title \{([^}]*)\}/)?.[1] ?? '';
    expect(head).toMatch(/min-block-size: 44px;/);
    expect(head).toMatch(/font-size: var\(--text-lg\);/);
    expect(head).toMatch(/font-weight: 700;/);
    expect(css).not.toMatch(/\n\.preferences-panel h1 \{/);
    expect(css).toMatch(/\.preferences-panel \.member-admin-count \{ font-size: var\(--text-md\); font-weight: 600; \}/);
    expect(topLevelDecl(read('features/members/members.css'), '.member-admin-count', 'font-size')).toBe('var(--text-xl)');
  });

  it('알림 패널 글자는 기본 본문 크기 토큰(--text-md), .push-settings는 pwa.css에서만 선언', () => {
    expect(topLevelDecl(read('features/pwa/pwa.css'), '.push-settings', 'font-size')).toBe('var(--text-md)');
    const others = cssFiles(SRC).filter((f) => !f.endsWith('pwa.css') && !f.endsWith('preferences.css'));
    for (const f of others) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.push-settings\b/);
    // 버튼 내용 폭 정렬은 pwa.css 한 곳 — 환경설정 패널은 덮지 않는다.
    expect(topLevelDecl(read('features/pwa/pwa.css'), '.push-settings', 'align-items')).toBe('flex-start');
    expect(read('features/pwa/pwa.css')).toMatch(/\.push-settings > \.btn \{\s*min-inline-size: 6rem;\s*\}/);
    expect(css).not.toMatch(/\.push-settings\b/);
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
