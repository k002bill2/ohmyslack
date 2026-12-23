/** compact 스레드 머리의 ‹ 뒤로(UI_STATES 스레드 「머리 고정」): 접근 이름·글리프·모양이 대화 머리의 뒤로와 같다. 참고 출처: 일반 관념. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThreadPanel, type ThreadPanelProps } from '../../src/features/thread/index.js';
import { BackIcon } from '../../src/ui/icons.js';
import { rulesOf, winnerIn } from '../helpers/css-cascade.js';

afterEach(cleanup);

const RULES = rulesOf(['conversation/conversation.css', 'thread/thread.css', 'layout/layout.css', 'layout/refresh.css']);
const FINE = '@media (pointer: fine) and (width > 640px)';

function open(variant: ThreadPanelProps['variant']) {
  const onClose = vi.fn();
  render(
    <div className="app-shell" data-layout={variant}>
      <main className="conversation-pane">
        <header className="conversation-header">
          <button className="icon-button conversation-back">
            <BackIcon />
          </button>
        </header>
      </main>
      <ThreadPanel
        variant={variant}
        root={{ id: 'r1', author: '가', createdAt: '2026-12-06T00:00:00Z', body: '원문', authorId: 'u2' }}
        replies={[]}
        onClose={onClose}
        onSend={vi.fn()}
        announce={vi.fn()}
      />
    </div>,
  );
  return { onClose, close: document.querySelector<HTMLElement>('.thread-close')!, back: document.querySelector<HTMLElement>('.conversation-back')! };
}
const at = (el: Element, props: readonly string[], pseudo = '') => winnerIn(RULES, el, props, { on: ['@media (width <= 640px)'], pseudo });

describe('compact 스레드 뒤로', () => {
  it('글자 대신 대화 머리와 같은 ‹ 글리프, 접근 이름·title은 「뒤로」', () => {
    const { onClose, close, back } = open('compact');
    expect(screen.getByRole('button', { name: '뒤로' })).toBe(close);
    expect(close.getAttribute('aria-label')).toBe('뒤로');
    expect(close.getAttribute('title')).toBe('뒤로');
    expect(close.textContent).toBe('');
    expect(close.innerHTML).toBe(back.innerHTML);
    expect(close.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('44×44이고 면·색·반경이 대화 머리의 뒤로와 같다', () => {
    const { close, back } = open('compact');
    expect([at(close, ['width']), at(close, ['height']), at(close, ['padding'])]).toEqual(['44px', '44px', '0']);
    for (const prop of ['background', 'color', 'border', 'border-radius', 'display', 'align-items', 'justify-content', 'cursor']) {
      expect([prop, at(close, [prop])]).toEqual([prop, at(back, [prop])]);
    }
  });

  it('왼쪽 여백과 제목 간격이 대화 머리와 같고, 머리 높이를 정하는 세로 여백은 그대로다', () => {
    open('compact');
    const thread = document.querySelector('.thread-header')!;
    const conversation = document.querySelector('.conversation-header')!;
    const start = (at(conversation, ['padding']) ?? '').split(/\s(?![^(]*\))/u).at(-1);
    expect(start).toBe('var(--space-1)');
    expect(at(thread, ['padding-inline-start'])).toBe(start);
    expect(at(thread, ['gap'])).toBe(at(conversation, ['gap']));
    expect(at(thread, ['padding'])).toBe('var(--space-3) var(--space-4)');
  });
});

describe('641px 이상의 닫기 X는 그대로', () => {
  it.each(['medium', 'wide'] as const)('%s', (variant) => {
    const { close } = open(variant);
    expect(close.className).toBe('thread-close thread-close-icon');
    expect(close.getAttribute('aria-label')).toBe('닫기');
    expect(winnerIn(RULES, close, ['background'], { on: [FINE] })).toBe('transparent');
    expect(winnerIn(RULES, close, ['width'], { on: [FINE] })).toBe('36px');
    expect(winnerIn(RULES, document.querySelector('.thread-header')!, ['padding-inline-start'], { on: [FINE] })).toBeUndefined();
    expect(winnerIn(RULES, document.querySelector('.thread-header')!, ['gap'], { on: [FINE] })).toBe('var(--space-3)');
  });
});
