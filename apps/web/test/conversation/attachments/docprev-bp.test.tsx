/**
 * CMP-42 docprev-bp(2026-12-15): ① 분할은 wide이면서 threadRoomy(≥ 1120)일 때만 — 1024–1119는 창 전체 모달 ② 모달에서 「받기」가 만료로 사라지면 포커스는 본문 영역(Dialog 상자 아님)
 * ③ WebKit처럼 탭한 버튼이 포커스를 받지 않아 Dialog가 카드 조상(.msg-item)을 트리거로 기록해도 닫으면 카드 미리보기 버튼으로.
 * 참고 출처: 일반 관념(WebKit 탭 포커스 비부여 대응).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { App } from '../../../src/App.js';
import type { DataSource, Snapshot } from '../../../src/data/index.js';
import { DOCUMENT_PREVIEW_COPY } from '../../../src/ui/copy.js';
import { T0, memory, seed } from '../../helpers/fixtures.js';
import { installViewport, resizeTo } from '../../helpers/viewport.js';
import { attachment } from './fixtures.js';

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(() => new Promise<Response>(() => undefined));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const viewerDialogs = () => [...document.querySelectorAll('.dialog-viewer[role="dialog"]')];
const split = () => document.querySelector<HTMLElement>('section.doc-preview-split');
const body = () => document.querySelector<HTMLElement>('.doc-preview-body');
const previewCalls = () => fetchMock.mock.calls.filter(([url]) => /\/preview(\?|$)/u.test(String(url))).length;

function cardButton(region: 'main' | 'thread', messageId = 'm1'): HTMLElement {
  const scope = region === 'thread' ? '.thread-panel' : '.conversation-pane';
  const el = document.querySelector<HTMLElement>(`${scope} [data-message-id="${messageId}"] .doc-preview-open`);
  if (el === null) throw new Error(`${region} 미리보기 버튼 없음`);
  return el;
}

/** 루트 m1(본문 첨부 doc) + 답글 r1(선택 첨부 replyDoc). 스레드는 thread=true일 때 연다. */
async function mountShell(width: number, doc: AttachmentView, opts: { readonly thread?: boolean } = {}) {
  installViewport(width);
  const base = memory();
  const snap: Snapshot = seed({
    messages: [
      { id: 'm1', conversationId: 'c1', author: '홍길동', createdAt: T0, body: '보고서', replyCount: 1, attachments: [doc] },
      { id: 'r1', conversationId: 'c1', rootId: 'm1', author: '김철수', createdAt: T0, body: '답글', replyCount: 0 },
    ],
  });
  const ds: DataSource = { ...base, getSnapshot: () => snap, subscribe: () => () => undefined };
  render(<App dataSource={ds} />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'general' }));
  });
  if (opts.thread !== false) {
    const reply = document.querySelector<HTMLElement>('[data-reply-for="m1"]');
    if (reply === null) throw new Error('답글 버튼 없음');
    act(() => {
      fireEvent.click(reply);
    });
    expect(document.querySelector('.thread-panel')).not.toBeNull();
  }
}

function open(button: HTMLElement) {
  button.focus();
  act(() => {
    fireEvent.click(button);
  });
}

const pdf = () => attachment({ mime: 'application/pdf', filename: '보고서.pdf', has_macros: false, byte_size: 3_800 });

