// @vitest-environment node
/**
 * composer-polish(2026-12-17 영환님 결정 alt-A + A1 예외): 작성기 카드는 연한 테두리(--border-subtle)를 쓰고,
 * 쉬는 상태 식별은 placeholder(--text-muted)·포커스 시 accent 테두리 + 2px 링이 보완한다(DESIGN_REFERENCE §2-3 4항 예외).
 * jsdom은 레이아웃이 없어 소스 규칙만 고정한다.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string) =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const conversation = read('../../src/features/conversation/conversation.css');
const refresh = read('../../src/features/layout/refresh.css');
/** 같은 선택자 규칙이 여럿이면 마지막(캐스케이드 승자). */
const ruleIn = (src: string, selector: string) =>
  [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => (m[1] ?? '').trim() === selector).at(-1)?.[2] ?? '';
/** 같은 조건의 @media 블록 본문을 모두 이어 붙인다(중첩 한 단계). */
const mediaBody = (src: string, query: string) => {
  const head = `@media ${query} {`;
  const bodies: string[] = [];
  for (let start = src.indexOf(head); start >= 0; start = src.indexOf(head, start + 1)) {
    const open = start + head.length - 1;
    let depth = 0;
    for (let i = open; i < src.length; i += 1) {
      if (src[i] === '{') depth += 1;
      if (src[i] === '}') depth -= 1;
      if (depth === 0) {
        bodies.push(src.slice(open + 1, i));
        break;
      }
    }
  }
  return bodies.join('\n');
};

describe('작성기 카드 테두리(A1 예외)', () => {
  it('쉬는 상태 테두리는 장식선 1px --border-subtle — border를 선언한 마지막 .composer 규칙(카드)', () => {
    const card = [...conversation.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => (m[1] ?? '').trim() === '.composer' && /(^|;)\s*border:/.test(m[2] ?? ''))
      .at(-1)?.[2];
    expect(card).toContain('border: 1px solid var(--border-subtle)');
  });
  it('보완 단서 유지: 포커스 시 --accent-solid 테두리 + 2px 링(offset 2px)', () => {
    expect(ruleIn(conversation, '.composer:focus-within')).toContain('border-color: var(--accent-solid)');
    const ring = ruleIn(conversation, '.composer:has(.composer-input:focus-visible)');
    expect(ring).toContain('outline: 2px solid var(--focus-ring)');
    expect(ring).toContain('outline-offset: 2px');
  });
  it('placeholder는 --text-muted(4.5:1 이상) — 스레드 작성기 포함 모든 작성기', () => {
    expect(ruleIn(conversation, '.composer .composer-input::placeholder')).toContain('color: var(--text-muted)');
  });
});

describe('작성기 간격·전송 버튼(wide·medium)', () => {
  it('wide·medium 패딩 12/12/8/12 — 입력·칩·도구 시작선 일치', () => {
    expect(ruleIn(refresh, ".app-shell:not([data-layout='compact']) .composer")).toContain(
      'padding: var(--space-3) var(--space-3) var(--space-2);',
    );
  });
  it('정밀 포인터 전송 버튼은 .btn min-height 44를 덮어 36×36 정사각', () => {
    const send = ruleIn(mediaBody(refresh, '(pointer: fine) and (width > 640px)'), '.composer .composer-send');
    expect(send).toContain('height: 36px');
    expect(send).toContain('min-height: 36px');
  });
});
