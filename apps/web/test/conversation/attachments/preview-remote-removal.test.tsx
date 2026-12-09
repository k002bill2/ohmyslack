/**
 * QA3 P2(UI_STATES §2-21-3): 뷰어를 연 채 다른 기기에서 메시지가 삭제돼 카드가 사라지면 뷰어도 닫히고(카드 안 마운트 구조 유지),
 * 포커스는 `body`가 아니라 그 대화의 작성기 입력란으로 가며 G-61을 기존 live region으로 1번 낭독한다. S1 텍스트·S2 PDF 같은 경로.
 * 참고 출처: 일반 관념(포커스 관리).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { AttachmentList } from '../../../src/features/conversation/attachments/AttachmentList.js';
import { ATTACHMENT_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

beforeEach(() => {
  // 응답이 오지 않는 fetch — 뷰어는 loading으로 열린 채 남는다.
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 메시지 항목(`li[data-message-id]`) 안 첨부 목록. 원격 삭제 = 항목은 남고 본문이 삭제 자리표시자로(fold: deleted). */
type Item = { readonly id: string; readonly deleted: boolean; readonly attachments: readonly AttachmentView[] };
function Conversation({ items, announce }: { readonly items: readonly Item[]; readonly announce: (text: string) => void }) {
  return (
    <div>
      <ul>
        {items.map((item) => (
          <li key={item.id} data-message-id={item.id}>
            {item.deleted ? <p>삭제됨</p> : <AttachmentList attachments={item.attachments} announce={announce} />}
          </li>
        ))}
      </ul>
      <div data-composer="main">
        <textarea aria-label="작성기" />
      </div>
    </div>
  );
}

function openViewer(view: AttachmentView, announce: (text: string) => void) {
  const utils = render(<Conversation items={[{ id: 'm1', deleted: false, attachments: [view] }]} announce={announce} />);
  const button = document.querySelector<HTMLElement>('.doc-preview-open');
  if (button === null) throw new Error('미리보기 버튼 없음');
  button.focus();
  act(() => {
    fireEvent.click(button);
  });
  expect(screen.getByRole('dialog')).toBeTruthy();
  return utils;
}

const cases: readonly [string, AttachmentView][] = [
  ['S2 PDF', attachment({ mime: 'application/pdf', filename: '보고서.pdf', has_macros: false, byte_size: 3_800 })],
  ['S1 텍스트', attachment({ mime: 'text/plain', filename: 'notes.txt', has_macros: false, byte_size: 20 })],
];

describe('원격 삭제로 카드가 사라질 때 열린 뷰어(QA3 P2)', () => {
  it('메시지 항목째 사라지면(목록 재마운트·대화 전환) 삭제가 아니므로 G-61 낭독 0', () => {
    const announce = vi.fn();
    const { rerender } = openViewer(cases[0]![1], announce);
    act(() => {
      rerender(<Conversation items={[]} announce={announce} />);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(announce).not.toHaveBeenCalled();
  });

  for (const [label, view] of cases) {
    it(`${label}: 카드 제거 → 뷰어 닫힘 + 포커스 작성기 입력란 + G-61 낭독 1회`, () => {
      const announce = vi.fn();
      const { rerender } = openViewer(view, announce);
      act(() => {
        rerender(<Conversation items={[{ id: 'm1', deleted: true, attachments: [view] }]} announce={announce} />);
      });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '작성기' }));
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(ATTACHMENT_COPY.expired);
    });
  }

  it('사용자가 닫으면(만료 아님) 낭독 0, 포커스는 카드 미리보기 버튼(기존 Dialog 복귀)', () => {
    const announce = vi.fn();
    openViewer(cases[0]![1], announce);
    act(() => {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    expect(document.activeElement?.classList.contains('doc-preview-open')).toBe(true);
  });

  it('뷰어가 닫힌 상태에서 카드가 사라지면 포커스·낭독을 건드리지 않는다', () => {
    const announce = vi.fn();
    const { rerender } = render(<Conversation items={[{ id: 'm1', deleted: false, attachments: [cases[0]![1]] }]} announce={announce} />);
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    act(() => {
      rerender(<Conversation items={[{ id: 'm1', deleted: true, attachments: [] }]} announce={announce} />);
    });
    expect(document.activeElement).toBe(other);
    expect(announce).not.toHaveBeenCalled();
    other.remove();
  });
});
