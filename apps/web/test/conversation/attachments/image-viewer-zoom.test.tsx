/** docprev-zoom: 이미지 첨부 뷰어(CMP-29, UI_STATES §2-21-12) — 확대 단계·키·Ctrl+휠·낭독·포커스. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImageAttachment } from '../../../src/features/conversation/attachments/index.js';
import { ZOOM_ANNOUNCE_SETTLE_MS } from '../../../src/features/conversation/attachments/ImageZoom.js';
import { ATTACHMENT_COPY, DIALOG_CLOSE_LABEL } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const TALL = { mime: 'image/png', width: 1170, height: 6000 } as const;

/** 소유자는 Dialog 정리(배경 inert 해제)가 끝난 뒤(마이크로태스크) 포커스를 옮긴다 — 그 뒤를 본다. */
async function afterRelease() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** 썸네일 버튼에 포커스를 두고 열어 뷰어 요소를 돌려준다. loaded면 원본 로드까지. */
function openViewer(opts: { readonly loaded?: boolean; readonly bodyWidth?: number } = {}) {
  const thumb = screen.getByRole('button', { name: ATTACHMENT_COPY.imageAlt });
  thumb.focus();
  fireEvent.click(thumb);
  const dialog = screen.getByRole('dialog', { name: ATTACHMENT_COPY.imageDialogTitle });
  const body = within(dialog).getByRole('region', { name: ATTACHMENT_COPY.imageRegion });
  const img = within(body).getByRole('img', { name: ATTACHMENT_COPY.imageAlt });
  if (opts.bodyWidth !== undefined) Object.defineProperty(body, 'clientWidth', { configurable: true, value: opts.bodyWidth });
  if (opts.loaded !== false) fireEvent.load(img);
  const q = within(dialog);
  return {
    thumb,
    dialog,
    body,
    img,
    zoomIn: q.getByRole('button', { name: ATTACHMENT_COPY.zoomIn }),
    zoomOut: q.getByRole('button', { name: ATTACHMENT_COPY.zoomOut }),
    fit: q.getByRole('button', { name: ATTACHMENT_COPY.zoomFit }),
    status: q.getByRole('status'),
    level: () => dialog.querySelector('.image-zoom-level')?.textContent,
  };
}

describe('이미지 뷰어 구조', () => {
  it('창 전체 뷰어(dialog-viewer), 열면 본문 영역 포커스, 머리 메타 「PNG · 1,170 × 6,000」·「받기」(G-274)·닫기, Tab 순서 = 받기 → 닫기 → 축소 → 확대 → 폭 맞춤 → 본문', () => {
    const a = attachment(TALL);
    render(<ImageAttachment attachment={a} />);
    const v = openViewer();
    expect(v.dialog.classList.contains('dialog-viewer')).toBe(true);
    expect(document.activeElement).toBe(v.body);
    expect(within(v.dialog).getByText('PNG · 1,170 × 6,000')).toBeTruthy();
    const download = within(v.dialog).getByRole('link', { name: ATTACHMENT_COPY.imageDownload });
    expect(download.getAttribute('href')).toBe(`/api/attachments/${a.id}`);
    const close = within(v.dialog).getByRole('button', { name: DIALOG_CLOSE_LABEL });
    const order = [...v.dialog.querySelectorAll<HTMLElement>('a[href], button, [tabindex="0"]')];
    expect(order).toEqual([download, close, v.zoomOut, v.zoomIn, v.fit, v.body]);
    expect(within(v.dialog).getByRole('group', { name: ATTACHMENT_COPY.zoomGroup })).toBeTruthy();
  });

  it('로드 전: 컨트롤 aria-disabled·본문 aria-busy, 눌러도 변화 0 / 로드 뒤 활성', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer({ loaded: false });
    expect(v.body.getAttribute('aria-busy')).toBe('true');
    for (const b of [v.zoomIn, v.zoomOut, v.fit]) expect(b.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(v.zoomIn);
    expect(v.level()).toBe('100%');
    expect(v.status.textContent).toBe('');
    fireEvent.load(v.img);
    expect(v.body.hasAttribute('aria-busy')).toBe(false);
    expect(v.zoomIn.hasAttribute('aria-disabled')).toBe(false);
  });
});

