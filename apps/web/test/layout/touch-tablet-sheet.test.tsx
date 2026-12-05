/**
 * 터치 태블릿(medium·wide + hover 없음·coarse): 인라인 툴바 대신 길게 누르기 → 액션 시트(UI_STATES §2-15-2).
 * 같은 폭의 비터치(마우스) 대조군은 툴바를 유지한다 — 대조가 없으면 기능을 꺼도 통과한다.
 * 참고 출처: 일반 관념(터치 기기의 길게 누르기 컨텍스트 메뉴).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App.js';
import { ThreadPanel } from '../../src/features/thread';
import { T0, memory } from '../helpers/fixtures.js';
import { installViewport, setCoarsePointer } from '../helpers/viewport.js';

// jsdom에 PointerEvent가 없으면 fireEvent.pointer*가 button·clientX를 잃는다 — 테스트에서만 보강(action-sheet.test.tsx와 같은 방식).
beforeAll(() => {
  if (typeof window.PointerEvent === 'function') return;
  class PointerEventPolyfill extends MouseEvent {
    readonly pointerId: number;
    readonly isPrimary: boolean;
    readonly pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.isPrimary = init.isPrimary ?? true;
      this.pointerType = init.pointerType ?? 'touch';
    }
  }
  Object.defineProperty(window, 'PointerEvent', { value: PointerEventPolyfill, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function openGeneral(width: number, touch: boolean) {
  installViewport(width);
  setCoarsePointer(touch);
  const user = userEvent.setup();
  render(<App dataSource={memory()} />);
  await user.click(screen.getByRole('button', { name: 'general' }));
  const list = document.querySelector<HTMLElement>('.message-list');
  if (list === null) throw new Error('목록 없음');
  return { user, list };
}

function item(list: HTMLElement, id: string): HTMLElement {
  const li = list.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
  if (li === null) throw new Error('항목 없음');
  return li;
}

describe.each([
  ['medium', 800],
  ['wide', 1280],
])('본문 목록 %s', (_name, width) => {
  it('터치: 인라인 툴바 없음, 「메시지 작업」 트리거 있음, 500ms 길게 누르면 액션 시트', async () => {
    const { list } = await openGeneral(width, true);
    expect(list.querySelectorAll('.msg-toolbar')).toHaveLength(0);
    expect(list.querySelector('.msg-sheet-trigger')).not.toBeNull();
    const li = item(list, 'm1');
    // 터치에서 탭 포커스로는 보이지 않지만 접근성 트리에는 남는다(스크린리더 도달).
    expect(within(li).getByRole('button', { name: '메시지 작업' })).toBeTruthy();
    expect(li.classList.contains('msg-item-sheet')).toBe(true);
    const body = li.querySelector<HTMLElement>('.msg-body');
    if (body === null) throw new Error('본문 없음');
    vi.useFakeTimers();
    fireEvent.pointerDown(body, { clientX: 10, clientY: 10, button: 0, isPrimary: true, pointerId: 1 });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(document.querySelector('.msg-action-sheet')).not.toBeNull();
  });

  it('비터치(대조군): 툴바 그대로, 시트 트리거 없음', async () => {
    const { list } = await openGeneral(width, false);
    expect(list.querySelectorAll('.msg-toolbar').length).toBeGreaterThan(0);
    expect(list.querySelector('.msg-sheet-trigger')).toBeNull();
    expect(item(list, 'm1').classList.contains('msg-item-sheet')).toBe(false);
  });
});

describe.each([
  ['medium', 'medium'],
  ['wide', 'wide'],
] as const)('ThreadPanel %s', (_name, variant) => {
  const root = { id: 'm1', author: '홍길동', createdAt: T0, body: '원문' };
  const replies = [{ id: 'r1', author: '나', authorId: 'u1', createdAt: T0, body: '답글 본문' }];
  const renderPanel = () =>
    render(
      <ThreadPanel
        variant={variant}
        root={root}
        replies={replies}
        onClose={() => undefined}
        onSend={() => undefined}
        announce={() => undefined}
        messageActions={{ selfId: 'u1', onDelete: async () => ({ ok: true as const, value: null }) }}
      />,
    );

  it('터치: 툴바 0개, 시트 모드', () => {
    installViewport(variant === 'wide' ? 1280 : 800);
    setCoarsePointer(true);
    const { container } = renderPanel();
    const panel = container.ownerDocument.body;
    expect(panel.querySelectorAll('.msg-toolbar')).toHaveLength(0);
    expect(panel.querySelectorAll('.msg-item-sheet').length).toBeGreaterThan(0);
  });

  it('비터치(대조군): 시트 모드 아님', () => {
    installViewport(variant === 'wide' ? 1280 : 800);
    const { container } = renderPanel();
    const panel = container.ownerDocument.body;
    expect(panel.querySelectorAll('.msg-item-sheet')).toHaveLength(0);
    expect(panel.querySelectorAll('.msg-toolbar').length).toBeGreaterThan(0);
  });
});

describe('태블릿 터치: 스레드 닫기 포커스 복귀', () => {
  it('시트 「답글」로 연 스레드를 닫으면 data-reply-for(시트 트리거)로 — BODY 아님', async () => {
    const { user, list } = await openGeneral(800, true);
    const trigger = item(list, 'm1').querySelector<HTMLElement>('[data-reply-for="m1"]');
    if (trigger === null) throw new Error('시트 트리거 없음');
    expect(trigger.classList.contains('msg-sheet-trigger')).toBe(true);
    await user.click(trigger);
    const sheet = document.querySelector<HTMLElement>('.msg-action-sheet');
    if (sheet === null) throw new Error('시트 없음');
    await user.click(within(sheet).getByRole('button', { name: '답글' }));
    const dialog = await screen.findByRole('dialog', { name: '스레드' });
    expect(dialog.querySelectorAll('.msg-toolbar')).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog', { name: '스레드' })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(item(list, 'm1').querySelector('[data-reply-for="m1"]'));
  });
});
