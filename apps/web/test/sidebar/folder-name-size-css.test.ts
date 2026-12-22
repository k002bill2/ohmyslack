// @vitest-environment jsdom
/**
 * FOLDER-AC-21 폴더 머리 이름 글자 크기 = 채널 이름 글자 크기(영환님 2026-12-13).
 * 실제 사이드바 마크업에 import 순서(base.css → layout.css → refresh.css)대로 규칙을 모아 el.matches()·명시도·소스 순서로 최종 font-size를 고른다(상속 포함).
 * 참고 출처: 일반 관념(CSS 계단식 해석).
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ch, harness, raw } from './folders-harness.js';

afterEach(() => {
  cleanup();
  for (const el of document.querySelectorAll('body > .app-shell')) el.remove();
});

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');
const FILES = ['ui/base.css', 'features/layout/layout.css', 'features/layout/refresh.css'];

interface Rule { readonly selectors: readonly string[]; readonly body: string; readonly media: readonly string[]; readonly order: number }
interface Ctx { readonly pointer: 'fine' | 'coarse'; readonly width: number }

/** 중괄호 짝을 따라 규칙을 모은다. @media는 조건을 쌓아 안으로, 그 밖의 @규칙(@supports·@keyframes 등)은 건너뛴다. */
function parse(src: string, media: readonly string[], out: Rule[]): void {
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open === -1) return;
    const prelude = src.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (depth > 0 && j < src.length) {
      if (src[j] === '{') depth += 1;
      else if (src[j] === '}') depth -= 1;
      j += 1;
    }
    const body = src.slice(open + 1, j - 1);
    if (prelude.startsWith('@media')) parse(body, [...media, prelude.slice(6).trim()], out);
    else if (!prelude.startsWith('@')) out.push({ selectors: prelude.split(',').map((s) => s.trim()), body, media, order: out.length });
    i = j;
  }
}
const rules: Rule[] = [];
for (const f of FILES) parse(readFileSync(join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), [], rules);

function feature(f: string, c: Ctx): boolean {
  const m = /^\(\s*([\w-]+)\s*(:|<=|>=|<|>)\s*([^)]+?)\s*\)$/.exec(f.trim());
  if (m === null) throw new Error('unknown media feature: ' + f);
  const [, name, op, value] = m as unknown as [string, string, string, string];
  if (name === 'pointer') return value === c.pointer;
  if (name === 'hover') return value === (c.pointer === 'fine' ? 'hover' : 'none');
  if (name === 'forced-colors' || name === 'prefers-reduced-motion' || name === 'prefers-reduced-transparency') return false;
  if (name === 'width') {
    const px = Number.parseFloat(value) * (value.endsWith('rem') ? 16 : 1);
    return op === '>' ? c.width > px : op === '<=' ? c.width <= px : op === '>=' ? c.width >= px : op === '<' ? c.width < px : c.width === px;
  }
  throw new Error('unknown media feature: ' + f);
}
const mediaOk = (media: readonly string[], c: Ctx) => media.every((q) => q.split(',').some((one) => one.split(/\s+and\s+/).every((f) => feature(f, c))));

/** (id, class·속성·의사 클래스, 타입) 명시도. :where = 0, :is·:not·:has = 인자 중 최대. */
function specificity(sel: string): [number, number, number] {
  let rest = sel;
  let acc: [number, number, number] = [0, 0, 0];
  const add = (s: [number, number, number]) => (acc = [acc[0] + s[0], acc[1] + s[1], acc[2] + s[2]]);
  rest = rest.replace(/:(where|is|not|has)\(((?:[^()]|\([^()]*\))*)\)/g, (_, fn: string, args: string) => {
    if (fn !== 'where') add(args.split(',').map((a) => specificity(a.trim())).sort(cmp).at(-1) ?? [0, 0, 0]);
    return ' ';
  });
  rest = rest.replace(/\[[^\]]*\]/g, () => (add([0, 1, 0]), ' '));
  rest = rest.replace(/::[\w-]+/g, () => (add([0, 0, 1]), ' '));
  rest = rest.replace(/#[\w-]+/g, () => (add([1, 0, 0]), ' '));
  rest = rest.replace(/[.:][\w-]+(\([^)]*\))?/g, () => (add([0, 1, 0]), ' '));
  for (const t of rest.split(/[\s>+~]+/)) if (/^[a-z][\w-]*$/i.test(t)) add([0, 0, 1]);
  return acc;
}
function cmp(a: readonly number[], b: readonly number[]): number {
  return (a[0]! - b[0]!) || (a[1]! - b[1]!) || (a[2]! - b[2]!);
}
const safeMatches = (el: Element, sel: string) => {
  try {
    return el.matches(sel);
  } catch {
    return false;
  }
};