describe('배율 단계(50·75·100·125·150·200·300, 100% = 폭 맞춤)', () => {
  it('확대: 125 → 150 → 200 → 300, 끝에서 aria-disabled·포커스 유지·변화 0·낭독 0', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer();
    v.zoomIn.focus();
    const seen: (string | null | undefined)[] = [];
    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(v.zoomIn);
      seen.push(v.level());
    }
    expect(seen).toEqual(['125%', '150%', '200%', '300%']);
    expect(v.status.textContent).toBe('배율 300%');
    expect(v.zoomIn.getAttribute('aria-disabled')).toBe('true');
    expect(v.zoomIn.hasAttribute('disabled')).toBe(false);
    act(() => v.status.replaceChildren());
    fireEvent.click(v.zoomIn);
    expect(v.level()).toBe('300%');
    expect(v.status.textContent).toBe('');
    expect(document.activeElement).toBe(v.zoomIn);
  });

  it('축소: 75 → 50, 끝에서 「축소」 aria-disabled, 「폭 맞춤」 → 100% aria-pressed + 「배율 100%, 폭 맞춤」', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer();
    expect(v.fit.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(v.zoomOut);
    expect(v.level()).toBe('75%');
    expect(v.fit.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(v.zoomOut);
    expect(v.level()).toBe('50%');
    expect(v.zoomOut.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(v.fit);
    expect(v.level()).toBe('100%');
    expect(v.fit.getAttribute('aria-pressed')).toBe('true');
    expect(v.status.textContent).toBe(ATTACHMENT_COPY.zoomLevelFit);
  });

  it('확대는 img 폭 사용자 정의 속성 하나(폭 맞춤 폭 × 배율) — 인라인 style에 transform·다른 속성 0, 폭 맞춤이면 style 없음', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer({ bodyWidth: 1269 });
    expect(v.img.getAttribute('style') ?? '').toBe('');
    fireEvent.click(v.zoomIn);
    expect(v.img.classList.contains('attachment-full-zoomed')).toBe(true);
    expect(v.img.style.getPropertyValue('--image-zoom-width')).toBe('1463px');
    expect(v.img.style.transform).toBe('');
    const props = [...Array(v.img.style.length).keys()].map((i) => v.img.style.item(i));
    expect(props).toEqual(['--image-zoom-width']);
    fireEvent.click(v.fit);
    expect(v.img.getAttribute('style') ?? '').toBe('');
    expect(v.img.classList.contains('attachment-full-zoomed')).toBe(false);
  });
});

