// @vitest-environment node
/**
 * QA11 P3: 「새 글」·저장 목록 로딩 스켈레톤이 보이지 않고 목록 aria-busy가 없었다(UI_STATES §2-1 CMP-17, §2-16-6, §2-18-5).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const baseRaw = read('../../src/ui/base.css');
const base = strip(baseRaw);
const layout = strip(read('../../src/features/layout/layout.css'));

/** 최상위 `.skeleton` 단독 선택자 규칙 본문. */
function skeletonRule(src: string): string {
  const m = /(?:^|\})\s*\.skeleton\s*\{([^}]*)\}/.exec(src);
  return m?.[1] ?? '';
}

describe('FR-MSG-14 공용 Skeleton 스타일(CMP-17)', () => {
  it('.skeleton은 토큰 배경·반경을 갖는다(투명 아님)', () => {
    const body = skeletonRule(base);
    expect(body).toMatch(/background(?:-color)?:\s*var\(--bg-[a-z-]+\)/);
    expect(body).toMatch(/border-radius:\s*var\(--radius-[a-z0-9]+\)/);
  });
  it('움직임 줄이기면 애니메이션이 멈춘다', () => {
    expect(skeletonRule(base)).toMatch(/animation:/);
    const reduced = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\})\s*\}/g;
    const blocks = [...base.matchAll(reduced)].map((m) => m[1] ?? '');
    expect(blocks.some((b) => /\.skeleton\s*\{[^}]*animation:\s*none/.test(b))).toBe(true);
  });
  // 같은 명시도면 로드 순서가 뒤인 base.css가 기능 CSS(.saved-skeleton 88px·여백)를 덮어썼다(브라우저 실측) — 크기 규칙은 명시도 0.
  it('줄·행 크기 규칙은 :where()로 명시도 0(기능 CSS가 덮어쓸 수 있다)', () => {
    for (const cls of ['skeleton-stack', 'skeleton-line', 'skeleton-row']) expect(base).toMatch(new RegExp(`:where\\(\\.${cls}\\)`));
    expect(base).not.toMatch(/(?:^|\})\s*\.skeleton-(?:stack|line|row)\s*\{/);
  });
  // QA14 P1·P3: 사이드바 스켈레톤은 .space-item 규칙을 그대로 쓴다 — 추정 여백 규칙 없음, li에서도 버튼과 같은 상자 크기 계산.
  it('사이드바 스켈레톤 전용 여백 규칙이 없고 .space-item은 border-box(li·button 같은 폭)', () => {
    expect(layout).not.toMatch(/\.sidebar-skeleton\s*\{/);
    const m = /(?:^|\})\s*\.space-item\s*\{([^}]*)\}/.exec(layout);
    expect(m?.[1] ?? '').toMatch(/box-sizing:\s*border-box/);
  });
  it('base.css 주석에 「44px = .space-item·.member-row」 틀린 전제가 없다', () => {
    expect(baseRaw).not.toMatch(/\.space-item·\.member-row 44px/);
  });
  // QA12 확인 필요 1: 크기 규칙이 없으면 높이 0으로 안 보인다 — 줄·행 모양 클래스는 높이를 갖는다.
  it.each(['skeleton-line', 'skeleton-row'])('.%s는 높이를 갖는다(0 아님)', (cls) => {
    const m = new RegExp(`(?:^|\\})\\s*(?::where\\()?\\.${cls}\\)?\\s*\\{([^}]*)\\}`).exec(base);
    expect(m?.[1] ?? '').toMatch(/(?:^|;|\s)(?:min-)?height:\s*(?!0\b)[^;]+/);
  });
});
