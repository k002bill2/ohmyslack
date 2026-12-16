/**
 * docprev-zoom-fix1(리뷰 P2-1·P2-2·P3-1, UI_STATES §2-21-12): 이미지 뷰어 열림 상태는 셸 구간 분기 위 소유자(`ImagePreviewHost`)가 가진다 —
 * 회전(390↔844)·1920→390 구간 전환으로 카드가 다시 마운트돼도 뷰어·배율 유지, 원격 삭제면 닫고 작성기 + G-61 1회(§2-21-3과 같은 규칙).
 * 늦게 온 「받기」 HEAD 404는 사용자가 옮긴 포커스를 빼앗지 않는다. 「받기」 파일 이름 = image.<확장자>.
 * 실브라우저처럼 inert 조상 안 focus()를 무시하는 스텁을 쓴다.
 * 참고 출처: docprev-zoom 교차 리뷰·QA 2026-12-16.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { App } from '../../../src/App.js';
import { createMemoryHistory } from '../../../src/app/route.js';
import type { DataSource, Snapshot } from '../../../src/data/index.js';
import { AttachmentList } from '../../../src/features/conversation/attachments/index.js';
import { ImagePreviewHost } from '../../../src/features/conversation/attachments/image-host.js';
import { AppShell } from '../../../src/features/layout/index.js';
import { MessageItem, type MessageItemData } from '../../../src/features/conversation/MessageItem.js';
import { ATTACHMENT_COPY, DIALOG_CLOSE_LABEL } from '../../../src/ui/copy.js';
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
});

afterEach(() => {
  HTMLElement.prototype.focus = realFocus;
  cleanup();
  for (const key of ['standalone', 'share', 'canShare']) Reflect.deleteProperty(window.navigator, key);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function settle() {
  await act(async () => {
    for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const tall = () => attachment({ mime: 'image/png', width: 1170, height: 6000 });

function mountShell(width: number, img: AttachmentView) {
  installViewport(width);
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
  const base = memory();
  let snap: Snapshot = seed({
    messages: [
      { id: 'm1', conversationId: 'c1', author: '홍길동', createdAt: T0, body: '사진', replyCount: 0, attachments: [img] },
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

/** 메시지 m1의 썸네일 버튼(구간 전환 뒤에는 새로 마운트된 카드). */
function thumbButton(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-message-id="m1"] .attachment-image-open');
  if (el === null) throw new Error('썸네일 버튼 없음');
  return el;
}

const viewer = () => screen.getByRole('dialog', { name: ATTACHMENT_COPY.imageDialogTitle });
const level = () => viewer().querySelector('.image-zoom-level')?.textContent;

async function openAndZoomTo200() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'general' }));
  });
  const button = thumbButton();
  button.focus();
  act(() => {
    fireEvent.click(button);
  });
  const dialog = viewer();
  fireEvent.load(within(dialog).getByRole('img', { name: ATTACHMENT_COPY.imageAlt }));
  const zoomIn = within(dialog).getByRole('button', { name: ATTACHMENT_COPY.zoomIn });
  for (let i = 0; i < 3; i += 1) fireEvent.click(zoomIn);
  expect(level()).toBe('200%');
}

function rotate(width: number) {
  act(() => {
    resizeTo(width);
  });
}

const layout = () => document.querySelector<HTMLElement>('.app-shell')?.dataset.layout;