describe('키보드: 본문 영역 포커스에서만 + = - 0', () => {
  it('본문에서 + / = 확대, - 축소, 0 폭 맞춤(기본 동작 막음)', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer();
    expect(fireEvent.keyDown(v.body, { key: '+' })).toBe(false);
    expect(v.level()).toBe('125%');
    fireEvent.keyDown(v.body, { key: '=' });
    expect(v.level()).toBe('150%');
    fireEvent.keyDown(v.body, { key: '-' });
    expect(v.level()).toBe('125%');
    fireEvent.keyDown(v.body, { key: '0' });
    expect(v.level()).toBe('100%');
    expect(v.status.textContent).toBe(ATTACHMENT_COPY.zoomLevelFit);
  });

  it('버튼 포커스·IME 조합 중·Ctrl/⌘ 조합은 무반응(브라우저 확대 Ctrl/⌘ + = - 0 가로채지 않음)', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer();
    fireEvent.keyDown(v.zoomOut, { key: '+' });
    fireEvent.keyDown(v.body, { key: '+', isComposing: true });
    fireEvent.keyDown(v.body, { key: '+', keyCode: 229 });
    expect(fireEvent.keyDown(v.body, { key: '=', ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(v.body, { key: '-', metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(v.body, { key: '0', ctrlKey: true })).toBe(true);
    expect(v.level()).toBe('100%');
  });
});

describe('Ctrl+휠(본문 위)', () => {
  it('wheel은 passive:false로 등록돼 Ctrl+휠 preventDefault가 듣는다 — 로드 전에도 브라우저 확대를 막고, Ctrl 없는 휠은 그대로 스크롤', () => {
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer({ loaded: false });
    const onBody = add.mock.calls.filter(([type], i) => type === 'wheel' && add.mock.contexts[i] === v.body);
    expect(onBody.map((call) => call[2])).toEqual([{ passive: false }]);
    expect(fireEvent.wheel(v.body, { ctrlKey: true, deltaY: -100 })).toBe(false);
    expect(v.level()).toBe('100%');
    expect(fireEvent.wheel(v.body, { deltaY: -100 })).toBe(true);
  });

  it('⌘(metaKey) 휠도 포인터 기준 ×1.1 확대, 일반 휠은 배율 0·preventDefault 0', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer();
    expect(fireEvent.wheel(v.body, { metaKey: true, deltaY: -100 })).toBe(false);
    expect(v.level()).toBe('110%');
    expect(fireEvent.wheel(v.body, { deltaY: -100 })).toBe(true);
    expect(v.level()).toBe('110%');
  });

  it('연속 휠: 한 눈금당 ×1.1, 낭독은 멈춘 뒤 마지막 값 1회', () => {
    vi.useFakeTimers();
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer();
    for (let i = 0; i < 3; i += 1) fireEvent.wheel(v.body, { ctrlKey: true, deltaY: -100 });
    expect(v.level()).toBe('133%');
    expect(v.status.textContent).toBe('');
    act(() => vi.advanceTimersByTime(ZOOM_ANNOUNCE_SETTLE_MS - 1));
    expect(v.status.textContent).toBe('');
    act(() => vi.advanceTimersByTime(1));
    expect(v.status.textContent).toBe('배율 133%');
    expect(within(v.dialog).getAllByRole('status')).toHaveLength(1);
  });

  it('상한 300%·하한 50%에서 멈춘다', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer();
    for (let i = 0; i < 30; i += 1) fireEvent.wheel(v.body, { ctrlKey: true, deltaY: -100 });
    expect(v.level()).toBe('300%');
    for (let i = 0; i < 40; i += 1) fireEvent.wheel(v.body, { ctrlKey: true, deltaY: 100 });
    expect(v.level()).toBe('50%');
  });
});

describe('닫힘·실패 포커스', () => {
  it('Esc → 닫히고 포커스는 썸네일 버튼', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer();
    fireEvent.keyDown(v.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(v.thumb);
  });

  it('원본 로드 실패 → 뷰어 닫힘 + 만료 자리표시자, 포커스는 같은 영역 작성기(BODY 아님)', async () => {
    render(
      <div>
        <ImageAttachment attachment={attachment(TALL)} />
        <div data-composer="">
          <textarea aria-label="작성기" />
        </div>
      </div>,
    );
    const v = openViewer({ loaded: false });
    fireEvent.error(v.img);
    await afterRelease();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(ATTACHMENT_COPY.expired)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '작성기' }));
  });

  it('작성기가 없으면 자리표시자로(BODY 아님)', async () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const v = openViewer();
    fireEvent.error(v.img);
    await afterRelease();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toBe(ATTACHMENT_COPY.expired);
  });

  it('썸네일 자체 로드 실패(뷰어 닫힘 상태)는 포커스를 옮기지 않는다', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    const before = document.activeElement;
    fireEvent.error(screen.getByRole('img'));
    expect(document.activeElement).toBe(before);
  });
});

describe('CSS: 이미지 뷰어 규칙', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/features/conversation/attachments/attachments.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const viewerRules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => /attachment-full|image-zoom|image-preview/.test(m[1] ?? ''));
  it('transform 0, 머리 3열(제목·메타 / 받기 / 닫기), 컨트롤 32px · 터치·≤640 44px', () => {
    expect(viewerRules.length).toBeGreaterThan(5);
    for (const m of viewerRules) expect(m[2]).not.toMatch(/transform/);
    expect(css).toMatch(/\.dialog-viewer:has\(> \.image-preview\) > \.dialog-header \{[^}]*'title download close'/);
    expect(css).toMatch(/\.image-zoom-step,\s*\.image-zoom-fit \{[^}]*min-height: 32px/);
    expect(css).toMatch(/@media \(pointer: coarse\), \(width <= 640px\) \{\s*\.image-zoom-step,\s*\.image-zoom-fit \{[^}]*min-height: 44px/);
  });
});
