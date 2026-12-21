/** push-edge-guard: 종료된 앱을 알림으로 연 창의 목록 문서·이동한 대화 첫 화면에서 왼쪽 가장자리 터치 시작 차단(UI_STATES §3-3 T7). 참고 출처: 일반 관념(가장자리 제스처 차단). */
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import { createMemoryDataSource, type DataSource, type Snapshot } from '../../src/data';
import { AppShell } from '../../src/features/layout/index.js';
import { EDGE_GUARD_PX, useEdgeSwipeGuard } from '../../src/features/layout/edge-swipe-guard.js';
import { ANCHOR_GRACE_MS } from '../../src/features/layout/message-anchor.js';
import { T0 } from '../helpers/fixtures.js';
import { installViewport, setStandalone } from '../helpers/viewport.js';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const M2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const R1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const N = 'ab12cd34';
const open = (path: string) => `/?open=${encodeURIComponent(path)}&n=${N}`;
const DOC1_BODY = open(`/c/${C1}#message-${M2}`);
const DOC1_THREAD = open(`/c/${C1}?thread=${M1}#message-${R1}`);
/** 문서 1이 assign하는 문서 2 첫 항목 — 콜드 표식 `cold=1`이 붙는다(POA 기대값과 같은 URL). */
const DOC2_BODY = `/c/${C1}?cold=1#message-${M2}`;
const DOC2_THREAD = `/c/${C1}?open_thread=${M1}&open_message=${R1}&cold=1`;
const fresh = (entry: string, navigationType = 'navigate') => createMemoryHistory(entry, { navigationType });

/** 손가락 위치(clientX)들로 만든 취소 가능한 touchstart. */
function touch(...xs: number[]): Event {
  const event = new Event('touchstart', { cancelable: true, bubbles: true });
  Object.defineProperty(event, 'touches', { value: xs.map((clientX) => ({ clientX })) });
  return event;
}
/** 문서에 가장자리(10px) 터치 시작을 보내 막혔는지(= 가드 켜짐). */
function guarded(x = 10): boolean {
  const event = touch(x);
  document.body.dispatchEvent(event);
  return event.defaultPrevented;
}

