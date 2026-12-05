import type { ActionFailure } from '../../data/index.js';

/**
 * 음성 엔진 어댑터(U §2-17 구조). A(스트리밍: interim·final 여러 번)·B(일괄: 변환 중 → final 1번) 모두 이 인터페이스로 감싼다.
 * 구현체는 B(서버 로컬 변환, `recorder.ts`) 하나. 엔진은 시간 상한·문구를 모른다 — 상태 머신(`use-voice-input.ts`)이 정한다.
 */
export type VoiceError =
  | { readonly kind: 'denied' }
  | { readonly kind: 'no-mic' }
  | { readonly kind: 'timeout' }
  /** 녹음 Blob이 `VOICE_MIN_AUDIO_BYTES` 미만(트랙 무음·다른 앱 점유) — 업로드하지 않는다. */
  | { readonly kind: 'no-audio' }
  /** 서버 415 `stt_unsupported_media` — 녹음 형식을 처리하지 못함. */
  | { readonly kind: 'unsupported-media' }
  | { readonly kind: 'failed'; readonly failure: ActionFailure }
  | { readonly kind: 'unknown' };

export interface VoiceHandlers {
  /** 마이크가 켜지고 듣기 시작함. */
  readonly onListening: () => void;
  /** A만: 미확정 텍스트(입력란에 넣지 않는다). */
  readonly onInterim?: (text: string) => void;
  /** B만: 녹음 끝, 변환 요청 중. */
  readonly onTranscribing?: () => void;
  /** 확정 텍스트 조각(B는 1번, 빈 문자열 가능). */
  readonly onFinal: (text: string) => void;
  readonly onError: (error: VoiceError) => void;
  /** 정상 끝(마지막 final 뒤). 오류·abort 뒤에는 부르지 않는다. */
  readonly onEnd: () => void;
}

export interface VoiceSession {
  /** 정상 정지 — 받은 것은 넣는다(B: 녹음 끝 → 변환). */
  stop(): void;
  /** 중단 — 녹음·진행 중 변환을 버리고 이후 이벤트를 내지 않는다. */
  abort(): void;
}

export interface VoiceEngine {
  readonly kind: 'stream' | 'batch';
  start(handlers: VoiceHandlers): VoiceSession;
}
