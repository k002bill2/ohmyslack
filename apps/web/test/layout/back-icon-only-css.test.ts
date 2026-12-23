/** 「뒤로」 ‹는 평소·hover·누름 모두 면·테두리·그림자 없이 아이콘만(UI_STATES 스레드 「머리 고정」). 참고 출처: 일반 관념. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rulesOf, winnerIn } from '../helpers/css-cascade.js';

/** 앱이 싣는 순서. jsdom이 못 만드는 :hover·:active는 같은 명시도의 속성 선택자로 바꿔 흉내낸다. */
const RULES = rulesOf(['conversation/conversation.css', 'layout/layout.css', 'search/search.css', 'thread/thread.css', 'layout/refresh.css']).map((rule) => ({
  ...rule,
  selector: rule.selector.replace(/(?<!:):(hover|active)\b/gu, '[data-$1]'),
}));
const COMPACT = '@media (width <= 640px)';
const FINE_WIDE = '@media (pointer: fine) and (width > 640px)';

/** 소스의 모든 「뒤로」 버튼 — 새 ‹가 생기면 여기에 자동으로 들어온다. */
const FEATURES = join(process.cwd(), 'src/features');
const BACKS = (readdirSync(FEATURES, { recursive: true }) as string[])
  .filter((path) => path.endsWith('.tsx'))
  .flatMap((path) =>
    [...readFileSync(join(FEATURES, path), 'utf8').matchAll(/<button type="button" className="([^"]+)" aria-label="뒤로"/gu)].map((m) => ({ path, className: m[1]! })),
  )
  .sort((a, b) => a.path.localeCompare(b.path));

function mount(path: string, className: string, layout = 'compact') {
  const wrap = path.startsWith('thread/')
    ? (b: string) => `<aside class="thread-panel thread-${layout}"><div class="thread-header">${b}</div></aside>`
    : path.startsWith('search/')
      ? (b: string) => `<section class="search-screen"><div class="search-box">${b}</div></section>`
      : (b: string) => `<main class="conversation-pane"><header class="conversation-header">${b}</header></main>`;
  document.body.innerHTML = `<div class="app-shell" data-layout="${layout}">${wrap(`<button class="${className}"></button>`)}</div>`;
  return document.querySelector('button')!;
}
const at = (el: Element, props: readonly string[], on = [COMPACT]) => winnerIn(RULES, el, props, { on });

it('화면의 「뒤로」는 8곳', () => {
  expect(BACKS.map((b) => b.path)).toEqual([
    'layout/AppShell.tsx',
    'layout/MissingConversation.tsx',
    'reminders/Reminders.tsx',
    'saved/SavedItems.tsx',
    'search/SearchResults.tsx',
    'status-board/StatusBoardScreen.tsx',
    'thread/ThreadPanel.tsx',
    'unreads/UnreadsScreen.tsx',
  ]);
});

describe.each(BACKS)('$path의 ‹', ({ path, className }) => {
  it.each([
    ['평소', null, 'var(--text-muted)'],
    ['hover', 'data-hover', 'var(--text)'],
    ['누름', 'data-active', 'var(--text)'],
  ] as const)('%s: 면·테두리·그림자 없이 글자색만', (_state, attr, color) => {
    const back = mount(path, className);
    if (attr !== null) back.setAttribute(attr, '');
    expect(at(back, ['background', 'background-color'])).toBe('transparent');
    expect(at(back, ['border', 'border-color'])).toMatch(/transparent$|^0$/u);
    expect(at(back, ['box-shadow']) ?? 'none').toBe('none');
    expect(at(back, ['color'])).toBe(color);
    expect(at(back, ['-webkit-tap-highlight-color'])).toBe('transparent');
  });

  it('포커스 링을 지우지 않는다', () => {
    expect(at(mount(path, className), ['outline', 'outline-style'])).toBeUndefined();
  });
});

describe('‹가 아닌 것은 그대로', () => {
  it('compact 더보기의 평소·hover 면', () => {
    document.body.innerHTML = '<div class="app-shell" data-layout="compact"><header class="conversation-header"><div class="header-menu"><button class="icon-button"></button></div></header></div>';
    const more = document.querySelector('button')!;
    expect(at(more, ['background'])).toBe('var(--bg-elevated)');
    more.setAttribute('data-hover', '');
    expect(at(more, ['background'])).toBe('var(--bg-hover-strong)');
  });

  it('머리의 다른 아이콘 버튼 면', () => {
    const button = mount('layout/AppShell.tsx', 'icon-button');
    expect(at(button, ['background'])).toBe('var(--bg-elevated)');
    button.setAttribute('data-hover', '');
    expect(at(button, ['background'])).toBe('var(--bg-hover-strong)');
  });

  it('641px 이상에는 새 규칙이 걸리지 않는다', () => {
    const back = mount('layout/AppShell.tsx', 'icon-button conversation-back', 'wide');
    expect(at(back, ['background'], [FINE_WIDE])).toBe('var(--bg-elevated)');
    expect(at(back, ['-webkit-tap-highlight-color'], [FINE_WIDE])).toBeUndefined();
  });
});
