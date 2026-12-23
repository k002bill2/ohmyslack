/** 스크롤할 곳이 없는 세로 끌기만 막아 iOS가 문서를 끌지 않게 하는 가드(UI_STATES §2-16-4). 참고 출처: 일반 관념. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDragGuard } from '../../src/features/layout/drag-guard.js';
import { LONG_PRESS_MS } from '../../src/ui/touch-actions.js';
import { flipCoarsePointer, resizeTo } from '../helpers/viewport.js';
import { boot, settle, tab } from './tab-bar-harness.js';

type Point = readonly [x: number, y: number];

function fire(type: string, target: EventTarget, points: readonly Point[], cancelable = true, at = 0): boolean {
  const event = new Event(type, { bubbles: true, cancelable });
  Object.defineProperty(event, 'timeStamp', { value: at });
  Object.defineProperty(event, 'touches', { value: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}
/** (100, 300)에서 시작해 차례로 옮긴다. 반환 = 이동마다 막혔는가. */
function drag(target: EventTarget, ...moves: readonly Point[]): boolean[] {
  fire('touchstart', target, [[100, 300]]);
  const blocked = moves.map((p) => fire('touchmove', target, [p]));
  fire('touchend', target, []);
  return blocked;
}
const DOWN: Point = [100, 340];
const UP: Point = [100, 260];

const $ = (id: string) => document.getElementById(id)!;
/** 상자의 스크롤 크기(jsdom은 레이아웃이 없다). */
function size(el: HTMLElement, scrollHeight: number, clientHeight: number, scrollTop: number): void {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight });
  el.scrollTop = scrollTop;
}

