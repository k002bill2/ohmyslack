/**
 * 런타임 터치↔비터치 전환(useTouchActions의 matchMedia change): 열린 메뉴·선택기·시트는 닫고
 * 포커스는 BODY가 아니라 그 메시지 항목으로(UI_STATES §2-15-2 규칙 3, REVIEW §3-14).
 * 참고 출처: 일반 관념(터치/포인터 입력 전환 시 포커스 보존).
 */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../../src/App.js';
import { ThreadPanel } from '../../src/features/thread';
import { T0, memory } from '../helpers/fixtures.js';
import { flipCoarsePointer, installViewport, setCoarsePointer } from '../helpers/viewport.js';

afterEach(() => cleanup());

async function openGeneral(touch: boolean) {
  installViewport(1280);
  setCoarsePointer(touch);
  const user = userEvent.setup();
  render(<App dataSource={memory()} />);
  await user.click(screen.getByRole('button', { name: 'general' }));
  const list = document.querySelector<HTMLElement>('.message-list');
  if (list === null) throw new Error('목록 없음');
  return { user, list };
}

function item(root: ParentNode, id: string): HTMLElement {
  const li = root.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
  if (li === null) throw new Error('항목 없음');
  return li;
}

function flip(next: boolean) {
  act(() => flipCoarsePointer(next));
}

describe('본문 목록 wide: 런타임 모드 전환', () => {
  it('a·b: 「더보기」 메뉴를 연 채 터치로 → 메뉴 닫힘·포커스 = 항목, 비터치로 되돌려도 메뉴가 다시 나타나지 않음', async () => {
    const { user, list } = await openGeneral(false);
    const li = item(list, 'm1');
    await user.click(within(li).getByRole('button', { name: '더보기' }));
    const menu = document.querySelector<HTMLElement>('.msg-menu');
    expect(menu).not.toBeNull();
    expect(menu?.contains(document.activeElement)).toBe(true);
    flip(true);
    expect(document.querySelectorAll('.msg-menu')).toHaveLength(0);
    expect(document.activeElement).toBe(item(list, 'm1'));
    flip(false);
    expect(document.querySelectorAll('.msg-menu')).toHaveLength(0);
    expect(document.activeElement).toBe(item(list, 'm1'));
  });

  it('c: 터치에서 「메시지 작업」으로 연 시트 → 비터치로 전환 → 시트 닫힘·포커스 = 항목', async () => {
    const { user, list } = await openGeneral(true);
    const trigger = item(list, 'm1').querySelector<HTMLElement>('.msg-sheet-trigger');
    if (trigger === null) throw new Error('시트 트리거 없음');
    await user.click(trigger);
    expect(document.querySelector('.msg-action-sheet')).not.toBeNull();
    flip(false);
    expect(document.querySelector('.msg-action-sheet')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(item(list, 'm1'));
    flip(true);
    expect(document.querySelector('.msg-action-sheet')).toBeNull();
  });

  it('e(대조군): 열린 표면 없이 포커스가 작성기에 있으면 전환해도 포커스를 빼앗지 않음', async () => {
    const { user } = await openGeneral(false);
    const composer = screen.getAllByRole('textbox')[0];
    if (composer === undefined) throw new Error('작성기 없음');
    await user.click(composer);
    expect(document.activeElement).toBe(composer);
    flip(true);
    expect(document.activeElement).toBe(composer);
    flip(false);
    expect(document.activeElement).toBe(composer);
  });
});

function renderPanel(touch: boolean) {
  installViewport(1280);
  setCoarsePointer(touch);
  const user = userEvent.setup();
  render(
      <ThreadPanel
        variant="wide"
        root={{ id: 'm1', author: '홍길동', createdAt: T0, body: '원문' }}
        replies={[{ id: 'r1', author: '나', authorId: 'u1', createdAt: T0, body: '답글 본문' }]}
        onClose={() => undefined}
        onSend={() => undefined}
        announce={() => undefined}
        messageActions={{
          selfId: 'u1',
          onDelete: async () => ({ ok: true as const, value: null }),
          onReact: async () => ({ ok: true as const, value: null }),
        }}
      />,
    );
  return user;
}

describe('ThreadPanel wide: 런타임 모드 전환', () => {
  it('c: 답글 시트를 연 채 비터치로 → 시트 닫힘·포커스 = 답글 항목', async () => {
    const user = renderPanel(true);
    const trigger = item(document, 'r1').querySelector<HTMLElement>('.msg-sheet-trigger');
    if (trigger === null) throw new Error('시트 트리거 없음');
    await user.click(trigger);
    expect(document.querySelector('.msg-action-sheet')).not.toBeNull();
    flip(false);
    expect(document.querySelector('.msg-action-sheet')).toBeNull();
    expect(document.activeElement).toBe(item(document, 'r1'));
  });

  it('d: 툴바 「반응 추가」로 연 선택기 → 터치로 전환 → 선택기 닫힘·포커스 = 답글 항목', async () => {
    const user = renderPanel(false);
    await user.click(within(item(document, 'r1')).getByRole('button', { name: '반응 추가' }));
    expect(document.querySelector('.reaction-picker')).not.toBeNull();
    flip(true);
    expect(document.querySelector('.reaction-picker')).toBeNull();
    expect(document.activeElement).toBe(item(document, 'r1'));
    flip(false);
    expect(document.querySelector('.reaction-picker')).toBeNull();
  });
});
