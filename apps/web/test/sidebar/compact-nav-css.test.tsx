/**
 * compact 하단 바·작업 줄·머리 톱니 CSS(UI_STATES §2-16-4): 실제 Sidebar·TabBar DOM에 실제 스타일시트의 승자 선언을 계산한다(명시도 → import 순서, @media 조건 반영).
 * jsdom은 선택자 매칭만 쓴다. 참고 출처: 일반 관념.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Account } from '../../src/data';
import { Sidebar, TabBar } from '../../src/features/sidebar';
import { readFeature as read, rulesOf, winnerIn } from '../helpers/css-cascade.js';
import { ch } from './folders-harness.js';

afterEach(cleanup);

/** 앱이 싣는 순서(아래 첫 테스트가 import 문으로 확인). */
const RULES = rulesOf(['layout/layout.css', 'status-board/status-board.css', 'layout/refresh.css']);
const FINE_WIDE = '@media (pointer: fine) and (width > 640px)';
const GLASS = '@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))';
const OPAQUE = '@media (prefers-reduced-transparency: reduce), (forced-colors: active)';
const FORCED = '@media (forced-colors: active)';
const LARGE_TEXT = '@media (width < 16rem)';
const HALO = '0 0 2px var(--bg-elevated), 0 0 3px var(--bg-elevated), 0 0 3px var(--bg-elevated)';
const winner = (el: Element, props: readonly string[], fineWide = false) => winnerIn(RULES, el, props, { on: fineWide ? [FINE_WIDE] : [] });
const PADDING = ['padding', 'padding-inline', 'padding-block', 'padding-left', 'padding-right', 'padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'padding-block-start', 'padding-block-end'];
/** 한 변에 영향을 주는 단축·개별 속성 묶음. 따로 조회하면 덮어쓰기를 놓친다. */
const PADDING_BOTTOM = ['padding', 'padding-bottom', 'padding-block', 'padding-block-end'];
const MARGIN_BOTTOM = ['margin', 'margin-bottom', 'margin-block', 'margin-block-end'];
const MARGIN_TOP = ['margin', 'margin-top', 'margin-block', 'margin-block-start'];
const MARGIN_LEFT = ['margin', 'margin-left', 'margin-inline', 'margin-inline-start'];
const MARGIN_RIGHT = ['margin', 'margin-right', 'margin-inline', 'margin-inline-end'];
const BORDER_TOP = ['border', 'border-top', 'border-width', 'border-style', 'border-color', 'border-block', 'border-block-start', 'border-top-width', 'border-top-style', 'border-top-color'];
const BORDER = ['border', 'border-width', 'border-style', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-block', 'border-inline'];
const BACKGROUND = ['background', 'background-color', 'background-image'];
const FONT_SIZE = ['font', 'font-size'];
const GRID_AREA = ['grid-area', 'grid-row', 'grid-column', 'grid-row-start', 'grid-row-end', 'grid-column-start', 'grid-column-end'];
const GAP = ['gap', 'row-gap', 'column-gap'];
const FLEX = ['flex', 'flex-grow', 'flex-shrink', 'flex-basis'];
const OUTLINE = ['outline', 'outline-width', 'outline-style', 'outline-color'];

const noop = () => undefined;
const nav = {
  spaces: [{ ...ch(1, '기획'), unreadCount: 3 }],
  onOpenSearch: noop,
  onOpenSaved: noop,
  onOpenUnreads: noop,
  onOpenReminders: noop,
  onOpenStatus: noop,
  statusSummary: { open: 2, alert: 1 },
};
const sidebar = (compact: boolean) => (
  <Sidebar
    {...nav}
    selectedId={null}
    collapsed={false}
    compact={compact}
    onSelect={noop}
    account={{ id: 'u1', displayName: '오너', role: 'owner' } as Account}
    onBrowseChannels={noop}
    onStartDm={noop}
    onCreateChannel={noop}
    onOpenPreferences={noop}
  />
);
function mount(where: 'compact' | 'underlay' | 'wide') {
  render(
    <div className="app-shell" data-layout={where === 'wide' ? 'wide' : 'compact'}>
      {where === 'underlay' ? <div className="edge-underlay">{sidebar(true)}</div> : sidebar(where === 'compact')}
      {where !== 'wide' && <TabBar {...nav} searchCurrent />}
    </div>,
  );
  const one = (s: string) => document.querySelector(s)!;
  return { row: one('.sidebar-actions'), links: [...document.querySelectorAll('.sidebar-actions > a')], header: one('.sidebar-header'), one };
}

describe('compact 하단 바 CSS', () => {
  it('스타일시트 순서: layout.css가 AppShell보다 먼저, refresh.css는 AppShell의 마지막 import', () => {
    const imports = (path: string) => [...read(path).matchAll(/^(?:import|export)\b[^;]*?'([^']+)';/gmu)].map((m) => m[1]);
    const index = imports('layout/index.ts');
    expect(index.indexOf('./layout.css')).toBe(0);
    expect(index).toContain('./AppShell.js');
    const shell = imports('layout/AppShell.tsx');
    expect(shell.at(-1)).toBe('./refresh.css');
    expect(shell).toContain('../status-board');
  });

  it('하단 바 = 셸 위에 뜬 면(절대 배치·둥근 테두리·그림자), 셸이 배치 기준', () => {
    const { one } = mount('compact');
    const bar = one('.tab-bar');
    expect(winner(one('.app-shell'), ['position'])).toBe('relative');
    expect(winner(bar, ['position'])).toBe('absolute');
    expect(winner(bar, ['bottom'])).toBe('var(--bar-bottom)');
    expect(winner(bar, ['inset-inline'])).toBe('var(--space-3)');
    expect(winner(bar, ['grid-row'])).toBe('1 / -1');
    expect(winner(bar, ['grid-column'])).toBe('1 / -1');
    expect(winner(bar, PADDING)).toBe('var(--space-1)');
    expect(winner(bar, BORDER)).toBe('1px solid var(--border-subtle)');
    // 상한 32px: 글자 100%(높이 57.6px)에서는 알약, 200%에서는 모서리가 라벨을 깎지 않는다.
    expect(winner(bar, ['border-radius'])).toBe('32px');
    expect(winner(bar, ['box-shadow'])).toBe('var(--shadow-float)');
  });

  it('유리 면: 기본 불투명, 흐림 지원이면 40% + 6px(두 속성), 투명도 줄이기·고대비면 다시 불투명', () => {
    const bar = mount('compact').one('.tab-bar');
    const at = (on: readonly string[]) => [BACKGROUND, ['backdrop-filter'], ['-webkit-backdrop-filter']].map((props) => winnerIn(RULES, bar, props, { on }));
    expect(at([])).toEqual(['var(--bg-elevated)', undefined, undefined]);
    expect(at([GLASS])).toEqual(['color-mix(in srgb, var(--bg-elevated) 40%, transparent)', 'blur(6px)', 'blur(6px)']);
    expect(at([GLASS, OPAQUE])).toEqual(['var(--bg-elevated)', 'none', 'none']);
    expect(at([OPAQUE])).toEqual(['var(--bg-elevated)', 'none', 'none']);
  });

  it.each(['compact', 'underlay'] as const)('%s: 칸 줄 = 5등분 한 줄·자체 면과 여백 0, 칸 5개 = 글리프 위·라벨 아래', (where) => {
    const { row, links, one } = mount(where);
    expect(winner(row, ['display'])).toBe('grid');
    expect(winner(row, ['grid-template-columns', 'grid-template', 'grid'])).toBe('repeat(5, minmax(0, 1fr))');
    expect(winner(row, GAP)).toBe('0');
    expect(row.classList.contains('sidebar-bar')).toBe(true);
    expect(winner(row, PADDING)).toBe('0');
    expect(winner(row, MARGIN_TOP)).toBeUndefined();
    expect(winner(row, BORDER_TOP)).toBeUndefined();
    expect(winner(row, BACKGROUND)).toBeUndefined();
    expect(winner(row, ['order'])).toBeUndefined();
    expect(links).toHaveLength(5);
    for (const link of links) {
      expect(winner(link, ['display'])).toBe('grid');
      expect(winner(link, ['min-height'])).toBe('44px');
      expect(winner(link, PADDING)).toBe('var(--space-1) 0');
      expect(winner(link, FONT_SIZE)).toBe('var(--text-xs)');
      expect(winner(link.querySelector('svg')!, ['width'])).toBe('1.25rem');
      const label = link.querySelector('.sidebar-saved-text')!;
      expect(winner(label, GRID_AREA)).toBe('2 / 1 / auto / -1');
      expect(winner(label, ['white-space'])).toBe('normal');
      expect(winner(label, ['overflow-wrap'])).toBe('anywhere');
    }
    expect(winner(one('.sidebar-search-glyph'), ['color'])).toBe('inherit');
  });

  it('지금 칸: 면 없이 라벨 아래 16×3px --text 선 + 굵은 라벨, 다른 칸은 선 0', () => {
    const { links } = mount('compact');
    const [now, other] = [links[0]!, links[1]!];
    const line = (el: Element, props: readonly string[]) => winnerIn(RULES, el, props, { pseudo: '::before' });
    expect(now.getAttribute('aria-current')).toBe('page');
    expect(winner(now, BACKGROUND)).toBe('none');
    expect(winner(now, ['position'])).toBe('relative');
    expect(winner(now.querySelector('.sidebar-saved-text')!, ['font-weight'])).toBe('700');
    expect(line(now, BACKGROUND)).toBe('var(--text)');
    expect(line(now, ['top', 'inset', 'inset-block', 'inset-block-start'])).toBeUndefined();
    expect(line(now, ['bottom'])).toBe('-1px');
    expect(line(now, ['left'])).toBe('calc(50% - var(--space-2))');
    expect(line(now, ['width'])).toBe('var(--space-4)');
    expect(line(now, ['height'])).toBe('3px');
    expect(line(other, ['content'])).toBeUndefined();
    expect(winnerIn(RULES, now, BACKGROUND, { pseudo: '::before', on: [GLASS, OPAQUE, FORCED] })).toBe('CanvasText');
  });

  it.each(['compact', 'underlay'] as const)('%s: 칸 반경은 바 안쪽 곡선, 라벨 500 · 라벨과 글리프에 면색 후광', (where) => {
    const { links } = mount(where);
    for (const link of links) {
      expect(winner(link, ['border-radius'])).toBe('calc(32px - var(--space-1))');
      const label = link.querySelector('.sidebar-saved-text')!;
      expect(winner(label, ['font', 'font-weight'])).toBe(link.hasAttribute('aria-current') ? '700' : '500');
      expect(winner(label, ['text-shadow'])).toBe(HALO);
      expect(winner(link.querySelector('svg')!, ['filter'])).toBe('drop-shadow(0 0 2px var(--bg-elevated)) drop-shadow(0 0 2px var(--bg-elevated))');
    }
  });

  it.each(['medium', 'wide'])('%s: 바 모양이 새지 않는다(면·흐림·반경·후광·현재 선·링)', (layout) => {
    render(<div className="app-shell" data-layout={layout}>{sidebar(false)}<TabBar {...nav} searchCurrent /></div>);
    const on = [FINE_WIDE, GLASS, LARGE_TEXT];
    const at = (el: Element, props: readonly string[], pseudo?: '::before') => winnerIn(RULES, el, props, pseudo === undefined ? { on } : { on, pseudo });
    const bar = document.querySelector('.tab-bar')!;
    for (const props of [BACKGROUND, ['backdrop-filter'], ['-webkit-backdrop-filter'], ['border-radius'], ['inset-inline'], PADDING, ['box-shadow']]) expect(at(bar, props)).toBeUndefined();
    const links = [...document.querySelectorAll<HTMLElement>('.sidebar-saved:is(a)')];
    expect(links).toHaveLength(10);
    for (const link of links) {
      link.focus();
      expect(link.matches(':focus-visible')).toBe(true);
      expect(at(link, ['border-radius'])).toBe('var(--radius-md)');
      expect(at(link, ['box-shadow'])).toBeUndefined();
      expect(at(link, ['content'], '::before')).toBeUndefined();
      expect(at(link.querySelector('.sidebar-saved-text')!, ['text-shadow'])).toBeUndefined();
      expect(at(link.querySelector('.sidebar-saved-text')!, ['font-weight'])).toBeUndefined();
      expect(at(link.querySelector('svg')!, ['filter'])).toBeUndefined();
    }
  });

  it('큰 글자: 배지가 있는 칸은 글리프 대신 배지가 가운데, 배지 없는 칸의 글리프는 남는다', () => {
    const { links, one } = mount('compact');
    const big = (el: Element, props: readonly string[]) => winnerIn(RULES, el, props, { on: [LARGE_TEXT] });
    for (const link of links) {
      const badge = link.querySelector('.unread-badge');
      expect(big(link.querySelector(':scope > :is(svg, .sidebar-search-glyph, .sidebar-status-glyph)')!, ['display']) === 'none').toBe(badge !== null);
      if (badge !== null) expect([big(badge, GRID_AREA), big(badge, ['justify-self'])]).toEqual(['1 / 1 / auto / -1', 'center']);
    }
    // 바 좌우·안쪽은 글자와 함께 커지지 않는 px, 배지는 여백 0(포커스가 와도) — 「!99+」가 옆 칸으로 넘치지 않는다.
    expect(big(one('.tab-bar'), ['inset-inline'])).toBe('8px');
    expect(big(one('.tab-bar'), PADDING)).toBe('4px');
    for (const badge of document.querySelectorAll('.tab-bar .unread-badge')) {
      for (const focused of [false, true]) {
        if (focused) badge.parentElement!.focus();
        expect(badge.parentElement!.matches(':focus-visible')).toBe(focused);
        expect([big(badge, MARGIN_LEFT), big(badge, MARGIN_RIGHT), big(badge, ['padding', 'padding-inline', 'padding-left', 'padding-right'])]).toEqual(['0', '0', '0']);
      }
    }
  });

  it.each(['space-sections', 'saved-body', 'search-page-body', 'space-screen', 'member-admin-screen', 'left-channel-notice'])('.%s: 끝 여백 = 바 자리 + --space-2, 포커스 스크롤 여백도 같다, wide에는 없다', (name) => {
    const want = 'calc(var(--bar-reserve) + var(--space-2))';
    for (const layout of ['compact', 'wide']) {
      const { container, unmount } = render(<div className="app-shell" data-layout={layout}><div className="sidebar"><div className={name} /></div></div>);
      const box = container.querySelector(`.${name}`)!;
      expect(winner(box, PADDING_BOTTOM) === want).toBe(layout === 'compact');
      expect(winner(box, ['scroll-padding-bottom'])).toBe(layout === 'compact' ? want : undefined);
      unmount();
    }
  });

  it.each(['compact', 'underlay'] as const)('%s: 배지는 글리프 오른쪽 2px·--text-xs, 강조 배지 색은 그대로', (where) => {
    mount(where);
    const badges = [...document.querySelectorAll('.sidebar-actions .unread-badge')];
    expect(badges).toHaveLength(2);
    for (const badge of badges) {
      expect(winner(badge.parentElement!.querySelector(':scope > :is(svg, .sidebar-search-glyph, .sidebar-status-glyph)')!, GRID_AREA)).toBe('1 / 2');
      expect(winner(badge, GRID_AREA)).toBe('1 / 3');
      expect(winner(badge, MARGIN_LEFT)).toBe('2px');
      expect(winner(badge, FONT_SIZE)).toBe('var(--text-xs)');
    }
    expect(winner(badges[1]!, BACKGROUND)).toBe('var(--danger-strong)');
  });

  it.each(['compact', 'underlay'] as const)('%s: 아래 안전 영역은 바에 한 번만', (where) => {
    const { one } = mount(where);
    const safe = [one('.app-shell'), ...document.querySelectorAll('.app-shell *')].filter((el) => [PADDING_BOTTOM, MARGIN_BOTTOM, ['bottom'], ['inset']].some((props) => winner(el, props)?.includes('safe-area-inset-bottom')));
    expect(safe).toEqual([]);
    // 바의 bottom(--bar-bottom)이 max()로 한 번만 읽는다. 끝 여백은 그 변수를 거쳐 따라온다.
    expect(winner(one('.tab-bar'), ['bottom'])).toBe('var(--bar-bottom)');
    expect(winner(one('.app-shell'), ['--bar-bottom'])).toBe('max(var(--space-2), env(safe-area-inset-bottom))');
    expect(winner(one('.app-shell'), ['--bar-reserve'])).toBe('calc(var(--bar-h) + var(--bar-bottom) + var(--space-2))');
  });

  it.each(['compact', 'underlay'] as const)('%s: 머리 여백·톱니 오른쪽 끝, 작업 줄은 왼쪽부터, 버튼은 모두 44×44·UA 면·테두리 없음', (where) => {
    const { header, one } = mount(where);
    expect(winner(header, PADDING)).toBe('var(--space-2) var(--space-1) var(--space-1) var(--space-4)');
    expect(winner(header, ['flex-wrap', 'flex-flow'])).toBeUndefined();
    const end = one('.sidebar-header-end');
    expect(winner(end, ['display'])).toBe('flex');
    expect(winner(end, MARGIN_LEFT)).toBe('auto');
    // 톱니가 늦게 나타나도 머리 높이가 변하지 않는다.
    expect(winner(end, ['min-height'])).toBe('44px');
    const tools = one('.sidebar-tools');
    expect(winner(tools, ['display'])).toBe('flex');
    expect(winner(tools, FLEX)).toBe('none');
    expect(winner(tools, GAP)).toBe('var(--space-1)');
    expect(winner(tools, PADDING)).toBe('0 var(--space-1) var(--space-1)');
    expect(winner(tools, [...MARGIN_LEFT, 'justify-content', 'place-content'])).toBeUndefined();
    const buttons = [...document.querySelectorAll('.sidebar-header-end button, .sidebar-tools button')];
    expect(buttons).toHaveLength(4);
    for (const button of buttons) {
      expect(winner(button, ['width'])).toBe('44px');
      expect(winner(button, ['height'])).toBe('44px');
      expect(winner(button, BORDER)).toBe('0');
      expect(winner(button, BACKGROUND)).toBe('transparent');
    }
  });

  it.each(['compact', 'underlay'] as const)('%s: 포커스 링은 칸 안쪽, 자체 배지는 링 두께만큼 물러난다(총 여백 2px 유지)', (where) => {
    const { links, one } = mount(where);
    for (const link of links) {
      (link as HTMLElement).focus();
      expect(link.matches(':focus-visible')).toBe(true);
      expect(winner(link, ['outline-offset'])).toBe('-2px');
      expect(winner(link, ['outline', 'outline-width'])).toBe('2px solid var(--focus-ring)');
      // 두 겹(--text 2px + 안쪽 --bg-elevated 2px): 뒤에 무엇이 비쳐도 둘 중 하나가 구별된다.
      expect(winner(link, ['outline-color'])).toBe('var(--text)');
      expect(winner(link, ['box-shadow'])).toBe('inset 0 0 0 4px var(--bg-elevated)');
      // 링 곡선이 자기 배지 모서리를 가로지르지 않는 반경(칸 반경 그대로면 자른다). 큰 글자는 끝 칸 링이 바의 32px 곡선 안에 남는다.
      expect(winner(link, ['border-radius'])).toBe('14px');
      expect(winnerIn(RULES, link, ['border-radius'], { on: [LARGE_TEXT] })).toBe('18px');
      const badge = link.querySelector('.unread-badge');
      if (badge !== null) {
        expect(winner(badge, MARGIN_LEFT)).toBe('0');
        expect(winner(badge, MARGIN_RIGHT)).toBe('2px');
      }
    }
    for (const other of [one('.sidebar-header-end button'), one('.sidebar-tools button')]) {
      (other as HTMLElement).focus();
      expect(other.matches(':focus-visible')).toBe(true);
      expect(winner(other, ['outline-offset'])).not.toBe('-2px');
    }
  });

  it('wide: 포커스 링 규칙이 적용되지 않는다', () => {
    const { links } = mount('wide');
    for (const link of links) {
      (link as HTMLElement).focus();
      expect(link.matches(':focus-visible')).toBe(true);
      expect(winner(link, ['outline-offset'], true)).not.toBe('-2px');
      expect(winner(link, OUTLINE, true)).toBe('2px solid var(--focus-ring)');
    }
  });

  it('wide: 세로 행·머리·배지 규칙이 그대로다', () => {
    const { row, links, header } = mount('wide');
    expect(winner(row, ['display'], true)).toBe('flex');
    expect(winner(row, PADDING, true)).toBe('0 var(--space-3) var(--space-2)');
    expect(winner(header, PADDING, true)).toBe('var(--space-3) var(--space-3) var(--space-2)');
    for (const link of links) {
      expect(winner(link, ['display'], true)).toBe('flex');
      expect(winner(link, ['min-height'], true)).toBe('32px');
      expect(winner(link, FONT_SIZE, true)).toBe('var(--text-sm)');
    }
    expect(winner(document.querySelector('.sidebar-actions .unread-badge')!, MARGIN_LEFT, true)).toBe('auto');
    expect(winner(row, BORDER_TOP, true)).toBeUndefined();
    expect(winner(row, BACKGROUND, true)).toBeUndefined();
    expect(winner(row, MARGIN_TOP, true)).toBeUndefined();
  });

  it('wide: 하단 「환경설정」은 기존 한 줄 그대로', () => {
    const preferences = mount('wide').one('.sidebar-account > .sidebar-preferences');
    expect(winner(preferences, ['display'], true)).toBe('flex');
    expect(winner(preferences, PADDING, true)).toBe('0 var(--space-2) 0 var(--space-3)');
    expect(winner(preferences, FONT_SIZE, true)).toBe('var(--text-sm)');
    expect(winner(preferences, ['text-align'], true)).toBe('start');
    expect(winner(preferences, ['min-height'], true)).toBe('32px');
    expect(winner(preferences.parentElement!, MARGIN_TOP, true)).toBe('auto');
    expect(winner(preferences.parentElement!, PADDING_BOTTOM, true)).toBe('var(--space-2)');
  });
});
