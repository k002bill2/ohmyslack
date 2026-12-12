// @vitest-environment node
/**
 * 사이드바 폴더 2차 CSS 계약(FOLDER2-04). 실렌더 측정(99+·↳+배지, 1280·900)은 ego-browser QA 이관 — 여기서는 규칙 구조만 고정한다.
 * 참고 출처: 일반 관념(사이드바 사용자 정의 섹션).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../src/features/layout/refresh.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const fine = css.slice(css.indexOf('@media (pointer: fine) and (width > 640px) {\n  .space-folder-title'));
/** 단독 선택자 규칙(쉼표 묶음 제외) 중 position을 가진 것 — 덮는 면 규칙. */
const coverRule = () => Array.from(fine.matchAll(/\n {2}\.space-row-menu \{([^}]*)\}/g), (m) => m[1]!).find((b) => b.includes('position')) ?? '';

describe('FOLDER2-04 채널 행 「⋯」 덮는 면', () => {
  it('FOLDER2-04 덮는 면은 행 높이 전체(top 0·bottom 0, 이동 변환 없음)·행 모서리 --radius-md·오른쪽 끝 0', () => {
    const rule = coverRule();
    expect(rule).toMatch(/position:\s*absolute;/);
    expect(rule).toMatch(/top:\s*0;/);
    expect(rule).toMatch(/bottom:\s*0;/);
    expect(rule).toMatch(/inset-inline-end:\s*0;/);
    expect(rule).toMatch(/border-radius:\s*var\(--radius-md\);/);
    expect(rule).not.toMatch(/transform/);
  });

  it('FOLDER2-04 「⋯」가 보이는 동안 배지·↳는 opacity 0(자리 유지 — 레이아웃 이동 0, display·visibility 아님)', () => {
    expect(fine).toMatch(/li:hover > \.space-item:has\(~ \.space-row-menu\) > :is\(\.unread-badge, \.thread-dot\),\s*\.space-list > li:focus-within > \.space-item:has\(~ \.space-row-menu\) > :is\(\.unread-badge, \.thread-dot\)\s*\{\s*opacity:\s*0;\s*\}/);
  });
});

/** 선택자 그대로의 규칙 본문(마지막 선언). */
const ruleBody = (selector: string) => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Array.from(fine.matchAll(new RegExp(`\n {2}${esc} \\{([^}]*)\\}`, 'g')), (m) => m[1]!).at(-1) ?? '';
};

describe('FOLDER2-07 채널 행 「⋯」 배경 = 행의 현재 배경(새 토큰 0)', () => {
  it('FOLDER2-07 덮는 면 기본 = 투명(포커스만), hover 행 = --bg-hover, 선택 행 = 선택 배경 --accent-bg(hover보다 뒤 — 선택이 이김)', () => {
    expect(coverRule()).toMatch(/background:\s*transparent;/);
    expect(coverRule()).not.toMatch(/--bg-hover/);
    const hover = '.space-list > li:hover > .space-row-menu';
    const selected = '.space-list > li > .space-selected ~ .space-row-menu';
    expect(ruleBody(hover)).toMatch(/background:\s*var\(--bg-hover\);/);
    expect(ruleBody(selected)).toMatch(/background:\s*var\(--accent-bg\);/);
    expect(fine.lastIndexOf(`\n  ${selected} {`)).toBeGreaterThan(fine.lastIndexOf(`\n  ${hover} {`));
  });
});
