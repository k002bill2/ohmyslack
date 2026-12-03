/**
 * FR-MSG-14 「새 글」 링크 착지(unreads-open-bottom 2026-12-03, UI_STATES §2-18-2): 새 글에서 연 대화·스레드는 맨 위(가장 오래된 쪽)에
 * 머물지 않는다. jsdom에는 레이아웃이 없어 목록 항목 1개 = 100px, 보이는 높이 300px로 흉내 낸다(message-anchor.test.tsx와 같은 방식).
 * 참고 출처: 일반 관념.
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory } from '../../src/app/route.js';
import { createMemoryDataSource, type DataSource, type Message, type Snapshot, type Space } from '../../src/data';
import { AppShell } from '../../src/features/layout';
import { ANCHOR_HIGHLIGHT_MS } from '../../src/features/layout/message-anchor.js';
import { UnreadGroup } from '../../src/features/unreads/UnreadGroup.js';
import { T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

const C1 = '11111111-1111-4111-8111-111111111111';
const ROOT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const id = (prefix: string, i: number) => `${prefix}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const ROOTS = Array.from({ length: 12 }, (_, i) => id('b', i));
const REPLIES = Array.from({ length: 12 }, (_, i) => id('f', i));

const ITEM = 100;
const VIEW = 300;
const SCOPES = ['thread-panel', 'message-list'];
const isScope = (el: Element) => SCOPES.some((c) => el.classList.contains(c));
const items = (el: Element) => Array.from(el.querySelectorAll('.msg-item'));
const height = (el: Element) => (isScope(el) ? items(el).length * ITEM : 0);
const tops = new WeakMap<Element, number>();
const keys = ['scrollHeight', 'clientHeight', 'scrollTop'] as const;
const descriptors = keys.map((k) => [k, Object.getOwnPropertyDescriptor(Element.prototype, k)] as const);
const rectDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect');
const scrollIntoView = vi.fn();

beforeEach(() => {
  installViewport(1280);
  // 뷰포트 목은 모르는 쿼리를 거부한다 — 모션 감소 쿼리만 여기서 답한다(message-anchor.test.tsx와 같음).
  const base = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : base(query)) as typeof window.matchMedia;
  vi.useFakeTimers();
  Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get(this: Element) { return height(this); } });
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get(this: Element) { return isScope(this) ? VIEW : 0; } });
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) { return tops.get(this) ?? 0; },
    set(this: Element, v: number) {
      const before = tops.get(this) ?? 0;
      const next = Math.max(0, Math.min(v, height(this) - VIEW));
      tops.set(this, next);
      if (next !== before) this.dispatchEvent(new Event('scroll'));
    },
  });
  // 항목 위치 = 목록 안 순서 × ITEM − 그 스크롤 영역의 scrollTop(스크롤 영역 자체는 top 0).
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    value(this: Element) {
      const scope = this.parentElement?.closest('.thread-panel, .message-list') ?? null;
      const index = scope === null ? -1 : items(scope).findIndex((x) => x === this || x.contains(this));
      const top = index < 0 ? 0 : index * ITEM - (scope?.scrollTop ?? 0);
      return { top, bottom: top + ITEM, left: 0, right: 0, width: 0, height: ITEM, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    },
  });
  // scrollIntoView({ block: 'center' }): 대상 항목을 가운데로(클램프).
  scrollIntoView.mockReset();
  scrollIntoView.mockImplementation(function (this: Element) {
    const scope = this.closest('.thread-panel, .message-list');
    if (scope === null) return;
    scope.scrollTop = items(scope).findIndex((x) => x.contains(this)) * ITEM - (VIEW - ITEM) / 2;
  });
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const [k, d] of descriptors) {
    if (d === undefined) delete (Element.prototype as unknown as Record<string, unknown>)[k];
    else Object.defineProperty(Element.prototype, k, d);
  }
  if (rectDesc !== undefined) Object.defineProperty(Element.prototype, 'getBoundingClientRect', rectDesc);
});

const space = (extra: Partial<Space> = {}): Space => ({ id: C1, kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0, ...extra });
const msg = (mid: string, seq: number, extra: Partial<Message> = {}): Message => ({
  id: mid, conversationId: C1, seq, author: '김철수', authorId: 'u2', createdAt: T0, body: `글 ${seq}`, replyCount: 0, ...extra,
});

/** 원문 12개(첫 원문에 답글 12개) — 본문 목록·스레드 패널 모두 한 화면(300px)을 넘는다. 새 메시지를 밀어 넣을 수 있다. */
function longConversation(): { ds: DataSource; push: (m: Message) => void } {
  const roots = [msg(ROOT, 1, { body: '스레드 원문', replyCount: REPLIES.length }), ...ROOTS.map((r, i) => msg(r, i + 2))];
  const replies = REPLIES.map((r, i) => msg(r, 100 + i, { rootId: ROOT, body: `답글 ${i}` }));
  let snap: Snapshot = { spaces: [space({ unreadThreadCount: 1, unreadThreadRoots: [ROOT], unreadReplyCount: 12 })], messages: [...roots, ...replies], connection: 'connected' };
  const listeners = new Set<() => void>();
  const ds: DataSource = { ...createMemoryDataSource(snap), getSnapshot: () => snap, subscribe: (l) => (listeners.add(l), () => listeners.delete(l)) };
  const push = (m: Message) => {
    snap = { ...snap, messages: [...snap.messages, m] };
    listeners.forEach((l) => l());
  };
  return { ds, push };
}

