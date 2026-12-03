// @vitest-environment node
/**
 * UI_STATES §2-15-2 「본문을 가리지 않는 규칙」 1번 고정: 떠 있는 툴바·기본 배치 메시지 메뉴는 --msg-toolbar-shift만큼 내려온다.
 * 우클릭 좌표 배치([data-at='pointer'])는 그대로. jsdom은 cascade가 없어 소스 규칙을 **적용 순서**대로 모아
 * 같은 선택자·같은 미디어의 마지막 선언(= 특이도가 같을 때 이기는 값)을 단언한다.
 * 순서: conversation.css(features/conversation/index.ts) → refresh.css(AppShell.tsx 마지막 import, R4 덮어쓰기).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const conversation = strip(read('../../src/features/conversation/conversation.css'));
const refresh = strip(read('../../src/features/layout/refresh.css'));
const appShell = read('../../src/features/layout/AppShell.tsx');

interface Rule {
  readonly media: string;
  readonly selectors: readonly string[];
  readonly body: string;
}
/** 최상위 규칙과 한 단계 @media 안 규칙을 소스 순서대로. */
function rules(src: string): Rule[] {
  const out: Rule[] = [];
  let i = 0;
  const walk = (end: number, media: string) => {
    while (i < end) {
      const open = src.indexOf('{', i);
      if (open < 0 || open >= end) break;
      const prelude = src.slice(i, open).trim();
      if (prelude.startsWith('@media')) {
        let depth = 1;
        let j = open + 1;
        while (depth > 0) {
          depth += src[j] === '{' ? 1 : src[j] === '}' ? -1 : 0;
          j++;
        }
        i = open + 1;
        walk(j - 1, prelude.replace(/\s+/g, ' '));
        i = j;
        continue;
      }
      const close = src.indexOf('}', open);
      out.push({ media, selectors: prelude.split(',').map((s) => s.trim()), body: src.slice(open + 1, close) });
      i = close + 1;
    }
  };
  walk(src.length, '');
  return out;
}
const cascade = [...rules(conversation), ...rules(refresh)];
/** 같은 미디어·선택자에서 마지막으로 선언된 속성 값. */
function last(media: string, selector: string, prop: string): string | undefined {
  let value: string | undefined;
  for (const r of cascade) {
    if (r.media !== media || !r.selectors.includes(selector)) continue;
    for (const m of r.body.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'g'))) value = m[1]?.trim();
  }
  return value;
}
const HOVER = '@media (hover: hover) and (width > 640px)';

describe('툴바 고정 CSS(적용 순서 기준)', () => {
  it('refresh.css는 conversation 기능 CSS보다 나중에 import된다(이 테스트의 cascade 순서 전제)', () => {
    const conv = appShell.indexOf("from '../conversation'");
    const ref = appShell.indexOf("import './refresh.css'");
    expect(conv).toBeGreaterThan(-1);
    expect(ref).toBeGreaterThan(conv);
  });
  it('hover 툴바의 실효 top에 --msg-toolbar-shift가 들어가고, 간격 운반자 scroll-margin-top = --space-1', () => {
    expect(last(HOVER, '.msg-item .msg-toolbar', 'top')).toContain('var(--msg-toolbar-shift, 0px)');
    expect(last(HOVER, '.msg-item .msg-toolbar', 'scroll-margin-top')).toBe('var(--space-1)');
  });
  it('메시지 메뉴 기본 배치·위로 뒤집기의 실효 값도 같은 변수, 우클릭 좌표 규칙은 불변', () => {
    expect(last('', '.msg-menu', 'top')).toBe('calc(var(--space-6) + var(--msg-toolbar-shift, 0px))');
    expect(last('', ".msg-menu[data-flip='up']", 'bottom')).toBe('calc(100% - var(--space-2) - var(--msg-toolbar-shift, 0px))');
    expect(last('', ".msg-menu[data-at='pointer']", 'top')).toBe('var(--msg-menu-y)');
    expect(last('', ".msg-menu[data-flip='up'][data-at='pointer']", 'bottom')).toBe('calc(100% - var(--msg-menu-y))');
  });
});
