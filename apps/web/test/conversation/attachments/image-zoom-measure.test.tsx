/**
 * docprev-zoom-fix1 P3-2·QA 관찰 1(UI_STATES §2-21-12): 폭 맞춤 폭 F = min(본문 내용 폭, 원본 폭 + 이미지 가로 테두리)를 실제 안쪽·테두리 값으로,
 * 확대 뒤 보던 지점(본문 가운데)의 scrollLeft·scrollTop을, 본문 크기 변화(ResizeObserver — 창 크기·세로 스크롤바 생김/사라짐) 뒤 F 재계산을 단언한다.
 * jsdom은 레이아웃이 없어 getComputedStyle·getBoundingClientRect·clientWidth·scroll 값을 스텁한다.
 * 참고 출처: docprev-zoom 교차 리뷰·QA 2026-12-16.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageAttachment } from '../../../src/features/conversation/attachments/index.js';
import { ATTACHMENT_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

const PAD = 16;
const BORDER = 1;
const BODY_TOP = 69;
const BODY_HEIGHT = 831;

/** 본문(.image-preview-body) 안쪽 16, 뷰어 이미지(.attachment-full) 테두리 1 — 나머지는 실제 계산값. */
function stubComputedStyle() {
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
    const decl = real(el, pseudo);
    const over: Record<string, string> = el.classList.contains('image-preview-body')
      ? { paddingLeft: `${PAD}px`, paddingRight: `${PAD}px` }
      : el.classList.contains('attachment-full')
        ? { borderLeftWidth: `${BORDER}px`, borderRightWidth: `${BORDER}px` }
        : {};
    return new Proxy(decl, {
      get(target, prop) {
        if (typeof prop === 'string' && prop in over) return over[prop];
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  });
}

type Observer = { readonly cb: ResizeObserverCallback; readonly targets: Element[]; disconnected: boolean };
const observers: Observer[] = [];

beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly o: Observer;
      constructor(cb: ResizeObserverCallback) {
        this.o = { cb, targets: [], disconnected: false };
        observers.push(this.o);
      }
      observe(el: Element) {
        this.o.targets.push(el);
      }
      unobserve() {}
      disconnect() {
        this.o.disconnected = true;
      }
    },
  );
  stubComputedStyle();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * 본문 상자: 문서 좌표 (0, BODY_TOP), clientWidth는 바꿀 수 있다. 이미지 상자: 지금 폭(확대면 --image-zoom-width, 아니면 F 그대로 =
 * min(내용 폭, 원본 + 2))·비율 높이, 넘치지 않으면 가운데, 넘치면 안쪽 왼쪽에서 시작, scroll만큼 이동.
 */
function layout(body: HTMLElement, img: HTMLImageElement, natural: { readonly width: number; readonly height: number }, initialWidth: number) {
  let clientWidth = initialWidth;
  let scrollLeft = 0;
  let scrollTop = 0;
  Object.defineProperty(body, 'clientWidth', { configurable: true, get: () => clientWidth });
  Object.defineProperty(body, 'clientHeight', { configurable: true, get: () => BODY_HEIGHT });
  Object.defineProperty(body, 'scrollLeft', { configurable: true, get: () => scrollLeft, set: (v: number) => { scrollLeft = v; } });
  Object.defineProperty(body, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => { scrollTop = v; } });
  body.getBoundingClientRect = () => new DOMRect(0, BODY_TOP, clientWidth, BODY_HEIGHT);
  img.getBoundingClientRect = () => {
    const content = clientWidth - 2 * PAD;
    const zoomed = Number.parseFloat(img.style.getPropertyValue('--image-zoom-width'));
    const width = Number.isFinite(zoomed) ? zoomed : Math.min(content, natural.width + 2 * BORDER);
    const height = (width * natural.height) / natural.width;
    const left = PAD + Math.max(0, (content - width) / 2);
    return new DOMRect(left - scrollLeft, BODY_TOP + PAD - scrollTop, width, height);
  };
  return {
    resize(width: number) {
      clientWidth = width;
      act(() => {
        for (const o of observers) if (!o.disconnected && o.targets.includes(body)) o.cb([], o as unknown as ResizeObserver);
      });
    },
    scroll: () => ({ left: scrollLeft, top: scrollTop }),
  };
}

function open(natural: { readonly width: number; readonly height: number }, bodyWidth: number) {
  render(<ImageAttachment attachment={attachment({ mime: 'image/png', ...natural })} />);
  fireEvent.click(screen.getByRole('button', { name: ATTACHMENT_COPY.imageAlt }));
  const dialog = screen.getByRole('dialog', { name: ATTACHMENT_COPY.imageDialogTitle });
  const body = within(dialog).getByRole('region', { name: ATTACHMENT_COPY.imageRegion });
  const img = within(body).getByRole<HTMLImageElement>('img', { name: ATTACHMENT_COPY.imageAlt });
  const box = layout(body, img, natural, bodyWidth);
  fireEvent.load(img);
  const zoomIn = within(dialog).getByRole('button', { name: ATTACHMENT_COPY.zoomIn });
  const fit = within(dialog).getByRole('button', { name: ATTACHMENT_COPY.zoomFit });
  return { body, img, box, zoomIn, fit, width: () => img.style.getPropertyValue('--image-zoom-width') };
}