describe('구간 전환에도 이미지 뷰어·배율 유지(P2-1)', () => {
  it('compact 390 200% → medium 844 → compact 390: dialog 1개·200% 유지, Esc면 같은 첨부의 지금 썸네일 버튼으로', async () => {
    mountShell(390, tall());
    await openAndZoomTo200();
    rotate(844);
    expect(layout()).toBe('medium');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(level()).toBe('200%');
    rotate(390);
    expect(layout()).toBe('compact');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(level()).toBe('200%');
    act(() => {
      fireEvent.keyDown(viewer(), { key: 'Escape' });
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(thumbButton());
  });

  it('wide 1920 → compact 390: 유지, 「닫기」로 닫아도 포커스는 BODY가 아니라 지금 썸네일 버튼', async () => {
    mountShell(1920, tall());
    await openAndZoomTo200();
    rotate(390);
    expect(layout()).toBe('compact');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(level()).toBe('200%');
    act(() => {
      fireEvent.click(within(viewer()).getByRole('button', { name: DIALOG_CLOSE_LABEL }));
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(thumbButton());
  });

  it('구간 전환 뒤 원격 삭제: 뷰어 닫힘 + 작성기 포커스 + G-61 1회', async () => {
    const { update } = mountShell(390, tall());
    await openAndZoomTo200();
    rotate(844);
    update((s) => ({ ...s, messages: s.messages.map((m) => (m.id === 'm1' ? { ...m, deleted: true } : m)) }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-composer="main"] textarea'));
    expect(document.querySelector('div.visually-hidden[aria-live="polite"]')?.textContent).toBe(ATTACHMENT_COPY.expired);
  });
});

/** 대화 영역 흉내: 첨부 목록 + 사이드바 버튼 + 작성기. */
function Conversation({ img }: { readonly img: AttachmentView }) {
  return (
    <div>
      <button type="button">사이드바</button>
      <ul>
        <li data-message-id="m1">
          <AttachmentList attachments={[img]} />
        </li>
      </ul>
      <div data-composer="main">
        <textarea aria-label="작성기" />
      </div>
    </div>
  );
}

/** HEAD 응답을 손으로 내보내는 fetch. */
function deferredHead() {
  let resolve: (status: number) => void = () => undefined;
  const fetchFn = vi.fn(() => new Promise<Response>((r) => { resolve = (status) => r(new Response(null, { status })); }));
  vi.stubGlobal('fetch', fetchFn);
  return { fetchFn, respond: (status: number) => resolve(status) };
}

function openStandalone(img: AttachmentView) {
  render(<Conversation img={img} />);
  const thumb = screen.getByRole('button', { name: ATTACHMENT_COPY.imageAlt });
  thumb.focus();
  fireEvent.click(thumb);
  return { thumb, dialog: viewer() };
}

describe('늦게 온 「받기」 HEAD 404(P3-1)', () => {
  it('뷰어를 닫고 사용자가 다른 곳으로 옮긴 포커스는 유지(자리표시자로만 바뀜)', async () => {
    const head = deferredHead();
    const { dialog } = openStandalone(tall());
    fireEvent.click(within(dialog).getByRole('link', { name: ATTACHMENT_COPY.imageDownload }));
    expect(head.fetchFn).toHaveBeenCalledTimes(1);
    act(() => {
      fireEvent.keyDown(viewer(), { key: 'Escape' });
    });
    const sidebar = screen.getByRole('button', { name: '사이드바' });
    sidebar.focus();
    head.respond(404);
    await settle();
    expect(screen.getByText(ATTACHMENT_COPY.expired)).toBeTruthy();
    expect(document.activeElement).toBe(sidebar);
  });

  it('닫힌 뒤 포커스가 사라질 썸네일에 있으면 작성기로(BODY 아님)', async () => {
    const head = deferredHead();
    const { dialog, thumb } = openStandalone(tall());
    fireEvent.click(within(dialog).getByRole('link', { name: ATTACHMENT_COPY.imageDownload }));
    act(() => {
      fireEvent.keyDown(viewer(), { key: 'Escape' });
    });
    await settle();
    expect(document.activeElement).toBe(thumb);
    head.respond(404);
    await settle();
    expect(screen.getByText(ATTACHMENT_COPY.expired)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '작성기' }));
  });

  it('뷰어가 열린 채 404면 뷰어 닫힘 + 작성기 포커스', async () => {
    const head = deferredHead();
    const { dialog } = openStandalone(tall());
    fireEvent.click(within(dialog).getByRole('link', { name: ATTACHMENT_COPY.imageDownload }));
    head.respond(404);
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '작성기' }));
  });
});

/** 본문+스레드 패널에 같은 메시지(같은 첨부 카드 2장)를 한 소유자 아래 그린다 — 셸과 같은 구조(스레드 패널도 루트 메시지를 MessageItem으로). */
function TwoRegions({ items, announce }: { readonly items: readonly MessageItemData[]; readonly announce: (text: string) => void }) {
  return (
    <ImagePreviewHost>
      <section className="conversation-pane">
        <ul>
          {items.map((m) => (
            <MessageItem key={m.id} message={m} announce={announce} />
          ))}
        </ul>
        <div data-composer="main">
          <textarea aria-label="작성기" />
        </div>
      </section>
      <aside className="thread-panel">
        <ul>
          {items.map((m) => (
            <MessageItem key={m.id} message={m} announce={announce} />
          ))}
        </ul>
        <div data-composer="thread">
          <textarea aria-label="답글 작성기" />
        </div>
      </aside>
    </ImagePreviewHost>
  );
}

