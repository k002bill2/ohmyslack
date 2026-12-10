/**
 * FR-OPS-10 좁은 화면 HTML 맞춤 보기(UI_STATES §2-21-5, D §6-7, COPY_GAPS G-200 — docprev-fit): 본문 영역 폭 W < 1280이면 iframe을 1280 폭으로 그려
 * W/1280로 축소하고 「화면 맞춤 / 실제 크기」 전환을 보인다. W ≥ 1280·「원문」에서는 맞춤 0.
 * 참고 출처: 영환님 모바일 피드백 2026-12-10(일반 관념 — 문서 뷰어 화면 맞춤/실제 크기).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentView } from '../../../../../packages/shared/src/index.js';
import { DocumentAttachment } from '../../../src/features/conversation/attachments/DocumentAttachment.js';
import { HTML_FIT_WIDTH, fitScale } from '../../../src/features/conversation/attachments/html-fit.js';
import { DOCUMENT_PREVIEW_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

class NoopIO {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

type Observer = { readonly cb: ResizeObserverCallback; readonly targets: Set<Element>; disconnected: boolean };
let observers: Observer[] = [];

/** 실제 ResizeObserver처럼 관찰 중인 요소에 새 content-box 폭을 알린다. */
function resize(el: Element, width: number) {
  for (const o of [...observers]) {
    if (!o.targets.has(el)) continue;
    const entry = { target: el, contentRect: { width, height: 600 } } as unknown as ResizeObserverEntry;
    act(() => o.cb([entry], o as unknown as ResizeObserver));
  }
}