const snapshot = (): Snapshot =>
  createMemoryDataSource({
    spaces: [
      { id: C1, kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
      { id: C2, kind: 'channel', name: 'random', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 },
    ],
    messages: [
      { id: M1, conversationId: C1, author: '홍길동', createdAt: T0, body: '안녕하세요', replyCount: 1 },
      { id: M2, conversationId: C1, author: '김철수', createdAt: T0, body: '반갑습니다', replyCount: 0 },
      { id: R1, conversationId: C1, rootId: M1, author: '김철수', createdAt: T0, body: '답장', replyCount: 0 },
    ],
    connection: 'connected',
  }).getSnapshot();

function source(extra: Partial<DataSource> = {}): DataSource {
  const snap = snapshot();
  return { getSnapshot: () => snap, subscribe: () => () => undefined, send: () => undefined, ...extra };
}

let frames = new Map<number, FrameRequestCallback>();
let frameSeq = 0;
const step = () =>
  act(() => {
    const due = [...frames.values()];
    frames = new Map();
    due.forEach((cb) => cb(0));
  });
const paint = async () => {
  await step();
  await step();
};
const settleAnchor = async () => {
  await act(async () => void vi.advanceTimersByTime(ANCHOR_GRACE_MS * 2));
  await paint();
  await act(async () => void vi.advanceTimersByTime(ANCHOR_GRACE_MS * 2));
};

beforeEach(() => {
  frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameSeq += 1;
    frames.set(frameSeq, cb);
    return frameSeq;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void frames.delete(id));
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** 기본은 홈 화면 앱(standalone) — 가드는 그 모드에서만 켜진다. */
function mount(h: MemoryHistory, width = 390, standalone = true, ds: DataSource = source()) {
  installViewport(width);
  setStandalone(standalone);
  const base = window.matchMedia;
  window.matchMedia = ((query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : base(query)) as typeof window.matchMedia;
  return render(<AppShell dataSource={ds} history={h} />);
}

describe('useEdgeSwipeGuard(push-edge-guard)', () => {
  it('PEG-AC1 enabled: clientX 10 → 막음, 25 → 그대로, 2손가락 → 그대로(EDGE_GUARD_PX = 24)', () => {
    expect(EDGE_GUARD_PX).toBe(24);
    renderHook(() => useEdgeSwipeGuard(true));
    expect(guarded(10)).toBe(true);
    expect(guarded(EDGE_GUARD_PX)).toBe(true);
    expect(guarded(25)).toBe(false);
    const two = touch(5, 200);
    document.body.dispatchEvent(two);
    expect(two.defaultPrevented).toBe(false);
  });

  it('PEG-AC1 등록 옵션 passive:false·capture:true(문서 touchstart), 해제도 같은 옵션', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const { unmount } = renderHook(() => useEdgeSwipeGuard(true));
    const calls = add.mock.calls.filter(([type]) => type === 'touchstart');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[2]).toEqual({ passive: false, capture: true });
    unmount();
    const removed = remove.mock.calls.filter(([type]) => type === 'touchstart');
    expect(removed).toHaveLength(1);
    expect(removed[0]?.[1]).toBe(calls[0]?.[1]);
    expect(removed[0]?.[2]).toEqual({ passive: false, capture: true });
  });

  it('PEG-AC1 disabled → 리스너 0, enabled→disabled 전환·언마운트 → 해제', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const { rerender, unmount } = renderHook(({ on }) => useEdgeSwipeGuard(on), { initialProps: { on: false } });
    expect(add.mock.calls.filter(([type]) => type === 'touchstart')).toHaveLength(0);
    expect(guarded()).toBe(false);
    rerender({ on: true });
    expect(guarded()).toBe(true);
    rerender({ on: false });
    expect(guarded()).toBe(false);
    rerender({ on: true });
    unmount();
    expect(guarded()).toBe(false);
  });
});

