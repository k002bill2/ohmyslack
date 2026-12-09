/**
 * Dialog viewer 확장(UI_STATES §2-21-8): `size`·`headerStart`·`headerActions`·`initialFocus` — 기본값이면 기존 9용도와 DOM·포커스가 같다.
 * HTML 미리보기 iframe은 탭 정류장이고, iframe 뒤 포커스 가드(`data-focus-guard`)는 순환 첫/끝 계산에서 빠진다(§2-21-2, Codex r2 P2).
 * 참고 출처: 일반 관념(APG modal dialog).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Dialog } from '../../src/ui/Dialog.js';

afterEach(cleanup);

function Plain() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        열기
      </button>
      {open && (
        <Dialog title="기본" onClose={() => setOpen(false)}>
          <button type="button">첫째</button>
        </Dialog>
      )}
    </>
  );
}

function Viewer({ guard = true }: { readonly guard?: boolean }) {
  const [open, setOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        열기
      </button>
      {open && (
        <Dialog
          title="보고서.html"
          size="viewer"
          onClose={() => setOpen(false)}
          headerStart={<span data-testid="start">타일</span>}
          headerActions={<a href="/x">받기</a>}
          initialFocus={body}
        >
          <div ref={body} tabIndex={0} data-testid="body">
            <iframe title="미리보기" sandbox="" />
            {guard && <span tabIndex={0} data-focus-guard="" aria-hidden="true" />}
          </div>
        </Dialog>
      )}
    </>
  );
}

function open() {
  const trigger = screen.getByRole('button', { name: '열기' });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

describe('FR-OPS-10 Dialog — 기본값은 기존 동작 그대로', () => {
  it('size·슬롯·initialFocus가 없으면 클래스는 dialog 하나, 머리는 제목+닫기, 초기 포커스는 첫 탭 정류장', () => {
    render(<Plain />);
    open();
    const box = screen.getByRole('dialog');
    expect(box.className).toBe('dialog');
    const header = box.querySelector('.dialog-header');
    expect([...(header?.children ?? [])].map((el) => el.tagName)).toEqual(['H2', 'BUTTON']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '닫기' }));
  });
});

describe('FR-OPS-10 Dialog — viewer 변형', () => {
  it('size="viewer"는 dialog-viewer 클래스, headerStart는 제목 앞·headerActions는 닫기 앞에 놓인다', () => {
    render(<Viewer />);
    open();
    const box = screen.getByRole('dialog');
    expect(box.classList.contains('dialog')).toBe(true);
    expect(box.classList.contains('dialog-viewer')).toBe(true);
    const header = box.querySelector('.dialog-header');
    expect([...(header?.children ?? [])].map((el) => el.tagName)).toEqual(['SPAN', 'H2', 'A', 'BUTTON']);
  });

  it('initialFocus가 있으면 열릴 때 그 요소로, Esc로 닫으면 트리거로 돌아간다', () => {
    render(<Viewer />);
    const trigger = open();
    expect(document.activeElement).toBe(screen.getByTestId('body'));
    fireEvent.keyDown(screen.getByTestId('body'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('iframe은 탭 정류장이고 포커스 가드는 순환 끝에서 빠진다 — 첫 정류장에서 Shift+Tab은 iframe으로', () => {
    render(<Viewer />);
    open();
    const download = screen.getByRole('link', { name: '받기' });
    download.focus();
    fireEvent.keyDown(download, { key: 'Tab', shiftKey: true });
    expect(document.activeElement?.tagName).toBe('IFRAME');
  });

  it('iframe이 마지막 정류장이면 Tab은 첫 정류장으로 순환한다(트랩 밖 0)', () => {
    render(<Viewer guard={false} />);
    open();
    const frame = screen.getByTitle('미리보기');
    frame.focus();
    expect(document.activeElement).toBe(frame);
    fireEvent.keyDown(frame, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '받기' }));
  });
});
