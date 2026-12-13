/** 사이드바 끌어서 순서 바꾸기 수용 기준(UI_STATES §2-22-16-12 DND-AC). 참고 출처: 일반 관념(사이드바 사용자 정의 섹션). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installViewport, setCoarsePointer } from '../helpers/viewport.js';
import { SIDEBAR_FOLDER_COPY } from '../../src/features/sidebar/copy.js';
import { folderWriteFailedText } from '../../src/features/sidebar';
import { CONV, setup } from '../sync/fake-server.js';
import { ch, dm, flush, harness, raw, uuid } from './folders-harness.js';

const ROW = 30;
const GAP = 10;
const COPY = SIDEBAR_FOLDER_COPY;
let rects = new Map<Element, DOMRect>();
const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 260, width: 260, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
/** 섹션·머리·행을 문서 순서대로 30px씩 쌓은 상자(jsdom은 배치가 없다). 끌기 시작 전에 부른다. */
function stubLayout() {
  rects = new Map();
  const root = document.querySelector('.space-sections')!;
  let y = 0;
  for (const sec of root.querySelectorAll(':scope > section')) {
    const top = y;
    const head = sec.querySelector('.space-folder-toggle') ?? sec.querySelector('h2');
    if (head !== null) {
      rects.set(head, rect(y, y + ROW));
      y += ROW;
    }
    for (const r of sec.querySelectorAll('.space-item[data-space-id]')) {
      rects.set(r, rect(y, y + ROW));
      y += ROW;
    }
    const empty = sec.querySelector('.space-folder-empty');
    if (empty !== null) {
      rects.set(empty, rect(y, y + ROW));
      y += ROW;
    }
    rects.set(sec, rect(top, y));
    y += GAP;
  }
  rects.set(root, rect(0, 600));
}
const box = (el: Element) => rects.get(el) ?? rect(0, 0);

let frames: FrameRequestCallback[] = [];
const runFrame = () => act(() => void frames.splice(0).forEach((f) => f(0)));
beforeEach(() => {
  frames = [];
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return box(this);
  });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  cleanup();
  setCoarsePointer(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.removeAttribute('data-dnd-cursor');
});

const C = { a: ch(1, '기획'), b: ch(2, '디자인'), c: ch(3, '공지'), d: ch(4, '운영') };
const D1 = dm(1, '검증 오너');
const row = (id: string) => document.querySelector<HTMLElement>('.space-item[data-space-id="' + id + '"]')!;
const head = (name: string) => document.querySelector<HTMLButtonElement>('.space-folder-toggle[title="' + name + '"]')!;
const section = (name: string) => [...document.querySelectorAll('.space-section')].find((s) => s.querySelector('h2')?.textContent === name || s.querySelector('.space-folder-toggle')?.getAttribute('title') === name)!;
const rowsIn = (name: string) => [...section(name).querySelectorAll<HTMLElement>('.space-item[data-space-id]')].map((r) => r.dataset['spaceId']);
const titles = () => [...document.querySelectorAll('.space-section')].map((s) => s.querySelector('.space-folder-toggle')?.getAttribute('title') ?? s.querySelector('h2')?.textContent);
const ghost = () => document.querySelector('.sidebar-drag-ghost');

const P = { pointerId: 1, isPrimary: true };
const down = (el: Element, y = box(el).top + 5, pointerType = 'mouse') => fireEvent.pointerDown(el, { ...P, button: 0, clientX: 20, clientY: y, pointerType });
const move = (y: number, x = 20) => fireEvent.pointerMove(window, { ...P, clientX: x, clientY: y });
const up = async (y: number, x = 20) => {
  fireEvent.pointerUp(window, { ...P, clientX: x, clientY: y });
  await flush();
};
/** 마우스로 el을 들어 y에 놓는다(시작 5px 넘김). */
async function dragTo(el: Element, at: () => number, x = 20) {
  stubLayout();
  const y = at();
  const y0 = box(el).top + 5;
  down(el, y0);
  move(y0 + 6);
  move(y, x);
  await up(y, x);
}
const sheetItem = (sheet: HTMLElement, name: string) => within(sheet).queryByRole('menuitem', { name }) ?? within(sheet).getByRole('button', { name });
const said = (announce: { mock: { calls: unknown[][] } }) => announce.mock.calls.map((c) => c[0]);

