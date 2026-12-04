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

  it('구독 삭제 502 → failure.status 502', async () => {
    const { server, ds } = setup();
    await ds.resume();
    server.on('DELETE /api/push/subscriptions/s1', () => ({ status: 502 }));
    await expect(ds.push?.unregister('s1')).rejects.toMatchObject({ failure: { status: 502 } });
  });
});
