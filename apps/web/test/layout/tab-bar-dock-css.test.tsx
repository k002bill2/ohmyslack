/** 대화·스레드의 하단 바와 작성기 도크(UI_STATES §2-16-4): 숨김과 도크 여백이 늘 같은 조건으로 바뀐다 — 실제 스타일시트의 승자 선언. 참고 출처: 일반 관념. */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { rulesOf, winnerIn } from '../helpers/css-cascade.js';

afterEach(cleanup);

const RULES = rulesOf(['conversation/conversation.css', 'layout/layout.css', 'layout/refresh.css']);
const TOUCH = '@media (hover: none) and (pointer: coarse)';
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
  return winnerIn(RULES, el, props, { on })?.replace(/var\((--(?:bar-visibility|bar-delay|dock-end|composer-end))\)/gu, (_, name: string) => winnerIn(RULES, shell, [name], { on }) ?? `없음 ${name}`);
}
const state = ($: ReturnType<typeof mount>, on: readonly string[]) => ({
  bar: value($('.tab-bar'), ['visibility'], on),
  delay: value($('.tab-bar'), ['transition'], on),
  dock: value($('[data-composer]'), PADDING_BOTTOM, on),
  gap: value($('.composer'), MARGIN_BOTTOM, on),
});
const SHOWN = { bar: 'visible', dock: 'var(--bar-reserve)', gap: '0px' };
const HIDDEN = { bar: 'hidden', delay: 'visibility 0s 0s', dock: '0px', gap: 'calc(var(--space-3) + env(safe-area-inset-bottom))' };

describe.each(['main', 'thread'])('%s 작성기', (kind) => {
  it('쉬는 상태: 바 보임, 도크가 바 자리를 한 번만 비운다(안전 영역은 바에)', () => {
    const $ = mount({ kind });
    expect(state($, [NARROW])).toEqual({ ...SHOWN, delay: 'visibility 0s 0s' });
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
    expect(state($, [NARROW, TOUCH])).toEqual({ ...SHOWN, delay: 'visibility 0s 0s' });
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

  it('작성기·입력란이 없는 화면은 지연 0 — 「뒤로」 뒤 바의 링크가 바로 포커스를 받는다', () => {
    const $ = mount({ extra: 'checkbox' });
    expect(value($('.tab-bar'), ['transition'], [NARROW, TOUCH])).toBe('visibility 0s 0s');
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
