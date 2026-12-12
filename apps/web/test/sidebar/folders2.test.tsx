/** 사이드바 폴더 2차(folders2-web) — 이름 입력란·길게 누르기 시트·행 「⋯」. 참고 출처: 일반 관념(사이드바 사용자 정의 섹션). */
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SIDEBAR_FOLDER_COPY } from '../../src/features/sidebar/copy.js';
import { ch, flush, harness, raw } from './folders-harness.js';

afterEach(cleanup);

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
