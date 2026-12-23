/** compact에서 화면을 끌어도 하단 바가 움직이지 않는 CSS 조건(UI_STATES §2-16-4): 뷰포트 고정·문서 잠금·스크롤 상자 가두기. 참고 출처: 일반 관념. */
import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { STILL_SELECTOR } from '../../src/features/layout/drag-guard.js';
import { TOUCH_FIRST_QUERY } from '../../src/ui/no-auto-keyboard.js';
import { readFeature, rulesOf, splitList, winnerIn } from '../helpers/css-cascade.js';

afterEach(cleanup);

const RULES = rulesOf(['layout/layout.css', 'layout/refresh.css']);
const ROOT_LOCK = { overflow: 'hidden', 'overscroll-behavior': 'none' };

describe('바', () => {
  const at = (props: readonly string[], on: readonly string[] = []) => winnerIn(RULES, document.querySelector('.tab-bar')!, props, { on });

  it('뷰포트에 고정하고, 셸 여백이 대신 세던 좌우 안전 영역을 직접 센다', () => {
    render(<div className="app-shell" data-layout="compact"><nav className="tab-bar" /></div>);
    expect(at(['position'])).toBe('fixed');
    expect(at(['z-index'])).toBe('3');
    for (const on of [[], ['@media (width < 16rem)']]) {
      expect(at(['margin', 'margin-inline'], on)).toBe('env(safe-area-inset-left) env(safe-area-inset-right)');
    }
  });

  it('고정 기준을 바꾸는 선언이 셸에 없다', () => {
    render(<div className="app-shell" data-layout="compact" />);
    const shell = document.querySelector('.app-shell')!;
    for (const prop of ['transform', 'translate', 'scale', 'rotate', 'filter', 'backdrop-filter', 'perspective', 'contain', 'container-type', 'will-change', 'content-visibility']) {
      expect(winnerIn(RULES, shell, [prop])).toBeUndefined();
    }
  });
});

describe('문서 잠금', () => {
  const root = () => Object.fromEntries(Object.keys(ROOT_LOCK).map((p) => [p, winnerIn(RULES, document.documentElement, [p])]));

  it('compact 셸이 있는 동안만 html을 잠근다', () => {
    const view = render(<div className="app-shell" data-layout="compact" />);
    expect(root()).toEqual(ROOT_LOCK);
    view.rerender(<div className="app-shell" data-layout="medium" />);
    expect(root()).toEqual({ overflow: undefined, 'overscroll-behavior': undefined });
    view.rerender(<main className="login" />);
    expect(root()).toEqual({ overflow: undefined, 'overscroll-behavior': undefined });
  });
});

describe('세로 스크롤 상자', () => {
  const COMPACT = "html:has(.app-shell[data-layout='compact']) ";
  const BASE = ['.conversation-pane > .message-list', '.thread-panel'];
  const sheets = readdirSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/features'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'));
  const all = rulesOf(sheets);
  /** compact 규칙의 :is(…) 인자를 낱개 선택자로 편다. */
  const each = (selector: string) => {
    const inner = selector.startsWith(`${COMPACT}:is(`) ? selector.slice(COMPACT.length + 4, -1) : null;
    return inner === null ? splitList(selector) : splitList(inner);
  };
  /** compact에 없는 상자, 또는 가두면 바깥 목록·시트로 이어지던 스크롤이 끊기는 안쪽 상자. */
  const EXEMPT = ['.thread-wide', '.thread-medium', '.sidebar > .rail-bundles', '.rail-flyout-body', '.composer .composer-input', '.mention-picker', '.reaction-grid'];

  it('모두 overscroll-behavior-y를 가둔다(예외는 위 목록뿐)', () => {
    expect(sheets.length).toBeGreaterThan(10);
    expect(readFeature(sheets[0]!)).not.toBe('');
    const contained = new Set(all.filter((r) => /overscroll-behavior(?:-y)?:\s*contain/u.test(r.body)).flatMap((r) => each(r.selector)));
    const boxes = all.filter((r) => /(?:^|[;\s])overflow(?:-y)?:\s*(?:auto|scroll)/u.test(r.body)).flatMap((r) => splitList(r.selector));
    expect(boxes).toContain('.saved-body');
    expect(boxes.filter((s) => !contained.has(s)).sort()).toEqual([...EXEMPT].sort());
  });

  const screen = (layout: string) => (
    <>
      <div className="app-shell" data-layout={layout}>
        <nav className="sidebar"><ul className="space-list" /></nav>
        <div className="saved-body" />
        {['main', 'thread'].map((kind) => (
          <div key={kind} data-composer={kind}>
            <div className="composer">
              <textarea className="composer-input" />
              <div className="mention-picker" />
            </div>
          </div>
        ))}
      </div>
      <div className="dialog" />
    </>
  );
  const at = (selector: string) => winnerIn(all, document.querySelector(selector)!, ['overscroll-behavior', 'overscroll-behavior-y']);
  const CONTAINED = ['.sidebar > .space-list', '.saved-body', "[data-composer='main'] .composer-input", "[data-composer='main'] .mention-picker", 'body .dialog'];

  it('본문 작성기의 입력·멘션 후보와 셸 밖 Dialog까지 가두고, 스레드 작성기는 답글 목록으로 이어 준다', () => {
    render(screen('compact'));
    for (const selector of CONTAINED) expect([selector, at(selector)]).toEqual([selector, 'contain']);
    expect(at("[data-composer='thread'] .composer-input")).toBeUndefined();
    expect(at("[data-composer='thread'] .mention-picker")).toBeUndefined();
  });

  it('641px 이상에는 아무것도 더하지 않는다', () => {
    render(screen('medium'));
    for (const selector of CONTAINED) expect([selector, at(selector)]).toEqual([selector, undefined]);
    const elsewhere = all.filter((r) => r.body.includes('overscroll-behavior') && !r.selector.startsWith(COMPACT.trim()));
    expect(elsewhere.map((r) => r.selector).sort()).toEqual(BASE);
  });
});

