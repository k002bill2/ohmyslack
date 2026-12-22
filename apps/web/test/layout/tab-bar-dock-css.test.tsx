/** 대화·스레드의 하단 바와 작성기 도크(UI_STATES §2-16-4): 숨김과 도크 여백이 늘 같은 조건으로 바뀐다 — 실제 스타일시트의 승자 선언. 참고 출처: 일반 관념. */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { rulesOf, winnerIn } from '../helpers/css-cascade.js';

afterEach(cleanup);

const RULES = rulesOf(['conversation/conversation.css', 'layout/layout.css', 'search/search.css', 'layout/refresh.css']);
const TOUCH = '@media (hover: none) and (pointer: coarse)';
const FINE = '@media (pointer: fine)';
const NARROW = '@media (width <= 640px)';
const MARGIN_BOTTOM = ['margin', 'margin-bottom', 'margin-block', 'margin-block-end'];
const PADDING_BOTTOM = ['padding', 'padding-bottom', 'padding-block', 'padding-block-end'];

function mount({ layout = 'compact', kind = 'main', extra = null as 'search' | 'checkbox' | null } = {}) {
  render(
    <div className="app-shell" data-layout={layout}>
      {extra === null ? (
        <main className={kind === 'main' ? 'conversation-pane' : 'thread-panel'}>
          <div data-composer={kind}>
            <div className="composer">
              <textarea className="composer-input" />
              <button type="button">첨부</button>
            </div>
          </div>
        </main>
      ) : <main className="conversation-pane saved-pane"><input type={extra} /></main>}
      <nav className="tab-bar"><a href="/saved">저장</a></nav>
    </div>,
  );
  return (s: string) => document.querySelector<HTMLElement>(s)!;
}
/** var()를 셸의 승자 값으로 한 번 푼다. */
function value(el: Element, props: readonly string[], on: readonly string[]): string | undefined {
  const shell = document.querySelector('.app-shell')!;
  return winnerIn(RULES, el, props, { on })?.replace(/var\((--(?:bar-visibility|bar-transition|bar-opacity|bar-hit|dock-end|composer-end))\)/gu, (_, name: string) => winnerIn(RULES, shell, [name], { on }) ?? `없음 ${name}`);
}
const state = ($: ReturnType<typeof mount>, on: readonly string[]) => ({
  bar: value($('.tab-bar'), ['visibility'], on),
  delay: value($('.tab-bar'), ['transition'], on),
  dock: value($('[data-composer]'), PADDING_BOTTOM, on),
  gap: value($('.composer'), MARGIN_BOTTOM, on),
});
const SHOWN = { bar: 'visible', dock: 'var(--bar-reserve)', gap: '0px' };
const HIDDEN = { bar: 'hidden', delay: 'none', dock: '0px', gap: 'calc(var(--space-3) + env(safe-area-inset-bottom))' };

describe.each(['main', 'thread'])('%s 작성기', (kind) => {
  it('쉬는 상태: 바 보임, 도크가 바 자리를 한 번만 비운다(안전 영역은 바에)', () => {
    const $ = mount({ kind });
    expect(state($, [NARROW])).toEqual({ ...SHOWN, delay: 'none' });
    expect(state($, [NARROW, TOUCH])).toEqual({ ...SHOWN, delay: 'visibility 0s 200ms' });
  });

  it('터치 기기에서 입력 중: 바 숨김 + 도크 여백 0 + 작성기가 안전 영역을 진다', () => {
    const $ = mount({ kind });
    $('textarea').focus();
    expect(state($, [NARROW, TOUCH])).toEqual(HIDDEN);
    // 마우스를 쓰는 좁은 창에서는 숨기지 않는다.
    expect(state($, [NARROW])).toMatchObject(SHOWN);
  });

  it('외장 키보드로 작성기 버튼에 있으면 바가 바로 보이고(지연 0) 도크도 비운다', () => {
    const $ = mount({ kind });
    $('button').focus();
    expect($('button').matches(':focus-visible')).toBe(true);
    expect(state($, [NARROW, TOUCH])).toEqual({ ...SHOWN, delay: 'none' });
  });
});

/** 검색 화면(입력란이 있다)에 필터 팝업 또는 검색 드롭다운을 연다. */
function mountSearch(open: 'date' | 'list' | 'dropdown' | null) {
  render(
    <div className="app-shell" data-layout="compact">
      <main className="conversation-pane search-screen">
        <div className="search-field">
          <input type="search" />
          {open === 'dropdown' && <ul className="search-dropdown" />}
        </div>
        <div className="search-filter-slot">
          <div className="search-filter-chips" />
          {open === 'date' && <div className="search-filter-pop"><input type="radio" /><button type="submit">적용</button></div>}
          {open === 'list' && <div className="search-filter-pop"><input type="text" className="search-filter-find" /><ul className="search-filter-list" tabIndex={0} /></div>}
        </div>
      </main>
      <nav className="tab-bar"><a href="/saved">저장</a></nav>
    </div>,
  );
  const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
  const at = (on: readonly string[]) => ({
    bar: value($('.tab-bar'), ['visibility'], on),
    transition: value($('.tab-bar'), ['transition'], on),
    opacity: value($('.tab-bar'), ['opacity'], on),
    hit: value($('.tab-bar'), ['pointer-events'], on),
  });
  return { $, at };
}

