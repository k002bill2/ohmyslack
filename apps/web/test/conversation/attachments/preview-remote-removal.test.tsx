/**
 * QA3 P2(UI_STATES §2-21-3): 뷰어를 연 채 다른 기기에서 메시지가 삭제돼 카드가 사라지면 뷰어도 닫히고(카드 안 마운트 구조 유지),
 * 포커스는 `body`가 아니라 그 대화의 작성기 입력란으로 가며 G-61을 기존 live region으로 1번 낭독한다. S1 텍스트·S2 PDF 같은 경로.
 * QA4 P1: 실브라우저는 `inert` 조상 안 요소의 `focus()`를 무시한다(jsdom은 아님) — 아래 스텁으로 흉내 내야 정리 순서 결함이 잡힌다.
 * 참고 출처: 일반 관념(포커스 관리·inert 포커스 순서).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { AttachmentList } from '../../../src/features/conversation/attachments/AttachmentList.js';
import { ATTACHMENT_COPY } from '../../../src/ui/copy.js';
import { MessageItem, type MessageItemData } from '../../../src/features/conversation/MessageItem.js';
import { attachment } from './fixtures.js';

/** 자신이나 조상이 inert면 브라우저처럼 focus()를 무시한다(HTML inert: 포커스 불가). */
function inertBlocked(el: Element): boolean {
  for (let e: Element | null = el; e !== null; e = e.parentElement) if ((e as HTMLElement).inert === true || e.hasAttribute('inert')) return true;
  return false;
}
const realFocus = HTMLElement.prototype.focus;

/** 정리 뒤로 미룬 작업(마이크로태스크·타이머 0)까지 흘려보낸다. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  HTMLElement.prototype.focus = function focus(this: HTMLElement, options?: FocusOptions) {
    if (!inertBlocked(this)) realFocus.call(this, options);
  };
  // 응답이 오지 않는 fetch — 뷰어는 loading으로 열린 채 남는다.
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
});

afterEach(() => {
  HTMLElement.prototype.focus = realFocus;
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
    it(`${label}: 카드 제거 → 뷰어 닫힘 + 포커스 작성기 입력란 + G-61 낭독 1회`, async () => {
      const announce = vi.fn();
      const { rerender } = openViewer(view, announce);
      act(() => {
        rerender(<Conversation items={[{ id: 'm1', deleted: true, attachments: [view] }]} announce={announce} />);
      });
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '작성기' }));
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(ATTACHMENT_COPY.expired);
    });
  }

  it('뷰어가 열린 동안 배경 작성기는 inert라 스텁이 포커스를 막는다(스텁 자체 확인)', () => {
    openViewer(cases[0]![1], vi.fn());
    const composer = screen.getByRole('textbox', { name: '작성기', hidden: true });
    composer.focus();
    expect(document.activeElement).not.toBe(composer);
  });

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

  it('정리 뒤에도 작성기가 아직 inert 조상 안이면 옮기지 않고, 다음 프레임에 inert가 풀렸으면 그때 작성기로 옮긴다', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => frames.push(cb)));
    const view = cases[0]![1];
    const { rerender } = openViewer(view, vi.fn());
    // jsdom은 inert를 구현하지 않아 Dialog의 배경 inert가 속성으로 남지 않는다 — 정리 직후에도 inert가 남은 실브라우저 순서를 속성으로 흉내 낸다.
    const holder = document.querySelector<HTMLElement>('[data-composer="main"]');
    if (holder === null) throw new Error('작성기 영역 없음');
    holder.setAttribute('inert', '');
    act(() => {
      rerender(<Conversation items={[{ id: 'm1', deleted: true, attachments: [view] }]} announce={vi.fn()} />);
    });
    await settle();
    const composer = screen.getByRole('textbox', { name: '작성기', hidden: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).not.toBe(composer);
    expect(frames).toHaveLength(1);
    holder.removeAttribute('inert');
    act(() => {
      frames.forEach((cb) => cb(0));
    });
    expect(document.activeElement).toBe(composer);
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

/** 실제 MessageItem 경로(review4 P3-2): 원격 삭제 = 같은 항목이 `deleted: true`로 다시 그려져 자리표시자가 된다. 스레드 패널 안 카드는 스레드 답글 작성기로. */
function Shell({ main, thread, announce }: { readonly main: MessageItemData; readonly thread: MessageItemData; readonly announce: (text: string) => void }) {
  return (
    <div>
      <section className="conversation-pane">
        <ul>
          <MessageItem message={main} announce={announce} />
        </ul>
        <div data-composer="main">
          <textarea aria-label="작성기" />
        </div>
      </section>
      <aside className="thread-panel">
        <ul>
          <MessageItem message={thread} announce={announce} />
        </ul>
        <div data-composer="thread">
          <textarea aria-label="답글 작성기" />
        </div>
      </aside>
    </div>
  );
}

describe('원격 삭제 — 실제 MessageItem 재렌더(review4 P3-2·QA4 P1)', () => {
  const pdf = attachment({ mime: 'application/pdf', filename: '보고서.pdf', has_macros: false, byte_size: 3_800 });
  const txt = attachment({ mime: 'text/plain', filename: 'notes.txt', has_macros: false, byte_size: 20 });
  const main: MessageItemData = { id: 'm1', author: '홍길동', authorId: 'u1', createdAt: '2026-12-09T01:00:00.000Z', body: '첨부', attachments: [pdf] };
  const reply: MessageItemData = { id: 'r1', author: '홍길동', authorId: 'u1', createdAt: '2026-12-09T01:01:00.000Z', body: '답글 첨부', attachments: [txt] };

  function open(name: string) {
    const button = screen.getByRole('button', { name: new RegExp(name) });
    button.focus();
    act(() => {
      fireEvent.click(button);
    });
    expect(screen.getByRole('dialog')).toBeTruthy();
  }

  it('대화 본문 카드: deleted:true 재렌더 → 자리표시자 + 본문 작성기 포커스 + G-61 1회', async () => {
    const announce = vi.fn();
    const { rerender } = render(<Shell main={main} thread={reply} announce={announce} />);
    open('보고서.pdf');
    act(() => {
      rerender(<Shell main={{ ...main, deleted: true }} thread={reply} announce={announce} />);
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-message-id="m1"] .msg-deleted')).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '작성기' }));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(ATTACHMENT_COPY.expired);
  });

  it('스레드 패널 안 카드: deleted:true 재렌더 → 스레드 답글 작성기 포커스 + G-61 1회', async () => {
    const announce = vi.fn();
    const { rerender } = render(<Shell main={main} thread={reply} announce={announce} />);
    open('notes.txt');
    act(() => {
      rerender(<Shell main={main} thread={{ ...reply, deleted: true }} announce={announce} />);
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '답글 작성기' }));
    expect(announce).toHaveBeenCalledTimes(1);
  });
});
