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
/** 분할 동안 셸이 inert로 덮는 사이드바·분할선. */
const shellCovered = () => [...document.querySelectorAll<HTMLElement>('.app-shell > .sidebar, .app-shell > .splitter')];
const previewCalls = () => fetchMock.mock.calls.filter(([url]) => /\/preview(\?|$)/u.test(String(url))).length;

function cardButton(region: 'main' | 'thread', messageId = 'm1'): HTMLElement {
  const scope = region === 'thread' ? '.thread-panel' : '.conversation-pane';
  const el = document.querySelector<HTMLElement>(`${scope} [data-message-id="${messageId}"] .doc-preview-open`);
  if (el === null) throw new Error(`${region} 미리보기 버튼 없음`);
  return el;
}

/** 루트 m1(본문 첨부 doc) + 답글 r1(선택 첨부 replyDoc). 스레드는 thread=true일 때 연다. */
async function mountShell(width: number, doc: AttachmentView, opts: { readonly thread?: boolean; readonly replyDoc?: AttachmentView; readonly connection?: Snapshot['connection'] } = {}) {
  installViewport(width);
  const base = memory();
  const snap: Snapshot = seed({
    ...(opts.connection === undefined ? {} : { connection: opts.connection }),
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
  it('CMP-42: wide 1440 스레드 열림 → role=region 분할(이름 = 머리 제목, 안쪽 본문 영역 「파일명 미리보기」와 겹치지 않음), dialog 0개, 셸 안에 그린다', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const region = split();
    expect(region).not.toBeNull();
    expect(region?.getAttribute('role')).toBe('region');
    expect(region?.hasAttribute('aria-label')).toBe(false);
    const titleId = region?.getAttribute('aria-labelledby') ?? '';
    expect(titleId).not.toBe('');
    expect(document.getElementById(titleId)?.textContent).toBe('보고서.pdf');
    expect(screen.getByRole('region', { name: '보고서.pdf' })).toBe(region);
    expect(screen.getByRole('region', { name: DOCUMENT_PREVIEW_COPY.region('보고서.pdf') })).toBe(region?.querySelector('.doc-preview-body'));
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
    // 연결 배너 회피 규칙의 기준 상자(doc-preview.css): 분할 중에만 셸에 data-doc-preview="split".
    expect(shell?.dataset.docPreview).toBe('split');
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
    expect(document.querySelector<HTMLElement>('.app-shell')?.dataset.docPreview).toBeUndefined();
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
    // 분할이 끝나면 셸이 건 inert는 풀린다(모달 Dialog는 #root에 따로 건다 — 속성으로 직접 확인).
    expect(document.activeElement).not.toBe(document.body);
    expect(shellCovered().some((el) => el.hasAttribute('inert'))).toBe(false);
    act(() => {
      resizeTo(1440);
    });
    await settle();
    expect(split()).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(split()?.contains(document.activeElement)).toBe(true);
    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
    expect(screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }).getAttribute('aria-pressed')).toBe('true');
    expect(previewCalls()).toBe(before);
  });

  it('CMP-42: 대화 전환(Ctrl+Alt+↓)으로 분할이 끝나면 사이드바·분할선 inert가 풀리고 포커스는 BODY가 아니다', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    expect(split()).not.toBeNull();
    expect(shellCovered().every((el) => el.hasAttribute('inert'))).toBe(true);
    const box = threadBox() as HTMLTextAreaElement;
    box.focus();
    act(() => {
      fireEvent.keyDown(box, { key: 'ArrowDown', ctrlKey: true, altKey: true });
    });
    await settle();
    expect(document.querySelector('.thread-panel')).toBeNull();
    expect(split()).toBeNull();
    expect(shellCovered().length).toBeGreaterThan(0);
    expect(shellCovered().some((el) => el.hasAttribute('inert'))).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('CMP-42: 분할에서 「받기」 포커스 중 만료(HEAD 404)로 버튼이 사라지면 포커스는 본문 영역으로(BODY 아님, REVIEW 3.14)', async () => {
    fetchMock.mockImplementation((_url: unknown, init?: RequestInit) =>
      init?.method === 'HEAD' ? Promise.resolve(new Response(null, { status: 404 })) : new Promise<Response>(() => undefined),
    );
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const download = split()?.querySelector<HTMLElement>('.doc-preview-download') as HTMLElement;
    download.focus();
    expect(document.activeElement).toBe(download);
    act(() => {
      fireEvent.click(download);
    });
    await settle();
    await settle();
    expect(split()?.querySelector('.doc-preview-download')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(split()?.querySelector('.doc-preview-body'));
    // 포커스가 뷰어 안이라 Esc도 그대로 닫는다.
    act(() => {
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    });
    await settle();
    expect(split()).toBeNull();
  });

  it('CMP-42: 분할 영역의 포커스할 수 없는 곳(제목)을 눌러도 영역이 포커스를 받아 Esc로 닫힌다', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const region = split() as HTMLElement;
    expect(region.tabIndex).toBe(-1);
    region.focus();
    expect(document.activeElement).toBe(region);
    act(() => {
      fireEvent.keyDown(region, { key: 'Escape' });
    });
    await settle();
    expect(split()).toBeNull();
    expect(document.activeElement).toBe(cardButton('thread'));
  });
});

