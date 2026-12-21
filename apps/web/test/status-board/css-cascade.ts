/**
 * 앱 CSS 캐스케이드 승자 계산(테스트 전용). jsdom은 스타일시트 캐스케이드가 없어, 앱이 CSS를 싣는 순서대로 소스를 읽고
 * 요소에 걸리는 규칙만 골라 !important → 특이도 → 소스 순서 → 같은 본문 안 마지막 선언으로 이긴 선언을 직접 정한다
 * (compact-placeholder-css.test.ts와 같은 방식, 새 의존성 없음). 참고 출처: 일반 관념.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');

/**
 * 앱이 CSS를 싣는 순서(main.tsx에서 ESM import 깊이 우선 — Vite 빌드 번들 순서와 같다). virtual:tokens.css(main.tsx:6)는 변수 정의뿐이라 뺀다.
 * main.tsx:3 LiveApp 그래프가 main.tsx:7 base.css보다 먼저 평가되므로 base.css가 마지막이다.
 */
export const CSS_ORDER = [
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
  'features/status-board/status-stages.css', // features/status-board/StatusStages.tsx(StatusBoardScreen.tsx → status-board.css 다음 import)
  'features/unreads/unreads.css', // features/unreads/UnreadsScreen.tsx:9
  'features/thread/thread.css', // features/thread/index.ts:2
  'features/pwa/pwa.css', // features/pwa/index.ts:2
  'features/preferences/preferences.css', // features/preferences/index.ts:2
  'features/layout/refresh.css', // features/layout/AppShell.tsx:40
  'ui/base.css', // main.tsx:7
] as const;

export const cssFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return path.endsWith('.css') ? [relative(SRC, path)] : [];
  });

