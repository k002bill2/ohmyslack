/** CMP-06 위로 스크롤 → 이전 페이지: 트리거·위쪽 상태 행·위치 보존(UI_STATES §2-4). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App.js';
import type { OlderHistory } from '../../src/data';
import { LOAD_OLDER_THRESHOLD_PX, prependScrollTop, usePinBottom, usePreservePrepend } from '../../src/features/conversation/index.js';
import { T0, memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

/** jsdom은 레이아웃이 없다 — 메시지 항목 100px, 위쪽 상태 행 40px, 보이는 높이 300px. scrollTop은 [0, max]. */
const ITEM = 100;
const STATUS = 40;
const VIEW = 300;
const tops = new WeakMap<Element, number>();
const descriptors = ['scrollHeight', 'clientHeight', 'scrollTop'].map((k) => [k, Object.getOwnPropertyDescriptor(Element.prototype, k)] as const);
const height = (el: Element) =>
  el.classList.contains('message-list')
    ? el.querySelectorAll(':scope > li[data-message-id]').length * ITEM + el.querySelectorAll(':scope > .message-history-status').length * STATUS
    : 0;

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get(this: Element) { return height(this); } });
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get() { return VIEW; } });
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) { return tops.get(this) ?? 0; },
    set(this: Element, v: number) { tops.set(this, Math.max(0, Math.min(v, height(this) - VIEW))); },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const [k, d] of descriptors) {
    if (d === undefined) delete (Element.prototype as unknown as Record<string, unknown>)[k];
    else Object.defineProperty(Element.prototype, k, d);
  }
});

const many = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, conversationId: 'c1', author: '홍길동', createdAt: T0, body: `메시지 ${i}`, replyCount: 0 }));

async function openGeneral(older: OlderHistory | null, extra: { loadedHistory?: string } = {}) {
  installViewport(1280);
  const base = memory({ messages: many, ...(older === null ? {} : { olderHistory: older }), ...extra });
  const loadOlder = vi.fn();
  const ds = Object.assign(base, { loadOlder });
  const user = userEvent.setup();
  render(<App dataSource={ds} />);
  await user.click(screen.getByRole('button', { name: 'general' }));
  const list = document.querySelector<HTMLElement>('.message-list');
  if (list === null) throw new Error('목록 없음');
  return { ds, list, loadOlder, user };
}

const scrollTo = (list: HTMLElement, top: number) => {
  list.scrollTop = top;
  fireEvent.scroll(list);
};

describe('트리거(위로 스크롤)', () => {
  it('임계 이하로 올리면 loadOlder(현재 대화) 1회, 임계 위는 0회', async () => {
    const { list, loadOlder } = await openGeneral({ conversationId: 'c1', state: 'idle' });
    scrollTo(list, LOAD_OLDER_THRESHOLD_PX + 1);
    expect(loadOlder).not.toHaveBeenCalled();
    scrollTo(list, LOAD_OLDER_THRESHOLD_PX);
    expect(loadOlder).toHaveBeenCalledTimes(1);
    expect(loadOlder).toHaveBeenCalledWith('c1');
  });

  it.each(['loading', 'error', 'done'] as const)('%s 상태면 위로 올려도 요청하지 않는다', async (state) => {
    const { list, loadOlder } = await openGeneral({ conversationId: 'c1', state, ...(state === 'error' ? { failure: { status: 'network' as const } } : {}) });
    scrollTo(list, 0);
    expect(loadOlder).not.toHaveBeenCalled();
  });

  it('첫 이력 조회 전(historyReady=false)이면 요청하지 않는다', async () => {
    const { list, loadOlder } = await openGeneral({ conversationId: 'c1', state: 'idle' }, { loadedHistory: 'zz' });
    scrollTo(list, 0);
    expect(loadOlder).not.toHaveBeenCalled();
  });
});

