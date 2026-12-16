/** docprev-pinch: 휴대폰 이미지 뷰어 앱 내 핀치·두 번 탭 확대(UI_STATES §2-21-12). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageAttachment } from '../../../src/features/conversation/attachments/index.js';
import { ATTACHMENT_COPY } from '../../../src/ui/copy.js';
import { attachment } from './fixtures.js';

const TALL = { mime: 'image/png', width: 1170, height: 6000 } as const;
/** 본문 상자: 화면 (0, 100)에서 390×700, 내용 폭 390 → 폭 맞춤 폭 390, 높이 = 폭 × 6000/1170. */
const BODY = { left: 0, top: 100, width: 390, height: 700 } as const;

let frames: (FrameRequestCallback | null)[] = [];
beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames[id - 1] = null;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function flushFrames(): number {
  const run = frames.filter((cb): cb is FrameRequestCallback => cb !== null);
  frames = [];
  act(() => {
    for (const cb of run) cb(0);
  });
  return run.length;
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

/** 스크롤 가능한 본문 + 배율에 따라 크기가 바뀌는 img(폭 맞춤보다 좁으면 가운데). */
function openViewer() {
  render(<ImageAttachment attachment={attachment(TALL)} />);
  fireEvent.click(screen.getByRole('button', { name: ATTACHMENT_COPY.imageAlt }));
  const dialog = screen.getByRole('dialog', { name: ATTACHMENT_COPY.imageDialogTitle });
  const body = within(dialog).getByRole('region', { name: ATTACHMENT_COPY.imageRegion });
  const img = within(body).getByRole('img', { name: ATTACHMENT_COPY.imageAlt });
  const scroll = { left: 0, top: 0 };
  Object.defineProperty(body, 'clientWidth', { configurable: true, value: BODY.width });
  Object.defineProperty(body, 'clientHeight', { configurable: true, value: BODY.height });
  Object.defineProperty(body, 'scrollLeft', { configurable: true, get: () => scroll.left, set: (v: number) => { scroll.left = v; } });
  Object.defineProperty(body, 'scrollTop', { configurable: true, get: () => scroll.top, set: (v: number) => { scroll.top = v; } });
  body.getBoundingClientRect = () => rect(BODY.left, BODY.top, BODY.width, BODY.height);
  img.getBoundingClientRect = () => {
    const w = Number.parseFloat(img.style.getPropertyValue('--image-zoom-width')) || BODY.width;
    const offset = Math.max(0, (BODY.width - w) / 2);
    return rect(BODY.left + offset - scroll.left, BODY.top - scroll.top, w, (w * 6000) / 1170);
  };
  fireEvent.load(img);
  return {
    dialog,
    body,
    img,
    scroll,
    status: within(dialog).getByRole('status'),
    level: () => dialog.querySelector('.image-zoom-level')?.textContent,
  };
}

type Pt = readonly [number, number];
function touch(el: Element, type: string, touches: readonly Pt[], changed: readonly Pt[], timeStamp = 0, cancelable = true): Event {
  const e = new Event(type, { bubbles: true, cancelable });
  const list = (pts: readonly Pt[]) => pts.map(([clientX, clientY], identifier) => ({ identifier, clientX, clientY }));
  Object.defineProperty(e, 'touches', { value: list(touches) });
  Object.defineProperty(e, 'changedTouches', { value: list(changed) });
  Object.defineProperty(e, 'timeStamp', { value: timeStamp });
  act(() => {
    el.dispatchEvent(e);
  });
  return e;
}

/** 두 손가락 핀치: from 두 점에서 to 두 점까지 steps번 움직이고 뗀다. */
function pinch(el: Element, from: readonly [Pt, Pt], to: readonly [Pt, Pt], opts: { readonly steps?: number; readonly release?: boolean } = {}) {
  const steps = opts.steps ?? 1;
  touch(el, 'touchstart', from, from);
  for (let s = 1; s <= steps; s += 1) {
    const k = s / steps;
    const at = (i: 0 | 1): Pt => [from[i][0] + (to[i][0] - from[i][0]) * k, from[i][1] + (to[i][1] - from[i][1]) * k];
    const moved = touch(el, 'touchmove', [at(0), at(1)], [at(0), at(1)]);
    expect(moved.defaultPrevented).toBe(true);
  }
  if (opts.release !== false) touch(el, 'touchend', [], to);
}

function tap(el: Element, at: Pt, t: number, move: Pt = at) {
  touch(el, 'touchstart', [at], [at], t);
  if (move !== at) touch(el, 'touchmove', [move], [move], t + 10);
  touch(el, 'touchend', [], [move], t + 50);
}

describe('두 손가락 핀치(본문 영역)', () => {
  it('배율 = 시작 배율 × 거리 비, img 폭 사용자 정의 속성으로(transform 0), 갱신은 프레임당 1회', () => {
    const v = openViewer();
    touch(v.body, 'touchstart', [[95, 400], [295, 400]], [[95, 400], [295, 400]]);
    touch(v.body, 'touchmove', [[45, 400], [345, 400]], [[45, 400], [345, 400]]);
    touch(v.body, 'touchmove', [[-5, 400], [395, 400]], [[-5, 400], [395, 400]]);
    expect(v.level()).toBe('100%');
    expect(flushFrames()).toBe(1);
    expect(v.level()).toBe('200%');
    expect(v.img.style.getPropertyValue('--image-zoom-width')).toBe('780px');
    expect(v.img.style.transform).toBe('');
  });

  it('초점 유지: 두 손가락 중점 아래 이미지 점이 그대로(스크롤 보정)', () => {
    const v = openViewer();
    // 시작 중점 (195, 400) = 이미지 가로 0.5 · 세로 300/2000 = 0.15 지점. 200% 뒤 이미지 780×4000.
    pinch(v.body, [[95, 400], [295, 400]], [[-5, 400], [395, 400]], { release: false });
    flushFrames();
    expect(v.scroll).toEqual({ left: 0.5 * 780 - 195, top: 0.15 * 4000 - 300 });
  });

  it('핀치 중 중점 이동은 팬: 같은 배율에서 중점이 50px 내려가면 같은 이미지 점이 따라 내려간다', () => {
    const v = openViewer();
    pinch(v.body, [[95, 400], [295, 400]], [[-5, 400], [395, 400]], { release: false });
    flushFrames();
    const before = { ...v.scroll };
    touch(v.body, 'touchmove', [[-5, 450], [395, 450]], [[-5, 450], [395, 450]]);
    flushFrames();
    expect(v.level()).toBe('200%');
    expect(v.scroll).toEqual({ left: before.left, top: before.top - 50 });
  });

  it('50–300% 안으로 자른다: 안쪽 핀치 → 50%, 바깥쪽 크게 → 300%', () => {
    const v = openViewer();
    pinch(v.body, [[45, 400], [345, 400]], [[190, 400], [200, 400]]);
    flushFrames();
    expect(v.level()).toBe('50%');
    pinch(v.body, [[190, 400], [200, 400]], [[0, 400], [390, 400]]);
    flushFrames();
    expect(v.level()).toBe('300%');
  });

  it('낭독은 핀치가 끝났을 때 1회(진행 중 0, 기존 배율 문구)', () => {
    const v = openViewer();
    pinch(v.body, [[95, 400], [295, 400]], [[-5, 400], [395, 400]], { steps: 4, release: false });
    flushFrames();
    expect(v.status.textContent).toBe('');
    touch(v.body, 'touchend', [[395, 400]], [[-5, 400]]);
    expect(v.status.textContent).toBe('배율 200%');
  });

  it('핀치 끝(손가락 1개 남음) 뒤 남은 손가락 이동은 기본 스크롤(preventDefault 0, 배율 그대로)', () => {
    const v = openViewer();
    pinch(v.body, [[95, 400], [295, 400]], [[-5, 400], [395, 400]], { release: false });
    flushFrames();
    touch(v.body, 'touchend', [[395, 400]], [[-5, 400]]);
    const move = touch(v.body, 'touchmove', [[395, 300]], [[395, 300]]);
    expect(move.defaultPrevented).toBe(false);
    expect(flushFrames()).toBe(0);
    expect(v.level()).toBe('200%');
  });

  it('세 손가락 → 핀치 취소(현재 배율 유지), 손을 다 뗄 때까지 다시 시작하지 않는다', () => {
    const v = openViewer();
    pinch(v.body, [[95, 400], [295, 400]], [[45, 400], [345, 400]], { release: false });
    flushFrames();
    expect(v.level()).toBe('150%');
    touch(v.body, 'touchstart', [[45, 400], [345, 400], [200, 600]], [[200, 600]]);
    touch(v.body, 'touchmove', [[-5, 400], [395, 400], [200, 600]], [[-5, 400], [395, 400]]);
    touch(v.body, 'touchend', [[-5, 400], [395, 400]], [[200, 600]]);
    touch(v.body, 'touchmove', [[-100, 400], [490, 400]], [[-100, 400], [490, 400]]);
    flushFrames();
    expect(v.level()).toBe('150%');
  });

  it('touchcancel → 핀치 취소(현재 배율 유지)', () => {
    const v = openViewer();
    pinch(v.body, [[95, 400], [295, 400]], [[45, 400], [345, 400]], { release: false });
    flushFrames();
    touch(v.body, 'touchcancel', [], [[45, 400], [345, 400]]);
    expect(flushFrames()).toBe(0);
    expect(v.level()).toBe('150%');
  });

  it('취소할 수 없는 touchmove(브라우저가 스크롤을 이미 시작)는 핀치를 버린다: 배율·스크롤 그대로, 손을 다 뗄 때까지 다시 시작 0', () => {
    const v = openViewer();
    const p: [Pt, Pt] = [[95, 400], [295, 400]];
    touch(v.body, 'touchstart', p, p);
    const wide: [Pt, Pt] = [[-5, 400], [395, 400]];
    const stuck = touch(v.body, 'touchmove', wide, wide, 0, false);
    expect(stuck.defaultPrevented).toBe(false);
    touch(v.body, 'touchmove', wide, wide);
    expect(flushFrames()).toBe(0);
    expect(v.level()).toBe('100%');
    expect(v.scroll).toEqual({ left: 0, top: 0 });
    touch(v.body, 'touchend', [[395, 400]], [[-5, 400]]);
    touch(v.body, 'touchmove', [[395, 300]], [[395, 300]]);
    expect(flushFrames()).toBe(0);
    touch(v.body, 'touchend', [], [[395, 300]]);
    pinch(v.body, [[95, 400], [295, 400]], [[-5, 400], [395, 400]]);
    flushFrames();
    expect(v.level()).toBe('200%');
  });

  it('손을 떼며 마지막 이동을 반영하면 예약된 프레임은 취소된다(남은 프레임 0)', () => {
    const v = openViewer();
    pinch(v.body, [[95, 400], [295, 400]], [[-5, 400], [395, 400]]);
    expect(v.level()).toBe('200%');
    expect(flushFrames()).toBe(0);
  });

  it('핀치 중 뷰어가 닫혀도(언마운트) 남은 프레임은 실행되지 않고 경고 0', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const v = openViewer();
    touch(v.body, 'touchstart', [[95, 400], [295, 400]], [[95, 400], [295, 400]]);
    touch(v.body, 'touchmove', [[-5, 400], [395, 400]], [[-5, 400], [395, 400]]);
    cleanup();
    expect(flushFrames()).toBe(0);
    expect(err).not.toHaveBeenCalled();
  });

  it('손을 떼면 아직 그리지 않은 마지막 이동까지 반영한다', () => {
    const v = openViewer();
    pinch(v.body, [[95, 400], [295, 400]], [[-5, 400], [395, 400]]);
    expect(v.level()).toBe('200%');
    expect(v.status.textContent).toBe('배율 200%');
  });

  it('로드 전에는 핀치 무반응', () => {
    render(<ImageAttachment attachment={attachment(TALL)} />);
    fireEvent.click(screen.getByRole('button', { name: ATTACHMENT_COPY.imageAlt }));
    const body = screen.getByRole('region', { name: ATTACHMENT_COPY.imageRegion });
    touch(body, 'touchstart', [[95, 400], [295, 400]], [[95, 400], [295, 400]]);
    touch(body, 'touchmove', [[-5, 400], [395, 400]], [[-5, 400], [395, 400]]);
    flushFrames();
    expect(screen.getByRole('dialog').querySelector('.image-zoom-level')?.textContent).toBe('100%');
  });
});

