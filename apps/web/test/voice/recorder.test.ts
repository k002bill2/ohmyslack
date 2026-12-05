/** 엔진 B 어댑터(MediaRecorder → POST /api/stt). getUserMedia·MediaRecorder는 가짜 구현 주입. 참고 출처: MDN MediaRecorder. */
import { describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '../../src/data';
import { VOICE_MIN_AUDIO_BYTES, VOICE_TRANSCRIBE_TIMEOUT_MS, createRecorderEngine, mediaError, pickMimeType, transcribeError, type MediaEnv, type VoiceHandlers } from '../../src/features/voice';

const flush = () => new Promise((r) => setTimeout(r, 0));

function fakeMedia(opts: { supported?: readonly string[]; reject?: unknown; chunk?: Blob } = {}) {
  const tracks = [{ stop: vi.fn() }];
  const stream = { getTracks: () => tracks } as unknown as MediaStream;
  const created: { mimeType?: string }[] = [];
  class FakeRecorder {
    static isTypeSupported = (t: string) => (opts.supported ?? []).includes(t);
    state: 'inactive' | 'recording' = 'inactive';
    mimeType: string;
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    constructor(_s: MediaStream, o?: { mimeType?: string }) {
      this.mimeType = o?.mimeType ?? '';
      created.push(o ?? {});
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: opts.chunk ?? new Blob(['a'.repeat(VOICE_MIN_AUDIO_BYTES)], { type: this.mimeType }) });
      this.onstop?.();
    }
  }
  const media: MediaEnv = {
    getUserMedia: vi.fn(() => (opts.reject === undefined ? Promise.resolve(stream) : Promise.reject(opts.reject))),
    MediaRecorder: FakeRecorder as unknown as typeof MediaRecorder,
  };
  return { media, tracks, created };
}

function handlers() {
  const log: string[] = [];
  const h: VoiceHandlers = {
    onListening: () => log.push('listening'),
    onTranscribing: () => log.push('transcribing'),
    onFinal: (t) => log.push(`final:${t}`),
    onError: (e) => log.push(`error:${e.kind}`),
    onEnd: () => log.push('end'),
  };
  return { h, log };
}

