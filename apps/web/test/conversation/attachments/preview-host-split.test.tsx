/**
 * CMP-42 docprev-split(★D, UI_STATES §2-21 A′): wide에서 스레드 패널이 열려 있으면 문서 미리보기는 스레드 옆 비모달 영역
 * (`section.doc-preview-split`, role=region)으로 사이드바+본문 자리만 덮고, 스레드는 계속 읽고 답글을 쓸 수 있다.
 * 스레드 닫힘·medium·compact는 기존 Dialog. 실브라우저처럼 inert 조상 안 focus()를 무시하는 스텁을 쓴다.
 * 참고 출처: 일반 관념(스레드와 나란한 문서 뷰어).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { App } from '../../../src/App.js';
import { DocumentPreviewView, type PreviewState } from '../../../src/features/conversation/attachments/DocumentPreview.js';
import type { DataSource, Snapshot } from '../../../src/data/index.js';
import { DOCUMENT_PREVIEW_COPY } from '../../../src/ui/copy.js';
import { T0, memory, seed } from '../../helpers/fixtures.js';
import { installViewport, resizeTo } from '../../helpers/viewport.js';
import { attachment } from './fixtures.js';

function inertBlocked(el: Element): boolean {
  for (let e: Element | null = el; e !== null; e = e.parentElement) if ((e as HTMLElement).inert === true || e.hasAttribute('inert')) return true;
  return false;
}
const realFocus = HTMLElement.prototype.focus;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  HTMLElement.prototype.focus = function focus(this: HTMLElement, options?: FocusOptions) {
    if (!inertBlocked(this)) realFocus.call(this, options);
  };
  // 응답이 오지 않는 fetch — 뷰어는 loading으로 열린 채 남는다.
  fetchMock = vi.fn(() => new Promise<Response>(() => undefined));
  vi.stubGlobal('fetch', fetchMock);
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

/** 문서 뷰어 Dialog(medium 스레드 오버레이도 role=dialog라 뷰어 클래스로 센다). */
const viewerDialogs = () => [...document.querySelectorAll('.dialog-viewer[role="dialog"]')];
const split = () => document.querySelector<HTMLElement>('section.doc-preview-split');
const threadBox = () => document.querySelector<HTMLTextAreaElement>('[data-composer="thread"] textarea');
const mainBox = () => document.querySelector<HTMLTextAreaElement>('[data-composer="main"] textarea');
const previewCalls = () => fetchMock.mock.calls.filter(([url]) => /\/preview(\?|$)/u.test(String(url))).length;

function cardButton(region: 'main' | 'thread', messageId = 'm1'): HTMLElement {
  const scope = region === 'thread' ? '.thread-panel' : '.conversation-pane';
  const el = document.querySelector<HTMLElement>(`${scope} [data-message-id="${messageId}"] .doc-preview-open`);
  if (el === null) throw new Error(`${region} 미리보기 버튼 없음`);
  return el;
}