const rootMessage = (img: AttachmentView): MessageItemData => ({ id: 'm1', author: '홍길동', authorId: 'u1', createdAt: '2026-12-09T01:00:00.000Z', body: '사진', attachments: [img] });

function threadThumb(): HTMLElement {
  const el = document.querySelector<HTMLElement>('.thread-panel .attachment-image-open');
  if (el === null) throw new Error('스레드 썸네일 없음');
  return el;
}

function openFromThread(img: AttachmentView, announce: (text: string) => void) {
  const utils = render(<TwoRegions items={[rootMessage(img)]} announce={announce} />);
  expect(document.querySelectorAll('.attachment-image-open')).toHaveLength(2);
  const thumb = threadThumb();
  thumb.focus();
  act(() => {
    fireEvent.click(thumb);
  });
  return { ...utils, thumb, dialog: viewer() };
}

describe('같은 첨부 카드 2장(본문+스레드)에서 연 영역 기준(2차 리뷰 P3-2)', () => {
  it('스레드에서 열기 → 받기 → Esc → 늦은 404: 포커스는 본문이 아니라 스레드 답글 작성기', async () => {
    const head = deferredHead();
    const { dialog, thumb } = openFromThread(tall(), vi.fn());
    fireEvent.click(within(dialog).getByRole('link', { name: ATTACHMENT_COPY.imageDownload }));
    act(() => {
      fireEvent.keyDown(viewer(), { key: 'Escape' });
    });
    await settle();
    expect(document.activeElement).toBe(thumb);
    head.respond(404);
    await settle();
    expect(document.querySelectorAll('.attachment-expired')).toHaveLength(2);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '답글 작성기' }));
  });

  it('스레드에서 연 채 메시지 항목째 사라지면(대화 전환) G-61 낭독 0, 포커스는 연 영역(스레드) 작성기', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    const announce = vi.fn();
    const { rerender } = openFromThread(tall(), announce);
    act(() => {
      rerender(<TwoRegions items={[]} announce={announce} />);
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '답글 작성기' }));
  });
});

/** WebKit 흉내: 탭한 썸네일 버튼은 포커스를 받지 않아 열 때 activeElement = 포커스 가능한 메시지 항목(li tabIndex) — Dialog가 이것을 트리거로 기록한다. */
function WebKitConversation({ img }: { readonly img: AttachmentView }) {
  return (
    <div>
      <ul>
        <li data-message-id="m1" tabIndex={-1} aria-label="메시지 항목">
          <AttachmentList attachments={[img]} />
        </li>
      </ul>
      <div data-composer="main">
        <textarea aria-label="작성기" />
      </div>
    </div>
  );
}

describe('WebKit: 트리거가 메시지 항목일 때 만료 포커스(2차 리뷰 별건 메모)', () => {
  it('뷰어가 열린 채 「받기」 404 → 썸네일 div가 자리표시자로 교체돼도 포커스는 메시지 항목이 아니라 작성기', async () => {
    const head = deferredHead();
    render(<WebKitConversation img={tall()} />);
    const item = screen.getByRole('listitem', { name: '메시지 항목' });
    item.focus();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: ATTACHMENT_COPY.imageAlt }));
    });
    const dialog = viewer();
    fireEvent.click(within(dialog).getByRole('link', { name: ATTACHMENT_COPY.imageDownload }));
    head.respond(404);
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(ATTACHMENT_COPY.expired)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '작성기' }));
  });
});

