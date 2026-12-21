/**
 * 닫기 X 아이콘 버튼·환경설정 선택 탭 CSS(실제 캐스케이드, 2026-12-21 영환님 지시 「닫기 버튼은 모두 X 아이콘, 선택 탭 측면 막대 삭제」).
 * jsdom은 스타일시트 캐스케이드가 없어 앱이 CSS를 싣는 순서대로 소스를 읽고 최소 DOM에 걸리는 규칙의 승자를 직접 정한다
 * (status-board/css-cascade.ts — 선택자 문자열 검색 아님). 참고 출처: 일반 관념(닫기=X 관례, DESIGN_REFERENCE §6 아이콘 표).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cascaded, loadRules, type CascadeContext } from '../status-board/css-cascade.js';

interface Env {
  readonly width: number;
  readonly fine: boolean;
}
/** @media 머리를 폭·포인터에 대해 평가(쉼표 = 또는, and = 그리고). 모르는 조건(감소 동작·강제 색 등)은 거짓. */
function mediaFor(env: Env): NonNullable<CascadeContext['media']> {
  const cond = (c: string): boolean => {
    const m = /^\(\s*([\w-]+)\s*(:|<=|>=|<|>)\s*([\w.-]+?)(px)?\s*\)$/u.exec(c.trim());
    if (m === null) return false;
    const [, name, op, raw] = m;
    if (name === 'pointer') return raw === (env.fine ? 'fine' : 'coarse');
    if (name === 'hover') return raw === (env.fine ? 'hover' : 'none');
    if (name !== 'width') return false;
    const n = Number(raw);
    return op === '>' ? env.width > n : op === '<=' ? env.width <= n : op === '<' ? env.width < n : op === '>=' ? env.width >= n : false;
  };
  return (prelude) => {
    if (prelude.startsWith('@supports')) return false;
    const query = prelude.replace(/^@media\s+/u, '');
    return query.split(',').some((alt) => alt.split(/\s+and\s+/u).every(cond));
  };
}
const WIDE_FINE: Env = { width: 1280, fine: true };
const COMPACT_TOUCH: Env = { width: 390, fine: false };
const WIDE_COARSE: Env = { width: 1280, fine: false };

function shell(layout: 'compact' | 'wide') {
  const app = document.createElement('div');
  app.className = 'app-shell';
  app.dataset.layout = layout;
  document.body.append(app);
  return app;
}
/** .app-shell > .dialog-backdrop > .dialog > .dialog-header > button.dialog-close */
function dialogClose(layout: 'compact' | 'wide') {
  const backdrop = document.createElement('div');
  backdrop.className = 'dialog-backdrop';
  const dialog = document.createElement('div');
  dialog.className = 'dialog';
  const header = document.createElement('div');
  header.className = 'dialog-header';
  const button = document.createElement('button');
  button.className = 'dialog-close';
  header.append(button);
  dialog.append(header);
  backdrop.append(dialog);
  shell(layout).append(backdrop);
  return { header, button };
}
/** compact 화면 머리(.space-screen-header)·멤버 관리 화면(.member-admin-screen)의 닫기. */
function screenClose(container: 'space' | 'member-admin') {
  const app = shell('compact');
  const button = document.createElement('button');
  button.className = 'screen-close';
  if (container === 'space') {
    const section = document.createElement('section');
    section.className = 'space-screen';
    const header = document.createElement('header');
    header.className = 'space-screen-header';
    header.append(button);
    section.append(header);
    app.append(section);
  } else {
    const main = document.createElement('div');
    main.className = 'member-admin-screen';
    main.append(button);
    app.append(main);
  }
  return button;
}

afterEach(() => {
  document.body.replaceChildren();
});

const rules = loadRules();

