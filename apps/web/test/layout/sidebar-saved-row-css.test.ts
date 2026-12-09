/** 사이드바 이동 행(.sidebar-saved) 간격 계약: cascade 해석(명시도·소스 순서) 후 조건별 최종 min-height·margin-bottom. 참고 출처: 일반 관념(목록 행 밀도 조정). */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');
const css = readFileSync(join(SRC, 'features/layout/refresh.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

interface Rule { selector: string; body: string; media: string | null; order: number }

function parse(src: string): Rule[] {
  const out: Rule[] = [];
  const re = /@media\s*([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}@]+)\{([^{}]*)\}/g;
  let order = 0;
  for (const m of src.matchAll(re)) {
    if (m[1] !== undefined) {
      for (const r of (m[2] ?? '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        out.push({ selector: (r[1] ?? '').trim(), body: r[2] ?? '', media: m[1].trim(), order: order++ });
      }
    } else out.push({ selector: (m[3] ?? '').trim(), body: m[4] ?? '', media: null, order: order++ });
  }
  return out;
}
const rules = parse(css);

/** [id/class·attr 수, ...] 명시도(속성·클래스 개수) — 이 파일의 단순 셀렉터 한정. */
function specificity(sel: string): number {
  return (sel.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []).length;
}

interface Ctx { fine: boolean; wide: boolean; compact: boolean; collapsed: boolean }

function matchesMedia(media: string | null, c: Ctx): boolean {
  if (media === null) return true;
  if (media === '(pointer: fine) and (width > 640px)') return c.fine && c.wide;
  if (media === '(pointer: coarse)') return !c.fine;
  throw new Error('unknown media: ' + media);
}
function matchesSelector(sel: string, c: Ctx): boolean {
  if (sel === '.sidebar-saved') return true;
  if (sel === "[data-layout='compact'] .sidebar-saved") return c.compact;
  if (sel === ".sidebar[data-collapsed='true'] .sidebar-saved") return c.collapsed;
  return false;
}

/** 조건에 맞는 규칙 중 명시도→소스 순서가 가장 높은 선언의 값(블록 내 마지막 선언). */
function finalValue(prop: string, c: Ctx): string | undefined {
  const hits = rules
    .filter((r) => r.selector.includes('.sidebar-saved') && matchesSelector(r.selector, c) && matchesMedia(r.media, c))
    .map((r) => ({ r, decls: [...r.body.matchAll(new RegExp('(?:^|;|\\s)' + prop + ':\\s*([^;]+);', 'g'))] }))
    .filter((h) => h.decls.length > 0)
    .sort((a, b) => specificity(a.r.selector) - specificity(b.r.selector) || a.r.order - b.r.order);
  const last = hits.at(-1);
  return last?.decls.at(-1)?.[1]?.trim();
}

const base: Ctx = { fine: true, wide: true, compact: false, collapsed: false };

describe('사이드바 이동 행 간격', () => {
  it('wide + 정밀 포인터: 32px, 행 사이 margin 0', () => {
    expect(finalValue('min-height', base)).toBe('32px');
    expect(finalValue('margin-bottom', base)).toBe('0');
  });
  it('wide + coarse(iPad): 40px', () => {
    expect(finalValue('min-height', { ...base, fine: false })).toBe('40px');
    expect(finalValue('margin-bottom', { ...base, fine: false })).toBe('0');
  });
  it('compact(≤640): 44px 유지(SAVED-AC-13·UNREAD-AC-12)', () => {
    const c = { fine: false, wide: false, compact: true, collapsed: false };
    expect(finalValue('min-height', c)).toBe('44px');
    expect(finalValue('min-height', { ...c, fine: true })).toBe('44px');
  });
  it('접힘 사이드바(wide): 40px 정사각 유지', () => {
    expect(finalValue('min-height', { ...base, collapsed: true })).toBe('40px');
    expect(finalValue('min-width', { ...base, collapsed: true })).toBe('40px');
  });
});