describe('분할 뷰어 포커스 소실 복구(CMP-42 docprev-split, REVIEW 3.14)', () => {
  it('CMP-42: HTML 「원문」 전환 버튼에 포커스가 있을 때 만료되어 전환이 사라지면 포커스는 본문 영역으로(BODY 아님)', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    const props = {
      attachment: attachment({ mime: 'text/html', filename: 'page.html', has_macros: false, byte_size: 2_000 }),
      announce: '',
      onRetry: vi.fn(),
      onClose: vi.fn(),
      htmlMode: 'render' as const,
      onHtmlMode: vi.fn(),
      splitSlot: slot,
    };
    const { rerender } = render(<DocumentPreviewView {...props} state={{ name: 'loading' }} />);
    const source = screen.getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source });
    source.focus();
    expect(document.activeElement).toBe(source);
    rerender(<DocumentPreviewView {...props} state={{ name: 'expired' }} />);
    await settle();
    expect(screen.queryByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(slot.querySelector('.doc-preview-body'));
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

describe('CMP-42 docprev-p3: 분할 닫힘 포커스 스크롤·연결 배너 회피 DOM', () => {
  const scrolls = () => vi.spyOn(HTMLElement.prototype, 'focus');
  const cardFocusCalls = (spy: ReturnType<typeof scrolls>) => spy.mock.calls.filter((_c, i) => spy.mock.contexts[i] === cardButton('thread'));

  it('CMP-42: 분할을 「닫기」 마우스 클릭(detail 1)으로 닫으면 카드로 포커스하되 preventScroll: true — 스레드 스크롤 위치 유지', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const spy = scrolls();
    act(() => {
      fireEvent.click(split()?.querySelector('.dialog-close') as HTMLElement, { detail: 1 });
    });
    await settle();
    expect(split()).toBeNull();
    expect(document.activeElement).toBe(cardButton('thread'));
    expect(cardFocusCalls(spy)).toEqual([[{ preventScroll: true }]]);
  });

  it('CMP-42: 「닫기」를 키보드(Enter·Space = click detail 0)로 닫으면 기존처럼 스크롤 포함 포커스(preventScroll 없음)', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const spy = scrolls();
    act(() => {
      fireEvent.click(split()?.querySelector('.dialog-close') as HTMLElement, { detail: 0 });
    });
    await settle();
    expect(document.activeElement).toBe(cardButton('thread'));
    expect(cardFocusCalls(spy)).toEqual([[undefined]]);
  });

  it('CMP-42: Esc로 닫으면 기존처럼 스크롤 포함 포커스(preventScroll 없음)', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const spy = scrolls();
    act(() => {
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    });
    await settle();
    expect(split()).toBeNull();
    expect(document.activeElement).toBe(cardButton('thread'));
    expect(cardFocusCalls(spy)).toEqual([[undefined]]);
  });

  it('CMP-42: 모달 경로(medium)의 닫기 클릭은 preventScroll을 쓰지 않는다(Dialog 트리거 복귀 불변)', async () => {
    await mountShell(900, pdf());
    open(cardButton('thread'));
    const spy = scrolls();
    act(() => {
      fireEvent.click(document.querySelector('.dialog-viewer .dialog-close') as HTMLElement, { detail: 1 });
    });
    await settle();
    expect(viewerDialogs()).toHaveLength(0);
    expect(spy.mock.calls.some(([o]) => o?.preventScroll === true)).toBe(false);
  });

  it('CMP-42: 연결 배너 회피 DOM — offline이면 배너(hidden 아님)가 슬롯·스레드의 앞 형제이며 셸 직계, CSS 일반 형제 선택자가 맞는다', async () => {
    await mountShell(1440, pdf(), { connection: 'offline' });
    open(cardButton('thread'));
    const shell = document.querySelector('.app-shell') as HTMLElement;
    const banner = document.querySelector('.connection-banner') as HTMLElement;
    const slot = document.querySelector('.doc-preview-slot') as HTMLElement;
    const thread = document.querySelector('.thread-wide') as HTMLElement;
    expect(banner.hasAttribute('hidden')).toBe(false);
    for (const el of [banner, slot, thread]) expect(el.parentElement).toBe(shell);
    for (const el of [slot, thread]) expect(banner.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(slot.matches('.connection-banner:not([hidden]) ~ .doc-preview-slot')).toBe(true);
    expect(thread.matches('.connection-banner:not([hidden]) ~ .thread-wide')).toBe(true);
    expect(slot.querySelector(':scope > .doc-preview-split')).not.toBeNull();
  });

  it('CMP-42: online이면 연결 배너는 hidden — 회피 규칙이 걸리지 않는다', async () => {
    await mountShell(1440, pdf());
    open(cardButton('thread'));
    const banner = document.querySelector('.connection-banner') as HTMLElement;
    expect(banner.hasAttribute('hidden')).toBe(true);
    expect((document.querySelector('.doc-preview-slot') as HTMLElement).matches('.connection-banner:not([hidden]) ~ .doc-preview-slot')).toBe(false);
  });
});
