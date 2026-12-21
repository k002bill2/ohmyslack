/**
 * 접힌 사이드바 하단 「환경설정」 톱니 가로 정렬(CMP-34, 2026-12-14): 접힘 레일에서 .sidebar-account가 가운데 정렬·좌우 padding 0.
 * jsdom은 스타일시트 캐스케이드가 없어 status-board-layer-border.test.ts와 같은 방식으로 이긴 선언을 직접 정한다(새 의존성 없음). 참고 출처: 일반 관념.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');

/**
 * 앱이 CSS를 싣는 순서(main.tsx에서 ESM import 깊이 우선 — Vite 빌드 번들 순서와 같다). virtual:tokens.css(main.tsx:6)는 변수 정의뿐이라 뺀다.
 * main.tsx:3 LiveApp 그래프가 main.tsx:7 base.css보다 먼저 평가되므로 base.css가 마지막이다.
 */
const CSS_ORDER = [
  'features/conversation/conversation.css', // features/conversation/index.ts:2
  'features/conversation/message-format.css', // features/conversation/MessageBody.tsx:6
  'features/conversation/attachments/attachments.css', // features/conversation/attachments/ComposerAttachments.tsx:7
  'features/conversation/attachments/doc-preview.css', // features/conversation/attachments/DocumentPreview.tsx(AttachmentList → DocumentAttachment 경유)
  'features/voice/voice.css', // features/voice/index.ts:2
  'features/conversation/composer-copy.css', // features/conversation/Composer.tsx:19
  'features/reminders/reminders.css', // features/reminders/ReminderDialog.tsx:7(MessageItem 경유)
  'features/saved/saved.css', // features/saved/SavedItems.tsx:7(reminders/Reminders.tsx → saved 경유)
  'features/auth/auth.css', // features/auth/index.ts:5
  'features/layout/layout.css', // features/layout/index.ts:2
  'features/sessions/sessions.css', // features/sessions/index.ts:2
  'features/members/members.css', // features/members/index.ts:2
  'features/search/search.css', // features/search/SearchBox.tsx:7(AppShell.tsx → ../search 경유)
  'features/status-board/status-board.css', // features/status-board/StatusBoardLink.tsx:5(sidebar/Sidebar.tsx → ../status-board 경유, refresh.css보다 앞)
  'features/status-board/status-stages.css', // features/status-board/StatusStages.tsx(status-board.css 다음 import)
  'features/unreads/unreads.css', // features/unreads/UnreadsScreen.tsx:9
  'features/thread/thread.css', // features/thread/index.ts:2
  'features/pwa/pwa.css', // features/pwa/index.ts:2
  'features/preferences/preferences.css', // features/preferences/index.ts:2
  'features/layout/refresh.css', // features/layout/AppShell.tsx:40
  'ui/base.css', // main.tsx:7
] as const;

const cssFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return path.endsWith('.css') ? [relative(SRC, path)] : [];
  });

interface Rule {
  readonly selectors: readonly string[];
  readonly body: string;
  readonly order: number;
}
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** 최상위·@media·@supports 안 규칙 모두(보수적으로 조건 무시) — 선택자 목록·본문·전역 소스 순서. */
const rulesOf = (sources: readonly string[]): Rule[] =>
  sources
    .flatMap((css) => [...strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)])
    .map((m, order) => ({ selectors: (m[1] ?? '').split(',').map((s) => s.trim()), body: m[2] ?? '', order }));

