/**
 * 문서 미리보기 창 = 메신저 창 전체(CMP-42 docprev-full, 2026-12-15): wide·compact 모두 .dialog.dialog-viewer가 100vw × 100dvh·반경 0, 페이지 max-width 100%.
 * jsdom은 캐스케이드가 없어 rail-gear-center-css.test.ts와 같은 방식으로 이긴 선언을 직접 정한다. @media는 compact(width <= 640px)만 구분해 적용한다. 참고 출처: 일반 관념(전체 화면 문서 뷰어).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src');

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
  readonly media: string | null;
}
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** 최상위 규칙과 @media 한 단계 안 규칙(조건 문자열 보존) — 선택자 목록·본문·전역 소스 순서. 다른 @-규칙(@keyframes 등)은 선택자가 아니라 걸러진다. */
const rulesOf = (sources: readonly string[]): Rule[] => {
  const out: Omit<Rule, 'order'>[] = [];
  for (const css of sources) {
    const text = strip(css);
    const re = /@media([^{]*)\{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}@]+)\{([^{}]*)\}/g;
    for (const m of text.matchAll(re)) {
      if (m[1] !== undefined) {
        for (const r of (m[2] ?? '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
          out.push({ selectors: (r[1] ?? '').split(',').map((s) => s.trim()), body: r[2] ?? '', media: m[1].trim() });
      } else {
        out.push({ selectors: (m[3] ?? '').split(',').map((s) => s.trim()), body: m[4] ?? '', media: null });
      }
    }
  }
  return out.map((r, order) => ({ ...r, order }));
};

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


const COMPACT = /width\s*<=\s*640px/u;
type Viewport = 'wide' | 'compact';
/** wide = @media 없는 규칙만, compact = 없는 규칙 + (width <= 640px) 규칙. 그 밖 @media(pointer 등)는 어느 쪽에도 넣지 않는다. */
const loadRules = (viewport: Viewport) =>
  rulesOf(CSS_ORDER.map((f) => readFileSync(join(SRC, f), 'utf8'))).filter(
    (r) => r.media === null || (viewport === 'compact' && COMPACT.test(r.media)),
  );

/** 최소 DOM: div.dialog.dialog-viewer(> section.doc-preview-html > div.doc-preview-page). */
function mount(withHtml: boolean) {
  const dialog = document.createElement('div');
  dialog.className = 'dialog dialog-viewer';
  const wrap = document.createElement('section');
  if (withHtml) wrap.className = 'doc-preview doc-preview-html';
  const page = document.createElement('div');
  page.className = 'doc-preview-page';
  wrap.append(page);
  dialog.append(wrap);
  document.body.append(dialog);
  return { dialog, page };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe.each<Viewport>(['wide', 'compact'])('문서 미리보기 창 전체 CSS(실제 캐스케이드, %s)', (viewport) => {
  it('CMP-42: CSS_ORDER는 src의 모든 CSS 파일을 담는다', () => {
    expect([...cssFiles(SRC)].sort()).toEqual([...CSS_ORDER].sort());
  });

  it('CMP-42: .dialog.dialog-viewer는 width 100vw·height 100dvh·border-radius 0', () => {
    const { dialog } = mount(false);
    const rules = loadRules(viewport);
    expect(cascaded(dialog, rules, 'width')).toBe('100vw');
    expect(cascaded(dialog, rules, 'height')).toBe('100dvh');
    expect(cascaded(dialog, rules, 'border-radius')).toBe('0');
  });

  it('CMP-42: .doc-preview-html이 안에 있어도 width 승자는 100vw(형식별 폭 특례 없음)', () => {
    const { dialog } = mount(true);
    expect(cascaded(dialog, loadRules(viewport), 'width')).toBe('100vw');
  });

  it('CMP-42: .doc-preview-page의 max-width 승자는 100%(52rem 아님)', () => {
    const { page } = mount(false);
    expect(cascaded(page, loadRules(viewport), 'max-width')).toBe('100%');
  });
});
