/**
 * compact 본문 작성기 placeholder 1줄 고정(결정 3의 compact 예외, 2026-12-06): 빈 입력란 1줄 + 줄 간격 --space-1.
 * jsdom은 레이아웃·스타일시트 캐스케이드가 없어, 앱이 CSS를 싣는 순서대로 소스를 읽고 최소 DOM에 걸리는 규칙만 골라
 * 특이도 → 소스 순서로 이긴 선언을 직접 정한다(새 의존성 없음). 참고 출처: 일반 관념.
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
function cascaded(el: Element, rules: readonly Rule[], prop: string): string | undefined {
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
      if (p !== prop) return;
      const important = /!important$/u.test(v);
      found.push({ value: v.replace(/\s*!important$/u, ''), important, spec: matched, order: rule.order, index });
    });
  }
  const win = found.reduce<Decl | undefined>((best, d) => {
    if (best === undefined) return d;
    const byImportant = Number(d.important) - Number(best.important);
    const order = byImportant || cmp(d.spec, best.spec) || d.order - best.order || d.index - best.index;
    return order >= 0 ? d : best;
  }, undefined);
  return win?.value;
}

const loadRules = () => rulesOf(CSS_ORDER.map((f) => readFileSync(join(SRC, f), 'utf8')));

/** 최소 DOM: div.app-shell[data-layout] > div[data-composer] > div.composer > textarea.field.composer-input[placeholder]. */
function mount(layout: string, composer: 'main' | 'thread') {
  const shell = document.createElement('div');
  shell.className = 'app-shell';
  shell.dataset.layout = layout;
  const slot = document.createElement('div');
  slot.dataset.composer = composer;
  const box = document.createElement('div');
  box.className = 'composer';
  const input = document.createElement('textarea');
  input.className = 'field composer-input';
  input.placeholder = '메시지 남기기';
  box.append(input);
  slot.append(box);
  shell.append(slot);
  document.body.append(shell);
  return { box, input };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('compact 본문 작성기 한 줄 placeholder CSS(실제 캐스케이드)', () => {
  it('CSS_ORDER는 src의 모든 CSS 파일을 담는다(새 파일이 순서 밖에서 덮지 못하게)', () => {
    expect([...cssFiles(SRC)].sort()).toEqual([...CSS_ORDER].sort());
  });

  it('compact 본문 작성기의 이긴 gap(row-gap·column-gap)은 var(--space-1)', () => {
    const { box } = mount('compact', 'main');
    const rules = loadRules();
    expect(cascaded(box, rules, 'row-gap')).toBe('var(--space-1)');
    expect(cascaded(box, rules, 'column-gap')).toBe('var(--space-1)');
  });

  it('계산기 자체 점검: 같은 본문 뒤 선언·더 구체적인 선택자·뒤 파일이 이긴다', () => {
    const { box } = mount('compact', 'main');
    const base = ".app-shell[data-layout='compact'] [data-composer='main'] > .composer";
    const rules = (...css: string[]) => rulesOf(css);
    expect(cascaded(box, rules(`${base} { gap: var(--space-1); gap: var(--space-2); }`), 'row-gap')).toBe('var(--space-2)');
    expect(cascaded(box, rules(`${base}.composer { gap: var(--space-2); }`, `${base} { gap: var(--space-1); }`), 'column-gap')).toBe('var(--space-2)');
    expect(cascaded(box, rules(`${base} { gap: var(--space-1); }`, `${base} { gap: var(--space-2); }`), 'row-gap')).toBe('var(--space-2)');
    expect(cascaded(box, rules(`${base} { gap: var(--space-2) !important; }`, `${base}.composer { gap: var(--space-1); }`), 'row-gap')).toBe('var(--space-2)');
  });

  it('빈 입력란(:placeholder-shown)은 한 줄 — white-space: nowrap, overflow: hidden', () => {
    const { input } = mount('compact', 'main');
    const rules = loadRules();
    expect(input.matches(':placeholder-shown')).toBe(true);
    expect(cascaded(input, rules, 'white-space')).toBe('nowrap');
    expect(cascaded(input, rules, 'overflow')).toBe('hidden');
  });

  it.each([
    ['compact', 'thread'],
    ['wide', 'main'],
    ['medium', 'main'],
  ] as const)('대조: %s %s 작성기의 빈 입력란에는 nowrap이 걸리지 않는다', (layout, composer) => {
    const { input } = mount(layout, composer);
    expect(cascaded(input, loadRules(), 'white-space')).not.toBe('nowrap');
  });
});

describe('compact 본문 작성기 2줄 배치(compact-composer 2026-12-17): 위 줄 입력 전체 폭, 아래 줄 [도구 … 전송]', () => {
  const mountRow = (layout: string, composer: 'main' | 'thread') => {
    const { box, input } = mount(layout, composer);
    const tool = document.createElement('button');
    tool.className = 'composer-tool';
    const send = document.createElement('button');
    send.className = 'composer-send';
    box.append(tool, send);
    return { input, tool, send };
  };

  it('입력란은 위 줄 전체 폭 — 이긴 flex는 1 0 100%, padding-inline은 var(--space-3)', () => {
    const { input } = mountRow('compact', 'main');
    const rules = loadRules();
    expect(cascaded(input, rules, 'flex')).toBe('1 0 100%');
    expect(cascaded(input, rules, 'padding-inline')).toBe('var(--space-3)');
  });

  it('도구·입력·전송에는 order가 없다(DOM 순서 = 시각 순서)', () => {
    const { input, tool, send } = mountRow('compact', 'main');
    const rules = loadRules();
    for (const el of [input, tool, send]) expect(cascaded(el, rules, 'order') ?? '0').toBe('0');
  });

  it('전송은 아래 줄 오른쪽 끝 — 이긴 margin-inline-start는 auto', () => {
    const { send } = mountRow('compact', 'main');
    expect(cascaded(send, loadRules(), 'margin-inline-start')).toBe('auto');
  });
});