describe('위쪽 상태 행', () => {
  it('loading: 첫 자식 li에 role=status 「이전 메시지를 불러오는 중…」', async () => {
    const { list } = await openGeneral({ conversationId: 'c1', state: 'loading' });
    const first = list.firstElementChild;
    expect(first?.classList.contains('message-history-status')).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('이전 메시지를 불러오는 중…');
  });

  it('error: ErrorState 문구 + 「다시 시도」 → loadOlder 재호출', async () => {
    const { loadOlder, user } = await openGeneral({ conversationId: 'c1', state: 'error', failure: { status: 'network' } });
    expect(screen.getByRole('alert').textContent).toContain('이전 메시지를 불러오지 못했습니다. 서버에 연결하지 못했습니다.');
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(loadOlder).toHaveBeenCalledWith('c1');
  });

  it('error + 끊김: 다시 시도는 요청 대신 「연결되면 다시 시도할 수 있습니다」', async () => {
    const { ds, loadOlder, user } = await openGeneral({ conversationId: 'c1', state: 'error', failure: { status: 500 } });
    act(() => ds.setConnection('offline'));
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(loadOlder).not.toHaveBeenCalled();
    expect(screen.getByText('연결되면 다시 시도할 수 있습니다').getAttribute('role')).toBe('status');
  });

  it('idle·done은 행을 그리지 않는다', async () => {
    const { list } = await openGeneral({ conversationId: 'c1', state: 'done' });
    expect(list.querySelector('.message-history-status')).toBeNull();
  });

  it('메시지 roving(Home/↑)은 상태 행을 건너뛴다', async () => {
    const { list } = await openGeneral({ conversationId: 'c1', state: 'error', failure: { status: 'network' } });
    const item = (id: string) => list.querySelector<HTMLElement>(`li[data-message-id="${id}"]`);
    act(() => item('p5')?.focus());
    fireEvent.keyDown(item('p5') as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(item('p0'));
    fireEvent.keyDown(item('p0') as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item('p0'));
  });
});

function Harness({ conv, ids, top }: { conv: string; ids: readonly string[]; top: '' | 'loading' }) {
  const ref = useRef<HTMLUListElement>(null);
  usePreservePrepend(ref, conv, ids[0], top);
  const onScroll = usePinBottom(ref, conv);
  return (
    <ul ref={ref} className="message-list" onScroll={onScroll}>
      {top !== '' && <li className="message-history-status">…</li>}
      {ids.map((id) => <li key={id} data-message-id={id} />)}
    </ul>
  );
}
const ids = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `m${from + i}`);

describe('위치 보존(usePreservePrepend)', () => {
  it('prependScrollTop = prevTop + Δheight', () => {
    expect(prependScrollTop(150, 1000, 1600)).toBe(750);
  });

  it('앞에 원문이 붙으면 scrollTop = prevTop + Δheight(하단 고정이 덮지 않음)', () => {
    const { rerender, container } = render(<Harness conv="a" ids={ids(10, 20)} top="" />);
    const list = container.querySelector('ul') as HTMLElement;
    expect(list.scrollTop).toBe(1000 - VIEW);
    scrollTo(list, 150);
    rerender(<Harness conv="a" ids={ids(4, 20)} top="" />);
    expect(list.scrollTop).toBe(150 + 600);
  });

  it('상태 행이 생기고 사라져도 보던 위치 유지', () => {
    const { rerender, container } = render(<Harness conv="a" ids={ids(10, 20)} top="" />);
    const list = container.querySelector('ul') as HTMLElement;
    scrollTo(list, 100);
    rerender(<Harness conv="a" ids={ids(10, 20)} top="loading" />);
    expect(list.scrollTop).toBe(100 + STATUS);
    rerender(<Harness conv="a" ids={ids(5, 20)} top="" />);
    expect(list.scrollTop).toBe(100 + STATUS + 500 - STATUS);
  });

  it('대조: 대화 전환 렌더는 보정 없이 맨 아래, 맨 아래 고정 중 뒤에 붙는 새 메시지는 하단 고정 그대로', () => {
    const { rerender, container } = render(<Harness conv="a" ids={ids(10, 20)} top="" />);
    const list = container.querySelector('ul') as HTMLElement;
    scrollTo(list, 150);
    rerender(<Harness conv="b" ids={ids(0, 16)} top="" />);
    expect(list.scrollTop).toBe(1600 - VIEW);
    rerender(<Harness conv="b" ids={ids(0, 17)} top="" />);
    expect(list.scrollTop).toBe(1700 - VIEW);
  });
});
