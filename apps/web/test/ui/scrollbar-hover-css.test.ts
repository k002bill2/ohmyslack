// @vitest-environment node
/**
 * 스크롤 막대 동적 표시(마우스 환경): 평소 thumb 투명 → 그 스크롤 영역에 포인터가 있거나 키보드 포커스(:focus-visible)가 안에 있을 때만 `--border` 색.
 * 폭은 상태와 무관하게 고정(색만 전환)이라 hover로 레이아웃이 움직이지 않는다. 터치(hover: none)·강제 색상 모드는 시스템 기본.
 * jsdom은 레이아웃·스크롤 막대가 없어 base.css 소스 규칙만 고정한다(composer-focus-css.test.ts와 같은 방식).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../src/ui/base.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** at-rule 머리(정확히 일치)의 중괄호 본문. 중첩 블록까지 짝 맞춰 자른다. */
const blockBody = (source: string, prelude: string): string => {
  const at = source.indexOf(`${prelude} {`);
  if (at < 0) return '';
  const open = source.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return '';
};

/** 괄호 밖 쉼표로만 선택자 목록을 나눈다(:where(a, b)·:not(a, b) 안의 쉼표는 보존). */
const splitTopLevel = (list: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of list) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
};

type Rule = { selectors: string[]; decls: Map<string, string> };
/** 가장 안쪽 규칙(본문에 중괄호가 없는 것)만 모은다. */
const rules = (source: string): Rule[] =>
  [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: splitTopLevel(m[1] ?? ''),
    decls: new Map(
      (m[2] ?? '')
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const i = d.indexOf(':');
          return [d.slice(0, i).trim(), d.slice(i + 1).trim()] as const;
        }),
    ),
  }));

const MOUSE = '@media (hover: hover) and (pointer: fine)';
const mouse = blockBody(css, MOUSE);
const mouseRules = rules(mouse);
const isState = (s: string) => /:hover|:focus-visible/.test(s);
const stateRules = mouseRules.filter((r) => r.selectors.some(isState));

describe('스크롤 막대 동적 표시(마우스 환경)', () => {
  it('마우스 환경 미디어 블록 안에서 기본 thumb은 투명이다(AC1)', () => {
    expect(mouse).not.toBe('');
    const base = mouseRules.find((r) => r.decls.get('scrollbar-color') === 'transparent transparent');
    expect(base).toBeDefined();
    expect(base?.selectors.some(isState)).toBe(false);
    // 루트에만 걸면 hover된 조상(.app-shell 등)의 --border가 자손 스크롤 영역에 상속돼 앱 어디서나 막대가 보인다.
    expect(base?.selectors).toContain(':where(*)');
  });

  it('포인터가 올라간 영역과 키보드 포커스가 안에 있는 영역은 --border 색 thumb을 보인다(AC2·AC3)', () => {
    const shown = stateRules.filter((r) => r.decls.get('scrollbar-color') === 'var(--border) transparent');
    const sel = shown.flatMap((r) => r.selectors);
    expect(sel.some((s) => s.includes(':hover'))).toBe(true);
    expect(sel.some((s) => s.includes(':has(:focus-visible'))).toBe(true);
    // 텍스트 입력은 입력 방식과 무관하게 :focus-visible로 매칭된다(스레드 열기 시 답글 입력란 자동 포커스) — 표시 조건에서 제외.
    const focusSel = sel.find((s) => s.includes(':has(:focus-visible'));
    for (const t of ['input', 'textarea', 'select', '[contenteditable]']) {
      expect(focusSel, t).toMatch(new RegExp(':focus-visible:not\\([^)]*' + t.replace(/[[\]]/g, '\\$&')));
    }
    // 앱이 스크립트로 옮긴 포커스(스레드 패널 등)에는 막대가 보이면 안 된다 — :focus-within은 그것까지 잡는다.
    expect(mouse).not.toMatch(/(?<![\w-]):focus-within/);
  });

  it('막대 폭은 상태와 무관하게 고정이고 상태 규칙은 색만 바꾼다(AC4)', () => {
    const fixed = mouseRules.find((r) => r.decls.get('scrollbar-width') === 'thin');
    expect(fixed?.selectors.some(isState)).toBe(false);
    const sizing = /^(scrollbar-width|scrollbar-gutter|width|height|min-|max-|padding|margin|border(?!-radius)|inline-size|block-size)/;
    for (const r of stateRules) {
      for (const prop of r.decls.keys()) expect(prop, r.selectors.join(', ')).not.toMatch(sizing);
    }
  });

  it('표준 속성이 없는 브라우저(Safari)는 -webkit-scrollbar 폴백으로 같은 동작을 한다', () => {
    const fallback = rules(blockBody(mouse, '@supports not (scrollbar-color: auto)'));
    const bar = fallback.find((r) => r.selectors.includes('::-webkit-scrollbar'));
    expect(bar?.decls.get('width')).toBeDefined();
    expect(bar?.decls.get('height')).toBe(bar?.decls.get('width'));
    const thumb = fallback.find((r) => r.selectors.includes('::-webkit-scrollbar-thumb'));
    expect(thumb?.decls.get('background')).toBe('transparent');
    const shownSel = fallback.filter((r) => r.decls.get('background') === 'var(--border)').flatMap((r) => r.selectors);
    expect(shownSel.some((s) => /:hover.*::-webkit-scrollbar-thumb$/.test(s))).toBe(true);
    const focusShown = shownSel.find((s) => /:has\(:focus-visible.*::-webkit-scrollbar-thumb$/.test(s));
    expect(focusShown).toBeDefined();
    for (const t of ['input', 'textarea', 'select', '[contenteditable]']) expect(focusShown, t).toContain(t);
  });

  it('강제 색상 모드에서는 시스템 기본 막대로 되돌린다(AC5)', () => {
    const forced = rules(blockBody(css, '@media (forced-colors: active)'));
    expect(forced.some((r) => r.decls.get('scrollbar-color') === 'auto')).toBe(true);
    // 마우스 블록보다 뒤에 와야 같은 명시도(0)에서 이긴다.
    expect(css.indexOf('@media (forced-colors: active)')).toBeGreaterThan(css.indexOf(MOUSE));
  });

  it('원시 색값을 쓰지 않는다(AC6)', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|\b(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\(/i);
  });
});
