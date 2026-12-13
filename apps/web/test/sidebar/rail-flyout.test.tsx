/**
 * RAIL-FLY(접힌 사이드바 레일 묶음 + 플라이아웃, UI_STATES §2-3-1) 수용 기준 컴포넌트 테스트.
 * 브라우저 QA 몫(AC-01·07·08·09·11·14·15)은 여기서 다루지 않는다. 참고 출처: 일반 관념(아이콘 레일 + 호버 플라이아웃).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryDataSource, Snapshot, Space } from '../../src/data';
import { Sidebar, type SidebarProps } from '../../src/features/sidebar';
import { SIDEBAR_FOLDER_COPY, SIDEBAR_RAIL_COPY, SIDEBAR_SHELL_COPY } from '../../src/features/sidebar/copy.js';
import { Dialog } from '../../src/ui/Dialog.js';
import { COLLAPSED_LABEL_SEPARATOR, SIDEBAR_COPY } from '../../src/ui/copy.js';
import { RAIL_FLYOUT_CLOSE_GRACE_MS, RAIL_FLYOUT_OPEN_DELAY_MS } from '../../src/features/sidebar/rail-flyout.js';
import { mentionLabel } from '../../src/features/sidebar';
import { tokens } from '../../src/ui/tokens.js';
import { harness, raw, ch, dm } from './folders-harness.js';
import { App } from '../../src/App.js';
import { memory } from '../helpers/fixtures.js';
import { installViewport, setCoarsePointer } from '../helpers/viewport.js';

/** 패키지·루트 어느 쪽에서 실행해도 같은 파일(search-screen.test.tsx와 같은 방식). */
const source = (path: string) => readFileSync(existsSync(path) ? path : `apps/web/${path}`, 'utf8');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setCoarsePointer(false);
});

const space = (id: string, kind: Space['kind'], extra: Partial<Space> = {}): Space => ({
  id, kind, name: id, unreadCount: 0, mentionCount: 0, unreadThreadCount: 0, ...extra,
});
const SPACES = [space('dev', 'channel'), space('ops', 'channel'), space('kim', 'dm'), space('lee', 'dm')];

function rail(props: Partial<SidebarProps> = {}) {
  return render(<Sidebar spaces={SPACES} selectedId={null} collapsed onSelect={() => {}} {...props} />);
}
const bundles = () => [...document.querySelectorAll<HTMLButtonElement>('button.rail-bundle')];
const bundle = (key: 'folders' | 'channels' | 'dms') => {
  const el = document.querySelector<HTMLButtonElement>(`button.rail-bundle[data-bundle="${key}"]`);
  if (el === null) throw new Error(`묶음 없음: ${key}`);
  return el;
};
const panel = () => document.querySelector<HTMLElement>('.rail-flyout[role="region"]');
const rowIds = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.space-item[data-space-id]')].map((r) => r.dataset['spaceId']);