describe('recorder engine (B)', () => {
  it('형식 선택 순서: webm;opus → mp4 → webm → 기본', () => {
    expect(pickMimeType({ isTypeSupported: (t: string) => t === 'audio/mp4' || t === 'audio/webm' })).toBe('audio/mp4');
    expect(pickMimeType({ isTypeSupported: () => true })).toBe('audio/webm;codecs=opus');
    expect(pickMimeType({ isTypeSupported: () => false })).toBeUndefined();
  });

  it('정지 → 변환 중 → final → end, 트랙 stop, Blob 형식 그대로·시간 상한 전달', async () => {
    const { media, tracks } = fakeMedia({ supported: ['audio/mp4'] });
    const transcribe = vi.fn(async (_b: Blob, _o: unknown): Promise<ActionResult<string>> => ({ ok: true, value: '안녕' }));
    const engine = createRecorderEngine({ transcribe, maxBytes: 1_000_000, media });
    const { h, log } = handlers();
    const s = engine.start(h);
    await flush();
    expect(log).toEqual(['listening']);
    s.stop();
    await flush();
    expect(tracks[0]?.stop).toHaveBeenCalled();
    expect(log).toEqual(['listening', 'transcribing', 'final:안녕', 'end']);
    const [blob, options] = transcribe.mock.calls[0] ?? [];
    expect(blob?.type).toBe('audio/mp4');
    expect(options).toMatchObject({ timeoutMs: VOICE_TRANSCRIBE_TIMEOUT_MS });
  });

  it('max_bytes 초과면 업로드하지 않고 그 밖 오류', async () => {
    const { media } = fakeMedia({ chunk: new Blob(['x'.repeat(50)]) });
    const transcribe = vi.fn();
    const { h, log } = handlers();
    const s = createRecorderEngine({ transcribe, maxBytes: 10, media }).start(h);
    await flush();
    s.stop();
    await flush();
    expect(transcribe).not.toHaveBeenCalled();
    expect(log).toEqual(['listening', 'error:unknown']);
  });

  it.each([
    ['5바이트(헤더만, iOS 무음 실측)', new Blob(['abcde'], { type: 'audio/webm; codecs=' })],
    ['0바이트', new Blob([])],
    ['상한 바로 아래', new Blob(['a'.repeat(VOICE_MIN_AUDIO_BYTES - 1)])],
  ])('소리 없는 녹음(%s)은 업로드하지 않고 no-audio, 트랙 stop', async (_name, chunk) => {
    const { media, tracks } = fakeMedia({ chunk });
    const transcribe = vi.fn();
    const { h, log } = handlers();
    const s = createRecorderEngine({ transcribe, maxBytes: 1_000_000, media }).start(h);
    await flush();
    s.stop();
    await flush();
    expect(transcribe).not.toHaveBeenCalled();
    expect(log).toEqual(['listening', 'error:no-audio']);
    expect(tracks[0]?.stop).toHaveBeenCalled();
  });

  it('abort: 늦게 온 결과는 내지 않고 업로드 signal 취소, 트랙 stop', async () => {
    const { media, tracks } = fakeMedia();
    let resolve: (r: ActionResult<string>) => void = () => undefined;
    let signal: AbortSignal | undefined;
    const transcribe = vi.fn((_b: Blob, o: { signal?: AbortSignal }) => {
      signal = o.signal;
      return new Promise<ActionResult<string>>((r) => (resolve = r));
    });
    const { h, log } = handlers();
    const s = createRecorderEngine({ transcribe, maxBytes: 1_000_000, media }).start(h);
    await flush();
    s.stop();
    await flush();
    s.abort();
    expect(signal?.aborted).toBe(true);
    resolve({ ok: true, value: '늦은 결과' });
    await flush();
    expect(log).toEqual(['listening', 'transcribing']);
    expect(tracks[0]?.stop).toHaveBeenCalled();
  });

  it('권한 거부·마이크 없음', async () => {
    for (const [name, kind] of [['NotAllowedError', 'denied'], ['NotFoundError', 'no-mic'], ['NotReadableError', 'no-mic'], ['TypeError', 'unknown']] as const) {
      const { media } = fakeMedia({ reject: { name } });
      const { h, log } = handlers();
      createRecorderEngine({ transcribe: vi.fn(), maxBytes: 1, media }).start(h);
      await flush();
      expect(log).toEqual([`error:${kind}`]);
      expect(mediaError({ name }).kind).toBe(kind);
    }
  });

  it('서버 오류 코드 → 오류 종류(U §2-17-3 매핑 표)', () => {
    expect(transcribeError({ ok: false, status: 'network' }).kind).toBe('failed');
    expect(transcribeError({ ok: false, status: 'network', timedOut: true }).kind).toBe('timeout');
    expect(transcribeError({ ok: false, status: 504, code: 'stt_timeout' }).kind).toBe('timeout');
    expect(transcribeError({ ok: false, status: 503, code: 'stt_busy' }).kind).toBe('failed');
    expect(transcribeError({ ok: false, status: 503, code: 'stt_unavailable' }).kind).toBe('failed');
    expect(transcribeError({ ok: false, status: 500, code: 'stt_failed' }).kind).toBe('failed');
    expect(transcribeError({ ok: false, status: 429, code: 'stt_rate_limited' }).kind).toBe('failed');
    expect(transcribeError({ ok: false, status: 413, code: 'stt_too_large' }).kind).toBe('unknown');
    expect(transcribeError({ ok: false, status: 415, code: 'stt_unsupported_media' }).kind).toBe('unsupported-media');
    expect(transcribeError({ ok: false, status: 400, code: 'invalid_request' }).kind).toBe('unknown');
  });
});
