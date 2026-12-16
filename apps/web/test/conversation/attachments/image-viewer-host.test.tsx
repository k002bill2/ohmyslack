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
import type { DataSource, Snapshot } from '../../../src/data/index.js';
import { AttachmentList } from '../../../src/features/conversation/attachments/index.js';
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
