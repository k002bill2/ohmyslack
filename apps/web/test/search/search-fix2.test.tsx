/** search-web-fix2 회귀(QA r2 D1·D2·D3, 리뷰 P3-1). 레이아웃 수치는 jsdom이 못 재므로 CSS 구조로 고정. 참고 출처: 일반 관념(메신저 메시지 검색). */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(existsSync(p) ? p : `apps/web/${p}`, 'utf8');
const css = read('src/features/search/search.css');
/** 줄 첫머리에서 시작하는 규칙만(다른 셀렉터의 꼬리와 혼동 금지). */
const ruleOf = (text: string, selector: string) => {
  const at = text.indexOf(`\n${selector}`);
  return at < 0 ? '' : (text.slice(at + 1).split('}')[0] ?? '');
};


describe('QA r2 D1 (AC-36) 머리·본문 열 폭 일치 — 고전 스크롤바에서도 같은 거터', () => {
  it('본문 스크롤 영역은 scrollbar-gutter: stable(결과 유무와 무관하게 거터 예약)', () => {
    expect(ruleOf(css, '.search-page-body {')).toContain('scrollbar-gutter: stable');
  });

  it('머리는 overflow visible 그대로(드롭다운 클립 조상 0) + 같은 거터를 예약하는 ::after 쌍둥이(overflow hidden·scrollbar-gutter: stable·flex none), 열은 남은 폭', () => {
    const head = ruleOf(css, '.search-page-head {');
    expect(head).toContain('overflow: visible');
    expect(head).toContain('display: flex');
    const twin = ruleOf(css, '.search-page-head::after {');
    expect(twin).toContain("content: ''");
    expect(twin).toContain('overflow: hidden');
    expect(twin).toContain('scrollbar-gutter: stable');
    expect(twin).toContain('flex: none');
    const col = ruleOf(css, '.search-page-head > .search-page-col {');
    expect(col).toContain('flex: 1 1 auto');
    expect(col).toContain('min-width: 0');
  });
});

