/** edge-swipe-underlay: 끌리는 화면 아래 하층의 시차·막 진행률과 해제 시점(UI_STATES §3-3 T7). 참고 출처: 일반 관념(iOS 뒤로 스와이프 시차 전환). */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EDGE_BACK_SETTLE_MS, edgeScrimOpacity, edgeUnderlayOffset, useEdgeSwipeBack } from '../../src/features/layout/edge-swipe-guard.js';

const W = 390;
let reduced = false;
const show = vi.fn();
const hide = vi.fn();
const onBack = vi.fn();
const el = (id: string) => document.getElementById(id)!;

function Harness() {
  useEdgeSwipeBack({
    key: 'surface',
    surface: () => document.getElementById('surface'),
    onBack,
    underlay: { show, hide, layer: () => document.getElementById('layer'), scrim: () => document.getElementById('scrim') },
  });
  return (
    <div>
      <div id="surface"><p id="text">본문</p></div>
      <div id="layer" />
      <div id="scrim" />
    </div>
  );
}

type Finger = readonly [x: number, y: number];
function touch(type: string, list: readonly Finger[], t: number, changed: readonly Finger[] = list) {
  const event = new Event(type, { cancelable: true, bubbles: true });
  const points = (from: readonly Finger[]) => from.map(([clientX, clientY]) => ({ clientX, clientY }));
  Object.defineProperty(event, 'touches', { value: points(list) });
  Object.defineProperty(event, 'changedTouches', { value: points(changed) });
  Object.defineProperty(event, 'timeStamp', { value: t });
  act(() => void el('text').dispatchEvent(event));
}
const start = (x = 10, t = 0) => touch('touchstart', [[x, 300]], t);
const move = (x: number, t: number, y = 300) => touch('touchmove', [[x, y]], t);
const end = (x: number, t: number, type = 'touchend') => touch(type, [], t, [[x, 300]]);
const wait = (ms = EDGE_BACK_SETTLE_MS) => act(() => void vi.advanceTimersByTime(ms));
const offset = () => Number.parseFloat(/translateX\((.+)px\)/.exec(el('layer').style.transform)?.[1] ?? 'NaN');
const opacity = () => Number.parseFloat(el('scrim').style.opacity);

beforeEach(() => {
  reduced = false;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('innerWidth', W);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion') && reduced }));
  render(<Harness />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('하층 진행률 수식(ESU-AC1·2)', () => {
  it.each([
    [0, -117, 0.1],
    [0.2, -93.6, 0.08],
    [148 / W, -72.6, 0.062],
    [0.6, -46.8, 0.04],
    [1, 0, 0],
  ])('p=%f → 하층 %fpx · 막 %f', (p, x, alpha) => {
    expect(edgeUnderlayOffset(p, W)).toBeCloseTo(x, 1);
    expect(edgeScrimOpacity(p)).toBeCloseTo(alpha, 3);
  });
});

describe('끌기와 함께 하층·막 갱신, 해제(ESU-AC1~5·9)', () => {
  it('가장자리 터치 시작에 show 1회, 첫 판정 전에는 하층에 손대지 않음', () => {
    start();
    expect(show).toHaveBeenCalledTimes(1);
    expect(el('layer').dataset.edgeLayer).toBeUndefined();
    expect(hide).not.toHaveBeenCalled();
  });

  it('가장자리 밖 시작 → show 0', () => {
    start(30);
    move(200, 50);
    expect(show).not.toHaveBeenCalled();
  });

  it('dx 148(p 0.379) → 하층 −72.6px·막 0.062', () => {
    start();
    move(20, 16);
    move(158, 100);
    expect(el('surface').style.transform).toBe('translateX(148px)');
    expect(offset()).toBeCloseTo(-72.6, 1);
    expect(opacity()).toBeCloseTo(0.062, 3);
    expect(el('layer').dataset.edgeLayer).toBe('drag');
  });

  it('확정: settle에서 하층 0·막 0, 끝나면 뒤로 1회와 hide(true), 표식 제거', () => {
    start();
    move(20, 16);
    move(200, 400);
    end(200, 420);
    expect(offset()).toBeCloseTo(0);
    expect(opacity()).toBe(0);
    expect(el('layer').dataset.edgeLayer).toBe('settle');
    expect(hide).not.toHaveBeenCalled();
    wait();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(hide.mock.calls).toEqual([[true]]);
    expect(el('layer').dataset.edgeLayer).toBeUndefined();
  });

  it.each(['touchend', 'touchcancel'])('취소(%s): 하층 −117·막 0.10으로 돌아간 뒤 hide(false)', (type) => {
    start();
    move(20, 100);
    move(60, 600);
    end(60, 900, type);
    expect(offset()).toBeCloseTo(-117);
    expect(opacity()).toBeCloseTo(0.1);
    expect(hide).not.toHaveBeenCalled();
    wait();
    expect(hide.mock.calls).toEqual([[false]]);
    expect(el('layer').style.transform).toBe('');
    expect(onBack).not.toHaveBeenCalled();
  });

  it('두 번째 손가락 touchstart → 하층 즉시 해제', () => {
    start();
    move(20, 16);
    move(110, 100);
    touch('touchstart', [[110, 300], [200, 400]], 120, [[200, 400]]);
    expect(hide.mock.calls).toEqual([[false]]);
    expect(el('layer').style.transform).toBe('');
    expect(el('scrim').style.opacity).toBe('');
  });

  it('세로 판정 → 해제', () => {
    start();
    move(12, 16, 340);
    expect(hide.mock.calls).toEqual([[false]]);
  });

  it('이동 없는 탭 → 해제', () => {
    start();
    end(10, 40);
    expect(hide.mock.calls).toEqual([[false]]);
  });

  it('끄는 중 모달이 열리면 해제', () => {
    start();
    move(20, 16);
    const dialog = document.createElement('div');
    dialog.className = 'dialog-backdrop';
    el('surface').append(dialog);
    move(120, 60);
    expect(hide.mock.calls).toEqual([[false]]);
    expect(el('layer').style.transform).toBe('');
    dialog.remove();
  });

  it('되돌아오기 settle 중 새 터치 → 이전 타이머가 새 후보의 하층을 해제하지 않음', () => {
    start();
    move(20, 100);
    move(60, 600);
    end(60, 900);
    start(10, 950);
    wait();
    expect(hide).not.toHaveBeenCalled();
    move(20, 1200);
    move(110, 1300);
    expect(offset()).toBeCloseTo(-0.3 * (W - 100));
    end(110, 1301, 'touchcancel');
    wait();
    expect(hide.mock.calls).toEqual([[false]]);
  });

  it('언마운트 → 해제', () => {
    start();
    cleanup();
    expect(hide.mock.calls).toEqual([[false]]);
  });

  it('모션 축소 → show 0, 하층·막 스타일 0, 놓으면 바로 뒤로', () => {
    reduced = true;
    start();
    move(20, 16);
    move(200, 400);
    expect(show).not.toHaveBeenCalled();
    expect(el('layer').style.transform).toBe('');
    end(200, 420);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