/** 1280: 메시지 m1의 스레드를 열고, 다른 메시지 m2의 본문 썸네일로 뷰어를 연다(QA P3 재현 구조). */
function mountThreadShell(img: AttachmentView) {
  installViewport(1280);
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
  const base = memory();
  let snap: Snapshot = seed({
    messages: [
      { id: 'm1', conversationId: 'c1', author: '홍길동', createdAt: T0, body: '스레드 원문', replyCount: 1 },
      { id: 'r1', conversationId: 'c1', rootId: 'm1', author: '김철수', createdAt: T0, body: '답글', replyCount: 0 },
      { id: 'm2', conversationId: 'c1', author: '김철수', createdAt: T0, body: '사진', replyCount: 0, attachments: [img] },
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

const mainThumb = () => document.querySelector<HTMLElement>('.conversation-pane [data-message-id="m2"] .attachment-image-open');
const liveText = () => document.querySelector('div.visually-hidden[aria-live="polite"]')?.textContent;

async function openMainWithThread() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'general' }));
  });
  const reply = document.querySelector<HTMLElement>('[data-reply-for="m1"]');
  if (reply === null) throw new Error('답글 버튼 없음');
  act(() => {
    fireEvent.click(reply);
  });
  expect(document.querySelector('.thread-panel')).not.toBeNull();
  const button = mainThumb();
  if (button === null) throw new Error('본문 썸네일 없음');
  button.focus();
  act(() => {
    fireEvent.click(button);
  });
  const dialog = viewer();
  fireEvent.load(within(dialog).getByRole('img', { name: ATTACHMENT_COPY.imageAlt }));
  const zoomIn = within(dialog).getByRole('button', { name: ATTACHMENT_COPY.zoomIn });
  for (let i = 0; i < 3; i += 1) fireEvent.click(zoomIn);
  expect(level()).toBe('200%');
}

