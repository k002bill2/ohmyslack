/** 음성 변환 API: 응답 검증 함수 + 원시 업로드 시간 상한(VOICE_TRANSCRIBE_TIMEOUT_MS). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi, TimeoutError } from '../../src/data/api.js';
import { parseSttStatus, parseTranscript } from '../../src/data/stt.js';

afterEach(() => vi.useRealTimers());

describe('stt 응답 검증', () => {
  it('status: snake_case → camelCase, 형식 위반은 null', () => {
    expect(parseSttStatus({ available: true, max_seconds: 60, max_bytes: 4194304 })).toEqual({ available: true, maxSeconds: 60, maxBytes: 4194304 });
    expect(parseSttStatus({ available: 'yes', max_seconds: 60, max_bytes: 1 })).toBeNull();
    expect(parseSttStatus({ available: true })).toBeNull();
    expect(parseSttStatus(null)).toBeNull();
  });

  it('status: shared 정수 스키마 — 소수 max_seconds·max_bytes 거부, 정수는 통과', () => {
    expect(parseSttStatus({ available: true, max_seconds: 0.5, max_bytes: 4194304 })).toBeNull();
    expect(parseSttStatus({ available: true, max_seconds: 60, max_bytes: 0.5 })).toBeNull();
    expect(parseSttStatus({ available: false, max_seconds: 60, max_bytes: 4194304 })).toEqual({ available: false, maxSeconds: 60, maxBytes: 4194304 });
  });

  it('transcript: text 문자열(빈 문자열 허용), 아니면 null', () => {
    expect(parseTranscript({ text: '안녕' })).toBe('안녕');
    expect(parseTranscript({ text: '' })).toBe('');
    expect(parseTranscript({ text: 1 })).toBeNull();
    expect(parseTranscript({})).toBeNull();
    expect(parseTranscript(null)).toBeNull();
  });
});

describe('createApi upload timeoutMs', () => {
  it('상한을 넘으면 TimeoutError, Content-Type = Blob 형식, CSRF 헤더 포함', async () => {
    vi.useFakeTimers();
    let init: RequestInit | undefined;
    const fetch = vi.fn((_p: string, i?: RequestInit) => {
      init = i;
      return new Promise<Response>(() => undefined);
    });
    const api = createApi({ fetch, onUnauthorized: () => undefined });
    api.setCsrf('tok');
    const p = api.upload('/api/stt', new Blob(['a'], { type: 'audio/mp4' }), 'audio/mp4', { timeoutMs: 35_000 });
    const caught = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(35_000);
    expect(await caught).toBeInstanceOf(TimeoutError);
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('audio/mp4');
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');
    expect(init?.signal?.aborted).toBe(true);
  });

  it('timeoutMs 없는 업로드(첨부)는 기존대로 상한 면제', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => new Promise<Response>(() => undefined));
    const api = createApi({ fetch, onUnauthorized: () => undefined });
    let settled = false;
    void api.upload('/api/attachments', new Blob(['a']), 'image/png').finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);
  });
});
