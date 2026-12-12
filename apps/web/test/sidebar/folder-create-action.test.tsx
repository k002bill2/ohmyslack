/** 「새 폴더…」 = 상단 동작 줄 맨 오른쪽 folder-plus 버튼(UI_STATES §2-22-2 ★1, 영환님 2026-12-13). 참고 출처: 일반 관념(목록 상단 동작 아이콘 줄). */
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Account } from '../../src/data';
import { SIDEBAR_FOLDER_COPY } from '../../src/features/sidebar/copy.js';
import { ch, flush, harness, raw } from './folders-harness.js';

afterEach(cleanup);

const FOLDER_PLUS = [
  "M8 6.67v4",
  "M6 8.67h4",
  "M13.33 13.33a1.33 1.33 0 0 0 1.34-1.33V5.33A1.33 1.33 0 0 0 13.33 4H8.07a1.33 1.33 0 0 1-1.13-.6L6.4 2.6A1.33 1.33 0 0 0 5.29 2H2.67a1.33 1.33 0 0 0-1.34 1.33V12a1.33 1.33 0 0 0 1.34 1.33Z"
];
const C = ch(1, '기획');
const noop = () => undefined;
const top = { onBrowseChannels: noop, onStartDm: noop, onCreateChannel: noop };
const owner = { id: 'u1', displayName: '오너', role: 'owner' } as Account;
const member = { id: 'u2', displayName: '멤버', role: 'member' } as Account;
const entry = () => screen.queryByRole('button', { name: SIDEBAR_FOLDER_COPY.create });
const actionButtons = () => [...document.querySelectorAll<HTMLButtonElement>('.sidebar-actions button')];
const channelsSection = () => [...document.querySelectorAll('.space-section')].find((s) => s.querySelector('h2')?.textContent === '채널')!;
const click = async (el: HTMLElement) => {
  el.focus();
  await act(async () => void fireEvent.click(el));
  await flush();
};

describe('「새 폴더…」 상단 동작 줄', () => {
  it.each([
    ['owner', '채널 만들기', owner],
    ['member', 'DM 시작', member],
  ] as const)('%s: .sidebar-actions 마지막 버튼, 바로 앞 = 「%s」, folder-plus 글리프, 접근 이름·툴팁 G-205', async (_, before, account) => {
    await harness({ spaces: [C], folders: [], extra: { ...top, account } });
    const btn = entry()!;
    const buttons = actionButtons();
    expect(buttons.at(-1)).toBe(btn);
    expect(buttons.at(-2)?.getAttribute('aria-label')).toBe(before);
    expect(btn.title).toBe(SIDEBAR_FOLDER_COPY.create);
    expect([...btn.querySelectorAll('svg path')].map((p) => p.getAttribute('d'))).toEqual(FOLDER_PLUS);
    expect(within(channelsSection() as HTMLElement).queryAllByRole('button', { name: SIDEBAR_FOLDER_COPY.create })).toHaveLength(0);
  });

  it('레일(72px)·폴더 로딩·폴더 조회 실패면 버튼 0', async () => {
    await harness({ spaces: [C], folders: [], collapsed: true, extra: top });
    expect(entry()).toBeNull();
    cleanup();
    await harness({ spaces: [C], folders: [], firstGet: 'pending', extra: top });
    expect(entry()).toBeNull();
    cleanup();
    await harness({ spaces: [C], folders: [], firstGet: 'fail', extra: top });
    expect(screen.getByRole('status').textContent).toContain(SIDEBAR_FOLDER_COPY.loadFailed);
    expect(entry()).toBeNull();
  });

  it('클릭 → 만들기 Dialog → Esc → 포커스 = 그 버튼, 다시 열 수 있음', async () => {
    await harness({ spaces: [C], folders: [], extra: top });
    const btn = entry()!;
    await click(btn);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(SIDEBAR_FOLDER_COPY.nameLabel)).toBeTruthy();
    await act(async () => void fireEvent.keyDown(dialog, { key: 'Escape' }));
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(btn);
    await click(btn);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('상한(30개)이어도 버튼은 보이고 Dialog는 상한 문장만', async () => {
    const full = Array.from({ length: 30 }, (_, i) => raw(i + 1, 'f' + i, i));
    await harness({ spaces: [C], folders: full, extra: top });
    await click(entry()!);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect(dialog.textContent).toContain(SIDEBAR_FOLDER_COPY.errors.limit);
  });

  it('FF4: 마지막 폴더 삭제 → 포커스 = 상단 「새 폴더…」 버튼', async () => {
    await harness({ spaces: [C], folders: [raw(1, '하나', 0)], extra: top });
    await click(screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.menuLabel('하나') }));
    await click(screen.getByRole('menuitem', { name: SIDEBAR_FOLDER_COPY.remove }));
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: SIDEBAR_FOLDER_COPY.deleteConfirm }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(entry());
  });
});