export interface Rule {
  readonly selectors: readonly string[];
  readonly body: string;
  readonly order: number;
  /** 이 규칙을 감싼 @media·@supports 머리(바깥 → 안). 최상위면 빈 배열. */
  readonly media: readonly string[];
}
/** 선택자 목록을 최상위 쉼표로만 나눈다(:has(a, b)·:is(a, b) 안 쉼표는 그대로). */
function splitSelectors(prelude: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < prelude.length; i += 1) {
    const ch = prelude[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push(prelude.slice(start, i).trim());
      start = i + 1;
    }
  }
  return [...parts, prelude.slice(start).trim()];
}
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** 최상위·@media·@supports 안 규칙 모두 — 선택자 목록·본문·전역 소스 순서·감싼 at-rule 머리. */
export function rulesOf(sources: readonly string[]): Rule[] {
  const out: Rule[] = [];
  for (const css of sources) {
    const text = strip(css);
    const stack: string[] = [];
    let start = 0;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === '}') {
        stack.pop();
        start = i + 1;
      } else if (ch === ';' && stack.length === 0) {
        start = i + 1;
      } else if (ch === '{') {
        const prelude = text.slice(start, i).trim();
        if (prelude.startsWith('@')) {
          stack.push(prelude);
          start = i + 1;
          continue;
        }
        const close = text.indexOf('}', i);
        out.push({ selectors: splitSelectors(prelude), body: text.slice(i + 1, close), order: out.length, media: [...stack] });
        i = close;
        start = close + 1;
      }
    }
  }
  return out;
}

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
export interface CascadeContext {
  /** 걸린 @media·@supports 머리가 지금 참인지. 기본: 모두 참(보수적으로 조건 무시). */
  readonly media?: (prelude: string) => boolean;
  /** 의사 요소(예 '::after'): 그 의사 요소로 끝나는 선택자만 보고, 떼어 낸 앞부분을 el에 맞춘다. 없으면 의사 요소 선택자는 건너뜀. */
  readonly pseudo?: string;
  /** :hover·:focus-visible이 참인 요소들(jsdom은 사용자 동작 상태가 없다). */
  readonly hover?: readonly Element[];
  readonly focusVisible?: readonly Element[];
}
const HOVER_MARK = 'data-cascade-hover';
const FOCUS_MARK = 'data-cascade-focus-visible';
/** 선택자를 jsdom이 맞출 수 있는 꼴로: 사용자 동작 의사 클래스는 표식 속성으로, 의사 요소는 뗀다. 맞출 대상이 아니면 null. */
function testable(sel: string, pseudo: string | undefined): string | null {
  const withState = sel.replace(/:hover\b/gu, `[${HOVER_MARK}]`).replace(/:focus-visible\b/gu, `[${FOCUS_MARK}]`);
  if (pseudo === undefined) return /::/u.test(withState) ? null : withState;
  return withState.endsWith(pseudo) ? withState.slice(0, -pseudo.length) : null;
}
const declsCache = new WeakMap<Rule, [string, string][]>();
const declsOfRule = (rule: Rule): [string, string][] => {
  const hit = declsCache.get(rule);
  if (hit !== undefined) return hit;
  const parsed = declsOf(rule.body);
  declsCache.set(rule, parsed);
  return parsed;
};
/** el에 걸리는 모든 규칙에서 props 각각의 승자 값(없으면 undefined): !important → 특이도 → 소스 순서 → 같은 본문 안 마지막 선언. 속성을 선언하지 않는 규칙은 선택자 매칭(jsdom, 비쌈) 전에 건너뛰고, 한 번의 규칙 순회로 여러 속성을 구한다. */
export function cascadedMany(el: Element, rules: readonly Rule[], props: readonly string[], ctx: CascadeContext = {}): Record<string, string | undefined> {
  const { media = () => true, pseudo, hover = [], focusVisible = [] } = ctx;
  hover.forEach((h) => h.setAttribute(HOVER_MARK, ''));
  focusVisible.forEach((f) => f.setAttribute(FOCUS_MARK, ''));
  const found = new Map<string, Decl[]>(props.map((p) => [p, []]));
  try {
    for (const rule of rules) {
      const wanted = declsOfRule(rule).flatMap(([p, v], index) => (found.has(p) ? [{ p, v, index }] : []));
      if (wanted.length === 0) continue;
      if (!rule.media.every(media)) continue;
      const matched = rule.selectors
        .filter((sel) => {
          const t = testable(sel, pseudo);
          if (t === null) return false;
          try {
            return el.matches(t);
          } catch {
            return false; // jsdom 미지원 선택자·@font-face 같은 비선택자는 건너뜀
          }
        })
        .map(specificity)
        .reduce<Spec | undefined>((best, s) => (best === undefined || cmp(s, best) > 0 ? s : best), undefined);
      if (matched === undefined) continue;
      for (const { p, v, index } of wanted) {
        const important = /!important$/u.test(v);
        found.get(p)?.push({ value: v.replace(/\s*!important$/u, ''), important, spec: matched, order: rule.order, index });
      }
    }
  } finally {
    hover.forEach((h) => h.removeAttribute(HOVER_MARK));
    focusVisible.forEach((f) => f.removeAttribute(FOCUS_MARK));
  }
  return Object.fromEntries(
    props.map((p) => {
      const win = (found.get(p) ?? []).reduce<Decl | undefined>((best, d) => {
        if (best === undefined) return d;
        const byImportant = Number(d.important) - Number(best.important);
        const order = byImportant || cmp(d.spec, best.spec) || d.order - best.order || d.index - best.index;
        return order >= 0 ? d : best;
      }, undefined);
      return [p, win?.value];
    }),
  );
}
/** el에 걸리는 모든 규칙에서 prop의 승자 값. */
export function cascaded(el: Element, rules: readonly Rule[], prop: string, ctx: CascadeContext = {}): string | undefined {
  return cascadedMany(el, rules, [prop], ctx)[prop];
}

export const loadRules = () => rulesOf(CSS_ORDER.map((f) => readFileSync(join(SRC, f), 'utf8')));