/** 괄호 짝을 맞춰 함수형 의사 클래스(:not/:is/:has/:where)를 떼어 낸다. */
function takeFunctional(sel: string): { rest: string; args: { name: string; arg: string }[] } {
  const args: { name: string; arg: string }[] = [];
  let rest = sel;
  for (let m = /:(not|is|has|where)\(/u.exec(rest); m !== null; m = /:(not|is|has|where)\(/u.exec(rest)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < rest.length && depth > 0; i += 1) depth += rest[i] === '(' ? 1 : rest[i] === ')' ? -1 : 0;
    args.push({ name: m[1] ?? '', arg: rest.slice(m.index + m[0].length, i - 1) });
    rest = `${rest.slice(0, m.index)} ${rest.slice(i)}`;
  }
  return { rest, args };
}
type Spec = readonly [number, number, number];
const add = (a: Spec, b: Spec): Spec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cmp = (a: Spec, b: Spec) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
/** 선택자 특이도 (id, class·속성·의사 클래스, 타입·의사 요소). :where는 0, :not/:is/:has는 인자 중 최대. */
function specificity(sel: string): Spec {
  const { rest, args } = takeFunctional(sel);
  const inner = args
    .filter((a) => a.name !== 'where')
    .map((a) => a.arg.split(',').map((s) => specificity(s.trim())).reduce((x, y) => (cmp(x, y) >= 0 ? x : y), [0, 0, 0] as Spec))
    .reduce(add, [0, 0, 0] as Spec);
  const noAttr = rest.replace(/\[[^\]]*\]/gu, ' ');
  const attrs = (rest.match(/\[[^\]]*\]/gu) ?? []).length;
  const pseudoEl = (noAttr.match(/::[\w-]+/gu) ?? []).length;
  const noPseudoEl = noAttr.replace(/::[\w-]+/gu, ' ');
  const pseudoCls = (noPseudoEl.match(/:[\w-]+/gu) ?? []).length;
  const bare = noPseudoEl.replace(/:[\w-]+/gu, ' ');
  const ids = (bare.match(/#[\w-]+/gu) ?? []).length;
  const classes = (bare.match(/\.[\w-]+/gu) ?? []).length;
  const types = (bare.match(/(^|[\s>+~])[a-zA-Z][\w-]*/gu) ?? []).length;
  return add(inner, [ids, classes + attrs + pseudoCls, types + pseudoEl]);
}

interface Decl {
  readonly prop: string;
  readonly value: string;
  readonly important: boolean;
  readonly spec: Spec;
  readonly order: number;
  readonly index: number;
}
/** 규칙 본문의 선언을 순서대로 [속성, 값]으로. `gap` 단축 속성은 row-gap·column-gap으로 펼친다. */
function declsOf(body: string): [string, string][] {
  return body
    .split(';')
    .map((d) => d.split(/:(.*)/su).map((s) => s.trim()))
    .filter((p): p is [string, string] => p.length >= 2 && (p[0] ?? '') !== '' && (p[1] ?? '') !== '')
    .flatMap(([prop, value]): [string, string][] => {
      if (prop !== 'gap') return [[prop, value]];
      const important = /!important$/u.test(value) ? ' !important' : '';
      const [row = '', column = row] = value.replace(/!important$/u, '').trim().split(/\s+/u);
      return [['row-gap', row + important], ['column-gap', column + important]];
    });
}
/** el에 걸리는 모든 규칙에서 prop의 승자 값: !important → 특이도 → 소스 순서 → 같은 본문 안 마지막 선언. */
function cascadedAmong(el: Element, rules: readonly Rule[], props: readonly string[]): { prop: string; value: string } | undefined {
  const found: Decl[] = [];
  for (const rule of rules) {
    const matched = rule.selectors
      .filter((sel) => {
        try {
          return el.matches(sel);
        } catch {
          return false; // jsdom 미지원 선택자·@font-face 같은 비선택자는 건너뜀
        }
      })
      .map(specificity)
      .reduce<Spec | undefined>((best, s) => (best === undefined || cmp(s, best) > 0 ? s : best), undefined);
    if (matched === undefined) continue;
    declsOf(rule.body).forEach(([p, v], index) => {
      if (!props.includes(p)) return;
      const important = /!important$/u.test(v);
      found.push({ prop: p, value: v.replace(/\s*!important$/u, ''), important, spec: matched, order: rule.order, index });
    });
  }
  const win = found.reduce<Decl | undefined>((best, d) => {
    if (best === undefined) return d;
    const byImportant = Number(d.important) - Number(best.important);
    const order = byImportant || cmp(d.spec, best.spec) || d.order - best.order || d.index - best.index;
    return order >= 0 ? d : best;
  }, undefined);
  return win === undefined ? undefined : { prop: win.prop, value: win.value };
}
const cascaded = (el: Element, rules: readonly Rule[], prop: string) => cascadedAmong(el, rules, [prop])?.value;

const loadRules = () => rulesOf(CSS_ORDER.map((f) => readFileSync(join(SRC, f), 'utf8')));


/** 최소 DOM: nav.sidebar[data-collapsed] > div.sidebar-account > button.sidebar-saved.sidebar-preferences. */
function mount(collapsed: 'true' | 'false') {
  const nav = document.createElement('nav');
  nav.className = 'sidebar';
  nav.setAttribute('data-collapsed', collapsed);
  const account = document.createElement('div');
  account.className = 'sidebar-account';
  const button = document.createElement('button');
  button.className = 'sidebar-saved sidebar-preferences';
  account.append(button);
  nav.append(account);
  document.body.append(nav);
  return account;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('접힌 레일 환경설정 톱니 정렬 CSS(실제 캐스케이드)', () => {
  it('CSS_ORDER는 src의 모든 CSS 파일을 담는다', () => {
    expect([...cssFiles(SRC)].sort()).toEqual([...CSS_ORDER].sort());
  });

  it('CMP-34: 접힘이면 .sidebar-account는 justify-content center, 좌우 padding 0', () => {
    const account = mount('true');
    const rules = loadRules();
    expect(cascaded(account, rules, 'justify-content')).toBe('center');
    const inline = cascadedAmong(account, rules, ['padding', 'padding-inline', 'padding-left']);
    expect(inline).toEqual({ prop: 'padding-inline', value: '0' });
    const right = cascadedAmong(account, rules, ['padding', 'padding-inline', 'padding-right']);
    expect(right).toEqual({ prop: 'padding-inline', value: '0' });
  });

  it('CMP-34: 펼침이면 justify-content가 center가 아니고 좌우 padding이 0으로 덮이지 않는다', () => {
    const account = mount('false');
    const rules = loadRules();
    expect(cascaded(account, rules, 'justify-content')).not.toBe('center');
    expect(cascadedAmong(account, rules, ['padding', 'padding-inline', 'padding-left'])?.value).not.toBe('0');
  });
});
