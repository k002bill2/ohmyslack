/** 실제 스타일시트의 승자 선언 계산(명시도 → import 순서, @media·@supports 조건 반영). jsdom은 선택자 매칭만 쓴다. 참고 출처: 일반 관념. */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/features');
export const readFeature = (path: string) => readFileSync(join(SRC, path), 'utf8');

export type Spec = readonly [number, number, number];
export interface Rule { readonly selector: string; readonly body: string; readonly conditions: readonly string[] }

const cmp = (a: Spec, b: Spec) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const add = (a: Spec, b: Spec): Spec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** `from`의 여는 괄호와 짝인 닫는 괄호 위치. */
function closing(text: string, from: number, open: string, close: string): number {
  let depth = 0;
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === open) depth += 1;
    else if (text[i] === close && (depth -= 1) === 0) return i;
  }
  throw new Error(`짝이 없는 ${open}: ${text.slice(from, from + 60)}`);
}
/** 괄호 밖 쉼표로만 나눈다. */
export function splitList(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of list) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else current += char;
  }
  return [...parts, current.trim()];
}
/** (id, class·속성·의사 클래스, 타입·의사 요소). :is·:not·:has = 인자 중 최대(중첩 포함). */
export function specificity(selector: string): Spec {
  const at = /:(?:is|not|has)\(/u.exec(selector);
  if (at !== null) {
    const open = at.index + at[0].length - 1;
    const end = closing(selector, open, '(', ')');
    const top = splitList(selector.slice(open + 1, end)).map(specificity).sort(cmp).at(-1) ?? ([0, 0, 0] as const);
    return add(top, specificity(selector.slice(0, at.index) + selector.slice(end + 1)));
  }
  const count = (re: RegExp) => (selector.match(re) ?? []).length;
  return [count(/#[\w-]+/gu), count(/\.[\w-]+|\[[^\]]*\]|(?<!:):[\w-]+/gu), count(/(?:^|[\s>+~])[a-z][\w-]*|::[\w-]+/gu)];
}

function parse(css: string, conditions: readonly string[]): Rule[] {
  const out: Rule[] = [];
  for (let i = 0; i < css.length; ) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const prelude = css.slice(css.slice(0, open).lastIndexOf(';', open) >= i ? css.lastIndexOf(';', open) + 1 : i, open).trim();
    const end = closing(css, open, '{', '}');
    const body = css.slice(open + 1, end);
    if (/^@(?:media|supports)\b/u.test(prelude)) out.push(...parse(body, [...conditions, prelude.replace(/\s+/gu, ' ')]));
    else if (!prelude.startsWith('@')) out.push({ selector: prelude, body, conditions });
    i = end + 1;
  }
  return out;
}
/** 앱이 싣는 순서대로 준 스타일시트의 모든 규칙. */
export const rulesOf = (sheets: readonly string[]): Rule[] => sheets.flatMap((path) => parse(readFeature(path).replace(/\/\*[\s\S]*?\*\//gu, ''), []));

/** `props` 중 이긴 선언의 값(단축·개별 속성을 같이 넘긴다). `on` = 참인 조건문, `pseudo` = 의사 요소. */
export function winnerIn(rules: readonly Rule[], el: Element, props: readonly string[], { on = [], pseudo = '' }: { readonly on?: readonly string[]; readonly pseudo?: string } = {}): string | undefined {
  let best: { spec: Spec; value: string } | undefined;
  for (const rule of rules) {
    if (!rule.conditions.every((c) => on.includes(c))) continue;
    const spec = splitList(rule.selector)
      .filter((s) => (pseudo === '' ? !s.includes('::') : s.endsWith(pseudo)))
      .filter((s) => el.matches(pseudo === '' ? s : s.slice(0, -pseudo.length)))
      .map(specificity)
      .sort(cmp)
      .at(-1);
    if (spec === undefined) continue;
    for (const decl of rule.body.split(';')) {
      const at = decl.indexOf(':');
      const value = decl.slice(at + 1).trim();
      if (!props.includes(decl.slice(0, at).trim())) continue;
      if (value.includes('!important')) throw new Error(`!important: ${rule.selector}`);
      if (best === undefined || cmp(spec, best.spec) >= 0) best = { spec, value };
    }
  }
  return best?.value;
}