describe('검색 필터 팝업·드롭다운이 열린 동안', () => {
  const GONE = { bar: 'hidden', transition: 'none' };
  /** Tab은 닿지만 보이지도 눌리지도 않는다. */
  const REACHABLE = { bar: 'visible', transition: 'none', opacity: '0', hit: 'none' };

  it.each(['date', 'list', 'dropdown'] as const)('%s: 터치·마우스 모두 바로 숨긴다', (open) => {
    const { at } = mountSearch(open);
    expect(at([NARROW, TOUCH])).toMatchObject(GONE);
    expect(at([NARROW, FINE])).toMatchObject(GONE);
  });

  it('닫히면 터치는 600ms 뒤에(팝업은 누르는 순간 닫힌다 — 느린 탭 밑으로도 들어오지 않게), 마우스는 바로 보인다', () => {
    const { at } = mountSearch(null);
    expect(at([NARROW, TOUCH])).toEqual({ bar: 'visible', transition: 'visibility 0s 600ms', opacity: '1', hit: 'auto' });
    expect(at([NARROW, FINE])).toEqual({ bar: 'visible', transition: 'none', opacity: '1', hit: 'auto' });
  });

  it('외장 키보드로 「적용」에 있으면 다음 Tab이 바에 닿되, 버튼을 덮거나 가로채지 않는다', () => {
    const { $, at } = mountSearch('date');
    $('.search-filter-pop button').focus();
    expect(at([NARROW, TOUCH])).toEqual(REACHABLE);
    expect(at([NARROW, FINE])).toEqual(REACHABLE);
  });

  it('넘쳐서 Tab이 멈추는 선택 목록에 있어도 다음 Tab이 바에 닿는다', () => {
    const { $, at } = mountSearch('list');
    $('.search-filter-list').focus();
    expect(at([NARROW, TOUCH])).toEqual(REACHABLE);
    expect(at([NARROW, FINE])).toEqual(REACHABLE);
  });

  it('찾기 입력: 마우스 창에서는 다음 Tab이 바에 닿고, 터치에서는 입력 중 규칙대로 숨는다', () => {
    const { $, at } = mountSearch('list');
    $('.search-filter-find').focus();
    expect(at([NARROW, FINE])).toEqual(REACHABLE);
    expect(at([NARROW, TOUCH])).toMatchObject(GONE);
  });
});

describe('그 밖의 입력', () => {
  const bar = ($: ReturnType<typeof mount>) => value($('.tab-bar'), ['visibility'], [NARROW, TOUCH]);
  it('검색 입력란 포커스 = 숨김, 체크박스는 아니다', () => {
    let $ = mount({ extra: 'search' });
    $('input').focus();
    expect(bar($)).toBe('hidden');
    cleanup();
    $ = mount({ extra: 'checkbox' });
    $('input').focus();
    expect(bar($)).toBe('visible');
  });

  it('작성기·입력란이 없는 화면은 전환 없음 — 돌던 200ms 전환도 취소돼 「뒤로」 뒤 바의 링크가 바로 포커스를 받는다', () => {
    const $ = mount({ extra: 'checkbox' });
    expect(value($('.tab-bar'), ['transition'], [NARROW, TOUCH])).toBe('none');
  });

  it('잠긴 DM 안내(도크 밖)도 바 자리를 비운다', () => {
    const { container } = render(<div className="app-shell" data-layout="compact"><main className="conversation-pane"><p className="composer-notice" /></main></div>);
    expect(winnerIn(RULES, container.querySelector('.composer-notice')!, MARGIN_BOTTOM, { on: [NARROW, TOUCH] })).toBe('var(--bar-reserve)');
  });

  it('잠긴 DM 스레드 안내(도크 안)는 자리를 두 번 세지 않는다', () => {
    const { container } = render(<div className="app-shell" data-layout="compact"><section className="thread-panel"><div data-composer="thread"><p className="composer-notice" /></div></section></div>);
    expect(value(container.querySelector('.composer-notice')!, MARGIN_BOTTOM, [NARROW, TOUCH])).toBe('0px');
  });

  it.each(['wide', 'medium'])('%s: 도크·작성기 여백은 그대로', (layout) => {
    const $ = mount({ layout });
    $('textarea').focus();
    expect(winnerIn(RULES, $('[data-composer]'), PADDING_BOTTOM, { on: [TOUCH] })).toBeUndefined();
    expect(winnerIn(RULES, $('.composer'), MARGIN_BOTTOM, { on: [TOUCH] })).not.toContain('--composer-end');
  });

  it(':has() 안에 :has()를 넣지 않는다(규칙 전체가 무효가 된다)', () => {
    const inner = (text: string): string[] => [...text.matchAll(/:has\(/gu)].map((m) => {
      let depth = 0;
      for (let i = m.index + 4; i < text.length; i += 1) {
        if (text[i] === '(') depth += 1;
        if (text[i] === ')' && (depth -= 1) === 0) return text.slice(m.index + 5, i);
      }
      return '';
    });
    expect(RULES.flatMap((r) => inner(r.selector)).filter((arg) => arg.includes(':has('))).toEqual([]);
  });
});
