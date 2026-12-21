/**
 * 닫기 버튼 = X 아이콘(2026-12-21 영환님 지시): 보이는 글자 없이 SVG만, 접근 이름·title 「닫기」(DIALOG_CLOSE_LABEL).
 * Dialog 머리·compact 공간 화면 머리 — 멤버 관리 compact 화면은 members/member-admin.test.tsx. 참고 출처: 일반 관념(닫기=X 관례).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SpacePanel } from '../../src/features/layout/SpacePanel.js';
import { DIALOG_CLOSE_LABEL } from '../../src/ui/copy.js';
import { Dialog } from '../../src/ui/Dialog.js';
import { memory } from '../helpers/fixtures.js';
import { expectCloseIcon } from './close-icon-assert.js';

afterEach(cleanup);

describe('Dialog 닫기 X 아이콘', () => {
  it('SVG 하나·텍스트 노드 없음·접근 이름과 title 「닫기」', () => {
    render(<Dialog title="제목" onClose={() => undefined}>본문</Dialog>);
    const close = within(screen.getByRole('dialog')).getByRole('button', { name: DIALOG_CLOSE_LABEL });
    expectCloseIcon(close);
    expect((close as HTMLButtonElement).disabled).toBe(false);
  });

  it('busy면 disabled 유지', () => {
    render(<Dialog title="제목" busy onClose={() => undefined}>본문</Dialog>);
    const close = within(screen.getByRole('dialog')).getByRole('button', { name: DIALOG_CLOSE_LABEL });
    expectCloseIcon(close);
    expect((close as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('compact 공간 화면 머리 닫기 X 아이콘', () => {
  it('채널 찾기 화면: X 아이콘 버튼, 접근 이름·title 「닫기」', () => {
    render(<SpacePanel kind="browse" breakpoint="compact" dataSource={memory()} selfId={undefined} onClose={() => undefined} onDone={() => undefined} />);
    const header = document.querySelector<HTMLElement>('.space-screen-header');
    expect(header).not.toBeNull();
    expectCloseIcon(within(header as HTMLElement).getByRole('button', { name: DIALOG_CLOSE_LABEL }));
  });
});
