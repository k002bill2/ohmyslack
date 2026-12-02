/** 저장 표시 — 반응 칩 줄 맨 앞 북마크(saved-chip, UI_STATES §2-15-2·§2-16-2·§2-16-3). 툴바 북마크 버튼 없음. */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageItem, type MessageItemProps } from '../../src/features/conversation/index.js';
import { REACTION_COPY, SAVED_COPY } from '../../src/ui/copy.js';
import { openMessageMenu } from '../helpers/message-menu.js';

afterEach(cleanup);

const ME = 'me';
const base = { id: 'm1', author: '홍길동', createdAt: '2026-12-01T02:40:00Z', body: '본문', authorId: 'other' };
const react = async () => ({ ok: true as const, value: null });
const reacted = { reactions: [{ emoji: '👍', count: 1, user_ids: ['other'] }] };

function renderItem(props: Partial<MessageItemProps> = {}, message: Partial<MessageItemProps['message']> = {}) {
  const onSave = vi.fn<NonNullable<MessageItemProps['onSave']>>(async () => ({ ok: true, value: null }));
  render(
    <ul>
      <MessageItem message={{ ...base, ...message }} selfId={ME} onReact={react} onSave={onSave} actionMode="toolbar" {...props} />
    </ul>,
  );
  return { onSave };
}

const mark = () => screen.queryByRole('img', { name: SAVED_COPY.marker });

describe('툴바 북마크 버튼 없음', () => {
  it('툴바에 저장/북마크 버튼 0, ⋯ 메뉴에는 「저장」/「저장 취소」 항목', () => {
    renderItem();
    const toolbar = screen.getByRole('toolbar');
    expect(toolbar.querySelector('.msg-action-save')).toBeNull();
    expect(toolbar.querySelector('[data-icon="bookmark"]')).toBeNull();
    expect(within(toolbar).queryByRole('button', { name: SAVED_COPY.save })).toBeNull();
    expect(within(openMessageMenu(screen.getByRole('listitem'))).getByRole('menuitem', { name: SAVED_COPY.save })).toBeTruthy();
    cleanup();
    renderItem({ savedIds: new Set(['m1']) });
    expect(screen.getByRole('toolbar').querySelector('[data-icon="bookmark"]')).toBeNull();
    expect(within(openMessageMenu(screen.getByRole('listitem'))).getByRole('menuitem', { name: SAVED_COPY.unsave })).toBeTruthy();
  });
});

describe('반응 칩 줄 맨 앞 저장 표시', () => {
  it('반응 있는 저장 메시지: 칩 줄 첫 요소 = 북마크(role=img, 저장됨, 버튼 아님, tabIndex 없음), 별도 .msg-saved 줄 0', () => {
    renderItem({ savedIds: new Set(['m1']) }, reacted);
    const row = document.querySelector('.msg-reactions')!;
    const first = row.firstElementChild as HTMLElement;
    expect(first).toBe(mark());
    expect(first.tagName).not.toBe('BUTTON');
    expect(first.hasAttribute('tabindex')).toBe(false);
    expect(first.getAttribute('title')).toBe(SAVED_COPY.marker);
    expect(first.querySelector('svg path')?.getAttribute('fill')).toBe('currentColor');
    expect(first.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('.msg-saved')).toBeNull();
    // 칩 그룹의 버튼 목록에 끼지 않는다
    const buttons = within(screen.getByRole('group', { name: REACTION_COPY.group })).getAllByRole('button');
    expect(buttons.map((b) => b.className)).toEqual(['msg-reaction', 'msg-reaction-add']);
  });

  it('반응 0개 저장 메시지: 같은 줄에 북마크만(칩·반응 추가 없음)', () => {
    renderItem({ savedIds: new Set(['m1']) });
    const row = document.querySelector('.msg-reactions')!;
    expect(row.children.length).toBe(1);
    expect(row.firstElementChild).toBe(mark());
    expect(row.querySelector('button')).toBeNull();
  });

  it('반응 불가 메시지(onReact 없음)도 저장돼 있으면 표시', () => {
    renderItem({ savedIds: new Set(['m1']), onReact: undefined } as unknown as Partial<MessageItemProps>, reacted);
    expect(mark()).toBeTruthy();
    expect(document.querySelector('.msg-reactions button')).toBeNull();
  });

  it('저장 안 됨: 표시 0, 반응도 없으면 줄 자체 없음', () => {
    renderItem({}, reacted);
    expect(mark()).toBeNull();
    expect(document.querySelector('.msg-reactions')?.firstElementChild?.className).toBe('msg-reaction');
    cleanup();
    renderItem();
    expect(document.querySelector('.msg-reactions')).toBeNull();
    expect(document.querySelector('.msg-saved')).toBeNull();
  });
});
