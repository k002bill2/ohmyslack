/** push-warm-open: 떠 있는 앱이 SW 알림 탭 메시지를 받아 앱 안 이동(사용자 탭과 같은 history.navigate)(UI_STATES §3-3 T7). 참고 출처: 일반 관념(SW→페이지 postMessage 라우팅). */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, type MemoryHistory } from '../../src/app/route.js';
import { createMemoryDataSource, type Account, type DataSource, type Snapshot } from '../../src/data';
import { AppShell } from '../../src/features/layout/index.js';
import { inAppOpenTarget } from '../../src/features/layout/open-target.js';
import { OPEN_EXPIRY_MARGIN_MS, PUSH_OPEN_MESSAGE_TYPE, usePushOpenMessage, type SwMessageSource } from '../../src/features/layout/push-open-message.js';
import { T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

const C1 = '11111111-1111-4111-8111-111111111111';
const M1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const M2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const R1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const THREAD_PATH = `/c/${C1}?thread=${M1}#message-${R1}`;
const BODY_PATH = `/c/${C1}#message-${M2}`;

function fakeSource() {
  const listeners = new Set<(event: { readonly data: unknown; readonly ports: readonly { postMessage(message: unknown): void }[] }) => void>();
  const source: SwMessageSource = {
    addEventListener: (_type, l) => void listeners.add(l),
    removeEventListener: (_type, l) => void listeners.delete(l),
  };
  /** SW 메시지 1건 전달 → 포트로 받은 응답들. */
  const send = (data: unknown, withPort = true, onReply?: (m: unknown) => void): unknown[] => {
    const replies: unknown[] = [];
    const ports = withPort ? [{ postMessage: (m: unknown) => void (replies.push(m), onReply?.(m)) }] : [];
    act(() => listeners.forEach((l) => l({ data, ports })));
    return replies;
  };
  return { source, send, count: () => listeners.size };
}

const msg = (path: unknown) => ({ type: PUSH_OPEN_MESSAGE_TYPE, path });

function hook(h: MemoryHistory, signedIn = true) {
  const s = fakeSource();
  const navigate = vi.spyOn(h, 'navigate');
  const onOpen = vi.fn();
  const view = renderHook(({ signedIn: si }) => usePushOpenMessage({ history: h, signedIn: si, source: s.source, onOpen }), { initialProps: { signedIn } });
  return { ...s, navigate, onOpen, view };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('앱 안 이동 대상 재구성 inAppOpenTarget(push-warm-open)', () => {
  it('PWO-AC4 스레드 답글·본문 경로를 앱 안 형식으로 재구성', () => {
    expect(PUSH_OPEN_MESSAGE_TYPE).toBe('oms:open');
    expect(inAppOpenTarget(THREAD_PATH)).toBe(`/c/${C1}?thread=${M1}#message-${R1}`);
    expect(inAppOpenTarget(BODY_PATH)).toBe(`/c/${C1}#message-${M2}`);
    expect(inAppOpenTarget(`/c/${C1}`)).toBe(`/c/${C1}`);
  });

  it.each([
    ['외부 출처', `https://evil.test/c/${C1}`],
    ['//x', `//evil.test/c/${C1}`],
    ['javascript:', 'javascript:alert(1)'],
    ['역슬래시', `/\\evil.test/c/${C1}`],
    ['설정 화면', '/settings/sessions'],
    ['깨진 대화 UUID', '/c/not-a-uuid'],
    ['깨진 스레드 UUID', `/c/${C1}?thread=bad#message-${R1}`],
    ['깨진 앵커', `/c/${C1}#message-bad`],
    ['문자열 아님', 42],
  ])('PWO-AC5 %s → null', (_name, value) => {
    expect(inAppOpenTarget(value)).toBeNull();
  });
});

describe('usePushOpenMessage — SW 알림 탭 메시지 수신(push-warm-open)', () => {
  it('PWO-AC4 스레드 답글 path → navigate 1회(/c/<c>?thread=<r>#message-<m>) + {ok:true}', () => {
    const h = createMemoryHistory('/');
    const { send, navigate } = hook(h);
    expect(send(msg(THREAD_PATH))).toEqual([{ ok: true }]);
    expect(navigate.mock.calls).toEqual([[`/c/${C1}?thread=${M1}#message-${R1}`]]);
  });

  it('PWO-AC4 본문 path → navigate /c/<c>#message-<m> + {ok:true}', () => {
    const h = createMemoryHistory(`/c/${C1}`);
    const { send, navigate } = hook(h);
    expect(send(msg(BODY_PATH))).toEqual([{ ok: true }]);
    expect(navigate.mock.calls).toEqual([[`/c/${C1}#message-${M2}`]]);
    expect(h.entries()).toEqual([`/c/${C1}`, `/c/${C1}#message-${M2}`]);
  });

  it.each([
    ['외부 출처', `https://evil.test/c/${C1}`],
    ['//x', `//evil.test/c/${C1}`],
    ['javascript:', 'javascript:alert(1)'],
    ['설정 화면', '/settings/sessions'],
    ['깨진 UUID', '/c/not-a-uuid'],
    ['path 없음', undefined],
  ])('PWO-AC5 %s → navigate 0 + {ok:false}', (_name, path) => {
    const h = createMemoryHistory('/');
    const { send, navigate } = hook(h);
    expect(send(msg(path))).toEqual([{ ok: false }]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('PWO-AC5 타입이 다른 메시지·포트 없는 메시지 → 처리 0, 무응답(SW는 타임아웃 뒤 문서 이동 폴백)', () => {
    const h = createMemoryHistory('/');
    const { send, navigate } = hook(h);
    expect(send({ type: 'other', path: BODY_PATH })).toEqual([]);
    expect(send('oms:open')).toEqual([]);
    expect(send(null)).toEqual([]);
    expect(send(msg(BODY_PATH), false)).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('PWO-AC5 로그인 전 → navigate 0 + {ok:false}, 로그인 뒤에는 처리', () => {
    const h = createMemoryHistory('/');
    const { send, navigate, view } = hook(h, false);
    expect(send(msg(BODY_PATH))).toEqual([{ ok: false }]);
    expect(navigate).not.toHaveBeenCalled();
    view.rerender({ signedIn: true });
    expect(send(msg(BODY_PATH))).toEqual([{ ok: true }]);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('PWO-AC6 현재 URL(경로+쿼리+해시)과 같으면 navigate 0 + {ok:true}', () => {
    const h = createMemoryHistory(`/c/${C1}?thread=${M1}#message-${R1}`);
    const { send, navigate } = hook(h);
    expect(send(msg(THREAD_PATH))).toEqual([{ ok: true }]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each([
    ['이미 지남', -1],
    ['여유(OPEN_EXPIRY_MARGIN_MS) 안', OPEN_EXPIRY_MARGIN_MS - 1],
  ])('PWO-FIX P2-1 만료된 메시지(%s) → navigate 0 + {ok:false}(SW가 이미 문서 이동 폴백)', (_name, left) => {
    expect(OPEN_EXPIRY_MARGIN_MS).toBe(200);
    const h = createMemoryHistory('/');
    const { send, navigate } = hook(h);
    expect(send({ ...msg(BODY_PATH), expiresAt: Date.now() + left })).toEqual([{ ok: false }]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('PWO-FIX P2-1 만료 전 메시지 → {ok:true} 응답이 navigate보다 먼저', () => {
    const h = createMemoryHistory('/');
    const { send, navigate } = hook(h);
    const order: string[] = [];
    navigate.mockImplementation(() => void order.push('navigate'));
    expect(send({ ...msg(BODY_PATH), expiresAt: Date.now() + 1500 }, true, () => order.push('reply'))).toEqual([{ ok: true }]);
    expect(order).toEqual(['reply', 'navigate']);
  });

  it('PWO-FIX P2-1 expiresAt 없는 메시지(구 SW)·숫자 아님 → 기존처럼 이동', () => {
    const h = createMemoryHistory('/');
    const { send, navigate } = hook(h);
    expect(send(msg(BODY_PATH))).toEqual([{ ok: true }]);
    expect(send({ ...msg(THREAD_PATH), expiresAt: 'soon' })).toEqual([{ ok: true }]);
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it('PWO-FIX P2-2 {ok:true}(다른 주소·같은 주소)면 onOpen 호출, {ok:false}·만료면 호출 0', () => {
    const h = createMemoryHistory(`/c/${C1}#message-${M2}`);
    const { send, onOpen } = hook(h);
    expect(send(msg('/settings/sessions'))).toEqual([{ ok: false }]);
    expect(send({ ...msg(THREAD_PATH), expiresAt: Date.now() - 1 })).toEqual([{ ok: false }]);
    expect(onOpen).not.toHaveBeenCalled();
    expect(send(msg(BODY_PATH))).toEqual([{ ok: true }]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(send(msg(THREAD_PATH))).toEqual([{ ok: true }]);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('PWO-FIX P3-1 리스너 등록 직후 source.startMessages() 1회(메시지 큐 즉시 활성화)', () => {
    const s = fakeSource();
    const order: string[] = [];
    const source: SwMessageSource = {
      addEventListener: (t, l) => (order.push('add'), s.source.addEventListener(t, l)),
      removeEventListener: (t, l) => s.source.removeEventListener(t, l),
      startMessages: () => void order.push('start'),
    };
    renderHook(() => usePushOpenMessage({ history: createMemoryHistory('/'), signedIn: true, source }));
    expect(order).toEqual(['add', 'start']);
  });

  it('PWO-AC6 언마운트 후 메시지 → 리스너 해제, 처리 0', () => {
    const h = createMemoryHistory('/');
    const { send, navigate, view, count } = hook(h);
    expect(count()).toBe(1);
    view.unmount();
    expect(count()).toBe(0);
    expect(send(msg(BODY_PATH))).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('AppShell 배선 — navigator.serviceWorker 메시지로 앱 안 이동(push-warm-open)', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  let sw: ReturnType<typeof fakeSource>;
  beforeEach(() => {
    sw = fakeSource();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw.source });
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    if (original === undefined) Reflect.deleteProperty(navigator, 'serviceWorker');
    else Object.defineProperty(navigator, 'serviceWorker', original);
  });

  const snapshot = (account: Account | undefined): Snapshot => ({
    ...createMemoryDataSource({
      spaces: [{ id: C1, kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 }],
      messages: [
        { id: M1, conversationId: C1, author: '홍길동', createdAt: T0, body: '안녕하세요', replyCount: 1 },
        { id: M2, conversationId: C1, author: '김철수', createdAt: T0, body: '반갑습니다', replyCount: 0 },
        { id: R1, conversationId: C1, rootId: M1, author: '김철수', createdAt: T0, body: '답장', replyCount: 0 },
      ],
      connection: 'connected',
    }).getSnapshot(),
    ...(account === undefined ? {} : { account }),
  });
  const sourceOf = (snap: Snapshot): DataSource => ({ getSnapshot: () => snap, subscribe: () => () => undefined, send: () => undefined });
  const ME = { id: 'me', displayName: '나', role: 'owner' } as Account;
  const viewport = () => {
    installViewport(390);
    const base = window.matchMedia;
    window.matchMedia = ((query: string) =>
      query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : base(query)) as typeof window.matchMedia;
  };

  it('PWO-AC4 로그인된 셸: 스레드 답글 메시지 → history.navigate 1회 + {ok:true}, 언마운트 후 해제', () => {
    viewport();
    const h = createMemoryHistory('/');
    const navigate = vi.spyOn(h, 'navigate');
    const view = render(<AppShell dataSource={sourceOf(snapshot(ME))} history={h} />);
    expect(sw.send(msg(THREAD_PATH))).toEqual([{ ok: true }]);
    expect(navigate.mock.calls).toEqual([[`/c/${C1}?thread=${M1}#message-${R1}`]]);
    // 사용자가 탭한 것과 같은 히스토리: 목록 위에 대상 1칸만(선택·스레드 effect가 칸을 더하지 않음). 해시는 기존 앵커 처리가 같은 칸에서 replace로 지운다.
    expect(h.entries()).toEqual(['/', `/c/${C1}?thread=${M1}`]);
    view.unmount();
    expect(sw.count()).toBe(0);
  });

  it('PWO-AC5 계정 없는 셸 → {ok:false}, navigate 0', () => {
    viewport();
    const h = createMemoryHistory('/');
    const navigate = vi.spyOn(h, 'navigate');
    render(<AppShell dataSource={sourceOf(snapshot(undefined))} history={h} />);
    expect(sw.send(msg(THREAD_PATH))).toEqual([{ ok: false }]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('PWO-FIX P2-2 단축키 안내 Dialog가 열린 셸: 메시지 → Dialog 닫힘 + 대상으로 이동', () => {
    installViewport(1280);
    const base = window.matchMedia;
    window.matchMedia = ((query: string) =>
      query === '(prefers-reduced-motion: reduce)' ? ({ matches: false } as MediaQueryList) : base(query)) as typeof window.matchMedia;
    const h = createMemoryHistory('/');
    const navigate = vi.spyOn(h, 'navigate');
    render(<AppShell dataSource={sourceOf(snapshot(ME))} history={h} />);
    act(() => void fireEvent.keyDown(document, { key: '/', ctrlKey: true }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(sw.send(msg(BODY_PATH))).toEqual([{ ok: true }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(navigate.mock.calls).toEqual([[BODY_PATH]]);
  });
});
