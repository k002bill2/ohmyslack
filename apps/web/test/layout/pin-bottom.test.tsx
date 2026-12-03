import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App.js';
import { isAtBottom, PIN_THRESHOLD_PX } from '../../src/features/conversation/index.js';
import { T0, memory } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

/** jsdom은 레이아웃이 없다 — 목록 항목 1개 = 100px, 보이는 높이 300px로 스텁하고 scrollTop은 [0, max]로 고정한다. */
const ITEM = 100;
let VIEW = 300;
const tops = new WeakMap<Element, number>();
const descriptors = ['scrollHeight', 'clientHeight', 'scrollTop'].map(
  (k) => [k, Object.getOwnPropertyDescriptor(Element.prototype, k)] as const,
);
// W-11d: 목록에 CMP-10 날짜 구분선(li)이 들어가므로 높이·개수는 메시지 항목(.msg-item)만 센다.
const items = (el: Element) => el.querySelectorAll(':scope > .msg-item');
/** 늦게 레이아웃되는 내용(이미지 첨부 등)이 더한 높이(px) — fix3 테스트만 바꾼다. */
let extra = 0;
const height = (el: Element) => (el.classList.contains('message-list') ? items(el).length * ITEM + extra : 0);

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get(this: Element) { return height(this); } });
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get(this: Element) { return VIEW; } });
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) { return tops.get(this) ?? 0; },
    set(this: Element, v: number) { tops.set(this, Math.max(0, Math.min(v, height(this) - VIEW))); },
  });
});
afterEach(() => {
  cleanup();
  VIEW = 300;
  extra = 0;
  vi.unstubAllGlobals();
  for (const [k, d] of descriptors) {
    if (d === undefined) delete (Element.prototype as unknown as Record<string, unknown>)[k];
    else Object.defineProperty(Element.prototype, k, d);
  }
});

const many = Array.from({ length: 10 }, (_, i) => ({
  id: `p${i}`, conversationId: 'c1', author: '홍길동', createdAt: T0, body: `메시지 ${i}`, replyCount: 0,
}));

async function openGeneral() {
  installViewport(1280);
  const ds = memory({ messages: many });
  const user = userEvent.setup();
  render(<App dataSource={ds} />);
  await user.click(screen.getByRole('button', { name: 'general' }));
  const list = document.querySelector<HTMLElement>('.message-list');
  if (list === null) throw new Error('목록 없음');
  return { ds, list };
}

describe('CMP-06 하단 고정(UI_STATES §2-4)', () => {
  it('isAtBottom: 임계 이내는 맨 아래, 넘으면 아님', () => {
    expect(isAtBottom({ scrollHeight: 1000, clientHeight: 300, scrollTop: 700 - PIN_THRESHOLD_PX })).toBe(true);
    expect(isAtBottom({ scrollHeight: 1000, clientHeight: 300, scrollTop: 700 - PIN_THRESHOLD_PX - 1 })).toBe(false);
  });

  it('첫 진입은 맨 아래, 맨 아래에서 새 메시지가 오면 따라 내려간다', async () => {
    const { ds, list } = await openGeneral();
    expect(list.scrollTop).toBe(1000 - VIEW);
    act(() => ds.send({ conversationId: 'c1' }, '새 메시지'));
    expect(items(list)).toHaveLength(11);
    expect(list.scrollTop).toBe(1100 - VIEW);
  });

  it('위로 올려 읽는 중이면 새 메시지·자기 전송이 와도 위치를 유지한다', async () => {
    const { ds, list } = await openGeneral();
    list.scrollTop = 100;
    fireEvent.scroll(list);
    act(() => ds.send({ conversationId: 'c1' }, '새 메시지'));
    expect(items(list)).toHaveLength(11);
    expect(list.scrollTop).toBe(100);
    // 다시 맨 아래로 내리면 고정이 되살아난다.
    list.scrollTop = 10_000;
    fireEvent.scroll(list);
    act(() => ds.send({ conversationId: 'c1' }, '또 새 메시지'));
    expect(list.scrollTop).toBe(1200 - VIEW);
  });

  it('보이는 높이가 줄면(작성기 여러 줄·배너) 맨 아래일 때만 다시 맨 아래로(Codex r1 P2)', async () => {
    const callbacks: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) { callbacks.push(cb); }
        observe() {}
        disconnect() {}
      },
    );
    const { list } = await openGeneral();
    expect(callbacks.length).toBeGreaterThan(0);
    VIEW = 200;
    act(() => callbacks.forEach((cb) => cb()));
    expect(list.scrollTop).toBe(1000 - 200);
    // 위로 올려 읽는 중이면 높이가 바뀌어도 그대로.
    list.scrollTop = 100;
    fireEvent.scroll(list);
    VIEW = 150;
    act(() => callbacks.forEach((cb) => cb()));
    expect(list.scrollTop).toBe(100);
  });
});