/** 루트 m1(본문 첨부 doc) + 답글 r1(선택 첨부 replyDoc). 스레드는 thread=true일 때 연다. */
async function mountShell(width: number, doc: AttachmentView, opts: { readonly thread?: boolean; readonly replyDoc?: AttachmentView } = {}) {
  installViewport(width);
  const base = memory();
  const snap: Snapshot = seed({
    messages: [
      { id: 'm1', conversationId: 'c1', author: '홍길동', createdAt: T0, body: '보고서', replyCount: 1, attachments: [doc] },
      { id: 'r1', conversationId: 'c1', rootId: 'm1', author: '김철수', createdAt: T0, body: '답글', replyCount: 0, ...(opts.replyDoc === undefined ? {} : { attachments: [opts.replyDoc] }) },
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

describe('wide·스레드 열림: 문서 뷰어를 스레드 옆 비모달 분할로(CMP-42 docprev-split)', () => {
  it('CMP-42: wide 1440 스레드 열림 → role=region(이름 = 파일명 미리보기) 분할, dialog 0개, 셸 안에 그린다', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const region = split();
    expect(region).not.toBeNull();
    expect(region?.getAttribute('role')).toBe('region');
    expect(region?.getAttribute('aria-label')).toBe(DOCUMENT_PREVIEW_COPY.region('보고서.pdf'));
    expect(region?.closest('.app-shell')).not.toBeNull();
    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
    expect(region?.querySelector('.dialog-header .dialog-title')?.textContent).toBe('보고서.pdf');
  });

  it.each([
    ['wide 스레드 닫힘', 1440, false],
    ['medium 900 스레드 열림', 900, true],
    ['compact 390', 390, false],
  ] as const)('CMP-42: %s → 지금처럼 Dialog 모달(분할 0)', async (_label, width, thread) => {
    await mountShell(width, pdf(), { thread });
    open(cardButton(thread ? 'thread' : 'main'));
    expect(viewerDialogs()).toHaveLength(1);
    expect(split()).toBeNull();
  });

  it('CMP-42: 분할 동안 사이드바·분할선·본문은 inert, 스레드 패널·live region·연결 배너는 inert 아님, 스레드 작성기 입력 가능', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const shell = document.querySelector<HTMLElement>('.app-shell');
    const sidebar = shell?.querySelector<HTMLElement>(':scope > .sidebar');
    const splitters = [...(shell?.querySelectorAll<HTMLElement>(':scope > .splitter') ?? [])];
    expect(sidebar).toBeTruthy();
    expect(splitters.length).toBeGreaterThan(0);
    expect(inertBlocked(sidebar as HTMLElement)).toBe(true);
    splitters.forEach((s) => expect(inertBlocked(s)).toBe(true));
    expect(inertBlocked(document.querySelector('.conversation-pane') as HTMLElement)).toBe(true);
    expect(inertBlocked(document.querySelector('.thread-panel') as HTMLElement)).toBe(false);
    expect(inertBlocked(document.querySelector('div.visually-hidden[aria-live="polite"]') as HTMLElement)).toBe(false);
    expect(inertBlocked(document.querySelector('.connection-banner') as HTMLElement)).toBe(false);
    expect(inertBlocked(split() as HTMLElement)).toBe(false);
    const box = threadBox();
    expect(box).not.toBeNull();
    box?.focus();
    expect(document.activeElement).toBe(box);
    fireEvent.change(box as HTMLTextAreaElement, { target: { value: '확인했습니다' } });
    expect(threadBox()?.value).toBe('확인했습니다');
  });

  it('CMP-42: 열면 포커스는 뷰어 본문, 뷰어 안 Esc → 닫힘 + 연 스레드 카드 버튼으로 포커스, inert 해제', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    expect(document.activeElement).toBe(split()?.querySelector('.doc-preview-body'));
    act(() => {
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    });
    await settle();
    expect(split()).toBeNull();
    expect(document.activeElement).toBe(cardButton('thread'));
    expect(inertBlocked(document.querySelector('.conversation-pane') as HTMLElement)).toBe(false);
    expect(inertBlocked(document.querySelector('.app-shell > .sidebar') as HTMLElement)).toBe(false);
  });

  it('CMP-42: IME 조합 중 Esc는 뷰어를 닫지 않는다', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    act(() => {
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape', isComposing: true });
    });
    expect(split()).not.toBeNull();
  });

  it('CMP-42: 본문 카드에서 열고 「닫기」 → 본문 카드 버튼으로 포커스(본문 inert가 같은 커밋에 풀림, BODY 0)', async () => {
    await mountShell(1440, pdf());
    open(cardButton('main'));
    expect(split()).not.toBeNull();
    const close = split()?.querySelector<HTMLElement>('.dialog-close');
    act(() => {
      fireEvent.click(close as HTMLElement);
    });
    await settle();
    expect(split()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(cardButton('main'));
  });

  it('CMP-42: 스레드 작성기 안 Esc는 뷰어를 닫지 않는다(입력 있음 → 스레드 규칙의 두 번 Esc 안내만)', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const box = threadBox() as HTMLTextAreaElement;
    box.focus();
    fireEvent.change(box, { target: { value: '작성 중' } });
    act(() => {
      fireEvent.keyDown(box, { key: 'Escape' });
    });
    await settle();
    expect(split()).not.toBeNull();
    expect(document.querySelector('.thread-panel')).not.toBeNull();
  });

  it('CMP-42: 분할 중 스레드를 닫아도 본문 카드가 남으면 그 자리에서 모달로 전환(같은 첨부·재요청 0)', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const before = previewCalls();
    const box = threadBox() as HTMLTextAreaElement;
    box.focus();
    act(() => {
      fireEvent.keyDown(box, { key: 'Escape' });
    });
    await settle();
    expect(document.querySelector('.thread-panel')).toBeNull();
    expect(split()).toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: '보고서.pdf' })).toBeTruthy();
    expect(previewCalls()).toBe(before);
  });

  it('CMP-42: 답글에만 있는 카드에서 열고 스레드를 닫으면 뷰어도 닫히고 포커스는 작성기(BODY 0)', async () => {
    const replyDoc = attachment({ mime: 'application/pdf', filename: '답글.pdf', has_macros: false, byte_size: 2_000 });
    await mountShell(1440, pdf(), { replyDoc });
    open(cardButton('thread', 'r1'));
    expect(split()).not.toBeNull();
    const box = threadBox() as HTMLTextAreaElement;
    box.focus();
    act(() => {
      fireEvent.keyDown(box, { key: 'Escape' });
    });
    await settle();
    expect(document.querySelector('.thread-panel')).toBeNull();
    expect(split()).toBeNull();
    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(mainBox());
  });

  it('CMP-42: wide → medium → wide 리사이즈: 분할 ↔ 모달 전환에도 같은 첨부·「원문」 선택 유지, /preview 재요청 0', async () => {
    const doc = attachment({ mime: 'text/html', filename: 'page.html', has_macros: false, byte_size: 2_000 });
    await mountShell(1440, doc);
    open(cardButton('thread'));
    expect(split()).not.toBeNull();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }));
    });
    await settle();
    const before = previewCalls();
    expect(before).toBeGreaterThan(0);
    act(() => {
      resizeTo(900);
    });
    await settle();
    expect(document.querySelector<HTMLElement>('.app-shell')?.dataset.layout).toBe('medium');
    expect(split()).toBeNull();
    expect(viewerDialogs()).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'page.html' })).toBeTruthy();
    expect(screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }).getAttribute('aria-pressed')).toBe('true');
    act(() => {
      resizeTo(1440);
    });
    await settle();
    expect(split()).not.toBeNull();
    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
    expect(screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }).getAttribute('aria-pressed')).toBe('true');
    expect(previewCalls()).toBe(before);
  });
});

