import type { ActionResult, TranscribeOptions } from '../../data/index.js';
import { VOICE_MIME_PREFERENCE, VOICE_MIN_AUDIO_BYTES, VOICE_TRANSCRIBE_TIMEOUT_MS } from './constants.js';
import type { VoiceEngine, VoiceError, VoiceHandlers, VoiceSession } from './engine.js';

/**
 * 엔진 B 어댑터 — 마이크 녹음(MediaRecorder) → 정지 → `POST /api/stt` 변환. 참고 출처: MDN MediaRecorder·getUserMedia.
 * 모든 끝(정지·오류·abort)에서 트랙을 `stop()`해 마이크 표시를 끈다. 오디오는 메모리에만 있다가 버린다(B7).
 */
export interface MediaEnv {
  readonly getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  readonly MediaRecorder: typeof MediaRecorder;
}

export interface RecorderEngineDeps {
  readonly transcribe: (audio: Blob, options: TranscribeOptions) => Promise<ActionResult<string>>;
  /** 서버 `max_bytes` — 넘으면 업로드하지 않고 「그 밖」 오류. */
  readonly maxBytes: number;
  readonly media: MediaEnv;
}

/** 브라우저 마이크 녹음 환경(없으면 null — 미지원). */
export function browserMediaEnv(): MediaEnv | null {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return null;
  const devices = navigator.mediaDevices as MediaDevices | undefined;
  if (devices?.getUserMedia === undefined || typeof window.MediaRecorder !== 'function') return null;
  return { getUserMedia: (c) => devices.getUserMedia(c), MediaRecorder: window.MediaRecorder };
}

/** 선택 순서대로 지원되는 첫 형식(없으면 undefined = 브라우저 기본). */
export function pickMimeType(Recorder: Pick<typeof MediaRecorder, 'isTypeSupported'>): string | undefined {
  if (typeof Recorder.isTypeSupported !== 'function') return undefined;
  return VOICE_MIME_PREFERENCE.find((t) => Recorder.isTypeSupported(t));
}

/** getUserMedia 거절 → 오류 종류. */
export function mediaError(e: unknown): VoiceError {
  const name = typeof e === 'object' && e !== null && 'name' in e ? String((e as { name: unknown }).name) : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return { kind: 'denied' };
  if (name === 'NotFoundError' || name === 'NotReadableError' || name === 'OverconstrainedError') return { kind: 'no-mic' };
  return { kind: 'unknown' };
}

/** 변환 실패 → 오류 종류(U §2-17-3 서버 코드 매핑 표). */
export function transcribeError(r: Extract<ActionResult<string>, { ok: false }>): VoiceError {
  if (r.status === 'network') return r.timedOut === true ? { kind: 'timeout' } : { kind: 'failed', failure: r };
  if (r.status === 504) return { kind: 'timeout' };
  if (r.status === 429 || r.status >= 500) return { kind: 'failed', failure: r };
  if (r.status === 415) return { kind: 'unsupported-media' };
  return { kind: 'unknown' };
}

export function createRecorderEngine(deps: RecorderEngineDeps): VoiceEngine {
  const start = (h: VoiceHandlers): VoiceSession => {
    let done = false;
    let stopRequested = false;
    let stream: MediaStream | null = null;
    let recorder: MediaRecorder | null = null;
    const chunks: Blob[] = [];
    const upload = new AbortController();
    const release = () => {
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    };
    const fail = (e: VoiceError) => {
      if (done) return;
      done = true;
      release();
      h.onError(e);
    };
    const finish = async (type: string) => {
      release();
      if (done) return;
      const blob = new Blob(chunks, type === '' ? {} : { type });
      if (blob.size > deps.maxBytes) return fail({ kind: 'unknown' });
      if (blob.size < VOICE_MIN_AUDIO_BYTES) return fail({ kind: 'no-audio' });
      h.onTranscribing?.();
      const r = await deps.transcribe(blob, { signal: upload.signal, timeoutMs: VOICE_TRANSCRIBE_TIMEOUT_MS });
      if (done) return;
      if (!r.ok) return fail(transcribeError(r));
      done = true;
      h.onFinal(r.value);
      h.onEnd();
    };
    deps.media.getUserMedia({ audio: true }).then(
      (s) => {
        stream = s;
        if (done) return release();
        try {
          const mimeType = pickMimeType(deps.media.MediaRecorder);
          const rec = new deps.media.MediaRecorder(s, mimeType === undefined ? undefined : { mimeType });
          recorder = rec;
          rec.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };
          rec.onstop = () => void finish(rec.mimeType || (mimeType ?? ''));
          rec.start();
        } catch {
          return fail({ kind: 'unknown' });
        }
        if (stopRequested) recorder?.stop();
        else h.onListening();
      },
      (e: unknown) => fail(mediaError(e)),
    );
    return {
      stop() {
        if (done) return;
        if (recorder === null) {
          stopRequested = true;
          return;
        }
        if (recorder.state !== 'inactive') recorder.stop();
      },
      abort() {
        done = true;
        upload.abort();
        if (recorder !== null && recorder.state !== 'inactive') recorder.stop();
        release();
      },
    };
  };
  return { kind: 'batch', start };
}
