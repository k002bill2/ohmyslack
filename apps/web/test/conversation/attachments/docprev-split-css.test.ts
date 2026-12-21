/**
 * 스레드 옆 분할 뷰어 CSS(CMP-42 docprev-split, UI_STATES §2-21 A′): .doc-preview-split은 fixed로 왼쪽 0부터 스레드 패널 왼쪽까지
 * (inset-inline-end = --thread-w + --space-3 + 오른쪽 safe-area), 배경 --bg-app, 오른쪽 경계 1px --border-subtle, z-index 10(오버레이 층 재사용).
 * 슬롯은 display: contents(셸 grid 칸 0). jsdom은 캐스케이드가 없어 docprev-full-css.test.ts와 같은 방식으로 이긴 선언을 직접 정한다(wide 규칙만).
 * 참고 출처: 일반 관념(스레드와 나란한 문서 뷰어).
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



/** wide = @media 없는 규칙만(분할은 wide에서만 그린다). */
const loadRules = () => rulesOf(CSS_ORDER.map((f) => readFileSync(join(SRC, f), 'utf8'))).filter((r) => r.media === null);

/** 최소 DOM: div.app-shell[data-layout=wide] > div.doc-preview-slot > section.doc-preview-split.dialog-viewer > div.dialog-header. */
function mount(banner: 'none' | 'hidden' | 'shown' = 'none') {
  const shell = document.createElement('div');
  shell.className = 'app-shell';
  shell.dataset.layout = 'wide';
  shell.dataset.docPreview = 'split';
  if (banner !== 'none') {
    const bar = document.createElement('div');
    bar.className = 'connection-banner';
    bar.hidden = banner === 'hidden';
    shell.append(bar);
  }
  const slot = document.createElement('div');
  slot.className = 'doc-preview-slot';
  const split = document.createElement('section');
  split.className = 'doc-preview-split dialog-viewer';
  const header = document.createElement('div');
  header.className = 'dialog-header';
  split.append(header);
  slot.append(split);
  shell.append(slot);
  document.body.append(shell);
  return { shell, slot, split, header };
}

afterEach(() => {
  document.body.replaceChildren();
});

/** 스레드 패널 최소 DOM: 셸 직계 .thread-panel.thread-wide > .thread-header + .thread-subtitle. 배너는 mount가 이미 셸 첫 자식으로 둔다. */
function mountThread(shell: HTMLElement) {
  const panel = document.createElement('aside');
  panel.className = 'thread-panel thread-wide';
  const header = document.createElement('div');
  header.className = 'thread-header';
  const sub = document.createElement('p');
  sub.className = 'thread-subtitle';
  header.append(sub);
  panel.append(header);
  shell.append(panel);
  return { panel, header, sub };
}
const SPACE3_NEG = 'calc(-1 * var(--space-3))';

