/**
 * compact 이동 줄·머리 작업 버튼 CSS(UI_STATES §2-16-4): 실제 Sidebar DOM에 실제 스타일시트의 승자 선언을 계산한다(명시도 → import 순서, @media 조건 반영).
 * jsdom은 선택자 매칭만 쓴다. 참고 출처: 일반 관념.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Account } from '../../src/data';
import { Sidebar } from '../../src/features/sidebar';
import { ch } from './folders-harness.js';

afterEach(cleanup);

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/features');
const read = (path: string) => readFileSync(join(SRC, path), 'utf8');
/** 앱이 싣는 순서(아래 첫 테스트가 import 문으로 확인). */
const SHEETS = ['layout/layout.css', 'status-board/status-board.css', 'layout/refresh.css'];

type Spec = readonly [number, number, number];
const cmp = (a: Spec, b: Spec) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
/** 괄호 밖 쉼표로만 나눈다(`:is(a, b)` 보존). */
const splitList = (list: string) => list.split(/,(?![^(]*\))/u).map((s) => s.trim());
function specificity(selector: string): Spec {
  let inner: Spec = [0, 0, 0];
  const rest = selector.replace(/:(?:is|not|has)\(([^()]*)\)/gu, (_, arg: string) => {
    const top = splitList(arg).map(specificity).sort(cmp).at(-1) ?? [0, 0, 0];
    inner = [inner[0] + top[0], inner[1] + top[1], inner[2] + top[2]];
    return '';
  });
  const count = (re: RegExp) => (rest.match(re) ?? []).length;
  return [inner[0] + count(/#[\w-]+/gu), inner[1] + count(/\.[\w-]+|\[[^\]]*\]|(?<!:):[\w-]+/gu), inner[2] + count(/(?:^|[\s>+~])[a-z][\w-]*|::[\w-]+/gu)];
}

interface Rule { readonly selector: string; readonly body: string; readonly media: string | null }
const RULES: readonly Rule[] = SHEETS.flatMap((path) =>
  [...read(path).replace(/\/\*[\s\S]*?\*\//gu, '').matchAll(/@media\s*([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}]+)\{([^{}]*)\}/gu)].flatMap((m): Rule[] =>
    m[1] === undefined
      ? [{ selector: (m[3] ?? '').trim(), body: m[4] ?? '', media: null }]
      : [...(m[2] ?? '').matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map((r) => ({ selector: (r[1] ?? '').trim(), body: r[2] ?? '', media: m[1]!.trim() })),
  ),
);
const FINE_WIDE = '(pointer: fine) and (width > 640px)';

/** `props` 중 이긴 선언의 값(단축·개별 속성을 같이 넘긴다). `fineWide` = 정밀 포인터 + 폭 > 640. */
function winner(el: Element, props: readonly string[], fineWide = false): string | undefined {
  let best: { spec: Spec; value: string } | undefined;
  for (const rule of RULES) {
    if (rule.media !== null && !(fineWide && rule.media === FINE_WIDE)) continue;
    const specs = splitList(rule.selector).filter((s) => !s.startsWith('@') && !/^(?:from|to|\d+%)$/u.test(s) && !s.includes('::') && el.matches(s)).map(specificity).sort(cmp);
    const spec = specs.at(-1);
    if (spec === undefined) continue;
    for (const decl of rule.body.split(';')) {
      const at = decl.indexOf(':');
      const value = decl.slice(at + 1).trim();
      if (!props.includes(decl.slice(0, at).trim())) continue;
      expect(value).not.toContain('!important');
      if (best === undefined || cmp(spec, best.spec) >= 0) best = { spec, value };
    }
  }
  return best?.value;
}
const PADDING = ['padding', 'padding-inline', 'padding-block', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end'];

const noop = () => undefined;
const sidebar = (compact: boolean) => (
  <Sidebar
    spaces={[{ ...ch(1, '기획'), unreadCount: 3 }]}
    selectedId={null}
    collapsed={false}
    compact={compact}
    onSelect={noop}
    account={{ id: 'u1', displayName: '오너', role: 'owner' } as Account}
    onBrowseChannels={noop}
    onStartDm={noop}
    onCreateChannel={noop}
    onOpenSearch={noop}
    onOpenSaved={noop}
    onOpenUnreads={noop}
    onOpenReminders={noop}
    onOpenStatus={noop}
    statusSummary={{ open: 2, alert: 1 }}
    onOpenPreferences={noop}
  />
);
function mount(where: 'compact' | 'underlay' | 'wide') {
  render(
    <div className="app-shell" data-layout={where === 'wide' ? 'wide' : 'compact'}>
      {where === 'underlay' ? <div className="edge-underlay">{sidebar(true)}</div> : sidebar(where === 'compact')}
    </div>,
  );
  const one = (s: string) => document.querySelector(s)!;
  return { row: one('.sidebar-actions'), links: [...document.querySelectorAll('.sidebar-actions > a')], header: one('.sidebar-header'), preferences: one('.sidebar-preferences'), one };
}

describe('compact 이동 줄 CSS', () => {
  it('스타일시트 순서: layout.css가 AppShell보다 먼저, refresh.css는 AppShell의 마지막 import', () => {
    const imports = (path: string) => [...read(path).matchAll(/^(?:import|export)\b[^;]*?'([^']+)';/gmu)].map((m) => m[1]);
    const index = imports('layout/index.ts');
    expect(index.indexOf('./layout.css')).toBe(0);
    expect(index).toContain('./AppShell.js');
    const shell = imports('layout/AppShell.tsx');
    expect(shell.at(-1)).toBe('./refresh.css');
    expect(shell).toContain('../status-board');
  });

  it.each(['compact', 'underlay'] as const)('%s: 이동 줄 = 등분 한 줄, 칸 5개 = 글리프 위·라벨 아래', (where) => {
    const { row, links, one } = mount(where);
    expect(winner(row, ['display'])).toBe('grid');
    expect(winner(row, ['grid-template-columns'])).toBe('repeat(auto-fit, minmax(3.5rem, 1fr))');
    expect(winner(row, ['gap', 'column-gap'])).toBe('0');
    expect(winner(row, PADDING)).toBe('0 var(--space-4) var(--space-2)');
    expect(links).toHaveLength(5);
    for (const link of links) {
      expect(winner(link, ['display'])).toBe('grid');
      expect(winner(link, ['min-height'])).toBe('44px');
      expect(winner(link, PADDING)).toBe('var(--space-2) 0');
      expect(winner(link, ['font-size'])).toBe('var(--text-xs)');
      expect(winner(link.querySelector('svg')!, ['width'])).toBe('1.25rem');
      expect(winner(link.querySelector('.sidebar-saved-text')!, ['grid-area'])).toBe('2 / 1 / auto / -1');
    }
    expect(winner(one('.sidebar-search-glyph'), ['color'])).toBe('inherit');
  });

  it.each(['compact', 'underlay'] as const)('%s: 배지는 글리프 오른쪽 2px·--text-xs, 강조 배지 색은 그대로', (where) => {
    mount(where);
    const badges = [...document.querySelectorAll('.sidebar-actions .unread-badge')];
    expect(badges).toHaveLength(2);
    for (const badge of badges) {
      expect(winner(badge.parentElement!.querySelector(':scope > :is(svg, .sidebar-search-glyph, .sidebar-status-glyph)')!, ['grid-area'])).toBe('1 / 2');
      expect(winner(badge, ['grid-area'])).toBe('1 / 3');
      expect(winner(badge, ['margin-left', 'margin'])).toBe('2px');
      expect(winner(badge, ['font-size'])).toBe('var(--text-xs)');
    }
    expect(winner(badges[1]!, ['background'])).toBe('var(--danger-strong)');
  });

  it.each(['compact', 'underlay'] as const)('%s: 머리 여백과 작업 버튼 44×44·오른쪽 정렬', (where) => {
    const { header, one } = mount(where);
    expect(winner(header, PADDING)).toBe('var(--space-2) var(--space-1) var(--space-1) var(--space-4)');
    expect(winner(header, ['flex-wrap'])).toBe('wrap');
    expect(winner(one('.sidebar-tools'), ['margin-inline-start'])).toBe('auto');
    expect(winner(one('.sidebar-tools button'), ['width'])).toBe('44px');
    expect(winner(one('.sidebar-tools button'), ['height'])).toBe('44px');
  });

  it.each(['compact', 'underlay'] as const)('%s: 포커스 링은 칸 안쪽, 자체 배지는 링 두께만큼 물러난다(총 여백 2px 유지)', (where) => {
    const { links, preferences, one } = mount(where);
    for (const link of links) {
      (link as HTMLElement).focus();
      expect(link.matches(':focus-visible')).toBe(true);
      expect(winner(link, ['outline-offset'])).toBe('-2px');
      expect(winner(link, ['outline', 'outline-width', 'outline-color'])).toBe('2px solid var(--focus-ring)');
      const badge = link.querySelector('.unread-badge');
      if (badge !== null) {
        expect(winner(badge, ['margin-left', 'margin'])).toBe('0');
        expect(winner(badge, ['margin-right', 'margin'])).toBe('2px');
      }
    }
    for (const other of [preferences, one('.sidebar-tools button')]) {
      (other as HTMLElement).focus();
      expect(other.matches(':focus-visible')).toBe(true);
      expect(winner(other, ['outline-offset'])).not.toBe('-2px');
    }
  });

  it('wide: 포커스 링 규칙이 적용되지 않는다', () => {
    const { links } = mount('wide');
    for (const link of links) {
      (link as HTMLElement).focus();
      expect(link.matches(':focus-visible')).toBe(true);
      expect(winner(link, ['outline-offset'], true)).not.toBe('-2px');
    }
  });

  it('폴더 버튼 자리 44×44', () => {
    mount('compact');
    const slot = document.createElement('span');
    slot.className = 'sidebar-tools-slot';
    document.querySelector('.sidebar-tools')!.append(slot);
    expect(winner(slot, ['width'])).toBe('44px');
    expect(winner(slot, ['height'])).toBe('44px');
    expect(winner(slot, ['flex'])).toBe('none');
  });

  it('하단 「환경설정」에는 적용되지 않는다', () => {
    const { preferences } = mount('compact');
    expect(preferences.classList.contains('sidebar-saved')).toBe(true);
    expect(winner(preferences, ['display'])).toBe('flex');
    expect(winner(preferences, PADDING)).toBe('0 var(--space-2) 0 var(--space-3)');
    expect(winner(preferences, ['font-size'])).toBe('var(--text-sm)');
    expect(winner(preferences, ['text-align'])).toBe('start');
    expect(winner(preferences, ['min-height'])).toBe('44px');
    expect(winner(preferences.querySelector('svg')!, ['width'])).toBeUndefined();
  });

  it('wide: 세로 행·머리·배지 규칙이 그대로다', () => {
    const { row, links, header } = mount('wide');
    expect(winner(row, ['display'], true)).toBe('flex');
    expect(winner(row, PADDING, true)).toBe('0 var(--space-3) var(--space-2)');
    expect(winner(header, PADDING, true)).toBe('var(--space-3) var(--space-3) var(--space-2)');
    for (const link of links) {
      expect(winner(link, ['display'], true)).toBe('flex');
      expect(winner(link, ['min-height'], true)).toBe('32px');
      expect(winner(link, ['font-size'], true)).toBe('var(--text-sm)');
    }
    expect(winner(document.querySelector('.sidebar-actions .unread-badge')!, ['margin-left'], true)).toBe('auto');
  });
});