/** 요소의 최종 font-size 선언값(font 단축 속성 포함, inherit·미선언이면 부모 값). */
function fontSize(el: Element | null, c: Ctx): string {
  if (el === null) return 'initial';
  let best: { spec: [number, number, number]; order: number; value: string } | null = null;
  for (const r of rules) {
    if (!mediaOk(r.media, c)) continue;
    const hit = r.selectors.filter((s) => safeMatches(el, s)).map(specificity).sort(cmp).at(-1);
    if (hit === undefined) continue;
    const decls = [...r.body.matchAll(/(?:^|;)\s*(font-size|font)\s*:\s*([^;]+)/g)];
    const last = decls.at(-1);
    if (last === undefined) continue;
    const value = last[1] === 'font' ? (last[2]!.trim() === 'inherit' ? 'inherit' : 'font-shorthand') : last[2]!.trim();
    if (best === null || cmp(hit, best.spec) > 0 || (cmp(hit, best.spec) === 0 && r.order > best.order)) best = { spec: hit, order: r.order, value };
  }
  if (best === null || best.value === 'inherit') return fontSize(el.parentElement, c);
  return best.value;
}

async function mount(layout: 'wide' | 'compact') {
  const a = ch(1, '기획');
  const b = ch(2, '공지');
  await harness({ spaces: [a, b], folders: [raw(1, '프로젝트', 0, [a.id])], ...(layout === 'compact' ? { compact: true } : {}) });
  const shell = document.body.appendChild(document.createElement('div'));
  shell.className = 'app-shell';
  shell.dataset['layout'] = layout;
  shell.append(screen.getByRole('navigation', { name: '공간' }).cloneNode(true));
  const head = shell.querySelector('.space-folder-toggle')!;
  const name = shell.querySelector('.space-item[data-space-id="' + b.id + '"] .space-name')!;
  return { head: head.querySelector('.space-folder-name')!, headButton: head, name, shell };
}

describe('폴더 머리 이름 글자 크기 = 채널 이름(FOLDER-AC-21)', () => {
  it.each([
    ['wide · 정밀 포인터', 'wide', { pointer: 'fine', width: 1280 }],
    ['wide · coarse(태블릿)', 'wide', { pointer: 'coarse', width: 1024 }],
    ['compact · coarse', 'compact', { pointer: 'coarse', width: 390 }],
    ['compact · 정밀 포인터', 'compact', { pointer: 'fine', width: 390 }],
  ] as const)('%s', async (_, layout, ctx) => {
    const { head, headButton, name } = await mount(layout);
    const channel = fontSize(name, ctx);
    expect(channel).toMatch(/^var\(--text-/);
    expect(fontSize(head, ctx)).toBe(channel);
    expect(fontSize(headButton, ctx)).toBe(channel);
  });

  it('해석기 자기 점검: 채널 이름은 wide = --text-md, compact = --text-lg(layout.css 정본)', async () => {
    const wide = await mount('wide');
    expect(fontSize(wide.name, { pointer: 'fine', width: 1280 })).toBe('var(--text-md)');
    cleanup();
    wide.shell.remove();
    const compact = await mount('compact');
    expect(fontSize(compact.name, { pointer: 'coarse', width: 390 })).toBe('var(--text-lg)');
  });
});
