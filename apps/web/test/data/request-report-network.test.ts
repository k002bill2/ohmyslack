/** FR-SYNC-07 · FR-MSG-14 요청 옵션 reportNetwork:false — 보조 조회는 끊김 판정(UI_STATES C6·C7)에 알리지 않는다(unreads-storm). 참고 출처: 일반 관념. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi, HttpStatusError, NetworkError, REQUEST_TIMEOUT_MS, TimeoutError, type FetchLike } from '../../src/data/api.js';

afterEach(() => {
  vi.useRealTimers();
});

const status = (code: number): FetchLike => async () => new Response(JSON.stringify({ ok: 1 }), { status: code });

describe('FR-SYNC-07 reportNetwork:false', () => {
  it.each<[string, FetchLike, unknown]>([
    ['네트워크 오류', async () => Promise.reject(new TypeError('Failed to fetch')), NetworkError],
    ['502', status(502), HttpStatusError],
    ['503', status(503), HttpStatusError],
    ['504', status(504), HttpStatusError],
    ['500', status(500), HttpStatusError],
  ])('%s: 실패는 그대로 던지고 onNetwork는 0회', async (_name, fetch, kind) => {
    const onNetwork = vi.fn();
    const api = createApi({ fetch, onUnauthorized: () => undefined, onNetwork });
    const error = await api.get('/api/x', { reportNetwork: false }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(kind as new () => Error);
    expect(onNetwork).not.toHaveBeenCalled();
  });

  it('성공(200)도 onNetwork 0회 — 기본 요청은 그대로 알린다', async () => {
    const onNetwork = vi.fn();
    const api = createApi({ fetch: status(200), onUnauthorized: () => undefined, onNetwork });
    await api.get('/api/x', { reportNetwork: false });
    expect(onNetwork).not.toHaveBeenCalled();
    await api.get('/api/x');
    expect(onNetwork.mock.calls).toEqual([[true]]);
  });

  it('시간 초과도 onNetwork 0회(TimeoutError는 그대로)', async () => {
    vi.useFakeTimers();
    const onNetwork = vi.fn();
    const fetch: FetchLike = () => new Promise<Response>(() => undefined);
    const api = createApi({ fetch, onUnauthorized: () => undefined, onNetwork });
    const result = api.get('/api/x', { reportNetwork: false }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(await result).toBeInstanceOf(TimeoutError);
    expect(onNetwork).not.toHaveBeenCalled();
  });

  it('401은 알림 없이도 세션 종료(onUnauthorized)를 알린다', async () => {
    const onNetwork = vi.fn();
    const onUnauthorized = vi.fn();
    const api = createApi({ fetch: status(401), onUnauthorized, onNetwork });
    await api.get('/api/x', { reportNetwork: false }).catch(() => undefined);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onNetwork).not.toHaveBeenCalled();
  });
});