describe('폭 맞춤 폭 F(안쪽 16·테두리 1)', () => {
  it('넓은 원본(1600): F = 본문 clientWidth 1269 − 2×16 = 1237 → 200% 폭 2474px', () => {
    const v = open({ width: 1600, height: 1000 }, 1269);
    fireEvent.click(v.zoomIn);
    fireEvent.click(v.zoomIn);
    fireEvent.click(v.zoomIn);
    expect(v.width()).toBe('2474px');
  });

  it('원본이 더 좁으면(1170): F = 원본 + 테두리 2 = 1172 → 200% 폭 2344px(ZM-05)', () => {
    const v = open({ width: 1170, height: 6000 }, 1269);
    for (let i = 0; i < 3; i += 1) fireEvent.click(v.zoomIn);
    expect(v.width()).toBe('2344px');
  });
});

describe('보던 지점 유지(버튼 = 본문 가운데 기준)', () => {
  it('폭 맞춤 1172 → 125% 1465: 가운데가 가리키던 이미지 지점(가로 0.5)이 다시 가운데로 — scrollLeft 114, scrollTop 99.875', () => {
    const v = open({ width: 1170, height: 6000 }, 1269);
    fireEvent.click(v.zoomIn);
    expect(v.width()).toBe('1465px');
    // 가운데 ax = 634.5, 이미지 왼쪽(넘침) = 16 → 16 + 0.5 × 1465 − 634.5 = 114.
    expect(v.box.scroll().left).toBeCloseTo(114, 3);
    // ay = 415.5, 이미지 위 = 16, 그 점의 이미지 안 높이 399.5가 ×1.25 → 16 + 499.375 − 415.5 = 99.875.
    expect(v.box.scroll().top).toBeCloseTo(99.875, 3);
  });
});

describe('본문 크기 변화 → F 재계산(ResizeObserver, 배율 % 유지)', () => {
  it('200%에서 본문 1269 → 889(창 900): F 857 → 폭 1714px, 배율 200% 그대로', () => {
    const v = open({ width: 1170, height: 6000 }, 1269);
    for (let i = 0; i < 3; i += 1) fireEvent.click(v.zoomIn);
    expect(v.width()).toBe('2344px');
    v.box.resize(889);
    expect(v.width()).toBe('1714px');
    expect(v.fit.getAttribute('aria-pressed')).toBe('false');
  });

  it('세로 스크롤바가 사라져 본문 내용 폭이 1237 → 1248이 되면 75% 폭도 928 → 936px(QA 관찰 1)', () => {
    const v = open({ width: 1600, height: 1000 }, 1269);
    fireEvent.click(screen.getByRole('button', { name: ATTACHMENT_COPY.zoomOut }));
    expect(v.width()).toBe('928px');
    v.box.resize(1280);
    expect(v.width()).toBe('936px');
  });

  it('세로 스크롤바가 배율 경계에서 생겼다 사라지기를 반복해도(클래식 스크롤바 11px) F가 왕복하지 않고 멈춘다', () => {
    const SCROLLBAR = 11;
    const natural = { width: 1600, height: 1372 };
    const v = open(natural, 1280 - SCROLLBAR);
    // 본문 상자(border-box)는 1280 고정, clientWidth = 1280 − (이미지 높이 + 위아래 안쪽이 본문 높이를 넘으면 스크롤바).
    v.body.getBoundingClientRect = () => new DOMRect(0, BODY_TOP, 1280, BODY_HEIGHT);
    const clientFor = () => {
      const zoomed = Number.parseFloat(v.width());
      const height = (zoomed * natural.height) / natural.width;
      return 1280 - (height + 2 * PAD > BODY_HEIGHT ? SCROLLBAR : 0);
    };
    fireEvent.click(screen.getByRole('button', { name: ATTACHMENT_COPY.zoomOut }));
    const widths = [v.width()];
    for (let i = 0; i < 10; i += 1) {
      v.box.resize(clientFor());
      widths.push(v.width());
    }
    expect(widths.at(-1)).toBe(widths.at(-2));
    expect(widths.at(-1)).toBe(widths.at(-3));
  });

  it('창 높이가 바뀌는 사이 세로 스크롤바가 생겼다 사라지기를 반복하면(1280, 클래식 11px) F가 매번 따라간다 — 75% 폭 928↔936(2차 리뷰 P3-1)', () => {
    const SCROLLBAR = 11;
    const v = open({ width: 1600, height: 1000 }, 1280);
    // 본문 상자(border-box) 폭 1280 고정, 높이는 창 높이에 따라 바뀐다. 낮은 창에서만 75% 이미지가 넘쳐 스크롤바가 생긴다.
    let height = 891;
    v.body.getBoundingClientRect = () => new DOMRect(0, BODY_TOP, 1280, height);
    fireEvent.click(screen.getByRole('button', { name: ATTACHMENT_COPY.zoomOut }));
    expect(v.width()).toBe('936px');
    const steps: string[] = [];
    for (const [h, client] of [[831, 1280 - SCROLLBAR], [891, 1280], [831, 1280 - SCROLLBAR], [891, 1280]] as const) {
      height = h;
      v.box.resize(client);
      steps.push(v.width());
    }
    expect(steps).toEqual(['928px', '936px', '928px', '936px']);
  });

  it('본문 영역을 관찰하고, 닫으면 관찰을 끊는다(window resize 리스너는 쓰지 않는다)', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const v = open({ width: 1170, height: 6000 }, 1269);
    expect(observers.some((o) => o.targets.includes(v.body) && !o.disconnected)).toBe(true);
    expect(add.mock.calls.filter(([type]) => type === 'resize')).toHaveLength(0);
    fireEvent.keyDown(v.body, { key: 'Escape' });
    expect(observers.filter((o) => o.targets.includes(v.body)).every((o) => o.disconnected)).toBe(true);
  });
});
