import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  browserPushEnv,
  PUSH_READY_TIMEOUT_MS,
  PushSettings,
  resetPushMemory,
  type PushEnv,
  type PushManagerLike,
  type PushServerApi,
  type PushSubscriptionLike,
} from '../../src/features/pwa/PushSettings.js';
import { ERROR_COPY, PUSH_SETTINGS_COPY as C } from '../../src/ui/copy.js';

/** CMP-30 실패 단계 분류·재시도(UI_STATES §2-10, COPY_GAPS G-140~G-144). */

const KEY = btoa(String.fromCharCode(4, ...Array.from({ length: 64 }, (_, i) => i))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const SUB_ID = '55555555-5555-4555-8555-555555555555';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Chrome/140 Safari/537.36';

/** data 경계(http-source)가 던지는 모양 — `failure` 필드만 있는 오류. */
const requestError = (failure: object) => Object.assign(new Error('push request failed'), { failure });
const domError = (name: string) => new DOMException('browser detail', name);

function fakeSub(): PushSubscriptionLike & { unsubscribe: ReturnType<typeof vi.fn> } {
  return {
    endpoint: 'https://fcm.googleapis.com/fcm/send/y',
    toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/y', expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: vi.fn(async () => true),
  };
}

function setup(opts: { permission?: NotificationPermission; existing?: PushSubscriptionLike | null } = {}) {
  let permission: NotificationPermission = opts.permission ?? 'default';
  let current: PushSubscriptionLike | null = opts.existing ?? null;
  const manager = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async () => {
      current = fakeSub();
      return current;
    }),
  } satisfies PushManagerLike;
  const env = {
    userAgent: UA,
    standalone: () => false,
    supported: true,
    permission: vi.fn(() => permission),
    requestPermission: vi.fn(async () => {
      if (permission === 'default') permission = 'granted';
      return permission;
    }),
    pushManager: vi.fn(async (): Promise<PushManagerLike> => manager),
  } satisfies PushEnv;
  const server = {
    vapidPublicKey: vi.fn(async (): Promise<string | null> => KEY),
    register: vi.fn(async (_s: unknown) => SUB_ID),
    unregister: vi.fn(async (_id: string) => undefined),
  } satisfies PushServerApi;
  const view = () => render(<PushSettings env={env} server={server} />);
  return { env, server, manager, view, setPermission: (p: NotificationPermission) => (permission = p) };
}

function section(): HTMLElement {
  const el = document.querySelector('section.push-settings');
  if (!(el instanceof HTMLElement)) throw new Error('no section');
  return el;
}

async function expectFailure(op: string, stage: string, lines: readonly string[], code?: string) {
  await waitFor(() => expect(section().getAttribute('data-state')).toBe('failed'));
  expect(section().getAttribute('data-op')).toBe(op);
  expect(section().getAttribute('data-stage')).toBe(stage);
  const alert = screen.getByRole('alert');
  expect([...alert.querySelectorAll('p')].map((p) => p.textContent)).toEqual(code === undefined ? lines : [...lines, C.errorCode(code)]);
  expect(screen.getByRole('button', { name: C.retry })).toBeTruthy();
}

async function clickEnable() {
  fireEvent.click(await screen.findByRole('button', { name: C.enable }));
}

afterEach(() => {
  cleanup();
  resetPushMemory();
  vi.useRealTimers();
});