describe('분할 ↔ 모달 전환 뒤 본문 폭 관찰(CMP-42 docprev-split)', () => {
  it('CMP-42: 감싸개가 바뀌어 본문 영역이 새 요소가 되면 폭 관찰도 새 요소로 옮겨 좁은 HTML 「보기 크기」 판정이 이어진다', () => {
    const observers: { readonly cb: ResizeObserverCallback; readonly targets: Set<Element> }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      },
    );
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly targets = new Set<Element>();
        constructor(readonly cb: ResizeObserverCallback) {
          observers.push(this);
        }
        observe(el: Element) {
          this.targets.add(el);
        }
        unobserve(el: Element) {
          this.targets.delete(el);
        }
        disconnect() {
          this.targets.clear();
        }
      },
    );
    const resize = (el: Element, width: number) =>
      observers
        .filter((o) => o.targets.has(el))
        .forEach((o) => act(() => o.cb([{ target: el, contentRect: { width, height: 600 } } as unknown as ResizeObserverEntry], o as unknown as ResizeObserver)));
    const slot = document.createElement('div');
    document.body.append(slot);
    const request = vi.fn();
    const state: PreviewState = { name: 'ready', content: { kind: 'html', snapshot: true } };
    const props = {
      attachment: attachment({ mime: 'text/html', filename: 'page.html', has_macros: false, byte_size: 2_000 }),
      state,
      announce: '',
      onRetry: vi.fn(),
      onClose: vi.fn(),
      htmlMode: 'render' as const,
      onHtmlMode: vi.fn(),
      snapshot: { state: null, request },
    };
    const { rerender } = render(<DocumentPreviewView {...props} splitSlot={slot} />);
    expect(slot.querySelector('.doc-preview-body')).not.toBeNull();
    rerender(<DocumentPreviewView {...props} splitSlot={null} />);
    const body = document.querySelector('.dialog-viewer .doc-preview-body');
    expect(body).not.toBeNull();
    resize(body as Element, 800);
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('group', { name: DOCUMENT_PREVIEW_COPY.sizeMode.group })).toBeTruthy();
  });
});
