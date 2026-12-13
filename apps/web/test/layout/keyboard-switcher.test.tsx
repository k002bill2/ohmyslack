/**
 * D §7-3 `Ctrl/⌘+K`(UI_STATES §2-23-7 — 공간 전환기 폐기, 메시지 검색 열기)·단축키 안내(`Ctrl/⌘+/`)·메시지 목록 roving tabindex(W-16 QA F-1).
 * 「이름으로 대화 바로 가기」는 검색 드롭다운 대화 제안이 흡수했다(§2-23-2). 문구 정본: `SEARCH_COPY`(G-225–G-236)·`SHORTCUT_ROWS`.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/App.js';
import { SEARCH_COPY } from '../../src/features/search';
import { SHORTCUT_ROWS } from '../../src/ui/copy.js';
import { memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

function current(): string | null {
  return screen.getByRole('navigation', { name: '공간' }).querySelector('[aria-current="page"] .space-name')?.textContent ?? null;
}

async function openGeneral(width: number) {
  installViewport(width);
  const user = userEvent.setup();
  render(<App dataSource={memory()} />);
  await user.click(screen.getByRole('button', { name: 'general' }));
  return user;
}

const input = () => screen.getByRole('combobox', { name: SEARCH_COPY.inputLabel });
const options = () => within(screen.getByRole('listbox', { name: SEARCH_COPY.listboxLabel })).getAllByRole('option');

describe('FR-CLIENT-01 검색 드롭다운 대화 제안(옛 공간 전환기 Ctrl/⌘+K)', () => {
  it('wide·medium에서 Ctrl+K·⌘+K가 어디서든(body 포함) 검색 입력으로 가고, 입력으로 걸러 대화 제안을 Enter로 고르면 새 공간의 작성기로 간다', async () => {
    for (const [width, chord] of [
      [1280, '{Control>}k{/Control}'],
      [800, '{Meta>}k{/Meta}'],
    ] as const) {
      const user = await openGeneral(width);
      (document.activeElement as HTMLElement | null)?.blur();
      await user.keyboard(chord);
      expect(document.activeElement).toBe(input());
      await user.keyboard('de');
      expect(options().map((o) => o.textContent)).toEqual([SEARCH_COPY.showResults('de') + SEARCH_COPY.enterHint, 'dev' + SEARCH_COPY.channelKind]);
      expect(input().getAttribute('aria-activedescendant')).toBe(options()[0]?.id);
      await user.keyboard('{ArrowDown}{Enter}');
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(current()).toBe('dev');
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '#dev에 메시지 작성' }));
      cleanup();
    }
  });

  it('↑/↓로 후보를 옮기고(순환 없음), 이미 열린 공간을 골라도 작성기로 간다', async () => {
    const user = await openGeneral(1280);
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('e');
    expect(options().slice(1).map((o) => o.textContent)).toEqual(['general채널', 'dev채널']);
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[1]?.id);
    await user.keyboard('{Enter}');
    expect(current()).toBe('general');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '#general에 메시지 작성' }));
  });

  it('IME 조합 중 Enter는 고르지 않는다', async () => {
    const user = await openGeneral(1280);
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('dev{ArrowDown}');
    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 229, isComposing: true });
    // Ctrl+K = /search 페이지(UI_STATES §2-23-1 page-spec) — 고르지 않았으면 검색 페이지에 머문다.
    expect(document.querySelector('.search-screen')).not.toBeNull();
    expect(current()).toBeNull();
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('한글 확정 직후 Enter(compositionend 뒤 isComposing=false)는 고르지 않고, 그 뒤 Enter는 고른다(D §7-4)', async () => {
    const user = await openGeneral(1280);
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('dev{ArrowDown}');
    fireEvent.compositionStart(input());
    fireEvent.compositionEnd(input());
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(document.querySelector('.search-screen')).not.toBeNull();
    expect(current()).toBeNull();
    fireEvent.keyUp(input(), { key: 'Enter' });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(current()).toBe('dev');
  });

  it('검색 입력에서 Ctrl+Alt+↑/↓는 배경 공간 전환(기존 키), 수정키 있는 화살표는 제안 활성을 옮기지 않는다', async () => {
    const user = await openGeneral(1280);
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('e');
    const first = input().getAttribute('aria-activedescendant');
    const optionZero = options()[0]?.id;
    await user.keyboard('{Control>}{Alt>}{ArrowDown}{/Alt}{/Control}');
    // /search에는 선택 공간이 없다 → 사이드바 표시 순서의 첫 공간으로(§2-23-7 「결과 화면에서 누르면 이전/다음 공간」).
    expect(current()).toBe('general');
    expect(document.querySelector('.search-screen')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(first).toBe(optionZero);
  });

  it('↓로 옮긴 후보는 목록 안에서 보이게 스크롤한다(APG combobox)', async () => {
    const user = await openGeneral(1280);
    const calls: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      calls.push(this.textContent ?? '');
    };
    try {
      await user.keyboard('{Control>}k{/Control}');
      await user.keyboard('e{ArrowDown}{ArrowDown}');
      expect(calls.at(-1)).toBe('dev채널');
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('다른 Dialog가 열린 동안에는 Ctrl+K가 검색 입력으로 가지 않는다', async () => {
    const wide = await openGeneral(1280);
    await wide.keyboard('{Control>}/{/Control}');
    await wide.keyboard('{Control>}k{/Control}');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByRole('combobox', { name: SEARCH_COPY.inputLabel })).toBeNull();
    expect(document.querySelector('.search-screen')).toBeNull();
  });
});

describe('FR-CLIENT-01 단축키 안내 Ctrl/⌘+/', () => {
  it('정본 키맵 행을 보여 주고 Esc로 닫으면 트리거로 돌아간다', async () => {
    const user = await openGeneral(1280);
    const composer = screen.getByRole('textbox', { name: '#general에 메시지 작성' });
    composer.focus();
    await user.keyboard('{Control>}/{/Control}');
    const dialog = screen.getByRole('dialog', { name: '키보드 단축키' });
    for (const row of SHORTCUT_ROWS) {
      expect(within(dialog).getByText(row.keys)).toBeTruthy();
      expect(within(dialog).getByText(row.action)).toBeTruthy();
    }
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(composer);
  });
});

describe('FR-CLIENT-01 메시지 목록 roving tabindex', () => {
  it('목록은 Tab 정류장 하나(기본: 마지막 메시지), ↑/↓/Home/End로 메시지 단위 이동, R로 그 메시지 답글', async () => {
    const user = await openGeneral(1280);
    const list = document.querySelector('.message-list') as HTMLElement;
    const items = () => [...list.querySelectorAll<HTMLElement>('li[data-message-id]')];
    expect(items().filter((li) => li.tabIndex === 0).map((li) => li.dataset['messageId'])).toEqual(['m2']);
    (items()[1] as HTMLElement).focus();
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(items()[0]);
    expect(items().filter((li) => li.tabIndex === 0).map((li) => li.dataset['messageId'])).toEqual(['m1']);
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(items()[1]);
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(items()[0]);
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(items()[0]);
    await user.keyboard('r');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '답글 작성' }));
    await user.keyboard('{Escape}');
    expect(document.activeElement?.textContent).toBe('답글');
  });
});
