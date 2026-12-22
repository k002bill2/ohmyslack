/**
 * 사이드바 채널 행 들여쓰기·# 글리프 CSS 계약(UI_STATES §2-3·§2-22-11, 영환님 2026-12-13). 참고 출처: 일반 관념(목록 들여쓰기).
 * 선택자 문자열 조회가 아니라 앱 import 순서(main.tsx base.css → layout/index.ts layout.css → AppShell.tsx 마지막 refresh.css)로
 * 규칙을 모아 el.matches()·명세도·소스 순서로 최종 선언을 고르는 계단식 해석으로 단언한다.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { tokens } from '../../src/ui/tokens.js';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');

/** import 순서 근거: 줄을 그대로 확인한다(바뀌면 이 테스트의 파일 순서도 고쳐야 한다). */
const ORDER = ['ui/base.css', 'features/layout/layout.css', 'features/layout/refresh.css'] as const;

interface Rule { readonly selectors: readonly string[]; readonly decls: readonly (readonly [string, string])[]; readonly media: string | null; readonly order: number }

function parseBlock(src: string, media: string | null, out: Rule[]): void {
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    const prelude = src.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') depth--;
      j++;
    }
    const body = src.slice(open + 1, j - 1);
    if (prelude.startsWith('@media')) parseBlock(body, prelude.slice('@media'.length).trim(), out);
    else if (!prelude.startsWith('@')) {
      const decls = body
        .split(';')
        .map((d) => d.trim())
        .filter((d) => d.includes(':'))
        .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()] as const);
      out.push({ selectors: splitTop(prelude), decls, media, order: out.length });
    }
    i = j;
  }
}
function splitTop(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of list) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  parts.push(cur.trim());
  return parts.filter(Boolean);
}
const rules: Rule[] = [];
for (const f of ORDER) parseBlock(read(f).replace(/\/\*[\s\S]*?\*\//g, ''), null, rules);

/** 명세도 [id, class·attr·pseudo-class, type] — :is/:has/:not은 인자 중 최대, :where는 0. */
function specificity(sel: string): number {
  let s = sel;
  let extra = 0;
  s = s.replace(/:(is|has|not|where)\(((?:[^()]|\([^()]*\))*)\)/g, (_m, fn: string, args: string) => {
    if (fn !== 'where') extra += Math.max(0, ...splitTop(args).map(specificity));
    return ' ';
  });
  s = s.replace(/::[\w-]+/g, ' ');
  const ids = (s.match(/#[\w-]+/g) ?? []).length;
  const cls = (s.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+(\([^)]*\))?/g) ?? []).length;
  const types = (s.replace(/\[[^\]]+\]|\.[\w-]+|#[\w-]+|:[\w-]+(\([^)]*\))?/g, ' ').match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
  return ids * 10000 + cls * 100 + types + extra;
}

interface Env { readonly fine: boolean; readonly width: number }
function mediaMatches(media: string | null, env: Env): boolean {
  if (media === null) return true;
  return splitTop(media).some((query) => query.split(/\s+and\s+/).every((cond) => {
    const c = cond.trim();
    if (c === '(pointer: fine)') return env.fine;
    if (c === '(pointer: coarse)') return !env.fine;
    if (c === '(hover: hover)') return env.fine;
    if (c === '(hover: none)') return !env.fine;
    if (c === '(prefers-reduced-motion: reduce)' || c === '(prefers-reduced-transparency: reduce)' || c === '(forced-colors: active)') return false;
    // 큰 글자 분기: 기본 글자 16px 기준.
    if (c === '(width < 16rem)') return env.width < 256;
    const w = /^\(width\s*(<=|>|<|>=)\s*(\d+)px\)$/.exec(c);
    if (w !== null) {
      const n = Number(w[2]);
      return w[1] === '<=' ? env.width <= n : w[1] === '>' ? env.width > n : w[1] === '<' ? env.width < n : env.width >= n;
    }
    throw new Error('알 수 없는 미디어 조건: ' + c);
  }));
}

/** prop을 정하는 선언 후보(약식 포함)를 계단식으로 골라 최종 값을 낸다. */
function computed(el: Element, env: Env, prop: string, from: (name: string, value: string) => string | undefined): string | undefined {
  let best: { spec: number; order: number; value: string } | undefined;
  for (const r of rules) {
    if (!mediaMatches(r.media, env)) continue;
    const hits = r.decls.map(([n, v]) => from(n, v)).filter((v): v is string => v !== undefined);
    if (hits.length === 0) continue;
    const spec = Math.max(-1, ...r.selectors.filter((s) => el.matches(s)).map(specificity));
    if (spec < 0) continue;
    const value = hits[hits.length - 1] as string;
    if (best === undefined || spec > best.spec || (spec === best.spec && r.order > best.order)) best = { spec, order: r.order, value };
  }
  void prop;
  return best?.value;
}
function inlineStart(name: string, value: string): string | undefined {
  if (name === 'padding-inline-start' || name === 'padding-left') return value;
  if (name === 'padding-inline') return splitValues(value)[0];
  if (name === 'padding') {
    const v = splitValues(value);
    return v.length === 1 ? v[0] : v.length === 4 ? v[3] : v[1];
  }
  return undefined;
}
function splitValues(v: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of v) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const single = (p: string) => (name: string, value: string) => (name === p ? value : undefined);

const space = tokens.space as Record<string, string>;
function px(value: string): number {
  const expr = value
    .replace(/var\((--[\w-]+)\)/g, (_m, t: string) => {
      const v = space[t];
      if (v === undefined) throw new Error('토큰 없음: ' + t);
      return String(parseFloat(v) * (v.endsWith('rem') ? 16 : 1));
    })
    .replace(/calc/g, '')
    .replace(/(\d)px/g, '$1');
  if (!/^[\d.\s+*()-]+$/.test(expr)) throw new Error('계산 불가: ' + value);
  return Function('return (' + expr + ')')() as number;
}

function mount(layout: 'wide' | 'medium' | 'compact', opts: { collapsed?: boolean; folder?: boolean } = {}) {
  document.body.innerHTML =
    '<div class="app-shell" data-layout="' + layout + '"><nav class="sidebar" data-collapsed="' + (opts.collapsed === true ? 'true' : 'false') + '">' +
    '<div class="space-sections"><section class="space-section"><h2 class="space-section-title">채널</h2>' +
    (opts.folder === true
      ? '<div class="space-folder"><div class="space-folder-title"><button class="space-item space-folder-toggle">폴더</button></div><ul class="space-list"><li><button class="space-item space-channel"><span class="space-status" data-glyph="hash">#</span><span class="space-name">a</span></button></li></ul></div>'
      : '<ul class="space-list"><li><button class="space-item space-channel"><span class="space-status" data-glyph="hash">#</span><span class="space-name">a</span></button></li></ul>') +
    '</section><section class="space-section"><h2 class="space-section-title">대화</h2><ul class="space-list"><li><button class="space-item"><span class="space-status"></span><span class="space-name">b</span></button></li></ul></section></div></nav></div>';
  const channel = document.querySelector('.space-channel') as Element;
  const dm = document.querySelectorAll('.space-section')[1]?.querySelector('.space-item') as Element;
  return { channel, dm };
}
afterEach(() => {
  document.body.innerHTML = '';
});

const SPACE3 = px('var(--space-3)');
const CASES = [
  { name: '1280 정밀 포인터', layout: 'wide', env: { fine: true, width: 1280 }, dm: px('var(--space-2)') },
  { name: '900 정밀 포인터', layout: 'medium', env: { fine: true, width: 900 }, dm: px('var(--space-2)') },
  { name: '1280 coarse(터치)', layout: 'wide', env: { fine: false, width: 1280 }, dm: px('var(--space-3)') },
  { name: '390 compact', layout: 'compact', env: { fine: false, width: 390 }, dm: px('var(--space-3)') },
  { name: '390 compact 정밀 포인터', layout: 'compact', env: { fine: true, width: 390 }, dm: px('var(--space-3)') },
] as const;

describe('사이드바 채널 행 들여쓰기(계단식 해석)', () => {
  it('import 순서 근거: base.css → layout.css → refresh.css(AppShell 마지막 import)', () => {
    expect(read('main.tsx')).toContain("import './ui/base.css';");
    expect(read('features/layout/index.ts')).toContain("import './layout.css';");
    const shellImports = read('features/layout/AppShell.tsx').split('\n').filter((l) => l.startsWith('import '));
    expect(shellImports.at(-1)).toBe("import './refresh.css';");
  });

  for (const c of CASES) {
    it(c.name + ': 채널 행 = 기존 + --space-3, DM 행 = 기존', () => {
      const { channel, dm } = mount(c.layout, {});
      const ch = computed(channel, c.env, 'padding-inline-start', inlineStart);
      const d = computed(dm, c.env, 'padding-inline-start', inlineStart);
      expect(d && px(d)).toBe(c.dm);
      expect(ch && px(ch)).toBe(c.dm + SPACE3);
    });
    it(c.name + ': 폴더 안 채널 행도 같은 들여쓰기, 폴더 머리는 기존', () => {
      const { channel } = mount(c.layout, { folder: true });
      const head = document.querySelector('.space-folder-toggle') as Element;
      const ch = computed(channel, c.env, 'padding-inline-start', inlineStart);
      expect(ch && px(ch)).toBe(c.dm + SPACE3);
      const h = computed(head, c.env, 'padding-inline-start', inlineStart);
      expect(h === undefined ? 0 : px(h)).not.toBe(c.dm + SPACE3);
    });
  }

  it('접힌 레일(RAIL-FLY §2-3-1로 교체): 레일 머리글자 규칙 0, 접힌 nav 안 플라이아웃 채널 행 = 펼친 채널 들여쓰기 값', () => {
    mount('wide', { collapsed: true });
    const nav = document.querySelector('.sidebar') as Element;
    const sections = nav.querySelector('.space-sections') as Element;
    const fly = document.createElement('div');
    fly.className = 'rail-flyout';
    fly.innerHTML = '<ul class="space-list"><li><button class="space-item space-channel" data-space-id="f"><span class="space-status" data-glyph="hash">#</span><span class="space-name">f</span></button></li></ul>';
    sections.replaceWith(fly);
    const row = fly.querySelector('.space-item') as Element;
    const v = computed(row, { fine: true, width: 1100 }, 'padding-inline-start', inlineStart);
    mount('wide');
    const open = document.querySelector('.space-item.space-channel') as Element;
    const expanded = computed(open, { fine: true, width: 1100 }, 'padding-inline-start', inlineStart);
    expect(v && px(v)).toBe(expanded && px(expanded));
    expect(v && px(v)).toBeGreaterThan(0);
  });
});

describe('# 글리프 상태 색(계단식 해석)', () => {
  const env = { fine: true, width: 1280 };
  const status = (row: Element) => row.querySelector('.space-status') as Element;

  it('채널 #: 원 해제(배경 없음·모서리 0·높이 auto), 가운데, 읽음 = --text-muted', () => {
    const { channel } = mount('wide');
    const s = status(channel);
    expect(computed(s, env, 'background', single('background'))).toBe('none');
    expect(computed(s, env, 'border-radius', single('border-radius'))).toBe('0');
    expect(computed(s, env, 'height', single('height'))).toBe('auto');
    expect(computed(s, env, 'text-align', single('text-align'))).toBe('center');
    expect(computed(s, env, 'color', single('color'))).toBe('var(--text-muted)');
  });
  it('채널 # 칸 폭: 굵기와 무관한 고정 폭(ch 아님), 읽음·안 읽음·선택 동일', () => {
    const { channel } = mount('wide');
    const s = status(channel);
    const widths = () => ['inline-size', 'min-inline-size', 'width'].map((p) => computed(s, env, p, single(p)));
    const read = widths();
    channel.classList.add('space-unread');
    const unread = widths();
    channel.classList.add('space-selected');
    const selected = widths();
    expect(read[0]).toBe('0.75em');
    expect(read[1]).toBe('0.75em');
    expect(computed(s, env, 'flex', single('flex'))).toBe('none');
    for (const v of [...read, ...unread, ...selected]) expect(v ?? '').not.toMatch(/ch\b/);
    expect(unread).toEqual(read);
    expect(selected).toEqual(read);
  });
  it('안 읽음 = --text 700, 선택 = --accent-text 700', () => {
    const { channel } = mount('wide');
    channel.classList.add('space-unread');
    expect(computed(status(channel), env, 'color', single('color'))).toBe('var(--text)');
    expect(computed(status(channel), env, 'background', single('background'))).toBe('none');
    expect(computed(status(channel), env, 'font-weight', single('font-weight'))).toBe('700');
    channel.classList.add('space-selected');
    expect(computed(status(channel), env, 'color', single('color'))).toBe('var(--accent-text)');
    expect(computed(status(channel), env, 'background', single('background'))).toBe('none');
  });
  it('DM 점은 기존 원 그대로(읽음 --border, 안 읽음 --text, 선택 --accent-solid)', () => {
    const { dm } = mount('wide');
    expect(computed(status(dm), env, 'background', single('background'))).toBe('var(--border)');
    expect(computed(status(dm), env, 'border-radius', single('border-radius'))).toBe('50%');
    dm.classList.add('space-unread');
    expect(computed(status(dm), env, 'background', single('background'))).toBe('var(--text)');
    dm.classList.add('space-selected');
    expect(computed(status(dm), env, 'background', single('background'))).toBe('var(--accent-solid)');
  });
});