describe('두 번 탭: 폭 맞춤 ↔ 200%(탭 위치 기준)', () => {
  it('300ms 안 두 번 탭 → 200%(탭 점 유지) → 다시 두 번 탭 → 폭 맞춤, 각각 낭독 1회', () => {
    const v = openViewer();
    tap(v.body, [195, 400], 1000);
    expect(v.level()).toBe('100%');
    tap(v.body, [195, 400], 1200);
    expect(v.level()).toBe('200%');
    expect(v.scroll).toEqual({ left: 0.5 * 780 - 195, top: 0.15 * 4000 - 300 });
    expect(v.status.textContent).toBe('배율 200%');
    tap(v.body, [195, 400], 2000);
    tap(v.body, [195, 400], 2200);
    expect(v.level()).toBe('100%');
    expect(v.status.textContent).toBe(ATTACHMENT_COPY.zoomLevelFit);
  });

  it('확대 중(150%)에서 두 번 탭 → 폭 맞춤', () => {
    const v = openViewer();
    pinch(v.body, [[95, 400], [295, 400]], [[45, 400], [345, 400]]);
    flushFrames();
    tap(v.body, [195, 400], 1000);
    tap(v.body, [195, 400], 1200);
    expect(v.level()).toBe('100%');
  });

  it('간격 300ms 초과·10px 넘게 움직인 탭(스크롤)·두 탭 거리 10px 초과는 두 번 탭이 아니다', () => {
    const v = openViewer();
    tap(v.body, [195, 400], 1000);
    tap(v.body, [195, 400], 1400);
    expect(v.level()).toBe('100%');
    tap(v.body, [195, 400], 3000);
    tap(v.body, [195, 400], 3100, [195, 380]);
    expect(v.level()).toBe('100%');
    tap(v.body, [195, 400], 5000);
    tap(v.body, [215, 400], 5100);
    expect(v.level()).toBe('100%');
  });
});