describe('닫기 X 아이콘 버튼 CSS(스레드 X와 같은 규칙)', () => {
  for (const [name, mount] of [
    ['Dialog 머리 .dialog .dialog-close', () => dialogClose('compact').button],
    ['compact 공간 화면 머리', () => screenClose('space')],
    ['compact 멤버 관리 화면', () => screenClose('member-admin')],
  ] as const) {
    it(`${name}: 테두리 0·투명 면·--text-muted·--radius-lg·padding 0, 44×44(터치·compact)`, () => {
      const el = mount();
      const media = mediaFor(COMPACT_TOUCH);
      expect(cascaded(el, rules, 'border', { media })).toBe('0');
      expect(cascaded(el, rules, 'border-color', { media })).toBeUndefined();
      expect(cascaded(el, rules, 'background', { media })).toBe('transparent');
      expect(cascaded(el, rules, 'color', { media })).toBe('var(--text-muted)');
      expect(cascaded(el, rules, 'border-radius', { media })).toBe('var(--radius-lg)');
      expect(cascaded(el, rules, 'padding', { media })).toBe('0');
      expect(cascaded(el, rules, 'width', { media })).toBe('44px');
      expect(cascaded(el, rules, 'height', { media })).toBe('44px');
    });
  }

  it('Dialog 닫기: (pointer: fine) and (width > 640px)에서 36×36, 굵은 포인터 wide는 44×44', () => {
    const { button } = dialogClose('wide');
    expect(cascaded(button, rules, 'width', { media: mediaFor(WIDE_FINE) })).toBe('36px');
    expect(cascaded(button, rules, 'height', { media: mediaFor(WIDE_FINE) })).toBe('36px');
    expect(cascaded(button, rules, 'width', { media: mediaFor(WIDE_COARSE) })).toBe('44px');
    expect(cascaded(button, rules, 'height', { media: mediaFor(WIDE_COARSE) })).toBe('44px');
  });

  it('정밀 포인터 wide 36×36을 밀어 올리는 최소 크기·테두리 선언이 이기지 않는다(공통 버튼 min-height 44 누수 방지)', () => {
    const media = mediaFor(WIDE_FINE);
    const targets = [dialogClose('wide').button, screenClose('space'), screenClose('member-admin')];
    for (const el of targets) {
      for (const prop of ['min-height', 'min-block-size', 'min-width', 'min-inline-size', 'border-width', 'border-style', 'background-color']) {
        expect(cascaded(el, rules, prop, { media }), prop).toBeUndefined();
      }
    }
  });

  it('hover: 글자 --text, Dialog 안 면 --bg-hover-strong, 화면 머리 면 --bg-hover', () => {
    const { button } = dialogClose('wide');
    const media = mediaFor(WIDE_FINE);
    expect(cascaded(button, rules, 'color', { media, hover: [button] })).toBe('var(--text)');
    expect(cascaded(button, rules, 'background', { media, hover: [button] })).toBe('var(--bg-hover-strong)');
    const screenButton = screenClose('space');
    expect(cascaded(screenButton, rules, 'color', { media, hover: [screenButton] })).toBe('var(--text)');
    expect(cascaded(screenButton, rules, 'background', { media, hover: [screenButton] })).toBe('var(--bg-hover)');
  });

  it('Dialog 머리 최소 높이 44px — 닫기가 36px이어도 머리·환경설정 탭 위치가 줄지 않는다', () => {
    const { header } = dialogClose('wide');
    expect(cascaded(header, rules, 'min-block-size', { media: mediaFor(WIDE_FINE) })).toBe('44px');
  });

  it('문서 미리보기 머리 닫기: grid-area close 유지, nowrap 없음(글자 없는 아이콘)', () => {
    const section = document.createElement('section');
    section.className = 'doc-preview-split dialog-viewer';
    const header = document.createElement('div');
    header.className = 'dialog-header';
    const button = document.createElement('button');
    button.className = 'dialog-close';
    header.append(button);
    section.append(header);
    shell('wide').append(section);
    const media = mediaFor(WIDE_FINE);
    expect(cascaded(button, rules, 'grid-area', { media })).toBe('close');
    expect(cascaded(button, rules, 'white-space', { media })).toBeUndefined();
    expect(cascaded(button, rules, 'border', { media })).toBe('0');
    expect(cascaded(button, rules, 'width', { media })).toBe('36px');
  });
});

describe('환경설정 선택 탭: 측면·아래 막대 없음(면 + 굵기 700)', () => {
  for (const env of [WIDE_FINE, COMPACT_TOUCH]) {
    it(`폭 ${env.width}: 선택 탭 box-shadow 선언 없음`, () => {
      const tab = document.createElement('button');
      tab.className = 'preferences-tab';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', 'true');
      const tabs = document.createElement('div');
      tabs.className = 'preferences-tabs';
      tabs.append(tab);
      const dialog = document.createElement('div');
      dialog.className = 'dialog';
      dialog.append(tabs);
      shell(env.width > 640 ? 'wide' : 'compact').append(dialog);
      expect(cascaded(tab, rules, 'box-shadow', { media: mediaFor(env) })).toBeUndefined();
      expect(cascaded(tab, rules, 'background', { media: mediaFor(env) })).toBe('var(--bg-active)');
      expect(cascaded(tab, rules, 'font-weight', { media: mediaFor(env) })).toBe('700');
    });
  }
});