describe('셸 가드 켜짐 판정(push-edge-guard)', () => {
  it('PEG-AC2 문서 1(/?open=…&n=…)은 문서 2 URL에 콜드 표식 cold=1을 붙여 assign(본문·스레드)', async () => {
    const h = fresh(DOC1_THREAD);
    const assign = vi.spyOn(h, 'replaceDocument');
    mount(h);
    expect(guarded()).toBe(true);
    await paint();
    expect(assign.mock.calls).toEqual([[DOC2_THREAD]]);
    cleanup();
    const b = fresh(DOC1_BODY);
    const assignBody = vi.spyOn(b, 'replaceDocument');
    mount(b);
    await paint();
    expect(assignBody.mock.calls).toEqual([[DOC2_BODY]]);
  });

  it.each([390, 1280])('PEG-AC3 스레드(%ipx): 문서 1 on → 문서 2 첫 항목 on → 스레드 push off → 뒤로 on', async (width) => {
    mount(fresh(DOC1_THREAD), width);
    expect(guarded()).toBe(true);
    cleanup();
    const h = fresh(DOC2_THREAD);
    const navigate = vi.spyOn(h, 'navigate');
    mount(h, width);
    expect(guarded()).toBe(true);
    await paint();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.thread-panel')).not.toBeNull();
    expect(guarded()).toBe(false);
    await act(async () => h.back());
    expect(h.pathname() + (h.search?.() ?? '')).toBe(DOC2_THREAD);
    expect(guarded()).toBe(true);
  });

  it('PEG-AC3 문서 1에서 대화를 열면 off, 뒤로(pop) 목록 문서 → on', async () => {
    const h = fresh('/?open=' + encodeURIComponent('/c/nope') + '&n=' + N);
    mount(h, 1280);
    expect(guarded()).toBe(true);
    await act(async () => h.navigate?.(`/c/${C2}`));
    expect(guarded()).toBe(false);
    await act(async () => h.back());
    expect(guarded()).toBe(true);
  });

  it('PEG-AC3 문서 2 첫 항목에서 사용자가 스레드를 열면 off(1번째 스와이프 = 스레드 닫기 유지)', async () => {
    const h = fresh(DOC2_BODY);
    mount(h, 1280);
    expect(guarded()).toBe(true);
    const reply = document.querySelector<HTMLElement>(`[data-reply-for="${M1}"]`);
    expect(reply).not.toBeNull();
    await act(async () => reply!.click());
    expect(document.querySelector('.thread-panel')).not.toBeNull();
    expect(guarded()).toBe(false);
    await act(async () => h.back());
    expect(guarded()).toBe(true);
  });

  it.each([
    ['표식 없는 대화', `/c/${C1}`],
    ['open 없는 목록', '/'],
    ['스레드 주소', `/c/${C1}?thread=${M1}`],
    ['다른 화면 쿼리가 붙은 본문 앵커', `/c/${C1}?thread=${M1}#message-${R1}`],
    ['표식 없는 본문 앵커(링크 복사·웜 폴백·북마크)', `/c/${C1}#message-${M2}`],
    ['표식 없는 스레드 대상(open_thread만)', `/c/${C1}?open_thread=${M1}&open_message=${R1}`],
    ['다른 값 표식', `/c/${C1}?cold=0#message-${M2}`],
  ])('PEG-AC3 %s → off(리스너 0)', (_name, entry) => {
    const add = vi.spyOn(document, 'addEventListener');
    mount(fresh(entry), 390);
    expect(guarded()).toBe(false);
    expect(add.mock.calls.filter(([type]) => type === 'touchstart')).toHaveLength(0);
  });

  it('PEG-AC3 웜 경로(#223): 떠 있는 문서 안 navigate로 본문 앵커 → off', async () => {
    const h = fresh(`/c/${C2}`);
    mount(h, 390);
    await act(async () => h.navigate?.(`/c/${C1}#message-${M2}`));
    expect(guarded()).toBe(false);
  });

  it('PEG-AC4 본문: 앵커 처리(해시 제거 replace) 뒤에도 문서 2 첫 항목 on', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = fresh(DOC2_BODY);
    const replace = vi.spyOn(h, 'replace');
    mount(h, 390);
    expect(guarded()).toBe(true);
    await paint();
    await settleAnchor();
    expect(replace.mock.calls).toEqual([[`/c/${C1}?cold=1`]]);
    expect(h.hash?.()).toBe('');
    expect(h.entries()).toEqual([`/c/${C1}?cold=1`]);
    expect(guarded()).toBe(true);
  });

  it.each([
    ['본문', `/c/${C1}?cold=1`],
    ['스레드', DOC2_THREAD],
  ])('PEG-AC4 %s 첫 항목 뒤로 재로드(back_forward, 표식 유지) → on', (_name, entry) => {
    mount(fresh(entry, 'back_forward'), 390);
    expect(guarded()).toBe(true);
  });

  it.each([
    ['문서 1', DOC1_BODY],
    ['문서 2 본문', DOC2_BODY],
    ['문서 2 스레드', DOC2_THREAD],
  ])('PEG-AC5 홈 화면 앱이 아니면(일반 브라우저·데스크톱) %s → off(리스너 0)', (_name, entry) => {
    const add = vi.spyOn(document, 'addEventListener');
    mount(fresh(entry), 390, false);
    expect(guarded()).toBe(false);
    expect(add.mock.calls.filter(([type]) => type === 'touchstart')).toHaveLength(0);
  });

  it('PEG-AC5 iOS navigator.standalone === true(표시 모드 쿼리 불일치)여도 홈 화면 앱 → on', () => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    try {
      mount(fresh(DOC2_BODY), 390, false);
      expect(guarded()).toBe(true);
    } finally {
      Reflect.deleteProperty(navigator, 'standalone');
    }
  });

  it('PEG-AC3 히스토리를 쌓지 않는 공간 Dialog(wide 채널 찾기) 위 → 가드 유지, 히스토리를 쌓는 compact 패널 → off', async () => {
    const pending = () => new Promise<never>(() => undefined);
    const ds = () => source({ discoverChannels: pending, joinChannel: pending });
    const h = fresh(DOC2_BODY);
    mount(h, 1280, true, ds());
    expect(guarded()).toBe(true);
    await act(async () => screen.getByRole('button', { name: '채널 찾기' }).click());
    expect(screen.getByRole('dialog')).not.toBeNull();
    expect(h.entries()).toHaveLength(1);
    expect(guarded()).toBe(true);
    cleanup();
    const c = fresh(`/?open=${encodeURIComponent('/c/nope')}&n=${N}`);
    mount(c, 390, true, ds());
    expect(guarded()).toBe(true);
    await act(async () => screen.getByRole('button', { name: '채널 찾기' }).click());
    expect(c.pathname()).toBe('/discover');
    expect(guarded()).toBe(false);
  });

  it('PEG-AC3 compact 문서 2 첫 항목: 헤더 ‹ 클릭(dispatch→주소 push) → off, 사이드바 다른 대화·같은 대화 클릭 → off', async () => {
    const h = fresh(DOC2_BODY);
    const ds = source();
    const view = mount(h, 390, true, ds);
    /** 주소 push는 리렌더를 일으키지 않는다 — 다음 리렌더(데이터 갱신 등)에서도 off인지 보려고 같은 props로 다시 그린다. */
    const again = () => act(() => view.rerender(<AppShell dataSource={ds} history={h} />));
    expect(guarded()).toBe(true);
    await act(async () => document.querySelector<HTMLElement>('main.conversation-pane .conversation-back')!.click());
    again();
    expect(h.pathname() + (h.search?.() ?? '')).toBe('/');
    expect(guarded()).toBe(false);
    await act(async () => document.querySelector<HTMLElement>(`button[data-space-id="${C2}"]`)!.click());
    again();
    expect(h.pathname()).toBe(`/c/${C2}`);
    expect(guarded()).toBe(false);
    await act(async () => h.back());
    expect(guarded()).toBe(false);
    await act(async () => document.querySelector<HTMLElement>(`button[data-space-id="${C1}"]`)!.click());
    again();
    expect(h.pathname() + (h.search?.() ?? '')).toBe(`/c/${C1}`);
    expect(guarded()).toBe(false);
  });

  it('PEG-AC3 문서 2 첫 항목에서 다른 대화로 갔다가 같은 대화 재방문(push, 표식 없음) → off', async () => {
    const h = fresh(DOC2_BODY);
    const ds = source();
    const view = mount(h, 1280, true, ds);
    const again = () => act(() => view.rerender(<AppShell dataSource={ds} history={h} />));
    expect(guarded()).toBe(true);
    await act(async () => document.querySelector<HTMLElement>(`button[data-space-id="${C2}"]`)!.click());
    again();
    expect(h.pathname()).toBe(`/c/${C2}`);
    expect(guarded()).toBe(false);
    await act(async () => document.querySelector<HTMLElement>(`button[data-space-id="${C1}"]`)!.click());
    again();
    expect(h.pathname() + (h.search?.() ?? '')).toBe(`/c/${C1}`);
    expect(guarded()).toBe(false);
    await act(async () => h.back());
    await act(async () => h.back());
    expect(h.search?.()).toBe('?cold=1');
    expect(guarded()).toBe(true);
  });

  it('PEG-AC4 스레드: 스레드 항목 앵커 처리 뒤 뒤로 → 첫 항목 URL·가드 유지', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = fresh(DOC2_THREAD);
    mount(h, 390);
    await paint();
    await settleAnchor();
    expect(guarded()).toBe(false);
    await act(async () => h.back());
    await settleAnchor();
    expect(h.entries()[0]).toBe(DOC2_THREAD);
    expect(guarded()).toBe(true);
  });
});