describe('분할 시작 폭 1120(threadRoomy) — 1024–1119는 모달', () => {
  it.each([1024, 1032, 1100, 1119])('CMP-42: wide %i 스레드 열림 → 분할 0·dialog 1', async (width) => {
    await mountShell(width, pdf());
    open(cardButton('thread'));
    expect(split()).toBeNull();
    expect(viewerDialogs()).toHaveLength(1);
  });

  it.each([1120, 1280, 1440])('CMP-42: wide %i 스레드 열림 → 분할 1·dialog 0', async (width) => {
    await mountShell(width, pdf());
    open(cardButton('thread'));
    expect(split()).not.toBeNull();
    expect(viewerDialogs()).toHaveLength(0);
  });

  it('CMP-42: 1120 → 1119 → 1120 리사이즈: 분할 ↔ 모달 ↔ 분할, 같은 첨부·「원문」 유지, /preview 재요청 0', async () => {
    const doc = attachment({ mime: 'text/html', filename: 'page.html', has_macros: false, byte_size: 2_000 });
    await mountShell(1120, doc);
    open(cardButton('thread'));
    expect(split()).not.toBeNull();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }));
    });
    await settle();
    const before = previewCalls();
    expect(before).toBeGreaterThan(0);
    act(() => {
      resizeTo(1119);
    });
    await settle();
    expect(split()).toBeNull();
    expect(viewerDialogs()).toHaveLength(1);
    expect(screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }).getAttribute('aria-pressed')).toBe('true');
    act(() => {
      resizeTo(1120);
    });
    await settle();
    expect(split()).not.toBeNull();
    expect(viewerDialogs()).toHaveLength(0);
    expect(screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }).getAttribute('aria-pressed')).toBe('true');
    expect(previewCalls()).toBe(before);
  });
});

describe('모달 포커스(D1·D2)', () => {
  it('CMP-42 D1: 모달에서 「받기」 포커스 중 만료(HEAD 404)로 버튼이 사라지면 포커스는 본문 영역(상자 아님)', async () => {
    fetchMock.mockImplementation((_url: unknown, init?: RequestInit) =>
      init?.method === 'HEAD' ? Promise.resolve(new Response(null, { status: 404 })) : new Promise<Response>(() => undefined),
    );
    await mountShell(1440, pdf(), { thread: false });
    open(cardButton('main'));
    expect(viewerDialogs()).toHaveLength(1);
    const download = document.querySelector<HTMLElement>('.dialog-viewer .doc-preview-download') as HTMLElement;
    download.focus();
    act(() => {
      fireEvent.click(download);
    });
    await settle();
    await settle();
    expect(document.querySelector('.dialog-viewer .doc-preview-download')).toBeNull();
    expect(document.activeElement).toBe(body());
    expect(document.activeElement).not.toBe(viewerDialogs()[0]);
  });

  it.each([
    ['닫기 클릭(detail 0)', (close: HTMLElement) => fireEvent.click(close)],
    ['Esc', () => fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })],
  ] as const)('CMP-42 D2: WebKit처럼 포커스 가능한 조상(.msg-item)이 열기 직전 활성이어도 %s → 카드 미리보기 버튼으로 복귀', async (_label, closeIt) => {
    await mountShell(1440, pdf(), { thread: false });
    const button = cardButton('main');
    const item = button.closest<HTMLElement>('.msg-item') as HTMLElement;
    item.tabIndex = -1;
    item.focus();
    expect(document.activeElement).toBe(item);
    act(() => {
      fireEvent.click(button);
    });
    expect(viewerDialogs()).toHaveLength(1);
    const close = document.querySelector<HTMLElement>('.dialog-viewer .dialog-close') as HTMLElement;
    act(() => {
      closeIt(close);
    });
    await settle();
    expect(viewerDialogs()).toHaveLength(0);
    expect(document.activeElement).toBe(cardButton('main'));
  });

  it('CMP-42 D2: 마우스 닫기(detail > 0)는 preventScroll, 키보드 닫기는 스크롤 포함', async () => {
    await mountShell(1440, pdf(), { thread: false });
    const calls: (FocusOptions | undefined)[] = [];
    const realFocus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function focus(this: HTMLElement, options?: FocusOptions) {
      if (this.classList.contains('doc-preview-open')) calls.push(options);
      realFocus.call(this, options);
    };
    try {
      for (const detail of [1, 0]) {
        const button = cardButton('main');
        const item = button.closest<HTMLElement>('.msg-item') as HTMLElement;
        item.tabIndex = -1;
        item.focus();
        act(() => {
          fireEvent.click(button);
        });
        calls.length = 0;
        act(() => {
          fireEvent.click(document.querySelector<HTMLElement>('.dialog-viewer .dialog-close') as HTMLElement, { detail });
        });
        await settle();
        expect(calls.at(-1)?.preventScroll === true).toBe(detail > 0);
      }
    } finally {
      HTMLElement.prototype.focus = realFocus;
    }
  });
});
