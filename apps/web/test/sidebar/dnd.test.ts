/** 사이드바 끌기 순수 함수(UI_STATES §2-22-16 dnd.ts) — 대상·요청·자동 스크롤 수학. 참고 출처: 일반 관념(사이드바 사용자 정의 섹션). */
import { describe, expect, it } from 'vitest';
import { autoScrollDelta, DND_AUTOSCROLL_EDGE_PX, DND_AUTOSCROLL_MAX_PX, dropLine, dropRequest, dropTarget, type DropLayout } from '../../src/features/sidebar/dnd.js';
import type { SidebarFolderView } from '../../src/data';

const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 260 });
// 폴더 A(0–100: 머리 0–30, 행 a1 30–60·a2 60–90), 폴더 B(110–140 접힘), 폴더 C(150–210: 머리 150–180, 빈 폴더), 「채널」(220–300)
const layout: DropLayout = {
  bounds: box(0, 400),
  folders: [
    { ...box(0, 100), id: 'A', head: box(0, 30), expanded: true, rows: [{ ...box(30, 60), id: 'a1' }, { ...box(60, 90), id: 'a2' }] },
    { ...box(110, 140), id: 'B', head: box(110, 140), expanded: false, rows: [] },
    { ...box(150, 210), id: 'C', head: box(150, 180), expanded: true, rows: [] },
  ],
  channels: box(220, 300),
};
const view = (id: string, ids: string[], position = 0): SidebarFolderView => ({ id, name: id, position, collapsed: false, conversationIds: ids });
const folders = [view('A', ['a1', 'a2'], 0), view('B', ['b1'], 1), view('C', [], 2)];
const chan = (id: string, folderId: string | null) => ({ kind: 'channel' as const, id, folderId });

describe('dnd dropTarget', () => {
  it('채널: 펼친 폴더 행 사이 = 세로 중앙 기준 앞/뒤, 머리 = 끝, 빈 폴더 = 머리, 접힌 폴더 몸통 = 없음', () => {
    expect(dropTarget(layout, { x: 10, y: 40 }, chan('x', null))).toEqual({ kind: 'row', folderId: 'A', index: 0, before: 'a1' });
    expect(dropTarget(layout, { x: 10, y: 50 }, chan('x', null))).toEqual({ kind: 'row', folderId: 'A', index: 1, before: 'a2' });
    expect(dropTarget(layout, { x: 10, y: 95 }, chan('x', null))).toEqual({ kind: 'row', folderId: 'A', index: 2, before: null });
    expect(dropTarget(layout, { x: 10, y: 10 }, chan('x', null))).toEqual({ kind: 'head', folderId: 'A' });
    expect(dropTarget(layout, { x: 10, y: 120 }, chan('x', null))).toEqual({ kind: 'head', folderId: 'B' });
    expect(dropTarget(layout, { x: 10, y: 200 }, chan('x', null))).toEqual({ kind: 'head', folderId: 'C' });
  });
  it('채널: 「채널」 섹션 = 폴더 안 채널만 빼기, 폴더 밖 채널은 없음. 사이드바 밖 = 없음', () => {
    expect(dropTarget(layout, { x: 10, y: 250 }, chan('a1', 'A'))).toEqual({ kind: 'unfile' });
    expect(dropTarget(layout, { x: 10, y: 250 }, chan('x', null))).toEqual({ kind: 'none' });
    expect(dropTarget(layout, { x: 300, y: 40 }, chan('x', null))).toEqual({ kind: 'none' });
    expect(dropTarget(layout, { x: 10, y: 350 }, chan('a1', 'A'))).toEqual({ kind: 'none' });
  });
  it('폴더: 섹션 중앙 기준 삽입 위치, 마지막 폴더 아래(「채널」 안) = 없음', () => {
    const f = { kind: 'folder' as const, id: 'A' };
    expect(dropTarget(layout, { x: 10, y: 20 }, f)).toEqual({ kind: 'folderSlot', index: 0 });
    expect(dropTarget(layout, { x: 10, y: 130 }, f)).toEqual({ kind: 'folderSlot', index: 2 });
    expect(dropTarget(layout, { x: 10, y: 205 }, f)).toEqual({ kind: 'folderSlot', index: 3 });
    expect(dropTarget(layout, { x: 10, y: 250 }, f)).toEqual({ kind: 'none' });
  });
  it('삽입선: 행 사이는 다음 행 위, 끝은 마지막 행 아래, 폴더 사이는 섹션 경계', () => {
    expect(dropLine(layout, { kind: 'row', folderId: 'A', index: 1, before: 'a2' })).toEqual({ x: 0, y: 60, width: 260 });
    expect(dropLine(layout, { kind: 'row', folderId: 'A', index: 2, before: null })).toEqual({ x: 0, y: 90, width: 260 });
    expect(dropLine(layout, { kind: 'folderSlot', index: 3 })).toEqual({ x: 0, y: 210, width: 260 });
    expect(dropLine(layout, { kind: 'head', folderId: 'A' })).toBeNull();
  });
});