beforeEach(() => {
  observers = [];
  vi.stubGlobal('IntersectionObserver', NoopIO);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly targets = new Set<Element>();
      disconnected = false;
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
        this.disconnected = true;
      }
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/preview')
        ? new Response(JSON.stringify({ status: 'rendered' }), { status: 200, headers: { 'content-type': 'application/json' } })
        : new Response('<p>원문</p>', { status: 206 }),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function html(over: Partial<AttachmentView> = {}): AttachmentView {
  return attachment({ mime: 'text/html', filename: 'page.html', has_macros: false, byte_size: 120, ...over });
}

async function open(view: AttachmentView) {
  render(<DocumentAttachment attachment={view} />);
  const button = screen.getAllByRole('button').find((b) => b.getAttribute('aria-label')?.startsWith(`${view.filename ?? ''} 미리보기`));
  if (button === undefined) throw new Error('미리보기 버튼 없음');
  await act(async () => {
    fireEvent.click(button);
  });
}

const dialog = () => screen.getByRole('dialog');
const region = () => dialog().querySelector('.doc-preview-body') as HTMLElement;
const box = () => region().querySelector('.doc-preview-fit') as HTMLElement | null;
const fitGroup = () => within(dialog()).queryByRole('group', { name: DOCUMENT_PREVIEW_COPY.fitMode.group });
const fitPressed = () => within(fitGroup() as HTMLElement).getAllByRole('button').map((b) => `${b.textContent}:${b.getAttribute('aria-pressed')}`);
const fitButton = (mode: 'fit' | 'actual') => within(fitGroup() as HTMLElement).getByRole('button', { name: DOCUMENT_PREVIEW_COPY.fitMode[mode] });

async function openReady() {
  await open(html());
  await waitFor(() => expect(region().querySelector('iframe')).not.toBeNull());
}

describe('FR-OPS-10 좁은 화면 HTML 맞춤 배율(fitScale)', () => {
  it('기준 폭은 1280(D §6-7)', () => {
    expect(HTML_FIT_WIDTH).toBe(1280);
  });

  it('W 374(390 화면 − 본문 좌우 안쪽) → 374/1280 = 0.2921875', () => {
    expect(fitScale(374)).toBeCloseTo(0.2921875, 10);
    expect(fitScale(768)).toBe(0.6);
  });

  it('W ≥ 1280 → 1(축소 없음), 측정 전·0·음수·NaN도 1', () => {
    for (const w of [1280, 1440, 1920, 0, -10, Number.NaN, Number.POSITIVE_INFINITY]) expect(fitScale(w), String(w)).toBe(1);
    expect(fitScale(1279)).toBeLessThan(1);
  });
});

describe('FR-OPS-10 좁은 화면 HTML 「화면 맞춤 / 실제 크기」 전환(G-200)', () => {
  it('본문 영역 W < 1280이면 실제 크기가 기본 — data-fit="actual"·변형 없음·「실제 크기」 눌림, 「화면 맞춤」을 고르면 data-fit="fit", CSSOM 사용자 정의 속성 --doc-scale = W/1280·--doc-fit-width = 1280px', async () => {
    await openReady();
    expect(fitGroup()).toBeNull();
    resize(region(), 374);
    expect(box()?.getAttribute('data-fit')).toBe('actual');
    expect(box()?.getAttribute('style') ?? '').toBe('');
    expect(fitPressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.fitMode.fit}:false`, `${DOCUMENT_PREVIEW_COPY.fitMode.actual}:true`]);
    fireEvent.click(fitButton('fit'));
    expect(box()?.getAttribute('data-fit')).toBe('fit');
    expect(Number(box()?.style.getPropertyValue('--doc-scale'))).toBeCloseTo(374 / 1280, 10);
    expect(box()?.style.getPropertyValue('--doc-fit-width')).toBe('1280px');
    const declared = (box()?.getAttribute('style') ?? '').split(';').map((d) => d.trim()).filter((d) => d !== '');
    expect(declared.length).toBe(2);
    for (const d of declared) expect(d.startsWith('--doc-'), d).toBe(true);
    expect(fitPressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.fitMode.fit}:true`, `${DOCUMENT_PREVIEW_COPY.fitMode.actual}:false`]);
    expect(box()?.querySelector('iframe')?.getAttribute('sandbox')).toBe('');
  });

  it('「화면 맞춤」 뒤 「실제 크기」를 누르면 변형 없음(data-fit="actual", --doc-scale·--doc-fit-width 0), iframe은 본문 폭 W 흐름 안, 포커스는 누른 버튼, 다시 「화면 맞춤」이면 W/1280', async () => {
    await openReady();
    resize(region(), 374);
    fireEvent.click(fitButton('fit'));
    expect(box()?.getAttribute('data-fit')).toBe('fit');
    const actual = fitButton('actual');
    actual.focus();
    fireEvent.click(actual);
    expect(box()?.getAttribute('data-fit')).toBe('actual');
    expect(box()?.style.getPropertyValue('--doc-scale')).toBe('');
    expect(box()?.style.getPropertyValue('--doc-fit-width')).toBe('');
    expect(box()?.getAttribute('style') ?? '').toBe('');
    expect(box()?.querySelector('iframe')?.getAttribute('style')).toBeNull();
    expect(fitPressed()).toEqual([`${DOCUMENT_PREVIEW_COPY.fitMode.fit}:false`, `${DOCUMENT_PREVIEW_COPY.fitMode.actual}:true`]);
    expect(document.activeElement).toBe(fitButton('actual'));
    fireEvent.click(fitButton('fit'));
    expect(Number(box()?.style.getPropertyValue('--doc-scale'))).toBeCloseTo(374 / 1280, 10);
  });

  it('「실제 크기」에서 W가 1280 이상으로 커져 전환이 사라져도 포커스는 대화상자 안(BODY 아님)', async () => {
    await openReady();
    resize(region(), 374);
    const actual = fitButton('actual');
    actual.focus();
    fireEvent.click(actual);
    resize(region(), 1280);
    expect(fitGroup()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(dialog().contains(document.activeElement)).toBe(true);
  });

  it('회전(374 → 828)하면 배율을 다시 계산하고, W ≥ 1280이 되면 전환·data-fit·사용자 정의 속성 0(지금 동작 그대로)', async () => {
    await openReady();
    resize(region(), 374);
    fireEvent.click(fitButton('fit'));
    resize(region(), 828);
    expect(Number(box()?.style.getPropertyValue('--doc-scale'))).toBeCloseTo(828 / 1280, 10);
    resize(region(), 1280);
    expect(fitGroup()).toBeNull();
    expect(box()?.hasAttribute('data-fit')).toBe(false);
    expect(box()?.style.getPropertyValue('--doc-scale')).toBe('');
    expect(box()?.querySelector('iframe')).not.toBeNull();
  });

  it('「원문」 보기에서는 맞춤 없음 — 래퍼·「보기 크기」 전환 0, 관찰 해제', async () => {
    await openReady();
    resize(region(), 374);
    expect(fitGroup()).not.toBeNull();
    await act(async () => {
      fireEvent.click(within(dialog()).getByRole('button', { name: DOCUMENT_PREVIEW_COPY.viewMode.source }));
    });
    await waitFor(() => expect(region().querySelector('pre')).not.toBeNull());
    expect(box()).toBeNull();
    expect(fitGroup()).toBeNull();
    expect(observers.every((o) => o.disconnected)).toBe(true);
  });

  it('Tab 순서 = 보조 줄 「미리보기」·「원문」 → 「화면 맞춤」·「실제 크기」 → 본문 영역 → iframe 보초·iframe(본문 영역 밖, 보초 앞)', async () => {
    await openReady();
    resize(region(), 374);
    const order = [...dialog().querySelectorAll<HTMLElement>('button, [tabindex], iframe')].map((el) => (el === region() ? 'region' : el.getAttribute('data-frame-guard') ?? (el.tagName === 'IFRAME' ? 'iframe' : (el.textContent?.trim() ?? ''))));
    const i = (s: string) => order.indexOf(s);
    expect(i(DOCUMENT_PREVIEW_COPY.viewMode.source)).toBeLessThan(i(DOCUMENT_PREVIEW_COPY.fitMode.fit));
    expect(i(DOCUMENT_PREVIEW_COPY.fitMode.actual)).toBeLessThan(i('region'));
    expect(i('region')).toBeLessThan(i('before'));
    expect(i('before') + 1).toBe(i('iframe'));
    expect(i('iframe') + 1).toBe(i('after'));
  });

  it('닫으면(언마운트) ResizeObserver 해제', async () => {
    await openReady();
    resize(region(), 374);
    fireEvent.click(within(dialog()).getByRole('button', { name: /닫기/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(observers.length).toBeGreaterThan(0);
    expect(observers.every((o) => o.disconnected)).toBe(true);
  });
});