/** fix3(fix2 REPORT R-1): 목록 끝 이미지 메시지가 늦게 레이아웃되면 목록 상자 크기는 그대로다 — 직계 자식(li)도 관찰한다. */
describe('본문 목록 내용 높이가 늦게 늘면(이미지 첨부) 맨 아래일 때만 따라간다', () => {
  const observers: { cb: () => void; targets: Set<Element> }[] = [];
  beforeEach(() => {
    observers.length = 0;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly targets = new Set<Element>();
        constructor(readonly cb: () => void) {
          observers.push(this);
        }
        observe(el: Element) { this.targets.add(el); }
        unobserve(el: Element) { this.targets.delete(el); }
        disconnect() { this.targets.clear(); }
      },
    );
  });
  const resized = (el: Element) => {
    for (const o of [...observers]) if (o.targets.has(el)) o.cb();
  };
  const last = (list: HTMLElement) => {
    const el = list.querySelector(':scope > .msg-item:last-of-type');
    if (el === null) throw new Error('마지막 메시지 없음');
    return el;
  };

  it('맨 아래로 진입한 뒤 마지막 메시지가 320px 늘면 다시 맨 아래', async () => {
    const { list } = await openGeneral();
    expect(list.scrollTop).toBe(1000 - VIEW);
    extra = 320;
    resized(last(list));
    expect(list.scrollTop).toBe(1000 + 320 - VIEW);
  });

  it('대조: 위로 올려 읽는 중이면 마지막 메시지가 늘어도 위치를 유지한다', async () => {
    const { list } = await openGeneral();
    list.scrollTop = 100;
    fireEvent.scroll(list);
    extra = 320;
    resized(last(list));
    expect(list.scrollTop).toBe(100);
  });

  it('FR-MSG-14 맨 아래로 맞춘 직후 항목이 커지고(compact 포커스 「메시지 작업」 44px) 그 위치의 scroll 이벤트가 크기 알림보다 먼저 와도 고정이 풀리지 않는다', async () => {
    const { list } = await openGeneral();
    expect(list.scrollTop).toBe(1000 - VIEW);
    // 실브라우저 한 프레임: 레이아웃만 44px 커짐(DOM 변화 없음) → 앞서 맞춘 위치(700)의 scroll 이벤트 → ResizeObserver 알림.
    extra = 44;
    fireEvent.scroll(list);
    resized(last(list));
    expect(list.scrollTop).toBe(1000 + 44 - VIEW);
  });

  it('새 메시지가 추가되면 그 항목도 관찰한다', async () => {
    const { ds, list } = await openGeneral();
    act(() => ds.send({ conversationId: 'c1' }, '새 메시지'));
    expect(list.scrollTop).toBe(1100 - VIEW);
    extra = 320;
    resized(last(list));
    expect(list.scrollTop).toBe(1100 + 320 - VIEW);
  });
});