beforeEach(() => {
  document.body.innerHTML = `
    <header id="head">머리<button id="button">뒤로</button></header>
    <div id="list" style="overflow-y: auto"><p id="row">줄</p><pre id="code" style="overflow-x: auto; overflow-y: hidden">코드</pre></div>
    <input id="input"><input id="range" type="range"><input id="date" type="date"><input id="check" type="checkbox"><textarea id="area"></textarea><select id="select"></select><div id="edit" contenteditable="true" tabindex="0"></div>
    <div class="dialog-backdrop" id="backdrop"><div role="dialog" aria-modal="true"><p id="sheet">시트</p></div></div>`;
  size($('list'), 1000, 400, 300);
});
afterEach(() => {
  cleanup();
  document.getSelection()?.removeAllRanges();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('방향과 끝', () => {
  beforeEach(() => void renderHook(() => useDragGuard(true)));

  it.each([
    ['가운데', 300, false, false],
    ['맨 위', 0, true, false],
    ['위로 튕기는 중', -20, true, false],
    ['맨 아래', 600, false, true],
    ['맨 아래(소수점 차이)', 599.5, false, true],
    ['맨 아래(높이 반올림으로 1px 남음)', 599, false, true],
    ['맨 위에서 1px 내려옴', 1, false, false],
    ['맨 위에서 0.5px 내려옴', 0.5, false, false],
  ])('목록 %s: 그 방향으로 더 갈 수 없을 때만 막는다', (_name, top, down, up) => {
    $('list').scrollTop = top;
    Object.defineProperty($('list'), 'scrollTop', { configurable: true, value: top });
    expect(drag($('row'), DOWN)).toEqual([down]);
    expect(drag($('row'), UP)).toEqual([up]);
  });

  it('짧은 목록·머리는 양쪽 모두 막는다', () => {
    size($('list'), 400, 400, 0);
    for (const id of ['row', 'head', 'button']) expect([drag($(id), DOWN), drag($(id), UP)]).toEqual([[true], [true]]);
  });

  it('넘쳐도 overflow가 hidden이면 스크롤 상자로 보지 않는다', () => {
    $('list').style.overflowY = 'hidden';
    expect(drag($('row'), UP)).toEqual([true]);
  });

  it('안쪽 상자가 끝이어도 바깥 상자가 갈 수 있으면 막지 않는다', () => {
    $('code').style.overflowY = 'auto';
    size($('code'), 200, 100, 0);
    expect(drag($('code'), DOWN)).toEqual([false]);
  });

  it('끝에서 당기다 되돌리면 되돌리는 순간부터 막지 않는다', () => {
    $('list').scrollTop = 0;
    expect(drag($('row'), [100, 340], [100, 330])).toEqual([true, false]);
  });

  it('막힌 채 옆으로만 움직여도 풀리지 않는다', () => {
    $('list').scrollTop = 0;
    expect(drag($('row'), [100, 340], [110, 340], [110, 350])).toEqual([true, true, true]);
  });

  it('1px씩 느리게 시작해도 임계값을 넘는 순간부터 계속 막는다', () => {
    const slow = [301, 302, 303, 304, 305, 306].map((y): Point => [100, y]);
    expect(drag($('head'), ...slow)).toEqual([false, false, false, true, true, true]);
  });

  it('스크롤 상자는 끌기당 한 번만 찾고, 이동마다 위치만 다시 읽는다', () => {
    const spy = vi.spyOn(window, 'getComputedStyle');
    fire('touchstart', $('row'), [[100, 300]]);
    expect(fire('touchmove', $('row'), [[100, 310]])).toBe(false);
    const looked = spy.mock.calls.length;
    expect(looked).toBeGreaterThan(0);
    $('list').scrollTop = 0;
    expect(fire('touchmove', $('row'), [[100, 320]])).toBe(true);
    expect(fire('touchmove', $('row'), [[100, 310]])).toBe(false);
    expect(spy.mock.calls.length).toBe(looked);
    spy.mockRestore();
  });

  it.each(['touchend', 'touchcancel'])('%s 뒤에는 새로 시작할 때까지 막지 않는다', (end) => {
    fire('touchstart', $('head'), [[100, 300]]);
    expect(fire('touchmove', $('head'), [DOWN])).toBe(true);
    fire(end, $('head'), []);
    expect(fire('touchmove', $('head'), [[100, 380]])).toBe(false);
    expect(drag($('head'), DOWN)).toEqual([true]);
  });

  it('글자 노드에서 시작해도 부모 상자를 본다', () => {
    expect(drag($('row').firstChild!, DOWN)).toEqual([false]);
    expect(drag($('head').firstChild!, DOWN)).toEqual([true]);
  });
});

describe('막지 않는 것', () => {
  beforeEach(() => void renderHook(() => useDragGuard(true)));

  it('탭·길게 누르기의 떨림(3px까지)', () => {
    expect(drag($('head'), [100, 303], [102, 298])).toEqual([false, false]);
  });

  it('가로 우세 끌기 — 나중에 세로로 휘어도 그 손가락은 끝까지', () => {
    expect(drag($('code'), [120, 305], [125, 400])).toEqual([false, false]);
  });

  it('두 손가락 — 한 손가락을 떼도 모두 뗄 때까지', () => {
    fire('touchstart', $('head'), [[100, 300]]);
    fire('touchstart', $('head'), [[100, 300], [200, 300]]);
    expect(fire('touchmove', $('head'), [[100, 340], [200, 340]])).toBe(false);
    fire('touchend', $('head'), [[100, 340]]);
    expect(fire('touchmove', $('head'), [[100, 400]])).toBe(false);
    fire('touchend', $('head'), []);
    expect(drag($('head'), DOWN)).toEqual([true]);
  });

  it('확대한 화면의 이동', () => {
    vi.stubGlobal('visualViewport', { scale: 1.5 });
    expect(drag($('head'), DOWN)).toEqual([false]);
    vi.stubGlobal('visualViewport', { scale: 1 });
    expect(drag($('head'), DOWN)).toEqual([true]);
  });

  it.each(['range', 'date', 'check', 'select', 'sheet', 'backdrop'])('#%s에서 시작한 끌기', (id) => {
    expect(drag($(id), DOWN)).toEqual([false]);
  });

  it('입력 중(키보드가 떠 있을 때의 화면 이동)', () => {
    $('area').focus();
    expect(drag($('head'), DOWN)).toEqual([false]);
    $('area').blur();
    expect(drag($('head'), DOWN)).toEqual([true]);
  });

  it('글자를 선택하는 중', () => {
    document.getSelection()!.selectAllChildren($('row'));
    expect(drag($('head'), DOWN)).toEqual([false]);
  });

  it('취소할 수 없는 이동(이미 스크롤 중)', () => {
    const spy = vi.spyOn(Event.prototype, 'preventDefault');
    fire('touchstart', $('head'), [[100, 300]]);
    fire('touchmove', $('head'), [DOWN], false);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('글 입력칸에서 시작', () => {
  beforeEach(() => void renderHook(() => useDragGuard(true)));

  it.each(['input', 'area', 'edit'])('#%s: 포커스가 없으면 막고, 있으면 막지 않는다', (id) => {
    expect([drag($(id), DOWN), drag($(id), UP)]).toEqual([[true], [true]]);
    $(id).focus();
    expect([drag($(id), DOWN), drag($(id), UP)]).toEqual([[false], [false]]);
  });

  it('긴 글은 입력칸 안에서 스크롤하고, 끝에서만 막는다', () => {
    $('area').style.overflowY = 'auto';
    size($('area'), 600, 200, 100);
    expect([drag($('area'), DOWN), drag($('area'), UP)]).toEqual([[false], [false]]);
    $('area').scrollTop = 0;
    expect([drag($('area'), DOWN), drag($('area'), UP)]).toEqual([[true], [false]]);
  });

  it('스크롤되는 패널 안의 입력칸은 패널로 이어진다', () => {
    $('list').append($('area'));
    expect(drag($('area'), DOWN)).toEqual([false]);
  });

  it('길게 누른 뒤의 이동(커서·글자 선택)은 막지 않는다', () => {
    const hold = (id: string, ms: number) => {
      fire('touchstart', $(id), [[100, 300]], true, 1000);
      return fire('touchmove', $(id), [DOWN], true, 1000 + ms);
    };
    expect(hold('area', LONG_PRESS_MS - 1)).toBe(true);
    expect(hold('area', LONG_PRESS_MS)).toBe(false);
    expect(hold('head', LONG_PRESS_MS)).toBe(true);
  });
});

describe('CSS가 처음부터 이동을 막는 영역', () => {
  beforeEach(() => void renderHook(() => useDragGuard(true)));

  it('떨린 탭(10px까지)은 취소하지 않고, 그보다 큰 끌기는 막는다', () => {
    document.body.insertAdjacentHTML('beforeend', '<nav class="tab-bar"><a id="link">저장</a></nav><div data-composer="main"><textarea id="write"></textarea><button id="send">전송</button></div>');
    for (const id of ['link', 'send']) expect(drag($(id), [100, 305], [102, 310], [100, 311])).toEqual([false, false, true]);
    expect(drag($('write'), [100, 305])).toEqual([true]);
  });

  it('그 안에 뜬 스크롤 상자(메뉴·멘션 후보)는 이동이 다시 허용되므로 3px부터 막는다', () => {
    document.body.insertAdjacentHTML('beforeend', '<div data-composer="main"><div style="overflow-y: auto"><p id="option">후보</p></div></div>');
    expect(drag($('option'), [100, 305])).toEqual([true]);
  });
});

describe('확대 표시', () => {
  it('확대한 동안만 html에 data-zoomed를 두고, 꺼지면 지운다', () => {
    const viewport = Object.assign(new EventTarget(), { scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    const zoomed = () => document.documentElement.hasAttribute('data-zoomed');
    const zoom = (scale: number) => {
      viewport.scale = scale;
      viewport.dispatchEvent(new Event('resize'));
    };
    const view = renderHook(() => useDragGuard(true));
    expect(zoomed()).toBe(false);
    zoom(2);
    expect(zoomed()).toBe(true);
    zoom(1);
    expect(zoomed()).toBe(false);
    zoom(2);
    view.unmount();
    expect(zoomed()).toBe(false);
    zoom(3);
    expect(zoomed()).toBe(false);
  });
});

describe('켜지는 때', () => {
  it('꺼지거나 언마운트되면 리스너가 남지 않는다', () => {
    const view = renderHook(({ on }) => useDragGuard(on), { initialProps: { on: false } });
    expect(drag($('head'), DOWN)).toEqual([false]);
    view.rerender({ on: true });
    expect(drag($('head'), DOWN)).toEqual([true]);
    view.rerender({ on: false });
    expect(drag($('head'), DOWN)).toEqual([false]);
    view.rerender({ on: true });
    view.unmount();
    expect(drag($('head'), DOWN)).toEqual([false]);
  });

  it('셸: 터치 기기의 compact에서만 바 위 끌기를 막는다', async () => {
    const app = await boot();
    const bar = () => tab('/saved');
    expect(drag(bar(), DOWN)).toEqual([false]);
    act(() => flipCoarsePointer(true));
    await settle();
    expect(drag(bar(), DOWN)).toEqual([true]);
    act(() => resizeTo(900));
    await settle();
    expect(drag(document.querySelector('.app-shell')!, DOWN)).toEqual([false]);
    act(() => resizeTo(390));
    await settle();
    expect(drag(bar(), UP)).toEqual([true]);
    app.unmount();
    expect(drag(document.body, DOWN)).toEqual([false]);
  });
});