describe('CMP-30 실패 단계 분류 — 상태 확인(status)', () => {
  it('키 조회 네트워크 실패 → key 단계, 제목 + 네트워크 원인', async () => {
    const t = setup();
    t.server.vapidPublicKey.mockRejectedValueOnce(requestError({ status: 'network' }));
    t.view();
    await expectFailure('status', 'key', [C.failedTitle.status, ERROR_COPY.network]);
  });

  it('키 조회 시간 초과 → 제목 없이 미확인 문장 단독(G-79)', async () => {
    const t = setup();
    t.server.vapidPublicKey.mockRejectedValueOnce(requestError({ status: 'network', timedOut: true }));
    t.view();
    await expectFailure('status', 'key', [C.unconfirmed]);
    expect(screen.queryByText(C.failedTitle.status)).toBeNull();
  });

  it('pushManager() reject → service-worker 단계', async () => {
    const t = setup({ permission: 'granted' });
    t.env.pushManager.mockRejectedValueOnce(new Error('no registration'));
    t.view();
    await expectFailure('status', 'service-worker', [C.failedTitle.status, C.serviceWorker]);
  });

  it('getSubscription reject → push-service 단계 + 오류 코드', async () => {
    const t = setup({ permission: 'granted' });
    t.manager.getSubscription.mockRejectedValueOnce(domError('InvalidStateError'));
    t.view();
    await expectFailure('status', 'push-service', [C.failedTitle.status, C.pushService], 'InvalidStateError');
  });

  it('getSubscription AbortError → 미지원 브라우저 문구', async () => {
    const t = setup({ permission: 'granted' });
    t.manager.getSubscription.mockRejectedValueOnce(domError('AbortError'));
    t.view();
    await expectFailure('status', 'push-service', [C.failedTitle.status, C.pushServiceUnavailable], 'AbortError');
  });

  it('재시도(status)는 권한을 요청하지 않고 상태 확인만 다시 한다(vapid 재조회 1회)', async () => {
    const t = setup();
    t.server.vapidPublicKey.mockRejectedValueOnce(requestError({ status: 503 }));
    t.view();
    await expectFailure('status', 'key', [C.failedTitle.status, ERROR_COPY.server]);
    expect(t.server.vapidPublicKey).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: C.retry }));
    expect(await screen.findByRole('button', { name: C.enable })).toBeTruthy();
    expect(t.env.requestPermission).not.toHaveBeenCalled();
    expect(t.server.vapidPublicKey).toHaveBeenCalledTimes(2);
  });
});

describe('CMP-30 실패 단계 분류 — 켜기(enable)', () => {
  it('등록 POST 500 → server 단계, 제목 + 서버 원인', async () => {
    const t = setup();
    t.server.register.mockRejectedValueOnce(requestError({ status: 500 }));
    t.view();
    await clickEnable();
    await expectFailure('enable', 'server', [C.failedTitle.enable, ERROR_COPY.server]);
  });

  it('등록 POST 시간 초과 → 미확인 문장 단독(G-79)', async () => {
    const t = setup();
    t.server.register.mockRejectedValueOnce(requestError({ status: 'network', timedOut: true }));
    t.view();
    await clickEnable();
    await expectFailure('enable', 'server', [C.unconfirmed]);
  });

  it('subscribe AbortError → push-service 단계 + 「오류 코드: AbortError」, 브라우저 message 원문은 표시하지 않는다', async () => {
    const t = setup();
    t.manager.subscribe.mockRejectedValueOnce(domError('AbortError'));
    t.view();
    await clickEnable();
    await expectFailure('enable', 'push-service', [C.failedTitle.enable, C.pushServiceUnavailable], 'AbortError');
    expect(screen.queryByText(/browser detail/)).toBeNull();
    expect(t.server.register).not.toHaveBeenCalled();
  });

  it('subscribe NotAllowedError + 권한이 실제로 denied → 거부됨 상태', async () => {
    const t = setup();
    t.manager.subscribe.mockImplementationOnce(async () => {
      t.setPermission('denied');
      throw domError('NotAllowedError');
    });
    t.view();
    await clickEnable();
    expect(await screen.findByText(C.denied)).toBeTruthy();
    expect(section().getAttribute('data-state')).toBe('denied');
  });

  it('subscribe NotAllowedError인데 권한은 허용 → push-service 실패', async () => {
    const t = setup();
    t.manager.subscribe.mockRejectedValueOnce(domError('NotAllowedError'));
    t.view();
    await clickEnable();
    await expectFailure('enable', 'push-service', [C.failedTitle.enable, C.pushService], 'NotAllowedError');
  });

  it('서비스 워커 ready가 상한(PUSH_READY_TIMEOUT_MS) 안에 끝나지 않으면 service-worker 단계', async () => {
    const t = setup();
    const ready = new Promise<never>(() => undefined);
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready } });
    try {
      t.env.pushManager.mockImplementation(() => browserPushEnv().pushManager());
      t.view();
      const button = await screen.findByRole('button', { name: C.enable });
      vi.useFakeTimers();
      fireEvent.click(button);
      await vi.advanceTimersByTimeAsync(PUSH_READY_TIMEOUT_MS - 1);
      expect(section().getAttribute('data-state')).toBe('pending');
      await vi.advanceTimersByTimeAsync(1);
      vi.useRealTimers();
      await expectFailure('enable', 'service-worker', [C.failedTitle.enable, C.serviceWorker]);
    } finally {
      Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });

  it('켜기 실패 뒤 재시도는 켜기를 다시 한다(권한 요청 → 등록)', async () => {
    const t = setup();
    t.server.register.mockRejectedValueOnce(requestError({ status: 502 }));
    t.view();
    await clickEnable();
    await expectFailure('enable', 'server', [C.failedTitle.enable, ERROR_COPY.server]);
    fireEvent.click(screen.getByRole('button', { name: C.retry }));
    expect(await screen.findByText(C.subscribed)).toBeTruthy();
    expect(t.env.requestPermission).toHaveBeenCalledTimes(2);
    expect(t.server.register).toHaveBeenCalledTimes(2);
  });
});