describe('스레드 열림 + 본문 카드로 연 뷰어: compact 전환으로 카드가 잠시 없어져도 유지(QA P3)', () => {
  it('1280 → 390: 본문 카드 0장이어도 dialog·200% 유지 → 1280 복귀 유지 → Esc면 본문 썸네일', async () => {
    mountThreadShell(tall());
    await openMainWithThread();
    rotate(390);
    expect(layout()).toBe('compact');
    expect(mainThumb()).toBeNull();
    await settle();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(level()).toBe('200%');
    rotate(1280);
    await settle();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(level()).toBe('200%');
    act(() => {
      fireEvent.keyDown(viewer(), { key: 'Escape' });
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(mainThumb());
  });

  it('390에서 Esc(원래 카드 없음): 포커스는 BODY가 아니라 보이는 작성기', async () => {
    mountThreadShell(tall());
    await openMainWithThread();
    rotate(390);
    await settle();
    act(() => {
      fireEvent.keyDown(viewer(), { key: 'Escape' });
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(document.querySelector('[data-composer] textarea'));
  });

  it('390에서 원격 삭제: 닫힘 + 작성기 포커스 + G-61 1회', async () => {
    const { update } = mountThreadShell(tall());
    await openMainWithThread();
    rotate(390);
    await settle();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    update((s) => ({ ...s, messages: s.messages.map((m) => (m.id === 'm2' ? { ...m, deleted: true } : m)) }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-composer] textarea'));
    expect(liveText()).toBe(ATTACHMENT_COPY.expired);
  });

  it('390에서 첨부 만료(데이터): 닫힘 + 작성기 포커스', async () => {
    const { update } = mountThreadShell(tall());
    await openMainWithThread();
    rotate(390);
    await settle();
    update((s) => ({ ...s, messages: s.messages.map((m) => (m.id === 'm2' ? { ...m, attachments: (m.attachments ?? []).map((a) => ({ ...a, expired: true })) } : m)) }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-composer] textarea'));
  });

  it('390에서 메시지가 데이터에서 빠지면(목록 재구성) 조용히 닫힘 — 낭독 0', async () => {
    const { update } = mountThreadShell(tall());
    await openMainWithThread();
    rotate(390);
    await settle();
    update((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== 'm2') }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(liveText()).not.toBe(ATTACHMENT_COPY.expired);
    expect(document.activeElement).toBe(document.querySelector('[data-composer] textarea'));
  });
});

/** 화면 공용 live region에 G-61이 몇 번 들어갔는지 센다 — 셸은 낭독마다 `<span key={seq}>`를 새로 넣으므로 추가된 노드 수 = announce 호출 수. */
function countAnnouncements(text: string): () => number {
  const region = document.querySelector('div.visually-hidden[aria-live="polite"]');
  if (region === null) throw new Error('live region 없음');
  let n = 0;
  const count = (records: readonly MutationRecord[]) =>
    records.forEach((r) =>
      r.addedNodes.forEach((node) => {
        if (node.textContent === text) n += 1;
      }),
    );
  const observer = new MutationObserver(count);
  observer.observe(region, { childList: true, subtree: true });
  return () => {
    count(observer.takeRecords());
    observer.disconnect();
    return n;
  };
}

const RC1 = '11111111-1111-4111-8111-111111111111';
const RC2 = '22222222-2222-4222-8222-222222222222';
const RM1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RR1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const RM2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** 주소 동기화가 있는 셸(1280, 스레드 RM1 열림 + 본문 RM2 이미지) — 뒤로가기 등으로 `state.conversationId`만 바뀌는 경로용. */
async function openRoutedMainWithThread(img: AttachmentView) {
  installViewport(1280);
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
  const snap: Snapshot = seed({
    spaces: [
      { id: RC1, kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
      { id: RC2, kind: 'channel', name: 'dev', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
    ],
    messages: [
      { id: RM1, conversationId: RC1, author: '홍길동', createdAt: T0, body: '스레드 원문', replyCount: 1 },
      { id: RR1, conversationId: RC1, rootId: RM1, author: '김철수', createdAt: T0, body: '답글', replyCount: 0 },
      { id: RM2, conversationId: RC1, author: '김철수', createdAt: T0, body: '사진', replyCount: 0, attachments: [img] },
    ],
  });
  const history = createMemoryHistory(`/c/${RC1}`);
  render(<AppShell dataSource={memory(snap)} history={history} />);
  const reply = document.querySelector<HTMLElement>(`[data-reply-for="${RM1}"]`);
  if (reply === null) throw new Error('답글 버튼 없음');
  act(() => {
    fireEvent.click(reply);
  });
  expect(document.querySelector('.thread-panel')).not.toBeNull();
  const button = document.querySelector<HTMLElement>(`.conversation-pane [data-message-id="${RM2}"] .attachment-image-open`);
  if (button === null) throw new Error('본문 썸네일 없음');
  button.focus();
  act(() => {
    fireEvent.click(button);
  });
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  return { history };
}

describe('카드 재마운트 뒤 원격 삭제·대화 전환의 낭독 횟수(docprev-zoom-p3b 리뷰 P3)', () => {
  it('1280 → 390 → 1280 → 원격 삭제: dialog 0 + 본문 작성기 포커스 + G-61 낭독 정확히 1회', async () => {
    const { update } = mountThreadShell(tall());
    await openMainWithThread();
    rotate(390);
    await settle();
    rotate(1280);
    await settle();
    expect(mainThumb()).not.toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const announced = countAnnouncements(ATTACHMENT_COPY.expired);
    update((s) => ({ ...s, messages: s.messages.map((m) => (m.id === 'm2' ? { ...m, deleted: true } : m)) }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-composer="main"] textarea'));
    expect(announced()).toBe(1);
  });

  it('390(카드 없음)에서 대화 전환(뒤로가기 등 state.conversationId만 바뀜): 조용히 닫힘 — 낭독 0, 포커스 BODY 아님', async () => {
    const { history } = await openRoutedMainWithThread(tall());
    rotate(390);
    await settle();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const announced = countAnnouncements(ATTACHMENT_COPY.expired);
    act(() => {
      history.navigate!(`/c/${RC2}`);
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(announced()).toBe(0);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(document.querySelector('[data-composer] textarea'));
  });
});

describe('자리표시자에 포커스가 있을 때 늦은 404(리뷰 P3-A)', () => {
  it('닫힌 뒤 썸네일 로드 실패로 자리표시자 → 사용자가 자리표시자를 누름 → 늦은 404: 작성기로', async () => {
    const head = deferredHead();
    const { dialog } = openStandalone(tall());
    fireEvent.click(within(dialog).getByRole('link', { name: ATTACHMENT_COPY.imageDownload }));
    act(() => {
      fireEvent.keyDown(viewer(), { key: 'Escape' });
    });
    await settle();
    act(() => {
      fireEvent.error(screen.getByRole('img', { name: ATTACHMENT_COPY.imageAlt }));
    });
    const placeholder = screen.getByText(ATTACHMENT_COPY.expired);
    placeholder.focus();
    expect(document.activeElement).toBe(placeholder);
    head.respond(404);
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '작성기' }));
  });
});

describe('썸네일 로드 실패(onError) 포커스(docprev-zoom-p3b QA P3)', () => {
  it('썸네일 버튼에 포커스가 있을 때 로드 실패 → 자리표시자로 포커스(BODY·작성기 아님)', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    render(<Conversation img={tall()} />);
    const thumb = screen.getByRole('button', { name: ATTACHMENT_COPY.imageAlt });
    thumb.focus();
    act(() => {
      fireEvent.error(screen.getByRole('img', { name: ATTACHMENT_COPY.imageAlt }));
    });
    const placeholder = screen.getByText(ATTACHMENT_COPY.expired);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(placeholder);
  });

  it('포커스가 다른 곳(사이드바)이면 로드 실패에도 그대로', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    render(<Conversation img={tall()} />);
    const sidebar = screen.getByRole('button', { name: '사이드바' });
    sidebar.focus();
    act(() => {
      fireEvent.error(screen.getByRole('img', { name: ATTACHMENT_COPY.imageAlt }));
    });
    expect(screen.getByText(ATTACHMENT_COPY.expired)).toBeTruthy();
    expect(document.activeElement).toBe(sidebar);
  });

  it('onError와 커밋 사이에 사용자가 포커스를 옮기면(error는 비-Discrete라 커밋이 밀림) 자리표시자가 빼앗지 않는다(백로그 P3-1)', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    render(<Conversation img={tall()} />);
    const thumb = screen.getByRole('button', { name: ATTACHMENT_COPY.imageAlt });
    thumb.focus();
    const sidebar = screen.getByRole('button', { name: '사이드바' });
    // act 밖에서 보내 커밋을 미룬다 — 그 사이 포커스 이동.
    screen.getByRole('img', { name: ATTACHMENT_COPY.imageAlt }).dispatchEvent(new Event('error'));
    sidebar.focus();
    await settle();
    expect(screen.getByText(ATTACHMENT_COPY.expired)).toBeTruthy();
    expect(document.activeElement).toBe(sidebar);
  });

  it('뷰어가 열린 채 썸네일 로드 실패 → 뷰어·포커스(본문)는 그대로, 닫으면 BODY가 아닌 곳으로(백로그 P3-2)', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    render(<Conversation img={tall()} />);
    const thumb = screen.getByRole('button', { name: ATTACHMENT_COPY.imageAlt });
    thumb.focus();
    act(() => {
      fireEvent.click(thumb);
    });
    const dialog = viewer();
    const body = within(dialog).getByRole('region', { name: ATTACHMENT_COPY.imageRegion });
    expect(document.activeElement).toBe(body);
    const thumbImg = thumb.querySelector('img');
    expect(thumbImg).not.toBeNull();
    act(() => {
      if (thumbImg !== null) fireEvent.error(thumbImg);
    });
    expect(screen.getByText(ATTACHMENT_COPY.expired)).toBeTruthy();
    expect(screen.getByRole('dialog', { name: ATTACHMENT_COPY.imageDialogTitle })).toBe(dialog);
    expect(document.activeElement).toBe(body);
    act(() => {
      fireEvent.keyDown(body, { key: 'Escape' });
    });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).not.toBe(thumb);
  });
});

describe('「받기」 파일 이름(P2-2)', () => {
  it.each([
    ['image/png', 'image.png'],
    ['image/jpeg', 'image.jpg'],
    ['image/webp', 'image.webp'],
  ] as const)('%s: 앵커 download 속성 = %s', (mime, name) => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    const { dialog } = openStandalone(attachment({ mime, width: 800, height: 600 }));
    expect(within(dialog).getByRole('link', { name: ATTACHMENT_COPY.imageDownload }).getAttribute('download')).toBe(name);
  });

  it('홈 화면 앱 공유 경로: 공유 File 이름 = image.png, type = image/png', async () => {
    const bytes = new Uint8Array(32).fill(3);
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(bytes, { status: 200 }))));
    const share = vi.fn((_data: { files: File[] }) => Promise.resolve());
    Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true });
    Object.defineProperty(window.navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(window.navigator, 'canShare', { value: () => true, configurable: true });
    const { dialog } = openStandalone(attachment({ mime: 'image/png', width: 800, height: 600, byte_size: bytes.length }));
    fireEvent.click(within(dialog).getByRole('link', { name: ATTACHMENT_COPY.imageDownload }));
    await settle();
    expect(share).toHaveBeenCalledTimes(1);
    const file = share.mock.calls[0]?.[0].files[0];
    expect(file?.name).toBe('image.png');
    expect(file?.type).toBe('image/png');
  });
});