describe('RAIL-FLY 접힌 레일 묶음', () => {
  it('RAIL-FLY-AC-02 폴더 없음 → 묶음 2개(채널·대화), 라벨이 보인다, 머리글자 사각 행 0', () => {
    rail();
    expect(bundles().map((b) => b.dataset['bundle'])).toEqual(['channels', 'dms']);
    expect(bundles().map((b) => b.querySelector('.rail-bundle-label')?.textContent)).toEqual([SIDEBAR_SHELL_COPY.sectionChannels, SIDEBAR_SHELL_COPY.sectionDms]);
    expect(document.querySelectorAll('.space-item[data-initial]')).toHaveLength(0);
    expect(document.querySelectorAll('.space-item')).toHaveLength(0);
  });

  it('RAIL-FLY-AC-02 폴더 1개 이상(ready) → 폴더·채널·대화 3개, 폴더 플라이아웃은 접힘 무시하고 모두 펼침·편집 0', async () => {
    const a = ch(1, 'a');
    const b = ch(2, 'b');
    const c = ch(3, 'c');
    await harness({ spaces: [a, b, c, dm(1, 'kim')], collapsed: true, folders: [raw(1, '접힘', 0, [b.id], true), raw(2, '열림', 1, [a.id]), raw(3, '빈', 2)] });
    expect(bundles().map((x) => x.dataset['bundle'])).toEqual(['folders', 'channels', 'dms']);
    expect(bundle('folders').querySelector('.rail-bundle-label')?.textContent).toBe(SIDEBAR_RAIL_COPY.folders);
    fireEvent.click(bundle('folders'));
    const p = panel()!;
    expect(rowIds(p)).toEqual([b.id, a.id]);
    expect([...p.querySelectorAll('.space-section-title')].map((h) => h.textContent)).toEqual(['접힘', '열림', '빈']);
    expect(p.querySelectorAll('.space-folder-menu, .space-row-menu, button[aria-expanded]')).toHaveLength(0);
    fireEvent.click(bundle('channels'));
    expect(rowIds(panel()!)).toEqual([c.id]);
  });

  it('RAIL-FLY-AC-02 폴더 조회 실패 → 묶음 2개 + 모든 채널이 「채널」 묶음에', async () => {
    const a = ch(1, 'a');
    const b = ch(2, 'b');
    await harness({ spaces: [a, b, dm(1, 'kim')], collapsed: true, folders: [raw(1, 'F', 0, [a.id])], firstGet: 'fail' });
    expect(bundles().map((x) => x.dataset['bundle'])).toEqual(['channels', 'dms']);
    fireEvent.click(bundle('channels'));
    expect(rowIds(panel()!)).toEqual([a.id, b.id]);
  });

  it('RAIL-FLY-AC-03 배지 = 묶음 안 멘션 합(나간 채널 제외), 0이고 안 읽음이면 점, 둘 다 없으면 없음 + aria-label 같은 상태', () => {
    rail({
      spaces: [
        space('dev', 'channel', { mentionCount: 3, unreadCount: 3 }),
        space('ops', 'channel', { mentionCount: 2, unreadCount: 1 }),
        space('gone', 'channel', { mentionCount: 9, unreadCount: 9, left: true }),
        space('kim', 'dm', { unreadCount: 1 }),
      ],
    });
    const channels = bundle('channels');
    expect(channels.querySelector('.unread-badge')?.textContent).toBe('5');
    expect(channels.getAttribute('aria-label')).toContain(SIDEBAR_SHELL_COPY.sectionChannels);
    expect(channels.getAttribute('aria-label')).toContain(mentionLabel(5));
    const dms = bundle('dms');
    expect(dms.querySelector('.unread-badge')).toBeNull();
    expect(dms.querySelector('.rail-bundle-dot')).not.toBeNull();
    cleanup();
    rail();
    expect(bundle('channels').querySelector('.unread-badge, .rail-bundle-dot')).toBeNull();
    expect(bundle('channels').getAttribute('aria-label')).toBe(SIDEBAR_SHELL_COPY.sectionChannels);
  });

  it('RAIL-FLY-AC-03 선택 항목이 든 묶음 = data-current + aria-label 「현재 대화 포함」, 다른 묶음은 없음', () => {
    rail({ selectedId: 'kim' });
    expect(bundle('dms').dataset['current']).toBe('true');
    expect(bundle('dms').getAttribute('aria-label')).toContain(SIDEBAR_RAIL_COPY.current);
    expect(bundle('channels').dataset['current']).toBeUndefined();
    expect(bundle('channels').getAttribute('aria-label')).not.toContain(SIDEBAR_RAIL_COPY.current);
  });

  it(`RAIL-FLY-AC-04 오버 ${RAIL_FLYOUT_OPEN_DELAY_MS}ms 전 패널 0 → 뒤 1·aria-expanded=true, 안전 영역·패널로 옮기면 유지, 밖으로 나가면 ${RAIL_FLYOUT_CLOSE_GRACE_MS}ms 뒤 닫힘`, () => {
    vi.useFakeTimers();
    rail();
    const trigger = bundle('channels');
    fireEvent.pointerEnter(trigger);
    act(() => void vi.advanceTimersByTime(1));
    expect(panel()).toBeNull();
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_OPEN_DELAY_MS - 2));
    expect(panel()).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    act(() => void vi.advanceTimersByTime(1));
    expect(panel()).not.toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(panel()!.id);
    expect(trigger.nextElementSibling).toBe(panel());
    // 트리거 → (안전 영역) → 패널: 유예 안에 패널로 들어오면 닫히지 않는다.
    fireEvent.pointerLeave(trigger);
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_CLOSE_GRACE_MS - 1));
    fireEvent.pointerEnter(panel()!);
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_CLOSE_GRACE_MS * 2));
    expect(panel()).not.toBeNull();
    fireEvent.pointerLeave(panel()!);
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_CLOSE_GRACE_MS - 1));
    expect(panel()).not.toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(panel()).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('RAIL-FLY-AC-04 오버로 열린 뒤 다른 묶음 오버 → 지연 없이 교체, 지나가기만 하면 열리지 않음', () => {
    vi.useFakeTimers();
    rail();
    fireEvent.pointerEnter(bundle('dms'));
    fireEvent.pointerLeave(bundle('dms'));
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_OPEN_DELAY_MS * 2));
    expect(panel()).toBeNull();
    fireEvent.pointerEnter(bundle('channels'));
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_OPEN_DELAY_MS));
    expect(rowIds(panel()!)).toEqual(['dev', 'ops']);
    fireEvent.pointerLeave(bundle('channels'));
    fireEvent.pointerEnter(bundle('dms'));
    expect(rowIds(panel()!)).toEqual(['kim', 'lee']);
    expect(bundle('dms').getAttribute('aria-expanded')).toBe('true');
    expect(bundle('channels').getAttribute('aria-expanded')).toBe('false');
  });

  it('RAIL-FLY-AC-04 클릭으로 연(고정) 패널은 포인터가 나가도 닫히지 않고, 같은 트리거 재클릭·바깥 pointerdown으로 닫힌다', () => {
    vi.useFakeTimers();
    rail();
    const trigger = bundle('channels');
    fireEvent.click(trigger);
    expect(panel()).not.toBeNull();
    fireEvent.pointerLeave(trigger);
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_CLOSE_GRACE_MS * 3));
    expect(panel()).not.toBeNull();
    fireEvent.click(trigger);
    expect(panel()).toBeNull();
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(panel()).toBeNull();
  });

  it.each(['Enter', ' ', 'ArrowRight'])('RAIL-FLY-AC-05 트리거 포커스 + %j → 열림 + 첫 항목 포커스, Esc → 닫히고 트리거로', async (key) => {
    rail();
    const trigger = bundle('channels');
    trigger.focus();
    fireEvent.keyDown(trigger, { key });
    expect(panel()).not.toBeNull();
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('dev');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('RAIL-FLY-AC-05 선택 항목이 있으면 그 항목에 포커스, ↓↑ 순환, ← → 닫고 트리거로', () => {
    rail({ selectedId: 'ops' });
    const trigger = bundle('channels');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('ops');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('dev');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('ops');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('RAIL-FLY-AC-05 Esc는 바깥(AppShell)으로 전파되지 않는다', () => {
    const outer = vi.fn();
    render(
      <div onKeyDown={(e) => outer(e.key)}>
        <Sidebar spaces={SPACES} selectedId={null} collapsed onSelect={() => {}} />
      </div>,
    );
    const trigger = bundle('channels');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(outer).not.toHaveBeenCalledWith('Escape');
  });

  it('RAIL-FLY-AC-05 클릭으로 고정한 패널: 트리거 포커스에서 Esc·← → 닫힘, 포커스 = 트리거', () => {
    rail();
    const trigger = bundle('channels');
    for (const key of ['Escape', 'ArrowLeft']) {
      trigger.focus();
      fireEvent.click(trigger);
      expect(panel()).not.toBeNull();
      fireEvent.keyDown(trigger, { key });
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
  });

  it('RAIL-FLY-AC-05 앱 1100 + 스레드 열림(자동 접힘): 키보드·클릭으로 연 패널을 Esc로 닫아도 스레드는 그대로, 포커스 = 트리거', async () => {
    installViewport(1100);
    const user = userEvent.setup();
    render(<App dataSource={memory()} />);
    await user.click(screen.getByRole('button', { name: 'general' }));
    await user.click(screen.getAllByRole('button', { name: '답글' })[0] as HTMLElement);
    const thread = () => screen.queryByRole('complementary', { name: '스레드' });
    expect(thread()).not.toBeNull();
    const trigger = bundle('channels');
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(panel()).not.toBeNull();
    await user.keyboard('{Escape}');
    expect(panel()).toBeNull();
    expect(thread()).not.toBeNull();
    expect(document.activeElement).toBe(trigger);
    await user.click(trigger);
    expect(panel()).not.toBeNull();
    await user.keyboard('{Escape}');
    expect(panel()).toBeNull();
    expect(thread()).not.toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('RAIL-FLY-AC-13 열린 「폴더」 묶음이 사라지면(폴더 0개) 패널 닫힘, 포커스 ≠ body', async () => {
    const a = ch(1, 'a');
    const h = await harness({ spaces: [a], collapsed: true, folders: [raw(1, 'F', 0, [a.id])] });
    const trigger = bundle('folders');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(document.activeElement).not.toBe(trigger);
    await act(async () => {
      h.state.replace([]);
      await Promise.resolve();
    });
    expect(document.querySelector('button.rail-bundle[data-bundle="folders"]')).toBeNull();
    expect(panel()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('RAIL-FLY-AC-05 마지막 행에서 Tab → 패널 닫힘, activeElement ≠ body(다음 묶음)', async () => {
    const user = userEvent.setup();
    rail();
    const trigger = bundle('channels');
    trigger.focus();
    await user.keyboard('{Enter}');
    await user.tab();
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('ops');
    await user.tab();
    expect(panel()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(bundle('dms'));
  });

  it('RAIL-FLY-AC-06 패널 행 = 기존 SpaceListItem(펼친 모양, 행 메뉴 0), 현재 대화 aria-current, 다른 행 선택 → onSelect 1회 + 닫힘 + ≠ body', () => {
    const onSelect = vi.fn();
    rail({ selectedId: 'ops', onSelect, onRejoin: () => {}, spaces: [...SPACES, space('old', 'channel', { left: true })] });
    fireEvent.click(bundle('channels'));
    const p = panel()!;
    expect(p.getAttribute('aria-label')).toBe(SIDEBAR_RAIL_COPY.panelLabel(SIDEBAR_SHELL_COPY.sectionChannels));
    expect(within(p).getByRole('button', { current: 'page' }).dataset['spaceId']).toBe('ops');
    expect(p.querySelectorAll('.space-row-menu, [data-dnd], .space-item[data-initial]')).toHaveLength(0);
    expect(p.querySelectorAll('.space-item.space-channel')).toHaveLength(3);
    expect(p.querySelector('.space-rejoin')).not.toBeNull();
    expect(p.querySelector('.rail-flyout-head')?.textContent).toContain(SIDEBAR_RAIL_COPY.count(3));
    fireEvent.click(within(p).getByRole('button', { name: 'dev' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('dev');
    expect(panel()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('RAIL-FLY-AC-06 현재 대화 행 다시 선택 → 닫힘 + activeElement = 트리거', () => {
    rail({ selectedId: 'ops' });
    const trigger = bundle('channels');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(document.activeElement!);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('RAIL-FLY-AC-06 빈 「대화」 묶음 = 빈 문장 + 「DM 시작」(기존 onStartDm)', () => {
    const onStartDm = vi.fn();
    rail({ spaces: [space('dev', 'channel')], onStartDm });
    expect(bundles().map((b) => b.dataset['bundle'])).toEqual(['channels', 'dms']);
    fireEvent.click(bundle('dms'));
    const p = panel()!;
    expect(p.textContent).toContain(SIDEBAR_RAIL_COPY.emptyDms);
    const start = within(p).getAllByRole('button').find((b) => b.classList.contains('rail-flyout-action'))!;
    fireEvent.click(start);
    expect(onStartDm).toHaveBeenCalledTimes(1);
  });

  it('RAIL-FLY-AC-10 coarse 포인터(matchMedia mock): 오버로 열리지 않음, 탭으로 열림, 바깥 탭으로 닫힘, 행 높이는 기존 coarse 규칙', () => {
    installViewport(1100);
    setCoarsePointer(true);
    vi.useFakeTimers();
    rail();
    const trigger = bundle('channels');
    fireEvent.pointerEnter(trigger);
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_OPEN_DELAY_MS * 3));
    expect(panel()).toBeNull();
    fireEvent.click(trigger);
    expect(panel()).not.toBeNull();
    fireEvent.pointerLeave(trigger);
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_CLOSE_GRACE_MS * 3));
    expect(panel()).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(panel()).toBeNull();
    // 패널 행은 기존 .space-item 규칙(coarse 44px)을 그대로 받는다 — 레일 전용 높이 덮어쓰기가 없어야 한다.
    const css = source('src/features/layout/refresh.css');
    expect(css).not.toMatch(/\.rail-flyout[^{]*\.space-item[^{]*\{[^}]*(min-height|height)\s*:/);
    const layout = source('src/features/layout/layout.css');
    expect(layout).toMatch(/\.space-item \{[^}]*min-height: 44px/);
  });

  it('RAIL-FLY-AC-12 전환 = opacity var(--motion-fast)이고 reduced-motion 토큰은 0ms', () => {
    const css = source('src/features/layout/refresh.css');
    expect(css).toMatch(/\.rail-flyout \{[^}]*transition: opacity var\(--motion-fast\)/);
    expect(tokens.motionReduced['--motion-fast']).toBe('0ms');
  });

  it('RAIL-FLY-AC-13 열린 패널에서 포커스한 항목이 목록 갱신으로 사라지면 다음 항목, 없으면 트리거(body 아님)', () => {
    const three = [space('a', 'channel'), space('b', 'channel'), space('c', 'channel')];
    const { rerender } = rail({ spaces: three });
    const trigger = bundle('channels');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('b');
    rerender(<Sidebar spaces={[three[0]!, three[2]!]} selectedId={null} collapsed onSelect={() => {}} />);
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('c');
    rerender(<Sidebar spaces={[]} selectedId={null} collapsed onSelect={() => {}} />);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('RAIL-FLY 범위: compact·펼친 사이드바에서는 묶음·패널 DOM 0(기존 목록 그대로)', () => {
    render(<Sidebar spaces={SPACES} selectedId={null} collapsed={false} onSelect={() => {}} />);
    expect(document.querySelectorAll('.rail-bundles, .rail-bundle, .rail-flyout')).toHaveLength(0);
    expect(document.querySelectorAll('.space-item[data-space-id]')).toHaveLength(4);
    cleanup();
    render(<Sidebar spaces={SPACES} selectedId={null} collapsed={false} compact onSelect={() => {}} />);
    expect(document.querySelectorAll('.rail-bundles, .rail-bundle, .rail-flyout')).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: /dev|ops|kim|lee/ })).toHaveLength(4);
  });
});


/** 메모리 소스 + 스레드 원문 제거(다른 이유로 스레드가 닫히는 경로 — 원문 삭제). */
function droppableRoot(): { readonly ds: MemoryDataSource; readonly dropRoot: (id: string) => void } {
  const base = memory();
  let gone: Snapshot | null = null;
  const listeners = new Set<() => void>();
  const ds: MemoryDataSource = {
    ...base,
    getSnapshot: () => gone ?? base.getSnapshot(),
    subscribe: (l) => {
      listeners.add(l);
      const off = base.subscribe(l);
      return () => {
        listeners.delete(l);
        off();
      };
    },
  };
  const dropRoot = (id: string) => {
    const s = base.getSnapshot();
    gone = { ...s, messages: s.messages.filter((m) => m.id !== id && m.rootId !== id) };
    listeners.forEach((l) => l());
  };
  return { ds, dropRoot };
}

/** 앱 1100 + 「general」 스레드 열림(자동 접힘 레일). */
async function autoCollapsedApp(ds: MemoryDataSource = memory()) {
  installViewport(1100);
  const user = userEvent.setup();
  render(<App dataSource={ds} />);
  await user.click(screen.getByRole('button', { name: 'general' }));
  await user.click(screen.getAllByRole('button', { name: '답글' })[0] as HTMLElement);
  expect(screen.queryByRole('complementary', { name: '스레드' })).not.toBeNull();
  return user;
}

describe('RAIL-FLY 리뷰 r1 회귀(포커스 body 금지·위치 동기·문구)', () => {
  it('P1-1 자동 접힘(1100 + 스레드)에서 플라이아웃으로 다른 대화 선택 → 스레드 닫힘·펼침 전환, activeElement = 작성기 textarea', async () => {
    const user = await autoCollapsedApp();
    bundle('channels').focus();
    await user.keyboard('{Enter}');
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('c1');
    await user.keyboard('{ArrowDown}');
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('c2');
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('complementary', { name: '스레드' })).toBeNull();
    expect(document.querySelector('.rail-bundles')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(document.querySelector('[data-composer="main"] textarea'));
  });

  it('P1-1 패널에 포커스가 있는 채 스레드가 닫히면(원문 삭제) 펼친 목록의 현재 대화 행으로, ≠ body', async () => {
    const { ds, dropRoot } = droppableRoot();
    const user = await autoCollapsedApp(ds);
    bundle('channels').focus();
    await user.keyboard('{Enter}');
    expect(panel()!.contains(document.activeElement)).toBe(true);
    act(() => dropRoot('m1'));
    expect(screen.queryByRole('complementary', { name: '스레드' })).toBeNull();
    expect(document.querySelector('.rail-bundles')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(document.querySelector('nav .space-item[aria-current="page"]'));
    expect((document.activeElement as HTMLElement).dataset['spaceId']).toBe('c1');
  });

  it('P1-1 트리거에 포커스가 있는 채 스레드가 닫혀도 ≠ body(펼친 목록의 현재 대화 행)', async () => {
    const { ds, dropRoot } = droppableRoot();
    await autoCollapsedApp(ds);
    bundle('dms').focus();
    act(() => dropRoot('m1'));
    expect(document.querySelector('.rail-bundles')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('nav .space-item[aria-current="page"]'));
  });

  it('P1-2 빈 「대화」 묶음 「DM 시작」으로 연 Dialog를 Esc로 취소 → activeElement = 「대화」 트리거', async () => {
    const user = userEvent.setup();
    function WithDialog() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Sidebar spaces={[space('dev', 'channel')]} selectedId={null} collapsed onSelect={() => {}} onStartDm={() => setOpen(true)} />
          {open && (
            <Dialog title={SIDEBAR_COPY.startDm} onClose={() => setOpen(false)}>
              <input aria-label="상대" />
            </Dialog>
          )}
        </>
      );
    }
    render(<WithDialog />);
    const trigger = bundle('dms');
    await user.click(trigger);
    const start = within(panel()!).getByRole('button', { name: SIDEBAR_COPY.startDm });
    await user.click(start);
    expect(screen.getByRole('dialog', { name: SIDEBAR_COPY.startDm })).not.toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(bundle('dms'));
  });

  it(`P2-1 오버로 연 패널 행에 포커스가 들어가면 고정 — 포인터가 나가고 ${RAIL_FLYOUT_CLOSE_GRACE_MS}ms가 지나도 열림·포커스 유지`, () => {
    vi.useFakeTimers();
    rail();
    const trigger = bundle('channels');
    fireEvent.pointerEnter(trigger);
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_OPEN_DELAY_MS));
    const row = panel()!.querySelector<HTMLButtonElement>('.space-item[data-space-id="dev"]')!;
    act(() => row.focus());
    fireEvent.pointerLeave(trigger);
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_CLOSE_GRACE_MS * 2));
    expect(panel()).not.toBeNull();
    expect(document.activeElement).toBe(panel()!.querySelector('.space-item[data-space-id="dev"]'));
    fireEvent.pointerEnter(panel()!);
    fireEvent.pointerLeave(panel()!);
    act(() => void vi.advanceTimersByTime(RAIL_FLYOUT_CLOSE_GRACE_MS * 2));
    expect(panel()).not.toBeNull();
  });

  it('P3-1 열린 패널 좌표는 .rail-bundles 스크롤·window resize에 다시 계산된다(--rail-fly-y)', () => {
    rail();
    const trigger = bundle('channels');
    fireEvent.click(trigger);
    const at = (top: number) => vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({ top, bottom: top + 40, left: 0, right: 72, width: 72, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect);
    at(240);
    fireEvent.scroll(document.querySelector('.rail-bundles')!);
    expect(panel()!.style.getPropertyValue('--rail-fly-y')).toBe('240px');
    at(310);
    fireEvent(window, new Event('resize'));
    expect(panel()!.style.getPropertyValue('--rail-fly-y')).toBe('310px');
  });

  it('P3-2 묶음 안 읽음 꼬리 = 묶음 문구 「안 읽음 있음」(G-244) — 채널 전용 「안 읽은 채널 있음」 아님', () => {
    rail({ spaces: [space('dev', 'channel', { unreadCount: 2 }), space('kim', 'dm', { unreadCount: 1 })] });
    expect(SIDEBAR_RAIL_COPY.unread).toBe('안 읽음 있음');
    expect(bundle('dms').getAttribute('aria-label')).toBe(`${SIDEBAR_SHELL_COPY.sectionDms}${COLLAPSED_LABEL_SEPARATOR}${SIDEBAR_RAIL_COPY.unread}`);
    expect(bundle('channels').getAttribute('aria-label')).toBe(`${SIDEBAR_SHELL_COPY.sectionChannels}${COLLAPSED_LABEL_SEPARATOR}${SIDEBAR_RAIL_COPY.unread}`);
    expect(bundle('dms').getAttribute('aria-label')).not.toContain(SIDEBAR_FOLDER_COPY.summaryUnread);
  });
});