describe('사이드바 끌어서 옮기기 DND-AC', () => {
  it('DND-AC-01 마우스 3px 뗌 = 끌기 0 + click 1회, 5px = 끌기 시작(고스트 1·소스 data-dnd=source), click 0', async () => {
    const selected: string[] = [];
    await harness({ spaces: [C.a, C.b], folders: [raw(1, '하나', 0, [C.a.id])], onSelect: (id) => selected.push(id) });
    stubLayout();
    const y0 = box(row(C.a.id)).top + 5;
    down(row(C.a.id), y0);
    move(y0 + 3);
    expect(ghost()).toBeNull();
    await up(y0 + 3);
    fireEvent.click(row(C.a.id));
    expect(selected).toEqual([C.a.id]);
    down(row(C.a.id), y0);
    move(y0 + 5);
    expect(document.querySelectorAll('.sidebar-drag-ghost')).toHaveLength(1);
    expect(row(C.a.id).getAttribute('data-dnd')).toBe('source');
    await up(y0 + 5);
    fireEvent.click(row(C.a.id));
    expect(selected).toEqual([C.a.id]);
    expect(ghost()).toBeNull();
  });

  it('DND-AC-02 폴더 머리를 맨 위로 → 응답 전 새 순서, PATCH {position} 1회, 포커스 = 그 머리, G-222 1회. 같은 자리 = 요청 0 + 취소', async () => {
    const h = await harness({ spaces: [C.a], folders: [raw(1, '앞', 0), raw(2, '중', 1), raw(3, '뒤', 2)] });
    const release = h.gateDrops();
    await dragTo(head('뒤'), () => 2);
    expect(titles().slice(0, 3)).toEqual(['뒤', '앞', '중']);
    expect(h.calls.drops).toEqual([{ kind: 'move', folderId: uuid(3), position: 0 }]);
    await act(async () => release());
    await flush();
    expect(document.activeElement).toBe(head('뒤'));
    expect(said(h.announce).filter((t) => t === COPY.dnd.folderMoved('뒤', 1))).toHaveLength(1);
    h.announce.mockClear();
    await dragTo(head('앞'), () => box(head('앞')).top + 10);
    expect(h.calls.drops).toHaveLength(1);
    expect(said(h.announce)).toContain(COPY.dnd.cancelled);
    expect(document.activeElement).toBe(head('앞'));
  });

  it('DND-AC-03 「채널」 채널을 펼친 폴더 두 행 사이에 놓음 → 즉시 그 자리, PUT 앵커 = 아래 행, 포커스 그 행, G-216 1회', async () => {
    const h = await harness({ spaces: [C.a, C.b, C.c], folders: [raw(1, '묶음', 0, [C.a.id, C.b.id])] });
    const release = h.gateDrops();
    stubLayout();
    await dragTo(row(C.c.id), () => box(row(C.b.id)).top + 2);
    expect(rowsIn('묶음')).toEqual([C.a.id, C.c.id, C.b.id]);
    expect(h.calls.drops).toEqual([{ kind: 'place', folderId: uuid(1), conversationId: C.c.id, before: C.b.id }]);
    await act(async () => release());
    await flush();
    expect(document.activeElement).toBe(row(C.c.id));
    expect(said(h.announce).filter((t) => t === COPY.moved('공지', '묶음'))).toHaveLength(1);
  });

  it('DND-AC-03 http: 놓기 PUT 본문 = {before_conversation_id}, 메뉴 쓰기는 앵커 없으면 빈 본문', async () => {
    const F1 = uuid(301);
    const h = setup();
    h.server.on('GET /api/sidebar-folders', () => ({ status: 200, body: { folders: [{ id: F1, name: 'f', position: 0, collapsed: false, conversation_ids: [] }] } }));
    const bodies: unknown[] = [];
    h.server.on('PUT /api/sidebar-folders/' + F1 + '/conversations/' + CONV, (_u, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return { status: 204 };
    });
    await h.ds.resume();
    await flush();
    await h.ds.sidebarFolders!.drop({ kind: 'place', folderId: F1, conversationId: CONV, before: uuid(9) });
    await h.ds.sidebarFolders!.place(F1, CONV, null);
    await h.ds.sidebarFolders!.place(F1, CONV);
    expect(bodies).toEqual([{ before_conversation_id: uuid(9) }, { before_conversation_id: null }, {}]);
  });

  it('DND-AC-04 폴더 A 채널을 접힌 폴더 B 머리에 → 접힘 불변(PATCH 0), PUT 끝(null), 포커스 B 머리, B 합계 반영', async () => {
    const a = { ...C.a, mentionCount: 2 };
    const h = await harness({ spaces: [a, C.b], folders: [raw(1, 'A', 0, [a.id]), raw(2, 'B', 1, [C.b.id], true)] });
    await dragTo(row(a.id), () => box(head('B')).top + 10);
    expect(head('B').getAttribute('aria-expanded')).toBe('false');
    expect(h.calls.patch).toEqual([]);
    expect(h.calls.drops).toEqual([{ kind: 'place', folderId: uuid(2), conversationId: a.id, before: null }]);
    expect(document.activeElement).toBe(head('B'));
    expect(head('B').querySelector('.unread-badge')?.textContent).toBe('2');
  });

  it('DND-AC-05 폴더 채널을 「채널」 섹션 위 → 섹션 강조, DELETE 1회, 행이 「채널」에', async () => {
    const h = await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id])] });
    stubLayout();
    const y0 = box(row(C.a.id)).top + 5;
    down(row(C.a.id), y0);
    move(y0 + 6);
    move(box(section('채널')).top + 5);
    expect(section('채널').getAttribute('data-dnd-target')).toBe('true');
    await up(box(section('채널')).top + 5);
    expect(h.calls.drops).toEqual([{ kind: 'unplace', conversationId: C.a.id }]);
    expect(rowsIn('채널')).toContain(C.a.id);
  });

  it('DND-AC-06 DM·나간 채널·「⋯」·「새 폴더…」에서 끌기 0. 채널을 「대화」 위에 놓음 → 커서 no-drop, 요청 0 + 취소', async () => {
    const left = ch(5, '떠남', { left: true });
    const h = await harness({ spaces: [C.a, left, D1], folders: [raw(1, 'A', 0)] });
    for (const el of [row(D1.id), row(left.id), document.querySelector('.space-folder-menu')!, screen.getByRole('button', { name: SIDEBAR_FOLDER_COPY.create })]) {
      stubLayout();
      down(el, 5);
      move(20);
      expect(ghost()).toBeNull();
      await up(20);
    }
    stubLayout();
    const y0 = box(row(C.a.id)).top + 5;
    down(row(C.a.id), y0);
    move(y0 + 6);
    move(box(section('대화')).top + 5);
    expect(document.body.getAttribute('data-dnd-cursor')).toBe('no-drop');
    await up(box(section('대화')).top + 5);
    expect(h.calls.drops).toEqual([]);
    expect(said(h.announce)).toContain(COPY.dnd.cancelled);
  });

  it('DND-AC-07 끄는 중 Esc / pointercancel / 사이드바 밖 놓기 → 원래 자리, 요청 0, 포커스 = 원래 항목, 취소 1회씩', async () => {
    const h = await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id])] });
    const finishers = [
      async () => {
        fireEvent.keyDown(window, { key: 'Escape' });
        await flush();
      },
      async () => {
        fireEvent.pointerCancel(window, { ...P });
        await flush();
      },
      () => up(300, 900),
    ];
    for (const finish of finishers) {
      h.announce.mockClear();
      stubLayout();
      const y0 = box(row(C.b.id)).top + 5;
      down(row(C.b.id), y0);
      move(y0 + 6);
      move(box(row(C.a.id)).top + 2, 900);
      await finish();
      expect(ghost()).toBeNull();
      expect(rowsIn('채널')).toEqual([C.b.id]);
      expect(document.activeElement).toBe(row(C.b.id));
      expect(said(h.announce).filter((t) => t === COPY.dnd.cancelled)).toHaveLength(1);
    }
    expect(h.calls.drops).toEqual([]);
  });

  it('DND-AC-08 놓기 PUT 503 → 원래 자리, GET 1회, G-215 원인 1회, 포커스 = 원래 항목', async () => {
    const h = await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id])] });
    h.fail.put = () => ({ ok: false, status: 503 });
    const gets = h.calls.get;
    await dragTo(row(C.b.id), () => box(row(C.a.id)).top + 2);
    expect(rowsIn('A')).toEqual([C.a.id]);
    expect(rowsIn('채널')).toEqual([C.b.id]);
    expect(h.calls.get).toBe(gets + 1);
    expect(said(h.announce).filter((t) => t === folderWriteFailedText({ status: 503 }))).toHaveLength(1);
    expect(document.activeElement).toBe(row(C.b.id));
  });

  it('DND-AC-09 놓기 직전 GET(옛 목록)이 뒤에 와도 놓은 자리 유지, 응답 전 프레임 위에 덧씌우기 유지, 성공 후 프레임 = 화면', async () => {
    const h = await harness({ spaces: [C.a, C.b, C.c], folders: [raw(1, 'A', 0, [C.a.id])] });
    const release = h.gateDrops();
    stubLayout();
    const y0 = box(row(C.b.id)).top + 5;
    down(row(C.b.id), y0);
    move(y0 + 6);
    move(box(row(C.a.id)).top + 2);
    await act(async () => {
      void h.state.refresh();
      fireEvent.pointerUp(window, { ...P, clientX: 20, clientY: box(row(C.a.id)).top + 2 });
    });
    await flush();
    expect(rowsIn('A')).toEqual([C.b.id, C.a.id]);
    h.setServer([raw(1, 'A', 0, [C.a.id, C.c.id])]);
    h.frame();
    expect(rowsIn('A')).toEqual([C.b.id, C.a.id, C.c.id]);
    await act(async () => release());
    await flush();
    h.setServer([raw(1, 'A', 0, [C.a.id, C.c.id, C.b.id])]);
    h.frame();
    expect(rowsIn('A')).toEqual([C.a.id, C.c.id, C.b.id]);
  });

  it('DND-AC-10 끄는 중 프레임 → 목록 불변, 놓을 때 적용. 대상 폴더가 사라졌으면 요청 0 + 「이미 삭제된 폴더입니다」', async () => {
    const h = await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id]), raw(2, 'B', 1)] });
    stubLayout();
    const y0 = box(row(C.b.id)).top + 5;
    down(row(C.b.id), y0);
    move(y0 + 6);
    move(box(head('B')).top + 5);
    h.setServer([raw(1, 'A', 0, [])]);
    h.frame();
    expect(head('B')).not.toBeNull();
    expect(rowsIn('A')).toEqual([C.a.id]);
    await up(box(head('B')).top + 5);
    expect(document.querySelector('.space-folder-toggle[title="B"]')).toBeNull();
    expect(rowsIn('A')).toEqual([]);
    expect(h.calls.drops).toEqual([]);
    expect(said(h.announce)).toContain(COPY.gone);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('DND-AC-11 레일·폴더 조회 실패·Skeleton·폴더 0개 → 끌기 시작 0', async () => {
    const cases = [
      { spaces: [C.a], folders: [raw(1, 'A', 0, [C.a.id])], collapsed: true },
      { spaces: [C.a], folders: [raw(1, 'A', 0)], firstGet: 'fail' as const },
      { spaces: [C.a], folders: [raw(1, 'A', 0)], firstGet: 'pending' as const },
      { spaces: [C.a], folders: [] },
    ];
    for (const opts of cases) {
      await harness(opts);
      // 레일(RAIL-FLY §2-3-1): 행은 폴더 묶음 플라이아웃 안에만 있다 — 열어서 그 행으로 끌기를 시도한다.
      const folderBundle = document.querySelector<HTMLElement>('button.rail-bundle[data-bundle="folders"]');
      if (folderBundle !== null) {
        act(() => folderBundle.click());
        // 플라이아웃 행은 끌기 대상이 아니다: draggable 0, 끌기 표식 0, 끌기 핸들러를 거는 .space-sections 0.
        const rows = [...document.querySelectorAll<HTMLElement>('.rail-flyout .space-item[data-space-id]')];
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.filter((r) => r.hasAttribute('draggable') || r.draggable)).toHaveLength(0);
        expect(document.querySelectorAll('.rail-flyout [data-dnd], .rail-flyout [draggable]')).toHaveLength(0);
        expect(document.querySelectorAll('.space-sections')).toHaveLength(0);
      }
      const el = document.querySelector('.space-item[data-space-id]') ?? document.querySelector('.sidebar');
      if (el !== null) {
        if (document.querySelector('.space-sections') !== null) stubLayout();
        down(el, 5);
        move(30);
        expect(ghost()).toBeNull();
        await up(30);
      }
      cleanup();
    }
  });

  it('DND-AC-12 터치: 300ms+20px = 끌기 0, 600ms 뗌 = 메뉴 1개(뗄 때), 600ms+20px = 끌기 시작·메뉴 0', async () => {
    installViewport(1280);
    setCoarsePointer(true);
    await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id])] });
    const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
    stubLayout();
    const y0 = box(row(C.a.id)).top + 5;
    down(row(C.a.id), y0, 'touch');
    await wait(300);
    move(y0 + 20);
    expect(ghost()).toBeNull();
    await up(y0 + 20);
    down(row(C.a.id), y0, 'touch');
    await wait(600);
    expect(row(C.a.id).getAttribute('data-dnd')).toBe('lifted');
    expect(screen.queryByRole('dialog')).toBeNull();
    await up(y0);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const cancelBtn = within(screen.getByRole('dialog')).getByRole('button', { name: '취소' });
    fireEvent.pointerDown(cancelBtn, { pointerId: 2, isPrimary: true, button: 0, pointerType: 'touch' });
    fireEvent.click(cancelBtn);
    await flush();
    stubLayout();
    down(row(C.a.id), y0, 'touch');
    await wait(600);
    move(y0 + 20);
    expect(ghost()).not.toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    await up(y0 + 20);
  });

  it('DND-FIX-06 터치 600ms 누르고 뗀 뒤 따라오는 click이 시트 항목 위에 떨어져도 쓰기 0·시트 열린 채', async () => {
    installViewport(1280);
    setCoarsePointer(true);
    const h = await harness({ spaces: [C.a, C.b, C.c], folders: [raw(1, 'A', 0, [C.a.id, C.b.id, C.c.id])] });
    const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
    stubLayout();
    const y0 = box(row(C.b.id)).top + 5;
    down(row(C.b.id), y0, 'touch');
    await wait(600);
    await up(y0);
    const sheet = screen.getByRole('dialog');
    fireEvent.click(sheetItem(sheet, COPY.channelMoveDown));
    await flush();
    expect(h.calls.put).toEqual([]);
    expect(h.calls.drops).toEqual([]);
    expect(rowsIn('A')).toEqual([C.a.id, C.b.id, C.c.id]);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('DND-FIX-07 그 뒤 사용자의 다음 탭(새 pointerdown → click)은 시트 항목을 실행한다', async () => {
    installViewport(1280);
    setCoarsePointer(true);
    const h = await harness({ spaces: [C.a, C.b, C.c], folders: [raw(1, 'A', 0, [C.a.id, C.b.id, C.c.id])] });
    const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
    stubLayout();
    const y0 = box(row(C.b.id)).top + 5;
    down(row(C.b.id), y0, 'touch');
    await wait(600);
    await up(y0);
    fireEvent.click(sheetItem(screen.getByRole('dialog'), COPY.channelMoveDown));
    await flush();
    expect(h.calls.put).toEqual([]);
    const item = sheetItem(screen.getByRole('dialog'), COPY.channelMoveDown);
    fireEvent.pointerDown(item, { pointerId: 2, isPrimary: true, button: 0, pointerType: 'touch' });
    fireEvent.pointerUp(item, { pointerId: 2, isPrimary: true, button: 0, pointerType: 'touch' });
    fireEvent.click(item);
    await flush();
    expect(h.calls.put).toEqual([[uuid(1), C.b.id]]);
    expect(rowsIn('A')).toEqual([C.a.id, C.c.id, C.b.id]);
  });

  it('DND-AC-13 채널 메뉴(폴더 안) 「위로/아래로 이동」: 맨 위 위로 = aria-disabled·요청 0, 아래로 = PUT 앵커(다음다음 행), 포커스 같은 행, G-222. 「채널」 채널엔 0', async () => {
    const h = await harness({ spaces: [C.a, C.b, C.c, C.d], folders: [raw(1, 'A', 0, [C.a.id, C.b.id, C.c.id])] });
    const openMenu = (id: string) => act(() => void fireEvent.keyDown(row(id), { key: 'F10', shiftKey: true }));
    openMenu(C.a.id);
    const menu = screen.getByRole('menu');
    const upItem = within(menu).getByRole('menuitem', { name: COPY.channelMoveUp });
    expect(upItem.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(upItem);
    expect(h.calls.put).toEqual([]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: COPY.channelMoveDown }));
    await flush();
    expect(h.calls.put).toEqual([[uuid(1), C.a.id]]);
    expect(h.calls.before).toEqual([C.c.id]);
    expect(rowsIn('A')).toEqual([C.b.id, C.a.id, C.c.id]);
    expect(document.activeElement).toBe(row(C.a.id));
    expect(said(h.announce).filter((t) => t === COPY.dnd.channelMoved('기획', 2))).toHaveLength(1);
    openMenu(C.d.id);
    expect(within(screen.getByRole('menu')).queryByRole('menuitem', { name: COPY.channelMoveUp })).toBeNull();
    expect(within(screen.getByRole('menu')).queryByRole('menuitem', { name: COPY.channelMoveDown })).toBeNull();
  });

  it('DND-AC-14 낭독: 시작 1회, 대상은 300ms 안정 뒤 1회(같은 대상 재진입 반복 0), 완료 1회. aria-grabbed·aria-dropeffect 0, 고스트 aria-hidden', async () => {
    const h = await harness({ spaces: [C.a, C.b, C.c], folders: [raw(1, 'A', 0, [C.a.id, C.b.id])] });
    const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
    stubLayout();
    const y0 = box(row(C.c.id)).top + 5;
    down(row(C.c.id), y0);
    move(y0 + 6);
    const at = box(row(C.b.id)).top + 2;
    move(at);
    await wait(350);
    move(box(head('A')).top + 5);
    await wait(100);
    move(at);
    await wait(350);
    expect(ghost()?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelectorAll('[aria-grabbed], [aria-dropeffect]')).toHaveLength(0);
    await up(at);
    const texts = said(h.announce);
    expect(texts.filter((t) => t === COPY.dnd.start('공지'))).toHaveLength(1);
    expect(texts.filter((t) => t === COPY.dnd.target.at('A', 2))).toHaveLength(1);
    expect(texts.filter((t) => t === COPY.dnd.target.end('A'))).toHaveLength(0);
    expect(texts.filter((t) => t === COPY.moved('공지', 'A'))).toHaveLength(1);
  });

  it('DND-AC-17 자동 스크롤: 아래 끝 16px 유지 → scrollTop 증가(프레임당 ≤ 12px), 끝에서 멈춤, 놓은 뒤 증가 0', async () => {
    await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id])] });
    const root = document.querySelector<HTMLElement>('.space-sections')!;
    let top = 0;
    Object.defineProperty(root, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => (top = v) });
    Object.defineProperty(root, 'scrollHeight', { configurable: true, value: 640 });
    Object.defineProperty(root, 'clientHeight', { configurable: true, value: 600 });
    stubLayout();
    const y0 = box(row(C.b.id)).top + 5;
    down(row(C.b.id), y0);
    move(y0 + 6);
    move(600 - 16);
    const seen: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      const before = top;
      runFrame();
      seen.push(top - before);
    }
    expect(seen[0]).toBeGreaterThan(0);
    expect(Math.max(...seen)).toBeLessThanOrEqual(12);
    expect(top).toBe(40);
    expect(seen.slice(-2)).toEqual([0, 0]);
    await up(600 - 16);
    top = 0;
    runFrame();
    expect(top).toBe(0);
  });

  it('DND-AC-15·19 구조: 고스트·삽입선은 사이드바 밖 body 포털, compact 터치 들기 뒤 고스트 --dnd-w = 소스 행 폭', async () => {
    installViewport(390);
    setCoarsePointer(true);
    await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id])] });
    stubLayout();
    const y0 = box(row(C.b.id)).top + 5;
    down(row(C.b.id), y0, 'touch');
    await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
    move(y0 + 20);
    move(box(row(C.a.id)).top + 2);
    const g = ghost() as HTMLElement;
    const line = document.querySelector<HTMLElement>('.sidebar-drop-line')!;
    expect(g.parentElement).toBe(document.body);
    expect(line.parentElement).toBe(document.body);
    expect(document.querySelector('.space-sections')!.contains(g)).toBe(false);
    expect(g.style.getPropertyValue('--dnd-w')).toBe(`${box(row(C.b.id)).width}px`);
    expect(line.getAttribute('aria-hidden')).toBe('true');
    fireEvent.keyDown(window, { key: 'Escape' });
    await flush();
  });

  it('DND-FIX-01 compact(≤640) 고스트 폭 = 소스 행 폭(data-fill=row), 넓은 화면은 내용 폭(data-fill 없음)', async () => {
    installViewport(390);
    setCoarsePointer(true);
    await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id])], compact: true });
    stubLayout();
    const y0 = box(row(C.b.id)).top + 5;
    down(row(C.b.id), y0, 'touch');
    await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
    move(y0 + 20);
    const g = ghost() as HTMLElement;
    expect(g.getAttribute('data-fill')).toBe('row');
    expect(g.style.getPropertyValue('--dnd-w')).toBe(`${box(row(C.b.id)).width}px`);
    fireEvent.keyDown(window, { key: 'Escape' });
    await flush();
    cleanup();
    setCoarsePointer(false);
    installViewport(1280);
    await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id])] });
    stubLayout();
    const y1 = box(row(C.b.id)).top + 5;
    down(row(C.b.id), y1);
    move(y1 + 6);
    expect((ghost() as HTMLElement).hasAttribute('data-fill')).toBe(false);
    fireEvent.keyDown(window, { key: 'Escape' });
    await flush();
  });

  it('DND-FIX-03 늦은 놓기 실패는 마지막 놓기가 아니거나 포커스가 사이드바 밖이면 포커스를 옮기지 않는다(낭독은 함)', async () => {
    const h = await harness({ spaces: [C.a, C.b, C.c], folders: [raw(1, 'A', 0, [C.a.id]), raw(2, 'B', 1, [])] });
    const outside = document.body.appendChild(document.createElement('button'));
    try {
      h.fail.put = () => ({ ok: false, status: 503 });
      let open = h.gateDrops();
      await dragTo(row(C.b.id), () => box(head('B')).top + 5);
      act(() => outside.focus());
      await act(async () => open());
      await flush();
      expect(said(h.announce)).toContain(folderWriteFailedText({ status: 503 }));
      expect(document.activeElement).toBe(outside);
      let once = true;
      h.fail.put = () => (once ? ((once = false), { ok: false, status: 503 }) : undefined);
      open = h.gateDrops();
      await dragTo(row(C.b.id), () => box(head('B')).top + 5);
      await dragTo(row(C.c.id), () => box(head('B')).top + 5);
      await act(async () => open());
      await flush();
      expect(h.calls.drops).toHaveLength(3);
      expect(document.activeElement).not.toBe(row(C.b.id));
    } finally {
      outside.remove();
    }
  });

  it('DND-AC-20 놓기·취소·실패·접힌 머리·사라진 항목 뒤 activeElement ≠ body', async () => {
    const h = await harness({ spaces: [C.a, C.b], folders: [raw(1, 'A', 0, [C.a.id]), raw(2, 'B', 1, [], true)] });
    const checks: boolean[] = [];
    await dragTo(row(C.b.id), () => box(row(C.a.id)).top + 2);
    checks.push(document.activeElement !== document.body);
    await dragTo(row(C.b.id), () => box(head('B')).top + 5);
    checks.push(document.activeElement === head('B'));
    h.fail.put = () => ({ ok: false, status: 503 });
    await dragTo(row(C.a.id), () => box(head('B')).top + 5);
    checks.push(document.activeElement !== document.body);
    stubLayout();
    down(row(C.a.id), box(row(C.a.id)).top + 5);
    move(box(row(C.a.id)).top + 12);
    fireEvent.keyDown(window, { key: 'Escape' });
    await flush();
    checks.push(document.activeElement === row(C.a.id));
    stubLayout();
    down(head('B'), 5 + box(head('B')).top);
    move(box(head('B')).top + 12);
    move(2);
    h.setServer(h.server().filter((f) => f.id !== uuid(2)));
    h.frame();
    await up(2);
    checks.push(document.activeElement !== document.body && document.activeElement !== null);
    expect(checks).toEqual([true, true, true, true, true]);
  });

  it('DND-AC-21 새 의존성 0(web dependencies = react·react-dom)', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['react', 'react-dom']);
  });
});