describe('처음부터 이동을 막는 영역(touch-action)', () => {
  const TOUCH = [`@media ${TOUCH_FIRST_QUERY}`];
  const rules = rulesOf(['search/search.css', 'conversation/conversation.css', 'layout/layout.css', 'layout/refresh.css']);
  const screen = (layout: string) => (
    <div className="app-shell" data-layout={layout}>
      <header className="sidebar-header" />
      <div className="sidebar-tools" />
      <div className="search-page-head">
        <div className="search-field"><button className="search-back" /><input className="search-input" /></div>
        <h1 className="search-title" />
        <div className="search-summary"><div className="search-filter-chips" /><span className="search-count" /><div className="search-sort" /></div>
      </div>
      <main className="conversation-pane">
        <header className="conversation-header" />
        <p className="composer-notice" />
        <div data-composer="main"><textarea /></div>
      </main>
      <aside className="thread-panel"><div className="thread-header" /><div data-composer="thread" /></aside>
      <nav className="tab-bar" />
    </div>
  );
  const still = (on: readonly string[] = TOUCH) =>
    Object.fromEntries(STILL.map((s) => [s, winnerIn(rules, document.querySelector(s)!, ['touch-action'], { on })]));
  const STILL = splitList(STILL_SELECTOR);
  const every = (value: string | undefined) => Object.fromEntries(STILL.map((s) => [s, value]));
  afterEach(() => document.documentElement.removeAttribute('data-zoomed'));

  it('터치 compact의 바·머리·본문 작성기는 확대만 허용한다', () => {
    const view = render(screen('compact'));
    expect(STILL).toContain('.tab-bar');
    expect(still()).toEqual(every('pinch-zoom'));
    expect(still([])).toEqual(every(undefined));
    view.rerender(screen('medium'));
    expect(still()).toEqual(every(undefined));
  });

  it('입력 중(키보드)이거나 확대한 동안은 푼다', () => {
    render(screen('compact'));
    for (const field of document.querySelectorAll<HTMLElement>('input, textarea')) {
      field.focus();
      expect(still()).toEqual(every(undefined));
      field.blur();
    }
    expect(still()).toEqual(every('pinch-zoom'));
    document.documentElement.toggleAttribute('data-zoomed', true);
    expect(still()).toEqual(every(undefined));
  });

  it('검색 입력칸의 조상과 스크롤 패널 안의 머리·작성기에는 걸지 않는다', () => {
    render(screen('compact'));
    for (let el: Element | null = document.querySelector('.search-input'); el !== null; el = el.parentElement) {
      expect(winnerIn(rules, el, ['touch-action'], { on: TOUCH })).toBeUndefined();
    }
    for (const s of ['.thread-header', "[data-composer='thread']"]) expect(winnerIn(rules, document.querySelector(s)!, ['touch-action'], { on: TOUCH })).toBeUndefined();
  });
});