describe('CMP-30 실패 단계 분류 — 끄기(disable)', () => {
  it('끄기 중 DELETE 실패 → server 단계, 「알림을 끄지 못했습니다」(등록 실패 문구 아님)', async () => {
    const t = setup({ permission: 'granted', existing: fakeSub() });
    t.server.unregister.mockRejectedValueOnce(requestError({ status: 500 }));
    t.view();
    fireEvent.click(await screen.findByRole('button', { name: C.disable }));
    await expectFailure('disable', 'server', [C.failedTitle.disable, ERROR_COPY.server]);
  });

  it('끄기 중 DELETE 404(이미 해제됨)는 성공으로 보고 unsubscribe를 이어 가며 꺼짐 상태가 된다', async () => {
    const existing = fakeSub();
    const t = setup({ permission: 'granted', existing });
    t.server.unregister.mockRejectedValueOnce(requestError({ status: 404 }));
    t.view();
    fireEvent.click(await screen.findByRole('button', { name: C.disable }));
    expect(await screen.findByRole('button', { name: C.enable })).toBeTruthy();
    expect(existing.unsubscribe).toHaveBeenCalledTimes(1);
    expect(section().getAttribute('data-state')).not.toBe('failed');
  });

  it('끄기 중 unsubscribe AbortError → 미지원 브라우저 문구', async () => {
    const existing = fakeSub();
    existing.unsubscribe.mockRejectedValueOnce(domError('AbortError'));
    const t = setup({ permission: 'granted', existing });
    t.view();
    fireEvent.click(await screen.findByRole('button', { name: C.disable }));
    await expectFailure('disable', 'push-service', [C.failedTitle.disable, C.pushServiceUnavailable], 'AbortError');
  });

  it('끄기 중 unsubscribe 실패 → push-service 단계', async () => {
    const existing = fakeSub();
    existing.unsubscribe.mockRejectedValueOnce(domError('InvalidStateError'));
    const t = setup({ permission: 'granted', existing });
    t.view();
    fireEvent.click(await screen.findByRole('button', { name: C.disable }));
    await expectFailure('disable', 'push-service', [C.failedTitle.disable, C.pushService], 'InvalidStateError');
  });

  it('끄기 실패 뒤 재시도는 끄기를 다시 한다(DELETE 재호출, subscribe·권한 요청 0)', async () => {
    const t = setup({ permission: 'granted', existing: fakeSub() });
    t.server.unregister.mockRejectedValueOnce(requestError({ status: 503 }));
    t.view();
    fireEvent.click(await screen.findByRole('button', { name: C.disable }));
    await expectFailure('disable', 'server', [C.failedTitle.disable, ERROR_COPY.server]);
    fireEvent.click(screen.getByRole('button', { name: C.retry }));
    expect(await screen.findByRole('button', { name: C.enable })).toBeTruthy();
    expect(t.server.unregister).toHaveBeenCalledTimes(2);
    expect(t.manager.subscribe).not.toHaveBeenCalled();
    expect(t.env.requestPermission).not.toHaveBeenCalled();
  });
});

describe('CMP-30 실패 표시', () => {
  it('실패로 바뀌어도 포커스를 옮기지 않는다', async () => {
    const t = setup();
    t.server.register.mockRejectedValueOnce(requestError({ status: 500 }));
    t.view();
    const button = await screen.findByRole('button', { name: C.enable });
    button.focus();
    fireEvent.click(button);
    await expectFailure('enable', 'server', [C.failedTitle.enable, ERROR_COPY.server]);
    expect(screen.getByRole('alert').contains(document.activeElement)).toBe(false);
    expect(document.activeElement === screen.getByRole('button', { name: C.retry })).toBe(false);
  });
});
