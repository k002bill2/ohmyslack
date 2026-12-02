import { describe, expect, it } from 'vitest';
import { createRealtimeClient, type SocketLike } from '../../src/data/realtime';

/** SEC-r1 권고: saved.changed는 shared zod 스키마로 검증하고 형식이 틀리면 버린다. 참고 출처: 일반 관념. */
describe('웹 실시간 — saved.changed 검증', () => {
  it('형식 오류 saved.changed 프레임은 onFrame에 넘기지 않고, 올바른 프레임은 넘긴다', () => {
    let socket: SocketLike | undefined;
    const frames: unknown[] = [];
    const client = createRealtimeClient({
      url: 'ws://test/ws',
      createSocket: () => {
        socket = { onopen: null, onclose: null, onmessage: null, onerror: null, readyState: 1, send: () => undefined, close: () => undefined };
        return socket;
      },
      onFrame: (f) => frames.push(f),
      onOpen: () => undefined,
      onClose: () => undefined,
      setTimer: () => undefined,
      clearTimer: () => undefined,
    });
    client.start();
    const good = { type: 'saved.changed', message_id: '00000000-0000-4000-8000-000000000001', saved: true, saved_at: '2026-12-02T00:00:00.000Z' };
    for (const bad of [
      { ...good, message_id: 'not-a-uuid' },
      { ...good, saved: 'yes' },
      { type: 'saved.changed', message_id: good.message_id },
    ]) {
      socket?.onmessage?.({ data: JSON.stringify(bad) });
    }
    expect(frames).toEqual([]);
    socket?.onmessage?.({ data: JSON.stringify(good) });
    expect(frames).toEqual([good]);
  });
});