describe('스레드 옆 분할 뷰어 CSS(실제 캐스케이드, wide)', () => {
  it('CMP-42: CSS_ORDER는 src의 모든 CSS 파일을 담는다', () => {
    expect([...cssFiles(SRC)].sort()).toEqual([...CSS_ORDER].sort());
  });

  it('CMP-42: .doc-preview-split은 fixed, 위아래 0·왼쪽 0, 오른쪽 끝 = var(--thread-w) + var(--space-3) + safe-area', () => {
    const { split } = mount();
    const rules = loadRules();
    expect(cascaded(split, rules, 'position')).toBe('fixed');
    expect(cascaded(split, rules, 'inset-block')).toBe('0');
    expect(cascaded(split, rules, 'inset-inline-start')).toBe('0');
    expect(cascaded(split, rules, 'inset-inline-end')).toBe('calc(var(--thread-w) + var(--space-3) + env(safe-area-inset-right))');
  });

  it('CMP-42: .doc-preview-split은 z-index 10(오버레이 층 재사용)·flex 열·배경 --bg-app·오른쪽 경계 --border-subtle', () => {
    const { split } = mount();
    const rules = loadRules();
    expect(cascaded(split, rules, 'z-index')).toBe('10');
    expect(cascaded(split, rules, 'display')).toBe('flex');
    expect(cascaded(split, rules, 'flex-direction')).toBe('column');
    expect(cascaded(split, rules, 'background')).toBe('var(--bg-app)');
    expect(cascaded(split, rules, 'border-inline-end')).toBe('1px solid var(--border-subtle)');
  });

  it('CMP-42: 분할에는 모달 창 크기 규칙(.dialog.dialog-viewer width 100vw)이 걸리지 않는다', () => {
    const { split } = mount();
    expect(cascaded(split, loadRules(), 'width')).toBeUndefined();
  });

  it('CMP-42: 머리는 Dialog 머리 grid 규칙(.dialog-viewer > .dialog-header)을 공유한다', () => {
    const { header } = mount();
    const rules = loadRules();
    expect(cascaded(header, rules, 'display')).toBe('grid');
    expect(cascaded(header, rules, 'grid-template-columns')).toBe('auto minmax(0, 1fr) auto auto');
  });

  it('CMP-42: 슬롯은 display: contents(셸 grid 칸을 차지하지 않음)', () => {
    const { slot } = mount();
    expect(cascaded(slot, loadRules(), 'display')).toBe('contents');
  });

  it('CMP-42: 연결 배너가 숨김이면 지금처럼 fixed·위 0(배너 회피 규칙 미적용)', () => {
    const { split } = mount('hidden');
    const rules = loadRules();
    expect(cascaded(split, rules, 'position')).toBe('fixed');
    expect(cascaded(split, rules, 'grid-row-start')).toBeUndefined();
  });

  it('CMP-42: 연결 배너가 보이면 분할 위쪽 끝은 배너 행 다음(셸 기준 absolute 격자 자식, grid-row-start 2) — 배너와 겹치지 않음(P2-1)', () => {
    const { shell, split } = mount('shown');
    const rules = loadRules();
    expect(cascaded(shell, rules, 'position')).toBe('relative');
    expect(cascaded(split, rules, 'position')).toBe('absolute');
    expect(cascaded(split, rules, 'grid-row-start')).toBe('2');
    // 행 끝·열은 auto = 셸 패딩 상자(= 뷰포트) — 아래·좌우 변은 배너 없을 때와 같다.
    expect(cascaded(split, rules, 'grid-row-end')).toBeUndefined();
    expect(cascaded(split, rules, 'grid-column')).toBeUndefined();
    expect(cascaded(split, rules, 'inset-block')).toBe('0');
    expect(cascaded(split, rules, 'inset-inline-end')).toBe('calc(var(--thread-w) + var(--space-3) + env(safe-area-inset-right))');
    expect(cascaded(split, rules, 'padding-block-start')).toBe('0');
  });

  it('CMP-42: 분할 아닐 때 셸은 position 지정 없음(셸 기준 상자 변화는 분할 중에만)', () => {
    const { shell } = mount('shown');
    delete shell.dataset.docPreview;
    expect(cascaded(shell, loadRules(), 'position')).toBeUndefined();
  });

  it('CMP-42: 분할 중 스레드 패널은 위·오른쪽·아래 셸 여백을 덮고 반경·테두리 0, 왼쪽 margin은 0', () => {
    const { shell } = mount();
    const { panel } = mountThread(shell);
    const rules = loadRules();
    expect(cascadedAmong(panel, rules, ['margin'])?.value).toBe(`${SPACE3_NEG} ${SPACE3_NEG} ${SPACE3_NEG} 0`);
    expect(cascaded(panel, rules, 'border-radius')).toBe('0');
    expect(cascaded(panel, rules, 'border')).toBe('0');
  });

  it('CMP-42: 분할이 아니면 스레드 패널은 떠 있는 카드 그대로(음수 margin·반경 0 규칙 미적용)', () => {
    const { shell } = mount();
    const { panel } = mountThread(shell);
    delete shell.dataset.docPreview;
    const rules = loadRules();
    expect(cascaded(panel, rules, 'border-radius')).toBe('var(--radius-xl)');
    expect(cascaded(panel, rules, 'border')).toBe('1px solid var(--border-subtle)');
    expect(cascaded(panel, rules, 'margin') ?? '').not.toContain('calc(-1');
  });

  it('CMP-42: 연결 배너가 보이면 스레드 위쪽 margin은 0(배너를 덮지 않음), 숨김이면 음수', () => {
    const shown = mount('shown');
    const t1 = mountThread(shown.shell);
    const rules = loadRules();
    expect(cascaded(t1.panel, rules, 'margin-top')).toBe('0');
    expect(cascaded(t1.panel, rules, 'margin')).toBe(`${SPACE3_NEG} ${SPACE3_NEG} ${SPACE3_NEG} 0`);
    document.body.replaceChildren();
    const hidden = mount('hidden');
    const t2 = mountThread(hidden.shell);
    expect(cascaded(t2.panel, rules, 'margin-top')).toBeUndefined();
    expect(cascaded(t2.panel, rules, 'margin')).toBe(`${SPACE3_NEG} ${SPACE3_NEG} ${SPACE3_NEG} 0`);
  });

  it('CMP-42: 두 머리는 같은 높이식(2 × --space-3 + 44px + 1px)·하단선 --border-subtle·바탕 --bg-app, 스레드 머리는 sticky', () => {
    const { shell, header } = mount();
    const t = mountThread(shell);
    const rules = loadRules();
    const h = 'calc(2 * var(--space-3) + 44px + 1px)';
    expect(cascaded(header, rules, 'min-block-size')).toBe(h);
    expect(cascaded(t.header, rules, 'min-block-size')).toBe(h);
    expect(cascaded(t.header, rules, 'border-bottom')).toBe('1px solid var(--border-subtle)');
    expect(cascaded(header, rules, 'border-bottom')).toBe('1px solid var(--border-subtle)');
    expect(cascaded(t.header, rules, 'background')).toBe('var(--bg-app)');
    expect(cascaded(t.header, rules, 'position')).toBe('sticky');
    expect(cascaded(t.sub, rules, 'font-size')).toBe('var(--text-sm)');
  });

  it('CMP-42: 분할에서만 본문 포커스 링이 4px 더 안쪽(:focus-visible은 jsdom이 매칭하지 못해 규칙 원문으로 확인)', () => {
    const text = strip(readFileSync(join(SRC, 'features/conversation/attachments/doc-preview.css'), 'utf8'));
    expect(/\.doc-preview-split \.doc-preview-body:focus-visible\s*\{\s*outline-offset:\s*calc\(-2px - var\(--space-1\)\);\s*\}/u.test(text)).toBe(true);
    expect(/\n\.doc-preview-body:focus-visible\s*\{[^}]*outline-offset:\s*-2px;/u.test(text)).toBe(true);
  });

  it('CMP-42: .doc-preview-split 규칙 본문에 색 리터럴 0(토큰만)', () => {
    const text = strip(readFileSync(join(SRC, 'features/conversation/attachments/doc-preview.css'), 'utf8'));
    const body = /\.doc-preview-split\s*\{([^}]*)\}/u.exec(text)?.[1];
    expect(body).toBeDefined();
    expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/iu);
  });
});
