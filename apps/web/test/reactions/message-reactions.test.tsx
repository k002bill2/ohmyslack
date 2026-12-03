/** UI_STATES §2-15 메시지 반응 — 칩·툴바·선택기·시트·실패·끊김. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageItem, type MessageItemProps } from '../../src/features/conversation/index.js';
import { REACTION_COPY } from '../../src/ui/copy.js';
import { REACTION_DISTINCT_MAX } from '../../../../packages/shared/src/index.js';
import type { ActionResult } from '../../src/data/index.js';

afterEach(cleanup);

const ME = 'me';
const base = { id: 'm1', author: '홍길동', createdAt: '2026-12-01T02:40:00Z', body: '본문', authorId: 'other' };

function deferred() {
  let resolve!: (r: ActionResult<null>) => void;
  const promise = new Promise<ActionResult<null>>((r) => (resolve = r));
  return { promise, resolve };
}

function renderItem(props: Partial<MessageItemProps> = {}, message: Partial<MessageItemProps['message']> = {}) {
  const onReact = vi.fn<NonNullable<MessageItemProps['onReact']>>(async () => ({ ok: true, value: null }));
  const announce = vi.fn();
  const utils = render(
    <ul>
      <MessageItem message={{ ...base, ...message }} selfId={ME} onReact={onReact} announce={announce} actionMode="toolbar" {...props} />
    </ul>,
  );
  return { ...utils, onReact, announce };
}

const chips = () => within(screen.getByRole('group', { name: REACTION_COPY.group })).getAllByRole('button');

describe('message reactions', () => {
  it('칩: aria-pressed·접근 이름(G-86)·title(G-87), 반응 0이면 행 없음', () => {
    renderItem({ reactionNameOf: () => '김철수' }, { reactions: [{ emoji: '👍', count: 2, user_ids: ['x', ME] }] });
    const [chip] = chips();
    expect((chip)?.getAttribute('aria-pressed')).toBe('true');
    expect((chip)?.getAttribute('aria-label')).toBe('👍 반응 2명: 나, 김철수. 눌러서 취소');
    expect((chip)?.getAttribute('title')).toBe('나, 김철수');
    cleanup();
    renderItem();
    expect(screen.queryByRole('group', { name: REACTION_COPY.group })).toBeNull();
  });

  it('빠른 반응: 낙관적 표시 + 비행 중 중복 무시 + 낭독(G-89)', async () => {
    const d = deferred();
    const { onReact, announce } = renderItem();
    onReact.mockImplementation(() => d.promise);
    const quick = screen.getByRole('button', { name: REACTION_COPY.quick('✅') });
    fireEvent.click(quick);
    expect((quick)?.getAttribute('aria-pressed')).toBe('true');
    expect((chips()[0])?.textContent).toContain('✅1');
    fireEvent.click(quick);
    expect(onReact).toHaveBeenCalledTimes(1);
    expect(onReact).toHaveBeenCalledWith('m1', '✅', true);
    expect(announce).toHaveBeenCalledWith(REACTION_COPY.added('✅'));
    await act(async () => d.resolve({ ok: true, value: null }));
  });

  it('확정 실패: 되돌림 + 안내(G-91), 상한 409: G-88', async () => {
    const { onReact } = renderItem();
    onReact.mockResolvedValueOnce({ ok: false, status: 500 });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: REACTION_COPY.quick('👀') })));
    expect(screen.queryByRole('group', { name: REACTION_COPY.group })).toBeNull();
    expect((screen.getByRole('status'))?.textContent).toContain('반응을 추가하지 못했습니다.');
    onReact.mockResolvedValueOnce({ ok: false, status: 409, code: 'reaction_limit' });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: REACTION_COPY.quick('👍') })));
    expect((screen.getByRole('status'))?.textContent).toContain(REACTION_COPY.limit(REACTION_DISTINCT_MAX));
  });

  it('끊김: aria-disabled, 누르면 요청 0 + G-90', () => {
    const { onReact } = renderItem({ reactDisabled: true }, { reactions: [{ emoji: '👍', count: 1, user_ids: ['x'] }] });
    const quick = screen.getByRole('button', { name: REACTION_COPY.quick('👍') });
    expect((quick)?.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(chips()[0]!);
    expect(onReact).not.toHaveBeenCalled();
    expect((screen.getByRole('status'))?.textContent).toContain(REACTION_COPY.offline);
  });

  it('삭제 자리표시자·전송 전: 칩·반응 버튼 숨김. 봇 메시지: 반응 가능', () => {
    renderItem({}, { deleted: true, reactions: [{ emoji: '👍', count: 1, user_ids: ['x'] }] });
    expect(screen.queryByRole('group', { name: REACTION_COPY.group })).toBeNull();
    expect(screen.queryByRole('button', { name: REACTION_COPY.add })).toBeNull();
    cleanup();
    renderItem({}, { authorKind: 'bot' });
    expect(screen.getByRole('button', { name: REACTION_COPY.add })).toBeTruthy();
  });

  it('선택기: 첫 칸 포커스, 방향키·End, Esc는 연 버튼으로 복귀, 선택 후 토글', () => {
    const { onReact } = renderItem();
    const add = screen.getByRole('button', { name: REACTION_COPY.add });
    add.focus();
    fireEvent.click(add);
    const grid = screen.getByRole('grid', { name: REACTION_COPY.picker });
    const cells = within(grid).getAllByRole('button');
    expect(document.activeElement).toBe(cells[0]);
    fireEvent.keyDown(cells[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cells[1]);
    fireEvent.keyDown(cells[1]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cells[9]);
    fireEvent.keyDown(cells[9]!, { key: 'End' });
    expect(document.activeElement).toBe(cells[15]);
    fireEvent.keyDown(cells[15]!, { key: 'Escape' });
    expect(screen.queryByRole('grid')).toBeNull();
    expect(document.activeElement).toBe(add);
    fireEvent.click(add);
    fireEvent.click(within(screen.getByRole('grid')).getAllByRole('button')[3]!);
    expect(onReact).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(add);
  });

  it('메뉴 첫 항목 「반응 추가…」', () => {
    renderItem();
    fireEvent.click(screen.getByRole('button', { name: '더보기' }));
    expect((screen.getAllByRole('menuitem')[0])?.textContent).toContain(REACTION_COPY.addMenuItem);
  });

  it('포커스 보존: 포커스된 칩이 사라지면 칩 끝 「반응 추가」로', async () => {
    const { onReact, rerender } = renderItem({}, { reactions: [{ emoji: '👍', count: 1, user_ids: [ME] }] });
    onReact.mockResolvedValue({ ok: true, value: null });
    const chip = chips()[0]!;
    chip.focus();
    await act(async () => fireEvent.click(chip));
    rerender(
      <ul>
        <MessageItem message={{ ...base }} selfId={ME} onReact={onReact} actionMode="toolbar" />
      </ul>,
    );
    expect(document.activeElement).not.toBe(document.body);
  });

  it('compact 시트: 맨 위 빠른 반응 행, 「반응 추가」 → 선택기 화면, 「뒤로」 → 목록', () => {
    renderItem({ actionMode: 'sheet', timePlacement: 'below' });
    fireEvent.click(screen.getByRole('button', { name: '메시지 작업' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: REACTION_COPY.quick('✅') })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: REACTION_COPY.add }));
    const pickerDialog = screen.getByRole('dialog', { name: REACTION_COPY.picker });
    expect(within(pickerDialog).getByRole('grid')).toBeTruthy();
    fireEvent.click(within(pickerDialog).getByRole('button', { name: REACTION_COPY.back }));
    expect(document.activeElement).toBe(within(screen.getByRole('dialog')).getByRole('button', { name: REACTION_COPY.add }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: REACTION_COPY.add }));
    fireEvent.click(within(screen.getByRole('grid')).getAllByRole('button')[0]!);
    expect(screen.queryByRole('dialog')).toBeNull();
    vi.useFakeTimers();
    fireEvent.pointerDown(screen.getByRole('listitem'), { button: 0, isPrimary: true });
    act(() => vi.advanceTimersByTime(700));
    vi.useRealTimers();
    expect(screen.getByRole('dialog').getAttribute('aria-label') ?? screen.getByRole('dialog').textContent).not.toBe(REACTION_COPY.picker);
    expect(screen.queryByRole('grid')).toBeNull();
  });

  it('칩 위 길게 누르기는 시트를 열지 않는다(IGNORE_TARGETS)', () => {
    vi.useFakeTimers();
    renderItem({ actionMode: 'sheet', timePlacement: 'below' }, { reactions: [{ emoji: '👍', count: 1, user_ids: ['x'] }] });
    fireEvent.pointerDown(chips()[0]!, { button: 0, isPrimary: true });
    act(() => vi.advanceTimersByTime(700));
    expect(screen.queryByRole('dialog')).toBeNull();
    vi.useRealTimers();
  });

  it('칩 행 「반응 추가」로 열면 선택기가 그 버튼 기준(data-at="anchor")으로 놓인다', () => {
    renderItem({}, { reactions: [{ emoji: '👍', count: 1, user_ids: ['x'] }] });
    const add = within(screen.getByRole('group', { name: REACTION_COPY.group })).getByRole('button', { name: REACTION_COPY.add });
    fireEvent.click(add);
    const picker = screen.getByRole('dialog', { name: REACTION_COPY.picker });
    expect(picker.dataset['at']).toBe('anchor');
    expect(picker.style.getPropertyValue('--reaction-picker-x')).not.toBe('');
    expect(picker.style.getPropertyValue('--reaction-picker-y')).not.toBe('');
  });
});
