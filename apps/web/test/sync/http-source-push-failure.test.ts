/** CMP-30: push API 실패는 `failure`(ActionFailure)를 담아 던진다 — 화면이 단계별 원인을 고른다(UI_STATES §2-10). */
import { describe, expect, it } from 'vitest';
import { setup } from './fake-server.js';

const SUBSCRIPTION = { endpoint: 'https://fcm.googleapis.com/fcm/send/z', expirationTime: null, keys: { p256dh: 'p', auth: 'a' } };

describe('http-source push 실패 분류', () => {
  it('키 404 = push 비활성 → null(실패 아님)', async () => {
    const { server, ds } = setup();
    server.on('GET /api/push/vapid-public-key', () => ({ status: 404 }));
    await expect(ds.push?.vapidPublicKey()).resolves.toBeNull();
  });

  it('키 503 → failure.status 503', async () => {
    const { server, ds } = setup();
    server.on('GET /api/push/vapid-public-key', () => ({ status: 503 }));
    await expect(ds.push?.vapidPublicKey()).rejects.toMatchObject({ failure: { status: 503 } });
  });

  it('구독 등록 500 → failure.status 500', async () => {
    const { server, ds } = setup();
    await ds.resume();
    server.on('POST /api/push/subscriptions', () => ({ status: 500 }));
    await expect(ds.push?.register(SUBSCRIPTION)).rejects.toMatchObject({ failure: { status: 500 } });
  });

  it('구독 등록 201 계약 위반({}) → 결과 미확인(timedOut) — 서버가 이미 저장했을 수 있다(G-79)', async () => {
    const { server, ds } = setup();
    server.allowWriteContractViolation = true;
    await ds.resume();
    server.on('POST /api/push/subscriptions', () => ({ status: 201, body: {} }));
    const err = await ds.push?.register(SUBSCRIPTION).catch((e: unknown) => e);
    expect((err as { failure?: unknown }).failure).toEqual({ status: 'network', timedOut: true });
  });

  it('키 200 계약 위반({}) → 결과 미확인(timedOut)', async () => {
    const { server, ds } = setup();
    server.allowWriteContractViolation = true;
    server.on('GET /api/push/vapid-public-key', () => ({ status: 200, body: {} }));
    const err = await ds.push?.vapidPublicKey().catch((e: unknown) => e);
    expect((err as { failure?: unknown }).failure).toEqual({ status: 'network', timedOut: true });
  });

  it('요청 본문 불량(endpoint 없음) → 요청이 나가지 않고 일반 실패(timedOut 없음)', async () => {
    const { server, ds } = setup();
    await ds.resume();
    let calls = 0;
    server.on('POST /api/push/subscriptions', () => {
      calls += 1;
      return { status: 201, body: { subscription: { id: 's1' } } };
    });
    const bad = { expirationTime: null, keys: { p256dh: 'p', auth: 'a' } } as unknown as typeof SUBSCRIPTION;
    const err = await ds.push?.register(bad).catch((e: unknown) => e);
    expect((err as { failure?: unknown }).failure).toEqual({ status: 'network' });
    expect(calls).toBe(0);
  });

  it('구독 삭제 502 → failure.status 502', async () => {
    const { server, ds } = setup();
    await ds.resume();
    server.on('DELETE /api/push/subscriptions/s1', () => ({ status: 502 }));
    await expect(ds.push?.unregister('s1')).rejects.toMatchObject({ failure: { status: 502 } });
  });
});
