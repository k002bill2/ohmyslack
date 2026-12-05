// @vitest-environment node
/**
 * UI_STATES §2-15-2: 폭 > 640px(터치 태블릿)에서 액션 시트는 가운데 고정 폭, compact는 전체 폭.
 * jsdom은 cascade를 계산하지 않아 소스 규칙·선언 순서를 고정한다. refresh.css가 conversation.css 뒤에 import되므로
 * 같은 셀렉터 재선언이 거기 없어야 conversation.css의 규칙이 마지막 선언이다.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const conversation = read('../../src/features/conversation/conversation.css');
const refresh = read('../../src/features/layout/refresh.css');
const layout = read('../../src/features/layout/layout.css');

/** prelude 뒤 첫 블록의 본문(중첩 포함). */
function blockAfter(src: string, from: number): string {
  const open = src.indexOf('{', from);
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}' && (depth -= 1) === 0) return src.slice(open + 1, i);
  }
  throw new Error('블록 끝 없음');
}
const decl = (body: string, selector: string) => {
  const at = body.indexOf(selector + ' {');
  if (at < 0) throw new Error(`셀렉터 없음: ${selector}`);
  return blockAfter(body, at);
};

const SHEET = '.dialog:has(> .msg-action-sheet)';
const BACKDROP = '.dialog-backdrop:has(.msg-action-sheet)';

describe('액션 시트 폭', () => {
  it('compact(기본): 전체 폭 + 아래쪽 둥근 모서리 없음', () => {
    const base = decl(conversation, SHEET);
    expect(base).toMatch(/width:\s*100%/);
    expect(base).toMatch(/border-radius:\s*var\(--radius-2xl\) var\(--radius-2xl\) 0 0/);
    expect(decl(conversation, BACKDROP)).toMatch(/place-items:\s*end stretch/);
  });

  it('폭 > 640px: 가운데 고정 폭(min(30rem, …)) + 아래 가운데 정렬, 기본 규칙보다 뒤에 선언', () => {
    const at = conversation.indexOf('@media (width > 640px) {', conversation.indexOf(SHEET + ' {'));
    expect(at).toBeGreaterThan(0);
    const media = blockAfter(conversation, at);
    expect(decl(media, SHEET)).toMatch(/inline-size:\s*min\(30rem, calc\(100vw - 4 \* var\(--space-6\)\)\)/);
    expect(decl(media, SHEET)).toMatch(/width:\s*auto/);
    expect(decl(media, BACKDROP)).toMatch(/place-items:\s*end center/);
  });

  it('뒤에 import되는 refresh.css·layout.css가 시트 셀렉터를 재선언하지 않는다(마지막 선언 보장)', () => {
    expect(refresh).not.toContain('msg-action-sheet');
    expect(layout).not.toContain('msg-action-sheet');
  });
});
