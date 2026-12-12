/** 사이드바 폴더 2차(folders2-web) — 이름 입력란·길게 누르기 시트·행 「⋯」. 참고 출처: 일반 관념(사이드바 사용자 정의 섹션). */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installViewport, setCoarsePointer } from '../helpers/viewport.js';
import { SIDEBAR_FOLDER_COPY } from '../../src/features/sidebar/copy.js';
import { ch, flush, harness, raw } from './folders-harness.js';

// jsdom에 PointerEvent가 없으면 fireEvent.pointer*가 button·clientX를 잃는다 — 테스트에서만 보강(touch-tablet-sheet.test.tsx와 같은 방식).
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
  setCoarsePointer(false);
});

const row = (id: string) => document.querySelector<HTMLElement>('.space-item[data-space-id="' + id + '"]')!;
const head = (name: string) => document.querySelector<HTMLButtonElement>('.space-folder-toggle[title="' + name + '"]')!;
/** 누르고 기다렸다가(ms) 떼고 클릭(터치 탭의 마지막 이벤트)까지. */
async function press(el: HTMLElement, ms: number) {
  fireEvent.pointerDown(el, { button: 0, isPrimary: true, clientX: 10, clientY: 10, pointerType: 'touch' });
  await act(async () => void (await new Promise((r) => setTimeout(r, ms))));
  fireEvent.pointerUp(el, { button: 0, clientX: 10, clientY: 10 });
  await act(async () => void fireEvent.click(el));
  await flush();
}

const C = { a: ch(1, '기획'), b: ch(2, '디자인') };
const click = async (el: Element) => {
  await act(async () => void fireEvent.click(el));
  await flush();
};

describe('FOLDER2-01 폴더 이름 입력란', () => {
  it.each(['create', 'rename'] as const)('FOLDER2-01 %s: placeholder 「40자까지」·보조 문단 0·class field, aria-describedby는 오류일 때만 오류 id', async (mode) => {
    await harness({ spaces: [C.a], folders: [raw(1, '기존', 0)] });
    if (mode === 'create') await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.create }));
    else {
      await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.menuLabel('기존') }));
      await click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.rename }));
    }
    const dialog = screen.getByRole('dialog');
    const input = screen.getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel) as HTMLInputElement;
    expect(input.getAttribute('placeholder')).toBe(SIDEBAR_FOLDER_COPY.nameHint);
    expect(input.classList.contains('field')).toBe(true);
    expect(input.closest('form')?.classList.contains('dialog-form')).toBe(true);
    expect(dialog.querySelector('.field-hint')).toBeNull();
    expect(dialog.textContent).not.toContain(SIDEBAR_FOLDER_COPY.nameHint);
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    fireEvent.change(input, { target: { value: '   ' } });
    await click(screen.getByRole('button', { name: mode === 'create' ? SIDEBAR_FOLDER_COPY.createSubmit : SIDEBAR_FOLDER_COPY.renameSubmit }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(SIDEBAR_FOLDER_COPY.errors.empty);
    expect(input.getAttribute('aria-describedby')).toBe(alert.id);
  });
});

describe('FOLDER2-03 길게 누르기 → 액션 시트', () => {
  it('FOLDER2-03 터치: 채널 행 500ms → 시트(폴더 버튼 aria-pressed·새 폴더…·폴더에서 빼기·취소), 뗀 클릭은 선택 0, 고르면 PUT 1회·포커스 그 행', async () => {
    installViewport(1280);
    setCoarsePointer(true);
    const selected: string[] = [];
    const h = await harness({ spaces: [C.a, C.b], folders: [raw(1, '프로젝트', 0, [C.b.id]), raw(2, '보관', 1)], onSelect: (id) => selected.push(id) });
    await press(row(C.b.id), 550);
    const sheet = screen.getByRole('dialog', { name: SIDEBAR_FOLDER_COPY.channelMenuLabel('디자인') });
    expect(selected).toEqual([]);
    const group = within(sheet).getByRole('group', { name: SIDEBAR_FOLDER_COPY.moveTo });
    expect(within(group).getByRole('button', { name: /프로젝트/ }).getAttribute('aria-pressed')).toBe('true');
    expect(within(group).getByRole('button', { name: /보관/ }).getAttribute('aria-pressed')).toBe('false');
    expect(within(sheet).getByRole('button', { name: SIDEBAR_FOLDER_COPY.create })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: SIDEBAR_FOLDER_COPY.removeFromFolder })).toBeTruthy();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await click(within(group).getByRole('button', { name: /보관/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h.calls.put).toEqual([[raw(2, '보관', 1).id, C.b.id]]);
    expect(document.activeElement).toBe(row(C.b.id));
  });

  it('FOLDER2-03 터치: 폴더 머리 500ms → 폴더 메뉴 시트 4항목, 토글 0(PATCH 0). 취소 → 포커스 머리(body 아님)', async () => {
    installViewport(1280);
    setCoarsePointer(true);
    const h = await harness({ spaces: [C.a], folders: [raw(1, '프로젝트', 0, [C.a.id])] });
    await press(head('프로젝트'), 550);
    const sheet = screen.getByRole('dialog', { name: SIDEBAR_FOLDER_COPY.menuLabel('프로젝트') });
    const labels = within(sheet).getAllByRole('button').map((b) => b.textContent);
    expect(labels).toEqual(expect.arrayContaining([SIDEBAR_FOLDER_COPY.rename, SIDEBAR_FOLDER_COPY.moveUp, SIDEBAR_FOLDER_COPY.moveDown, SIDEBAR_FOLDER_COPY.remove]));
    expect(within(sheet).getByRole('button', { name: SIDEBAR_FOLDER_COPY.moveUp }).getAttribute('aria-disabled')).toBe('true');
    expect(head('프로젝트').getAttribute('aria-expanded')).toBe('true');
    expect(h.calls.patch).toEqual([]);
    await click(within(sheet).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(head('프로젝트'));
  });

  it('FOLDER2-03 터치: 짧은 탭(100ms)은 기존 동작(행 선택), 시트 0', async () => {
    installViewport(1280);
    setCoarsePointer(true);
    const selected: string[] = [];
    await harness({ spaces: [C.a], folders: [raw(1, '프로젝트', 0)], onSelect: (id) => selected.push(id) });
    await press(row(C.a.id), 100);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(selected).toEqual([C.a.id]);
  });

  it('FOLDER2-03 정밀 포인터 대조군: 500ms 눌러도 시트 0(우클릭·Shift+F10 메뉴는 그대로)', async () => {
    await harness({ spaces: [C.a], folders: [raw(1, '프로젝트', 0)] });
    await press(row(C.a.id), 550);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.contextMenu(row(C.a.id), { clientX: 5, clientY: 5 });
    await flush();
    expect(screen.getByRole('menu')).toBeTruthy();
  });
});
