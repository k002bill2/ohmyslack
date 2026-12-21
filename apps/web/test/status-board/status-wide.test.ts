/** 진행 현황 카드 본문 전체 폭(STWIDE-AC-01–04, UI_STATES §2-24-23). 참고 출처: 일반 관념(칸반 보드). */
import { afterEach, describe, expect, it } from 'vitest';
import { cascaded, loadRules } from './css-cascade.js';

const BODY = `
<div class="status-view-bar"></div>
<div class="status-board-body">
  <div class="status-boards" id="boards"><section class="status-board-card" id="card"></section></div>
  <div class="status-empty" id="empty"></div>
  <div class="status-skeleton" id="skeleton"></div>
</div>`;
const el = (id: string): Element => document.getElementById(id)!;
const MAX_WIDTH = '96rem';

describe('진행 현황 카드 본문 전체 폭', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });
  const setup = () => {
    document.body.innerHTML = BODY;
    return loadRules();
  };

  it('STWIDE-AC-01 칸반 보기: .status-boards 48rem 상한 해제(캐스케이드 최종 승자 = 96rem 하나)', () => {
    const rules = setup();
    expect(cascaded(el('boards'), rules, 'max-inline-size')).toBe(MAX_WIDTH);
    expect(cascaded(el('boards'), rules, 'max-inline-size')).not.toBe('48rem');
  });

  it('STWIDE-AC-02 목록 보기: 보기별 분기 없이 같은 규칙(.status-boards)·카드는 열 전체 폭(상한 없음)', () => {
    const rules = setup();
    expect(cascaded(el('boards'), rules, 'max-inline-size')).toBe(MAX_WIDTH);
    expect(cascaded(el('card'), rules, 'max-inline-size')).toBeUndefined();
    expect(cascaded(el('card'), rules, 'inline-size')).toBeUndefined();
  });

  it('STWIDE-AC-03 빈·스켈레톤 상태: 카드와 같은 폭', () => {
    const rules = setup();
    for (const id of ['empty', 'skeleton']) expect(cascaded(el(id), rules, 'max-inline-size')).toBe(MAX_WIDTH);
  });

  it('STWIDE-AC-04 아주 넓은 화면 상한: 두 보기 공통 96rem, 전환 줄도 같은 상한(+좌우 패딩)이라 「목록/칸반」 버튼이 카드 오른쪽 끝에 맞음', () => {
    const rules = setup();
    expect(cascaded(el('boards'), rules, 'max-inline-size')).toBe(MAX_WIDTH);
    expect(cascaded(document.querySelector('.status-view-bar')!, rules, 'max-inline-size')).toBe(`calc(${MAX_WIDTH} + 2 * var(--space-6))`);
  });
});
