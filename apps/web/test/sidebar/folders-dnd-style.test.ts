// @vitest-environment node
/**
 * 사이드바 끌기 표시 CSS 계약(UI_STATES §2-22-16-3, DND-AC-15·16·18·19 구조 단언). 실렌더 측정(rect·대비·390 폭)은 ego-browser QA 이관.
 * 참고 출처: 일반 관념(사이드바 사용자 정의 섹션).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../src/features/layout/refresh.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** 선택자 목록에 `needle`이 든 규칙 본문들. */
const rules = (needle: string) => Array.from(css.matchAll(/([^{}]+)\{([^}]*)\}/g)).filter((m) => m[1]!.includes(needle)).map((m) => m[2]!);
const one = (needle: string) => rules(needle).join('\n');
const DND_SELECTORS = ["[data-dnd='source']", "[data-dnd-target='true']", '.sidebar-drag-ghost', '.sidebar-drop-line'];

describe('사이드바 끌기 표시 CSS DND-AC', () => {
  it('DND-AC-15 고스트·삽입선 = position:fixed + pointer-events:none, 삽입선 2px --accent-solid, 소스·대상은 outline만(상자 크기 변화 0)', () => {
    for (const sel of ['.sidebar-drag-ghost', '.sidebar-drop-line']) {
      expect(one(sel)).toMatch(/position:\s*fixed;/);
      expect(one(sel)).toMatch(/pointer-events:\s*none;/);
    }
    expect(one('.sidebar-drop-line')).toMatch(/height:\s*2px;/);
    expect(one('.sidebar-drop-line')).toMatch(/background:\s*var\(--accent-solid\);/);
    for (const sel of ["[data-dnd='source']", "[data-dnd-target='true']"]) expect(one(sel)).not.toMatch(/(^|\s)(border|margin|padding|height|width)\s*:/);
  });

  it('DND-AC-16 대상 = 2px 점선 --accent-solid on --bg-hover, 소스 = 1px 점선 --border on --bg-hover(투명도 0), 선택 행은 실선 그대로', () => {
    const target = one("[data-dnd-target='true']");
    expect(target).toMatch(/outline:\s*2px dashed var\(--accent-solid\);/);
    expect(target).toMatch(/background:\s*var\(--bg-hover\);/);
    const source = one("[data-dnd='source']");
    expect(source).toMatch(/outline:\s*1px dashed var\(--border\);/);
    expect(source).toMatch(/background:\s*var\(--bg-hover\);/);
    expect(source).not.toMatch(/opacity/);
    expect(rules('.space-selected').join('\n')).not.toMatch(/dashed/);
  });

  it('DND-AC-18 끌기 표시 규칙에 transition·animation 0(reduced-motion에서도 다른 점 없음)', () => {
    for (const sel of DND_SELECTORS) expect(one(sel)).not.toMatch(/transition|animation/);
  });

  it('DND-AC-19 고스트 폭 상한 = 소스 행 폭(--dnd-w), 높이 = 소스 행 높이(--dnd-h), 뷰포트 안으로 고정', () => {
    const ghost = one('.sidebar-drag-ghost');
    expect(ghost).toMatch(/max-width:\s*var\(--dnd-w\);/);
    expect(ghost).toMatch(/height:\s*var\(--dnd-h\);/);
    expect(ghost).toMatch(/left:\s*min\(/);
  });

  it('DND-FIX-01 compact 고스트(data-fill=row) 폭 = 소스 행 폭(width: --dnd-w), 테두리·안쪽 여백 포함(border-box)', () => {
    expect(rules(".sidebar-drag-ghost[data-fill='row']").join('\n')).toMatch(/(^|[\s;])width:\s*var\(--dnd-w\);/);
    expect(one('.sidebar-drag-ghost')).toMatch(/box-sizing:\s*border-box;/);
  });
});
