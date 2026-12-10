// @vitest-environment node
/**
 * 「화면 맞춤」 HTML 렌더 방식(UI_STATES §2-21-5, D §6-7, DEV_DESIGN §6-8-4 맞춤 보기 성능 근거 — docprev-pinch): iframe을 1280 기준 폭으로 그려
 * `transform: scale(--doc-scale)`로 줄인다. CSS `zoom`으로 바꾸지 않는다 — iOS WebKit은 zoom된 iframe 안 미디어 쿼리를 축소 폭(≈386px)으로
 * 판정해 반응형 문서가 1280 레이아웃을 잃는다(iOS 26.5 시뮬레이터 실측, Chromium은 1280). jsdom은 CSS 미적용 — 규칙으로 본다.
 * 참고 출처: 영환님 iPhone 핀치 재로드 보고 2026-12-10.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../../src/features/conversation/attachments/doc-preview.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ');

/** 선택자 목록에 `sel`이 독립 항목으로 들어 있는 규칙 본문(미디어 쿼리 밖·안 모두). */
const rule = (sel: string) =>
  [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => (m[1] ?? '').split(',').some((s) => s.trim() === sel))
    .map((m) => m[2] ?? '')
    .join(';');

const FIT_FRAME = ".doc-preview-fit[data-fit='fit'] > .doc-preview-frame";

describe('FR-OPS-10 화면 맞춤 렌더 방식(docprev-pinch)', () => {
  it('맞춤 iframe: 기준 폭(--doc-fit-width)·높이 남은 높이/배율로 그리고 transform scale(--doc-scale)로 왼쪽 위 기준 축소', () => {
    const body = rule(FIT_FRAME);
    expect(body).toMatch(/width: var\(--doc-fit-width\)/);
    expect(body).toMatch(/height: calc\(100% \/ var\(--doc-scale\)\)/);
    expect(body).toMatch(/transform: scale\(var\(--doc-scale\)\)/);
    expect(body).toMatch(/transform-origin: top left/);
  });

  it('미리보기 스타일 어디에도 CSS zoom 없음(WebKit이 iframe 안 미디어 쿼리를 축소 폭으로 판정)', () => {
    expect(css).not.toMatch(/(^|[;{ ])zoom:/);
  });
});
