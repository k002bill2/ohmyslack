/** 지원 판정(U §2-17-1, 엔진 B): 계정 준비 뒤 sttStatus 1회, available·마이크 녹음 가능할 때만 엔진. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useVoiceSupport, type MediaEnv } from '../../src/features/voice';

afterEach(cleanup);
const media = (): MediaEnv => ({ getUserMedia: vi.fn(), MediaRecorder: class {} as unknown as typeof MediaRecorder });
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};
const ok = (available: boolean) => vi.fn(async () => ({ ok: true as const, value: { available, maxSeconds: 60, maxBytes: 4_194_304 } }));

describe('useVoiceSupport', () => {
  it('계정 준비 전에는 sttStatus를 부르지 않는다(CSRF 준비 전 호출 금지)', async () => {
    const sttStatus = ok(true);
    const { result, rerender } = renderHook(({ id }: { id: string | undefined }) => useVoiceSupport({ sttStatus, transcribe: vi.fn() }, id, media), { initialProps: { id: undefined as string | undefined } });
    await flush();
    expect(sttStatus).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
    rerender({ id: 'u1' });
    await flush();
    expect(sttStatus).toHaveBeenCalledTimes(1);
    expect(result.current?.kind).toBe('batch');
    rerender({ id: 'u1' });
    await flush();
    expect(sttStatus).toHaveBeenCalledTimes(1);
  });

  it('available=false · 조회 실패 · 녹음 불가 → 미지원(null)', async () => {
    const cases = [
      { sttStatus: ok(false), env: media },
      { sttStatus: vi.fn(async () => ({ ok: false as const, status: 'network' as const })), env: media },
      { sttStatus: ok(true), env: () => null },
    ];
    for (const c of cases) {
      const { result, unmount } = renderHook(() => useVoiceSupport({ sttStatus: c.sttStatus, transcribe: vi.fn() }, 'u1', c.env));
      await flush();
      expect(result.current).toBeNull();
      unmount();
    }
  });
});
