// @vitest-environment node
/**
 * UI_STATES §2-15 툴바 규칙 2: 컨테이너 폭 < 560px 또는 hover: none이면 빠른 반응·구분선을 숨긴다.
 * 숨김 선택자가 .msg-action의 display 규칙(refresh.css·conversation.css)보다 특이도가 높아야 실제로 숨는다
 * (!important 금지). 선택기 그리드는 가로 넘침 0·포커스 링이 잘리지 않게 안쪽 여백을 둔다.
 * jsdom은 cascade·컨테이너 쿼리를 계산하지 않아 소스 규칙과 특이도만 고정한다(렌더 확인은 REPORT 실측).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const conversation = read('../../src/features/conversation/conversation.css');
const refresh = read('../../src/features/layout/refresh.css');

/** 같은 prelude를 가진 at-rule 블록(중첩 1단계) 본문을 모두 이어 붙인다. */
function blockBody(src: string, prelude: string): string {
  const out: string[] = [];
  for (let start = src.indexOf(prelude); start >= 0; start = src.indexOf(prelude, start + 1)) {
    let depth = 0;
    for (let i = src.indexOf('{', start); i < src.length; i += 1) {
      if (src[i] === '{') depth += 1;
      else if (src[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          out.push(src.slice(src.indexOf('{', start) + 1, i));
          break;
        }
      }
    }
  }
  return out.join('\n');
}
const rules = (src: string) =>
  [...src.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: (m[1] ?? '').split(',').map((s) => s.trim()), body: m[2] ?? '' }));

/** (id, class·attr·pseudo-class, type) — 단순 선택자 전용. */
function specificity(selector: string): [number, number, number] {
  const ids = (selector.match(/#/g) ?? []).length;
  const classes = (selector.match(/\.|\[|:(?!:)/g) ?? []).length;
  const types = selector.split(/[\s>+~]+/).filter((part) => /^[a-z]/i.test(part)).length;
  return [ids, classes, types];
}
const greater = (a: number[], b: number[]) => {
  for (let i = 0; i < 3; i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};

/** .msg-action 버튼에 display를 주는 모든 선택자(전체 파일, at-rule 포함). */
const displaySelectors = [...rules(conversation), ...rules(refresh)]
  .filter((r) => /(^|;|\s)display\s*:/.test(r.body) && !/display\s*:\s*none/.test(r.body))
  .flatMap((r) => r.selectors)
  .filter((s) => /\.msg-action(?![-\w])/.test(s) && !s.includes('.msg-action-sheet'));

describe('빠른 반응 숨김 규칙(§2-15 툴바 규칙 2)', () => {
  for (const prelude of ['@container (width < 560px)', '@media (hover: none)']) {
    it(`${prelude}: 숨김 선택자가 .msg-action display 규칙보다 특이도가 높고 !important를 쓰지 않는다`, () => {
      const body = blockBody(conversation, prelude);
      const hide = rules(body).filter((r) => /display\s*:\s*none/.test(r.body));
      const reaction = hide.flatMap((r) => r.selectors).filter((s) => s.includes('.msg-action-reaction'));
      const sep = hide.flatMap((r) => r.selectors).filter((s) => s.includes('.msg-toolbar-sep'));
      expect(reaction.length).toBeGreaterThan(0);
      expect(sep.length).toBeGreaterThan(0);
      expect(displaySelectors.length).toBeGreaterThan(0);
      for (const s of reaction) for (const d of displaySelectors) expect(greater(specificity(s), specificity(d)), `${s} vs ${d}`).toBe(true);
      expect(body).not.toContain('!important');
    });
  }

  it('목록·스레드 패널이 inline-size 컨테이너다', () => {
    const r = rules(conversation).find((x) => x.selectors.includes('.message-list') && x.selectors.includes('.thread-panel'));
    expect(r?.body).toMatch(/container-type:\s*inline-size/);
  });
});

describe('선택기 popover CSS', () => {
  const body = (sel: string) => rules(conversation).filter((r) => r.selectors.includes(sel)).map((r) => r.body).join('\n');
  it('그리드는 가로 넘침을 막고 포커스 링 여백(padding·scroll-padding)을 둔다', () => {
    const grid = body('.reaction-grid');
    expect(grid).toMatch(/overflow-x:\s*hidden/);
    expect(grid).toMatch(/padding:/);
    expect(grid).toMatch(/scroll-padding:/);
  });
  it('위로 펼침(data-flip=up)과 높이 축소 사용자 속성 규칙이 있다', () => {
    expect(body(".reaction-picker-popover[data-flip='up']")).toMatch(/inset-block-end:\s*100%/);
    expect(conversation).toContain('var(--reaction-picker-max');
    // 남은 공간(px)은 테두리 상자 기준 — content-box면 padding·border만큼 영역을 넘는다(1280×450 실측 9px).
    expect(body('.reaction-picker-popover')).toMatch(/box-sizing:\s*border-box/);
  });
  it('트리거 기준 배치(data-at=anchor) 규칙이 있고 기존 [data-flip=up]보다 뒤에 온다', () => {
    const anchor = body(".reaction-picker-popover[data-at='anchor']");
    expect(anchor).toMatch(/inset-inline-start:\s*var\(--reaction-picker-x/);
    expect(anchor).toMatch(/inset-inline-end:\s*auto/);
    expect(anchor).toMatch(/inset-block-start:\s*calc\(var\(--reaction-picker-y[^;]*var\(--space-1\)/);
    const up = body(".reaction-picker-popover[data-at='anchor'][data-flip='up']");
    expect(up).toMatch(/inset-block-start:\s*auto/);
    expect(up).toMatch(/inset-block-end:\s*calc\(var\(--reaction-picker-y[^;]*var\(--space-1\)/);
    const at = (sel: string) => conversation.search(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{'));
    const flip = at(".reaction-picker-popover[data-flip='up']");
    expect(flip).toBeGreaterThan(-1);
    expect(at(".reaction-picker-popover[data-at='anchor']")).toBeGreaterThan(flip);
    expect(at(".reaction-picker-popover[data-at='anchor'][data-flip='up']")).toBeGreaterThan(flip);
  });
});

describe('반응 칩 테두리 없음(영환님 요청 2026-12-02)', () => {
  const chipSelectors = ['.msg-reaction', '.msg-reaction-add', ".msg-reaction[aria-pressed='true']", ".msg-reaction[aria-disabled='true']", ".msg-reaction-add[aria-disabled='true']"];
  const decls = (sel: string) => rules(conversation).filter((r) => r.selectors.includes(sel)).map((r) => r.body).join('\n');
  for (const sel of chipSelectors) {
    it(`${sel}: 0이 아닌 border 선언이 없다`, () => {
      const borders = [...decls(sel).matchAll(/(?:^|[;\s])(border(?:-(?!radius)[a-z-]+)?)\s*:\s*([^;]+)/g)];
      for (const [, prop, val] of borders) {
        expect(/^(0|none)\b/.test((val ?? '').trim()), `${sel} { ${prop}: ${val} }`).toBe(true);
      }
    });
  }
  it('내 반응 개수는 font-weight 600을 유지한다(색 외 표지 FR-CLIENT-07)', () => {
    expect(decls(".msg-reaction[aria-pressed='true'] .msg-reaction-count")).toMatch(/font-weight:\s*600/);
    expect(decls(".msg-reaction[aria-pressed='true']")).toMatch(/background:\s*var\(--accent-bg\)/);
  });
});
