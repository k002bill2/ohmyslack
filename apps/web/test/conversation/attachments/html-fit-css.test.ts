// @vitest-environment node
/**
 * 「화면 맞춤」(1280 iframe + transform scale) 삭제 고정(UI_STATES §2-21-5, ADR-005 §7 D1-a — docprev-snap): iOS에서 축소 전 1280 폭 레이어가
 * 기기 배율²로 래스터돼 메모리로 뷰어가 강제 종료됐다(스파이크 IOSurface z=3 720 MB). 좁은 화면 「전체 보기」는 서버 페이지 PNG라 미리보기
 * 스타일 어디에도 iframe 축소 변형이 다시 들어오지 않게 규칙으로 본다(jsdom은 CSS 미적용). CSS zoom도 금지(WebKit이 iframe 안 미디어 쿼리를 축소 폭으로 판정).
 * 참고 출처: 영환님 iPhone 강제 종료 보고 2026-12-10, docprev-snap 스파이크.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../../src/features/conversation/attachments/doc-preview.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ');

describe('FR-OPS-10 화면 맞춤 삭제(docprev-snap)', () => {
  it('미리보기 스타일에 transform 축소·맞춤 사용자 정의 속성·맞춤 래퍼 없음', () => {
    expect(css).not.toMatch(/transform: ?scale|transform-origin/);
    expect(css).not.toMatch(/--doc-scale|--doc-fit-width/);
    expect(css).not.toMatch(/\.doc-preview-fit\b/);
  });

  it('미리보기 스타일 어디에도 CSS zoom 없음(WebKit이 iframe 안 미디어 쿼리를 축소 폭으로 판정)', () => {
    expect(css).not.toMatch(/(^|[;{ ])zoom:/);
  });
});