/** 「새 글」 그룹이 실제로 그리는 링크 href(스레드 행·원문 행). */
function unreadsHref(selector: string, unread: readonly Message[] = []): string {
  const view = render(
    <UnreadGroup
      space={space({ unreadCount: unread.length, unreadThreadCount: 1, unreadThreadRoots: [ROOT], unreadReplyCount: 12 })}
      unread={unread}
      status={undefined}
      findMessage={() => undefined}
      offline={false}
      busy={false}
      note={null}
      onOpen={() => undefined}
      onMarkRead={() => undefined}
      onRetry={() => undefined}
    />,
  );
  const href = view.container.querySelector(selector)?.getAttribute('href');
  view.unmount();
  if (href === null || href === undefined) throw new Error(`no link: ${selector}`);
  return href;
}

const maxScroll = (el: Element) => el.scrollHeight - VIEW;

describe('FR-MSG-14 새 글 링크 착지 — 맨 위에 머물지 않는다', () => {
  it('FR-MSG-14 스레드 행 링크: 스레드 패널이 맨 아래(최신 답글)로 열리고 본문 목록도 맨 아래 — 원문 앵커로 패널 맨 위에 머물지 않는다', () => {
    const href = unreadsHref('.unreads-thread-link');
    // UI_STATES §2-18-2: 스레드 행 href = /c/:id?thread=:root (해시 없음).
    expect(href).toBe(`/c/${C1}?thread=${ROOT}`);
    const { ds } = longConversation();
    const view = render(<AppShell dataSource={ds} history={createMemoryHistory(href)} />);
    const panel = view.container.querySelector<HTMLElement>('.thread-panel')!;
    const list = view.container.querySelector<HTMLElement>('.conversation-pane .message-list')!;
    act(() => vi.advanceTimersByTime(ANCHOR_HIGHLIGHT_MS + 100));
    expect(panel.scrollTop).toBe(maxScroll(panel));
    expect(panel.scrollTop).toBeGreaterThan(0);
    expect(list.scrollTop).toBe(maxScroll(list));
  });

  it('FR-MSG-14 메시지 링크 대상이 마지막 화면 안: 맨 아래에 착지·강조하고, 강조 중 새 메시지도 따라 내려간다(하단 고정 유지)', () => {
    const target = ROOTS[ROOTS.length - 2]!; // 끝에서 두 번째 원문 — 맨 아래로 내려도 보인다.
    const href = unreadsHref('.unreads-list .saved-link', [msg(target, ROOTS.length)]);
    expect(href).toBe(`/c/${C1}#message-${target}`);
    const { ds, push } = longConversation();
    const view = render(<AppShell dataSource={ds} history={createMemoryHistory(href)} />);
    const list = view.container.querySelector<HTMLElement>('.conversation-pane .message-list')!;
    const el = list.querySelector<HTMLElement>(`[data-message-id="${target}"]`)!;
    expect(el.getAttribute('data-highlighted')).toBe('true');
    expect(list.scrollTop).toBe(maxScroll(list));
    // 강조(3초) 중 새 메시지 → 그대로 맨 아래를 따라간다.
    act(() => push(msg(id('c', 1), 50, { body: '방금 온 글' })));
    expect(list.scrollTop).toBe(maxScroll(list));
    act(() => vi.advanceTimersByTime(ANCHOR_HIGHLIGHT_MS + 100));
    act(() => push(msg(id('c', 2), 51, { body: '강조 끝난 뒤 온 글' })));
    expect(list.scrollTop).toBe(maxScroll(list));
  });

  it('FR-MSG-14 대조: 대상이 마지막 화면보다 위면 대상 메시지로 스크롤·강조(맨 아래로 끌어내리지 않음)', () => {
    const target = ROOTS[2]!;
    const { ds } = longConversation();
    const view = render(<AppShell dataSource={ds} history={createMemoryHistory(`/c/${C1}#message-${target}`)} />);
    const list = view.container.querySelector<HTMLElement>('.conversation-pane .message-list')!;
    const el = list.querySelector<HTMLElement>(`[data-message-id="${target}"]`)!;
    expect(scrollIntoView.mock.contexts).toContain(el);
    expect(el.getAttribute('data-highlighted')).toBe('true');
    expect(list.scrollTop).toBeLessThan(maxScroll(list));
    expect(list.scrollTop).toBeGreaterThan(0);
  });
});
