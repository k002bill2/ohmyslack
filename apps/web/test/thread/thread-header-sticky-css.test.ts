/**
 * 스레드 머리 상단 고정(thread-header-sticky, 실기기: iPhone 홈 화면 앱에서 알림으로 연 스레드가 대상 답글로 스크롤되면 「뒤로」가 화면 밖).
 * jsdom은 스타일시트 캐스케이드가 없어 앱이 CSS를 싣는 순서대로 소스를 읽고 최소 DOM에 걸리는 규칙의 승자를 직접 정한다
 * (status-board/css-cascade.ts). 참고 출처: 실기기 캡처(iPhone 홈 화면 앱, 스레드 아래로 스크롤 시 머리 사라짐).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cascaded, loadRules, type CascadeContext } from '../status-board/css-cascade.js';

interface Env {
  readonly width: number;
  readonly fine: boolean;
}
/** @media 머리를 폭·포인터에 대해 평가(쉼표 = 또는, and = 그리고). 모르는 조건(감소 동작 등)은 거짓. */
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

type Variant = 'compact' | 'medium' | 'wide';
const ENV: Record<Variant, Env> = {
  compact: { width: 390, fine: false },
  medium: { width: 800, fine: true },
  wide: { width: 1280, fine: true },
};
const VARIANTS: readonly Variant[] = ['compact', 'medium', 'wide'];

/** ThreadPanel 최소 DOM: .app-shell[data-layout] > .thread-panel.thread-<variant> > .thread-header + p.message-anchor-notice + ul.thread-replies > li.msg-item > .msg-toolbar */
function mount(variant: Variant) {
  const shell = document.createElement('div');
  shell.className = 'app-shell';
  shell.dataset.layout = variant;
  const panel = document.createElement('aside');
  panel.className = `thread-panel thread-${variant}`;
  const header = document.createElement('div');
  header.className = 'thread-header';
  const notice = document.createElement('p');
  notice.className = 'message-anchor-notice';
  const replies = document.createElement('ul');
  replies.className = 'thread-replies';
  const item = document.createElement('li');
  item.className = 'msg-item';
  const toolbar = document.createElement('div');
  toolbar.className = 'msg-toolbar';
  item.append(toolbar);
  replies.append(item);
  panel.append(header, notice, replies);
  shell.append(panel);
  document.body.append(shell);
  return { panel, header, notice, item, toolbar };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('스레드 머리 상단 고정(thread-header-sticky)', () => {
  for (const variant of VARIANTS) {
    it(`THS-AC1 ${variant}: .thread-panel .thread-header는 sticky·top 0·불투명 --bg-app·z-index 2(작성기 도크와 같은 층)`, () => {
      const { header } = mount(variant);
      const rules = loadRules();
      const ctx = { media: mediaFor(ENV[variant]) };
      expect(cascaded(header, rules, 'position', ctx)).toBe('sticky');
      expect(cascaded(header, rules, 'top', ctx)).toBe('0');
      expect(cascaded(header, rules, 'background', ctx)).toBe('var(--bg-app)');
      expect(cascaded(header, rules, 'z-index', ctx)).toBe('2');
    });
  }

  it('THS-AC1: 분할 미리보기가 아니면 머리 높이(min-block-size)는 정하지 않는다 — 기존 머리 높이 그대로', () => {
    for (const variant of VARIANTS) {
      const { header } = mount(variant);
      expect(cascaded(header, loadRules(), 'min-block-size', { media: mediaFor(ENV[variant]) })).toBeUndefined();
      document.body.replaceChildren();
    }
  });

  for (const variant of VARIANTS) {
    it(`THS-AC2 ${variant}: 패널 scroll-padding-top = 머리 높이 변수 — 대상 답글 스크롤(scrollIntoView)이 머리에 가려지지 않는다`, () => {
      const { panel } = mount(variant);
      const rules = loadRules();
      const ctx = { media: mediaFor(ENV[variant]) };
      expect(cascaded(panel, rules, '--thread-header-h', ctx)).toBe('calc(2 * var(--space-3) + 44px)');
      expect(cascaded(panel, rules, 'scroll-padding-top', ctx)).toBe('var(--thread-header-h)');
    });
  }

  it('THS-AC2: 알림 대상 없음 안내(sticky)는 머리 바로 아래에 붙는다 — 머리(z-index 2) 밑에 가려지지 않게', () => {
    for (const variant of VARIANTS) {
      const { notice } = mount(variant);
      const ctx = { media: mediaFor(ENV[variant]) };
      expect(cascaded(notice, loadRules(), 'position', ctx)).toBe('sticky');
      expect(cascaded(notice, loadRules(), 'top', ctx)).toBe('var(--thread-header-h)');
      document.body.replaceChildren();
    }
  });

  it('THS-AC4 medium: 상단 안전 영역은 카드 위치(inset)로 — 스크롤러 padding-top 0이라 sticky 머리(top 0)가 상태 표시줄 안전 영역으로 올라가지 않는다', () => {
    const { panel, header } = mount('medium');
    const rules = loadRules();
    const ctx = { media: mediaFor(ENV.medium) };
    // 안전 영역 0이면 카드 위·아래 = --space-3 그대로(기존 위치 불변).
    expect(cascaded(panel, rules, 'inset-block', ctx)).toBe('calc(var(--space-3) + env(safe-area-inset-top)) var(--space-3)');
    expect(cascaded(panel, rules, 'padding-top', ctx)).toBe('0');
    expect(cascaded(header, rules, 'top', ctx)).toBe('0');
  });

  it('THS-AC2: 답글 hover 도구 막대 고정(use-toolbar-pin)의 보이는 위쪽 = 머리 아래 + --space-1', () => {
    for (const variant of ['medium', 'wide'] as const) {
      const { toolbar } = mount(variant);
      expect(cascaded(toolbar, loadRules(), 'scroll-margin-top', { media: mediaFor(ENV[variant]) })).toBe(
        'calc(var(--thread-header-h) + var(--space-1))',
      );
      document.body.replaceChildren();
    }
  });
});