describe('브라우저 페이지 확대와 분리', () => {
  it('본문에만 touch·gesture 리스너(passive:false), iOS gesturestart/gesturechange는 기본 동작을 막는다 — 머리·보조 줄엔 리스너 0', () => {
    const add = vi.spyOn(EventTarget.prototype, 'addEventListener');
    const v = openViewer();
    const types = ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'gesturestart', 'gesturechange', 'gestureend'];
    const all = add.mock.calls.map((call, i) => ({ type: call[0], target: add.mock.contexts[i], opts: call[2] })).filter((c) => types.includes(c.type));
    // 페이지 확대를 막을 수 있는(passive 아닌) touchmove·gesture 리스너는 본문에만 — 본문 밖은 React 루트의 passive 리스너뿐.
    const outside = all.filter((c) => c.target !== v.body && (c.type === 'touchmove' || c.type.startsWith('gesture')));
    expect(outside.every((c) => typeof c.opts === 'object' && c.opts !== null && (c.opts as AddEventListenerOptions).passive === true)).toBe(true);
    const calls = all.filter((c) => c.target === v.body);
    expect(new Set(calls.map((c) => c.type))).toEqual(new Set(types));
    for (const c of calls.filter((x) => x.type === 'touchmove' || x.type.startsWith('gesture'))) expect(c.opts).toEqual({ passive: false });
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
      const e = new Event(type, { bubbles: true, cancelable: true });
      v.body.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    }
    const header = v.dialog.querySelector('.dialog-header');
    expect(header).not.toBeNull();
    const onHeader = new Event('gesturestart', { bubbles: true, cancelable: true });
    header?.dispatchEvent(onHeader);
    expect(onHeader.defaultPrevented).toBe(false);
  });

  function gesture(el: Element, type: string, extra: Record<string, number> = {}): Event {
    const e = new Event(type, { bubbles: true, cancelable: true });
    for (const [k, v] of Object.entries(extra)) Object.defineProperty(e, k, { value: v });
    act(() => {
      el.dispatchEvent(e);
    });
    return e;
  }

  it('데스크톱 Safari 트랙패드 핀치: gesturechange scale 2 → 200%, 앵커 유지, 끝에서 낭독 1회', () => {
    const v = openViewer();
    gesture(v.body, 'gesturestart', { clientX: 195, clientY: 400 });
    expect(gesture(v.body, 'gesturechange', { scale: 2, clientX: 195, clientY: 400 }).defaultPrevented).toBe(true);
    expect(flushFrames()).toBe(1);
    expect(v.level()).toBe('200%');
    expect(v.img.style.getPropertyValue('--image-zoom-width')).toBe('780px');
    expect(v.status.textContent).toBe('');
    gesture(v.body, 'gestureend');
    expect(v.status.textContent).toBe(ATTACHMENT_COPY.zoomLevel(200));
  });

  it('gesturechange scale 은 50–300% 로 자른다', () => {
    const v = openViewer();
    gesture(v.body, 'gesturestart');
    gesture(v.body, 'gesturechange', { scale: 10 });
    flushFrames();
    expect(v.level()).toBe('300%');
    gesture(v.body, 'gesturechange', { scale: 0.01 });
    flushFrames();
    expect(v.level()).toBe('50%');
  });

  it('터치 핀치 중 gesturechange 는 배율 이중 적용 0(preventDefault만)', () => {
    const v = openViewer();
    touch(v.body, 'touchstart', [[100, 400], [200, 400]], [[100, 400], [200, 400]]);
    gesture(v.body, 'gesturestart');
    expect(gesture(v.body, 'gesturechange', { scale: 3 }).defaultPrevented).toBe(true);
    flushFrames();
    expect(v.level()).toBe('100%');
    gesture(v.body, 'gestureend');
    touch(v.body, 'touchend', [], [[100, 400], [200, 400]]);
    expect(v.level()).toBe('100%');
  });

  it('iOS 순서(touchstart1 → gesturestart → touchstart2 → … → touchend → gesturechange → gestureend): 터치 핀치만 적용, gesture 이중 적용 0', () => {
    const v = openViewer();
    touch(v.body, 'touchstart', [[95, 400]], [[95, 400]]);
    gesture(v.body, 'gesturestart', { clientX: 195, clientY: 400 });
    touch(v.body, 'touchstart', [[95, 400], [295, 400]], [[295, 400]]);
    touch(v.body, 'touchmove', [[-5, 400], [395, 400]], [[-5, 400], [395, 400]]);
    gesture(v.body, 'gesturechange', { scale: 3, clientX: 195, clientY: 400 });
    touch(v.body, 'touchend', [[-5, 400]], [[395, 400]]);
    gesture(v.body, 'gesturechange', { scale: 3, clientX: 195, clientY: 400 });
    flushFrames();
    gesture(v.body, 'gestureend');
    touch(v.body, 'touchend', [], [[-5, 400]]);
    expect(v.level()).toBe('200%');
  });

  it('한 손가락 이동은 기본 스크롤(preventDefault 0)', () => {
    const v = openViewer();
    touch(v.body, 'touchstart', [[195, 400]], [[195, 400]]);
    expect(touch(v.body, 'touchmove', [[195, 300]], [[195, 300]]).defaultPrevented).toBe(false);
    touch(v.body, 'touchend', [], [[195, 300]]);
    expect(v.level()).toBe('100%');
  });
});

describe('CSS: 터치 규칙', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/features/conversation/attachments/attachments.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('본문 touch-action: pan-x pan-y(한 손가락 스크롤 유지, 브라우저 핀치 분리)', () => {
    expect(css).toMatch(/\.image-preview-body \{[^}]*touch-action: pan-x pan-y/);
  });
  it('−/+는 어떤 포인터·폭에서도 숨기지 않는다(WCAG 2.5.1 — 핀치·두 번 탭은 추가 수단) · coarse·≤640은 44px', () => {
    expect(css).not.toMatch(/image-zoom-(step|fit|level)[^{]*\{[^}]*display: none/);
    const touchSized = [...css.matchAll(/@media \(pointer: coarse\), \(width <= 640px\) \{([\s\S]*?\})\s*\}/g)].map((m) => m[1] ?? '').join('\n');
    expect(touchSized).toMatch(/\.image-zoom-step[\s\S]*min-width: 44px[\s\S]*min-height: 44px/);
  });
});
