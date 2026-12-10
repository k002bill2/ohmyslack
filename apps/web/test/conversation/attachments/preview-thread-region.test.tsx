/**
 * 본문·스레드 패널에 같은 첨부 카드(같은 data-message-id)가 둘일 때 뷰어는 연 영역 기준으로 동작한다(UI_STATES §2-21-3·§2-21-5).
 * 스레드 카드에서 열면 원격 삭제·조용히 닫힘 포커스는 스레드 답글 작성기, Esc는 스레드 카드 버튼으로 돌아간다.
 * 참고 출처: docprev-rotate-review.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { App } from '../../../src/App.js';
import type { DataSource, Snapshot } from '../../../src/data/index.js';
import { ATTACHMENT_COPY, DOCUMENT_PREVIEW_COPY } from '../../../src/ui/copy.js';
import { T0, memory, seed } from '../../helpers/fixtures.js';
import { installViewport, resizeTo } from '../../helpers/viewport.js';
import { attachment } from './fixtures.js';

function inertBlocked(el: Element): boolean {
  for (let e: Element | null = el; e !== null; e = e.parentElement) if ((e as HTMLElement).inert === true || e.hasAttribute('inert')) return true;
  return false;
}
const realFocus = HTMLElement.prototype.focus;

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

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** 스냅숏을 바꿀 수 있는 셸(원격 삭제·항목 사라짐 흉내). */
function mountShell(width: number, doc: AttachmentView) {
  installViewport(width);
  const base = memory();
  let snap: Snapshot = seed({
    messages: [
      { id: 'm1', conversationId: 'c1', author: '홍길동', createdAt: T0, body: '보고서', replyCount: 0, attachments: [doc] },
      { id: 'm2', conversationId: 'c1', author: '김철수', createdAt: T0, body: '반갑습니다', replyCount: 0 },
    ],
  });
  const listeners = new Set<() => void>();
  const ds: DataSource = {
    ...base,
    getSnapshot: () => snap,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  render(<App dataSource={ds} />);
  const update = (next: (s: Snapshot) => Snapshot) =>
    act(() => {
      snap = next(snap);
      listeners.forEach((l) => l());
    });
  return { update };
}


function cardButton(region: 'main' | 'thread'): HTMLElement {
  const scope = region === 'thread' ? '.thread-panel' : '.conversation-pane';
  const el = document.querySelector<HTMLElement>(`${scope} [data-message-id="m1"] .doc-preview-open`);
  if (el === null) throw new Error(`${region} 미리보기 버튼 없음`);
  return el;
}
const threadBox = () => document.querySelector<HTMLElement>('[data-composer="thread"] textarea');
const mainBox = () => document.querySelector<HTMLElement>('[data-composer="main"] textarea');
const live = () => document.querySelector('div.visually-hidden[aria-live="polite"]');

/** wide 1920: 본문 카드 + 열린 스레드 패널의 루트 카드, 스레드 카드에서 뷰어를 연다. */
async function openFromThread(doc: AttachmentView) {
  installViewport(1920);
  const base = memory();
  let snap: Snapshot = seed({
    messages: [
      { id: 'm1', conversationId: 'c1', author: '홍길동', createdAt: T0, body: '보고서', replyCount: 1, attachments: [doc] },
      { id: 'r1', conversationId: 'c1', parentId: 'm1', author: '김철수', createdAt: T0, body: '답글', replyCount: 0 },
    ],
  });
  const listeners = new Set<() => void>();
  const ds: DataSource = {
    ...base,
    getSnapshot: () => snap,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  render(<App dataSource={ds} />);
  const update = (next: (s: Snapshot) => Snapshot) =>
    act(() => {
      snap = next(snap);
      listeners.forEach((l) => l());
    });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'general' }));
  });
  const reply = document.querySelector<HTMLElement>('[data-reply-for="m1"]');
  if (reply === null) throw new Error('답글 버튼 없음');
  act(() => {
    fireEvent.click(reply);
  });
  const button = cardButton('thread');
  button.focus();
  act(() => {
    fireEvent.click(button);
  });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  return { update };
}

const pdf = () => attachment({ mime: 'application/pdf', filename: '보고서.pdf', has_macros: false, byte_size: 3_800 });

describe('본문·스레드 같은 첨부 카드 — 연 영역 기준(docprev-rotate-fix1)', () => {
  it('스레드 카드에서 열고 루트 원격 삭제: 스레드 답글 작성기 포커스 + G-61 1회', async () => {
    const { update } = await openFromThread(pdf());
    update((s) => ({ ...s, messages: s.messages.map((m) => (m.id === 'm1' ? { ...m, deleted: true } : m)) }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(threadBox()).not.toBeNull();
    expect(document.activeElement).toBe(threadBox());
    expect(live()?.textContent).toBe(ATTACHMENT_COPY.expired);
  });

  it('스레드 카드에서 열고 Esc: 스레드 카드 버튼으로 복귀', async () => {
    await openFromThread(pdf());
    act(() => {
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(cardButton('thread'));
  });

  it('스레드 패널만 닫혀도 본문 카드가 남아 있으면 뷰어 유지', async () => {
    await openFromThread(pdf());
    const closeThread = screen.getAllByRole('button', { name: '닫기' }).find((b) => b.closest('.thread-panel') !== null);
    if (closeThread === undefined) throw new Error('스레드 닫기 버튼 없음');
    act(() => {
      fireEvent.click(closeThread);
    });
    await settle();
    expect(document.querySelector('.thread-panel')).toBeNull();
    expect(cardButton('main')).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('조용히 닫힌 뒤(항목째 사라짐) 포커스는 BODY가 아니라 작성기, 낭독 0', async () => {
    const { update } = await openFromThread(pdf());
    update((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== 'm1' && m.parentId !== 'm1') }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(mainBox());
    expect(live()?.textContent).toBe('');
  });
});
