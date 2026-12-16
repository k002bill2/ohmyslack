/**
 * 진행 현황 접힘 버튼 테두리(STBOARD-AC-29 개정, 2026-12-13): 장식 윤곽 --border-subtle.
 * jsdom은 스타일시트 캐스케이드가 없어, 앱이 CSS를 싣는 순서대로 소스를 읽고 최소 DOM에 걸리는 규칙만 골라
 * 특이도 → 소스 순서로 이긴 선언을 직접 정한다(compact-placeholder-css.test.ts와 같은 방식, 새 의존성 없음). 참고 출처: 일반 관념.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CSS_ORDER, SRC, cascaded, cssFiles, loadRules, rulesOf } from './css-cascade.js';

/** 최소 DOM: nav.sidebar > .status-layer > button.status-layer-toggle. */
function mount() {
  const nav = document.createElement('nav');
  nav.className = 'sidebar';
  const layer = document.createElement('section');
  layer.className = 'status-layer';
  const button = document.createElement('button');
  button.className = 'status-layer-toggle';
  layer.append(button);
  nav.append(layer);
  document.body.append(nav);
  return button;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('진행 현황 접힘 버튼 테두리 CSS(실제 캐스케이드)', () => {
  it('CSS_ORDER는 src의 모든 CSS 파일을 담는다(새 파일이 순서 밖에서 덮지 못하게)', () => {
    expect([...cssFiles(SRC)].sort()).toEqual([...CSS_ORDER].sort());
  });

  it('STBOARD-AC-29: 이긴 border는 1px solid var(--border-subtle), border-color가 덮으면 같은 값', () => {
    const button = mount();
    const rules = loadRules();
    expect(cascaded(button, rules, 'border')).toBe('1px solid var(--border-subtle)');
    const color = cascaded(button, rules, 'border-color');
    if (color !== undefined) expect(color).toBe('var(--border-subtle)');
  });

  it('계산기 자체 점검: 같은 본문 뒤 선언·더 구체적인 선택자가 이긴다', () => {
    const button = mount();
    const rules = (...css: string[]) => rulesOf(css);
    expect(cascaded(button, rules('.status-layer-toggle { border: 1px solid var(--border-subtle); border: 1px solid var(--border); }'), 'border')).toBe('1px solid var(--border)');
    expect(cascaded(button, rules('.status-layer-toggle.status-layer-toggle { border-color: var(--border); }', '.status-layer-toggle { border-color: var(--border-subtle); }'), 'border-color')).toBe('var(--border)');
  });
});