describe('가드는 조작 요소 위 터치를 막지 않는다(push-edge-guard D-1)', () => {
  /** 대상 요소에서 가장자리(10px) 터치 시작을 보내 막혔는지. */
  function guardedOn(target: Node, x = 10): boolean {
    const event = touch(x);
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it.each([
    ['button', '<button type="button"><span>‹</span></button>'],
    ['a[href]', '<a href="/c/x"><span>링크</span></a>'],
    ['input', '<input />'],
    ['textarea', '<textarea></textarea>'],
    ['select', '<select><option>1</option></select>'],
    ['label', '<label><span>이름</span></label>'],
    ['role=button', '<div role="button"><span>행</span></div>'],
    ['role=link', '<div role="link"><span>행</span></div>'],
    ['contenteditable', '<div contenteditable="true"><span>작성</span></div>'],
    ['contenteditable(빈 값)', '<div contenteditable=""><span>작성</span></div>'],
    ['role=option(멘션 후보)', '<ul role="listbox"><li role="option"><span>홍길동</span></li></ul>'],
  ])('PEG-D1 %s(와 그 자식) 위 x=10 → 그대로', (_name, html) => {
    renderHook(() => useEdgeSwipeGuard(true));
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    const control = host.querySelector('[role="option"]') ?? host.firstElementChild!;
    expect(guardedOn(control)).toBe(false);
    expect(guardedOn(control.querySelector('span, option') ?? control)).toBe(false);
    expect(guardedOn(host)).toBe(true);
    host.remove();
  });

  it('PEG-D1 조작 요소 안 Text 노드가 target(iOS WebKit) → 그대로, 일반 글 Text 노드 → 막음', () => {
    renderHook(() => useEdgeSwipeGuard(true));
    const host = document.createElement('div');
    host.innerHTML = '<button type="button"><span>#</span></button><a href="/c/x">링크</a><p>본문</p>';
    document.body.append(host);
    const inButton = host.querySelector('span')!.firstChild!;
    const inLink = host.querySelector('a')!.firstChild!;
    const plain = host.querySelector('p')!.firstChild!;
    expect(inButton.nodeType).toBe(Node.TEXT_NODE);
    expect(guardedOn(inButton)).toBe(false);
    expect(guardedOn(inLink)).toBe(false);
    expect(guardedOn(plain)).toBe(true);
    host.remove();
  });

  it('PEG-D1 href 없는 a·일반 div 위 x=10 → 막음', () => {
    renderHook(() => useEdgeSwipeGuard(true));
    const host = document.createElement('div');
    host.innerHTML = '<a>글</a><div><span>본문</span></div><div contenteditable="false"><span>읽기</span></div>';
    document.body.append(host);
    expect(guardedOn(host.querySelector('a')!)).toBe(true);
    expect(guardedOn(host.querySelector('[contenteditable="false"] span')!)).toBe(true);
    expect(guardedOn(host.querySelector('span')!)).toBe(true);
    host.remove();
  });

  it('PEG-D1 가드 on 셸(문서 2 첫 항목 390): 헤더 ‹ 위 x=10 → 그대로, 메시지 목록 위 → 막음', () => {
    mount(fresh(DOC2_BODY), 390);
    expect(guarded()).toBe(true);
    const back = document.querySelector('main.conversation-pane .conversation-back');
    expect(back).not.toBeNull();
    expect(guardedOn(back!)).toBe(false);
    const list = document.querySelector('.message-list');
    expect(list).not.toBeNull();
    expect(guardedOn(list!)).toBe(true);
  });
});
