/** 스크롤할 곳이 없는 세로 끌기만 막아 iOS가 문서를 끌지 않게 하는 가드(UI_STATES §2-16-4). 참고 출처: 일반 관념. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDragGuard } from '../../src/features/layout/drag-guard.js';
import { flipCoarsePointer, resizeTo } from '../helpers/viewport.js';
import { boot, settle, tab } from './tab-bar-harness.js';

type Point = readonly [x: number, y: number];

function fire(type: string, target: EventTarget, points: readonly Point[], cancelable = true): boolean {
  const event = new Event(type, { bubbles: true, cancelable });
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
    <input id="input"><input id="range" type="range"><textarea id="area"></textarea><select id="select"></select><div id="edit" contenteditable="true"></div>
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

  it.each(['input', 'range', 'area', 'select', 'edit', 'sheet', 'backdrop'])('#%s에서 시작한 끌기', (id) => {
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
