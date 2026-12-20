/** push-warm-open: 앱이 떠 있을 때 알림 탭 — SW가 문서 재로드 대신 앱에 메시지로 앱 안 이동을 요청(UI_STATES §3-3 T7). 참고 출처: 일반 관념(SW→페이지 postMessage 라우팅). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPushHandlers,
  OPEN_ACK_TIMEOUT_MS,
  OPEN_MESSAGE_TYPE,
  type OpenChannel,
  type WindowClientLike,
} from '../../src/features/pwa/push-notify.js';
import { PUSH_OPEN_MESSAGE_TYPE } from '../../src/features/layout/push-open-message.js';

const ORIGIN = 'https://app.test';
const CONV = '11111111-1111-4111-8111-111111111111';
const MSG = '22222222-2222-4222-8222-222222222222';
const ROOT = '33333333-3333-4333-8333-333333333333';
const PATH = `/c/${CONV}?thread=${ROOT}#message-${MSG}`;

/** 응답 방식: 'ok' = {ok:true}, 'no' = {ok:false}, 'silent' = 무응답. */
type Reply = 'ok' | 'no' | 'silent';

function setup(reply: Reply | null) {
  let onReply: ((data: unknown) => void) | null = null;
  const port2 = { fake: 'port2' } as unknown as Transferable;
  const close = vi.fn((): void => undefined);
  const channel: OpenChannel = {
    port2,
    listen: (fn) => {
      onReply = fn;
    },
    close,
  };
  const postMessage = vi.fn((_message: unknown, _transfer: Transferable[]) => {
    if (reply === 'ok') onReply?.({ ok: true });
    if (reply === 'no') onReply?.({ ok: false });
  });
  const win: WindowClientLike & { focus: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn> } = {
    url: `${ORIGIN}/c/other`,
    focus: vi.fn(async () => undefined),
    navigate: vi.fn(async () => undefined),
    ...(reply === null ? {} : { postMessage }),
  };
  const clients = { matchAll: vi.fn(async () => [win]), openWindow: vi.fn(async () => null) };
  const h = createPushHandlers({
    showNotification: async () => undefined,
    fetchPreview: async () => null,
    clients,
    origin: ORIGIN,
    messageChannel: () => channel,
  });
  const waits: Promise<unknown>[] = [];
  const click = () => h.onNotificationClick({ notification: { data: { url: PATH }, close: () => undefined }, waitUntil: (p) => void waits.push(p) });
  return { win, clients, postMessage, close, port2, click, waits };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('알림 탭 — 떠 있는 창에는 앱 안 이동 메시지, 응답 없으면 문서 이동 폴백(push-warm-open)', () => {
  it('PWO-AC1 창 있음 + 앱 {ok:true} → focus 1·postMessage 1(type·path·port2 전달)·navigate 0', async () => {
    const { win, clients, postMessage, port2, click, waits } = setup('ok');
    click();
    await Promise.all(waits);
    expect(win.focus).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage.mock.calls[0]).toEqual([{ type: OPEN_MESSAGE_TYPE, path: PATH }, [port2]]);
    expect(OPEN_MESSAGE_TYPE).toBe('oms:open');
    // sw.js는 단일 스크립트라 앱 상수를 값으로 import하지 못한다 — 두 모듈 상수를 직접 비교.
    expect(OPEN_MESSAGE_TYPE).toBe(PUSH_OPEN_MESSAGE_TYPE);
    expect(win.navigate).not.toHaveBeenCalled();
    expect(clients.openWindow).not.toHaveBeenCalled();
  });

  it('PWO-AC2 앱 {ok:false} → 기존 대상으로 navigate 1회', async () => {
    const { win, postMessage, click, waits } = setup('no');
    click();
    await Promise.all(waits);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(win.navigate.mock.calls).toEqual([[`${ORIGIN}${PATH}`]]);
  });

  it('PWO-AC2 무응답 → 1499ms엔 navigate 0, 1500ms에 navigate 1회(OPEN_ACK_TIMEOUT_MS)', async () => {
    vi.useFakeTimers();
    expect(OPEN_ACK_TIMEOUT_MS).toBe(1500);
    const { win, postMessage, close, click, waits } = setup('silent');
    click();
    await vi.advanceTimersByTimeAsync(OPEN_ACK_TIMEOUT_MS - 1);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(win.navigate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all(waits);
    expect(win.navigate.mock.calls).toEqual([[`${ORIGIN}${PATH}`]]);
    expect(close).toHaveBeenCalled();
  });

  it('PWO-AC2 응답 형식 이상({ok:"yes"}·null)은 실패로 보고 navigate 폴백', async () => {
    for (const bad of [{ ok: 'yes' }, null, 'ok']) {
      let onReply: ((data: unknown) => void) | null = null;
      const win = {
        url: `${ORIGIN}/`,
        focus: vi.fn(async () => undefined),
        navigate: vi.fn(async () => undefined),
        postMessage: vi.fn(() => onReply?.(bad)),
      };
      const h = createPushHandlers({
        showNotification: async () => undefined,
        fetchPreview: async () => null,
        clients: { matchAll: async () => [win], openWindow: async () => null },
        origin: ORIGIN,
        messageChannel: () => ({ port2: {} as unknown as Transferable, listen: (fn) => void (onReply = fn), close: () => undefined }),
      });
      const waits: Promise<unknown>[] = [];
      h.onNotificationClick({ notification: { data: { url: PATH }, close: () => undefined }, waitUntil: (p) => void waits.push(p) });
      await Promise.all(waits);
      expect(win.navigate).toHaveBeenCalledTimes(1);
    }
  });

  it('PWO-AC2 postMessage 없는 client → 즉시 navigate(기존 동작)', async () => {
    const { win, click, waits } = setup(null);
    click();
    await Promise.all(waits);
    expect(win.focus).toHaveBeenCalledTimes(1);
    expect(win.navigate.mock.calls).toEqual([[`${ORIGIN}${PATH}`]]);
  });

  it('PWO-AC2 postMessage가 throw하면 navigate 폴백', async () => {
    const { win, postMessage, click, waits } = setup('silent');
    postMessage.mockImplementation(() => {
      throw new Error('detached');
    });
    click();
    await Promise.all(waits);
    expect(win.navigate).toHaveBeenCalledTimes(1);
  });

  it('PWO-AC1 기본 채널(전역 MessageChannel): 넘긴 port2로 {ok:true} 응답 → navigate 0', async () => {
    let transferred: MessagePort | undefined;
    const win = {
      url: `${ORIGIN}/`,
      focus: vi.fn(async () => undefined),
      navigate: vi.fn(async () => undefined),
      postMessage: vi.fn((_message: unknown, transfer: Transferable[]) => {
        transferred = transfer[0] as MessagePort;
        transferred.postMessage({ ok: true });
      }),
    };
    const h = createPushHandlers({
      showNotification: async () => undefined,
      fetchPreview: async () => null,
      clients: { matchAll: async () => [win], openWindow: async () => null },
      origin: ORIGIN,
    });
    const waits: Promise<unknown>[] = [];
    h.onNotificationClick({ notification: { data: { url: PATH }, close: () => undefined }, waitUntil: (p) => void waits.push(p) });
    await Promise.all(waits);
    transferred?.close();
    expect(win.postMessage).toHaveBeenCalledTimes(1);
    expect(win.navigate).not.toHaveBeenCalled();
  });

  it('PWO-AC3 창 없음 → 기존 /?open=…&n=… openWindow, 메시지 없음', async () => {
    const postMessage = vi.fn();
    const clients = { matchAll: vi.fn(async () => []), openWindow: vi.fn(async () => null) };
    const h = createPushHandlers({
      showNotification: async () => undefined,
      fetchPreview: async () => null,
      clients,
      origin: ORIGIN,
      nonce: () => 'k3m9x2a7',
      messageChannel: () => {
        postMessage();
        return { port2: {} as unknown as Transferable, listen: () => undefined, close: () => undefined };
      },
    });
    const waits: Promise<unknown>[] = [];
    h.onNotificationClick({ notification: { data: { url: PATH }, close: () => undefined }, waitUntil: (p) => void waits.push(p) });
    await Promise.all(waits);
    expect(clients.openWindow.mock.calls).toEqual([[`${ORIGIN}/?open=${encodeURIComponent(PATH)}&n=k3m9x2a7`]]);
    expect(postMessage).not.toHaveBeenCalled();
  });
});