describe('dnd dropRequest', () => {
  it('폴더: 새 인덱스로 move, 같은 자리 = null', () => {
    const f = { kind: 'folder' as const, id: 'A' };
    expect(dropRequest(f, { kind: 'folderSlot', index: 2 }, folders)).toEqual({ kind: 'move', folderId: 'A', position: 1 });
    expect(dropRequest(f, { kind: 'folderSlot', index: 0 }, folders)).toBeNull();
    expect(dropRequest(f, { kind: 'folderSlot', index: 1 }, folders)).toBeNull();
    expect(dropRequest({ kind: 'folder', id: 'C' }, { kind: 'folderSlot', index: 0 }, folders)).toEqual({ kind: 'move', folderId: 'C', position: 0 });
  });
  it('채널: 앵커 place, 같은 자리·이미 끝인 머리 = null, 「채널」 = unplace', () => {
    expect(dropRequest(chan('x', null), { kind: 'row', folderId: 'A', index: 1, before: 'a2' }, folders)).toEqual({ kind: 'place', folderId: 'A', conversationId: 'x', before: 'a2' });
    expect(dropRequest(chan('a1', 'A'), { kind: 'row', folderId: 'A', index: 1, before: 'a2' }, folders)).toBeNull();
    expect(dropRequest(chan('a1', 'A'), { kind: 'row', folderId: 'A', index: 0, before: 'a1' }, folders)).toBeNull();
    expect(dropRequest(chan('a1', 'A'), { kind: 'row', folderId: 'A', index: 2, before: null }, folders)).toEqual({ kind: 'place', folderId: 'A', conversationId: 'a1', before: null });
    expect(dropRequest(chan('a2', 'A'), { kind: 'head', folderId: 'A' }, folders)).toBeNull();
    expect(dropRequest(chan('a1', 'A'), { kind: 'head', folderId: 'B' }, folders)).toEqual({ kind: 'place', folderId: 'B', conversationId: 'a1', before: null });
    expect(dropRequest(chan('a1', 'A'), { kind: 'unfile' }, folders)).toEqual({ kind: 'unplace', conversationId: 'a1' });
    expect(dropRequest(chan('x', null), { kind: 'unfile' }, folders)).toBeNull();
    expect(dropRequest(chan('x', null), { kind: 'none' }, folders)).toBeNull();
  });
});

describe('dnd autoScrollDelta', () => {
  it('아래 끝 32px 안 = 양수(가까울수록 큼, 최대 12), 위 끝 = 음수, 가운데 = 0', () => {
    const b = { top: 0, bottom: 400 };
    expect(autoScrollDelta(b, 200)).toBe(0);
    expect(autoScrollDelta(b, 400 - DND_AUTOSCROLL_EDGE_PX + 1)).toBeGreaterThan(0);
    expect(autoScrollDelta(b, 399)).toBeLessThanOrEqual(DND_AUTOSCROLL_MAX_PX);
    expect(autoScrollDelta(b, 399)).toBeGreaterThan(autoScrollDelta(b, 380));
    expect(autoScrollDelta(b, 500)).toBe(DND_AUTOSCROLL_MAX_PX);
    expect(autoScrollDelta(b, 5)).toBeLessThan(0);
    expect(autoScrollDelta(b, -50)).toBe(-DND_AUTOSCROLL_MAX_PX);
  });
});
