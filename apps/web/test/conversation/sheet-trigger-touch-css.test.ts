// @vitest-environment node
/**
 * 메시지 액션 「메시지 작업」(UI_STATES §2-15-2 규칙 3·§3): 터치 우선 기기(TOUCH_FIRST_QUERY)에서는 메시지를 탭해 생긴
 * 항목 포커스(:focus-within)로 버튼이 튀어나오지 않는다. 버튼 자체의 키보드 포커스(:focus-visible)는 그대로 보이고,
 * 숨김은 sr-only(클립)라 스크린리더·스위치 제어가 계속 도달한다(display:none·visibility:hidden 금지).
 * jsdom은 미디어쿼리·cascade가 없어 소스 규칙만 고정한다(code-copy-css.test.ts와 같은 방식).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TOUCH_FIRST_QUERY } from '../../src/ui/no-auto-keyboard.js';

const css = readFileSync(fileURLToPath(new URL('../../src/features/conversation/conversation.css', import.meta.url)), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

/** `@media <query> { ... }` 블록 본문들(같은 쿼리가 여럿이면 이어 붙임). */
function mediaBodies(query: string): string {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const start = css.indexOf(`@media ${query} {`, from);
    if (start < 0) return out.join('\n');
    const open = css.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}' && (depth -= 1) === 0) {
        out.push(css.slice(open + 1, i));
        from = i;
        break;
      }
    }
  }
}
const ruleBody = (src: string, selector: string) =>
  [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => (m[1] ?? '').split(',').map((s) => s.trim()).includes(selector))
    .map((m) => m[2] ?? '')
    .join('\n');

const HIDE_ON_TOUCH = '.msg-item:focus-within .msg-sheet-trigger:not(:focus-visible)';

describe('메시지 액션 「메시지 작업」 터치 노출 CSS', () => {
  it('터치 우선 미디어에서 탭 포커스(:focus-within)는 sr-only로 되돌린다 — 44px min-height까지 0으로', () => {
    const touch = mediaBodies(TOUCH_FIRST_QUERY);
    const hide = ruleBody(touch, HIDE_ON_TOUCH);
    expect(hide).toMatch(/width:\s*1px/);
    expect(hide).toMatch(/height:\s*1px/);
    expect(hide).toMatch(/min-height:\s*0/);
    expect(hide).toMatch(/clip-path:\s*inset\(50%\)/);
    expect(hide).toMatch(/position:\s*absolute/);
  });

  it('키보드 포커스(:focus-visible)는 미디어와 무관하게 보인다', () => {
    const reveal = ruleBody(css, '.msg-item .msg-sheet-trigger:focus-visible');
    expect(reveal).toMatch(/clip-path:\s*none/);
    expect(reveal).toMatch(/min-height:\s*44px/);
  });

  it('어디서도 display:none·visibility:hidden으로 숨기지 않는다(접근성 트리 유지)', () => {
    const all = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => (m[1] ?? '').includes('.msg-sheet-trigger'));
    expect(all.length).toBeGreaterThan(0);
    for (const m of all) expect(m[2]).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });
});
