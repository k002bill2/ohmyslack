/** compact에서 화면을 끌어도 하단 바가 움직이지 않는 CSS 조건(UI_STATES §2-16-4): 뷰포트 고정·문서 잠금·스크롤 상자 가두기. 참고 출처: 일반 관념. */
import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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
  /** compact에 없는 상자, 또는 가두면 바깥 목록·시트로 이어지던 스크롤이 끊기는 안쪽 상자. */
  const EXEMPT = ['.thread-wide', '.thread-medium', '.sidebar > .rail-bundles', '.rail-flyout-body', '.composer .composer-input', '.reaction-grid'];

  it('모두 overscroll-behavior-y를 가둔다(예외는 위 목록뿐)', () => {
    const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/features');
    const sheets = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'));
    expect(sheets.length).toBeGreaterThan(10);
    expect(readFeature(sheets[0]!)).not.toBe('');
    const rules = rulesOf(sheets);
    const contained = new Set(rules.filter((r) => /overscroll-behavior(?:-y)?:\s*contain/u.test(r.body)).flatMap((r) => splitList(r.selector)));
    const boxes = rules.filter((r) => /(?:^|[;\s])overflow(?:-y)?:\s*(?:auto|scroll)/u.test(r.body)).flatMap((r) => splitList(r.selector));
    expect(boxes).toContain('.saved-body');
    expect(boxes.filter((s) => !contained.has(s)).sort()).toEqual([...EXEMPT].sort());
  });

  it('본문 작성기 입력은 바깥에 스크롤 상자가 없어 가둔다', () => {
    const rules = rulesOf(['conversation/conversation.css']);
    render(<><div data-composer="main"><div className="composer"><textarea className="composer-input" /></div></div><div data-composer="thread"><div className="composer"><textarea className="composer-input" /></div></div></>);
    const [main, thread] = [...document.querySelectorAll('textarea')];
    expect(winnerIn(rules, main!, ['overscroll-behavior-y'])).toBe('contain');
    expect(winnerIn(rules, thread!, ['overscroll-behavior-y'])).toBeUndefined();
  });
});
