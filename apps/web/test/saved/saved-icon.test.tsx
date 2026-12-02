/** 저장 툴바 북마크 버튼·「저장됨」 표지 아이콘(saved-icon, UI_STATES §2-15-2·§2-16-2·§2-16-3). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageItem, type MessageItemProps } from '../../src/features/conversation/index.js';
import { REACTION_COPY, SAVED_COPY } from '../../src/ui/copy.js';

afterEach(cleanup);

const ME = 'me';
const base = { id: 'm1', author: '홍길동', createdAt: '2026-12-01T02:40:00Z', body: '본문', authorId: 'other' };
const react = async () => ({ ok: true as const, value: null });

function renderItem(props: Partial<MessageItemProps> = {}) {
  const onSave = vi.fn<NonNullable<MessageItemProps['onSave']>>(async () => ({ ok: true, value: null }));
  render(
    <ul>
      <MessageItem message={base} selfId={ME} onReact={react} onSave={onSave} actionMode="toolbar" {...props} />
    </ul>,
  );
  return { onSave };
}

const toolbarButtons = () => within(screen.getByRole('toolbar')).getAllByRole('button');
const bookmark = (name: string) => within(screen.getByRole('toolbar')).getByRole('button', { name });

describe('툴바 북마크 버튼', () => {
  it('반응 버튼(빠른 반응·반응 추가) 바로 뒤, 구분선 앞', () => {
    renderItem();
    const btn = bookmark(SAVED_COPY.save);
    const names = toolbarButtons().map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names.indexOf(SAVED_COPY.save)).toBe(names.indexOf(REACTION_COPY.add) + 1);
    expect(btn.nextElementSibling?.className).toBe('msg-toolbar-sep');
  });

  it('저장 안 됨 = 「저장」·aria-pressed false·외곽선, 저장됨 = 「저장 취소」·aria-pressed true·채움', () => {
    renderItem();
    const off = bookmark(SAVED_COPY.save);
    expect(off.getAttribute('aria-pressed')).toBe('false');
    expect(off.getAttribute('title')).toBe(SAVED_COPY.save);
    expect(off.querySelector('svg path')?.getAttribute('fill')).toBe('none');
    cleanup();
    renderItem({ savedIds: new Set(['m1']) });
    const on = bookmark(SAVED_COPY.unsave);
    expect(on.getAttribute('aria-pressed')).toBe('true');
    expect(on.getAttribute('title')).toBe(SAVED_COPY.unsave);
    expect(on.querySelector('svg path')?.getAttribute('fill')).toBe('currentColor');
  });

  it('클릭 → onSave 1회', async () => {
    const { onSave } = renderItem();
    await act(async () => fireEvent.click(bookmark(SAVED_COPY.save)));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('m1', true);
  });

  it('끊김 → aria-disabled, 눌러도 요청 0', () => {
    const { onSave } = renderItem({ saveDisabled: true });
    const btn = bookmark(SAVED_COPY.save);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(btn);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('반응 불가 메시지에도 표시(구분선 없음)', () => {
    renderItem({ onReact: undefined } as unknown as Partial<MessageItemProps>);
    expect(bookmark(SAVED_COPY.save)).toBeTruthy();
    expect(screen.getByRole('toolbar').querySelector('.msg-toolbar-sep')).toBeNull();
  });

  it('저장 불가(onSave 없음) → 미표시', () => {
    renderItem({ onSave: undefined } as unknown as Partial<MessageItemProps>);
    expect(within(screen.getByRole('toolbar')).queryByRole('button', { name: SAVED_COPY.save })).toBeNull();
    expect(screen.getByRole('toolbar').querySelector('.msg-action-save')).toBeNull();
  });
});

describe('「저장됨」 표지 아이콘', () => {
  it('저장된 메시지: 채운 북마크(aria-hidden) + 텍스트 「저장됨」', () => {
    renderItem({ savedIds: new Set(['m1']) });
    const marker = screen.getByText(SAVED_COPY.marker);
    expect(marker.className).toBe('msg-saved');
    const svg = marker.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('width')).toBe('12');
    expect(svg?.querySelector('path')?.getAttribute('fill')).toBe('currentColor');
    expect(marker.textContent).toBe(SAVED_COPY.marker);
  });

  it('저장 안 된 메시지: 표지·아이콘 0', () => {
    renderItem();
    expect(screen.queryByText(SAVED_COPY.marker)).toBeNull();
    expect(document.querySelector('.msg-saved')).toBeNull();
  });
});
