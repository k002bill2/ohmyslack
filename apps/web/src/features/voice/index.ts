/** voice 기능 공개 API(CMP-38, U §2-17). 다른 기능 폴더는 이 파일로만 참조한다(B8). */
import './voice.css';

export { VoiceInputButton, VoiceStatusLine } from './VoiceInputButton.js';
export { useVoiceInput, elapsedText, type VoiceInput, type VoiceState, type VoiceTarget } from './use-voice-input.js';
export { VoiceEngineContext, useVoiceEngine } from './context.js';
export { useVoiceSupport, type SttApi } from './support.js';
export { insertTranscript, type InsertResult } from './insert.js';
export { createRecorderEngine, browserMediaEnv, pickMimeType, mediaError, transcribeError, type MediaEnv, type RecorderEngineDeps } from './recorder.js';
export type { VoiceEngine, VoiceError, VoiceHandlers, VoiceSession } from './engine.js';
export { VOICE_MAX_LISTEN_MS, VOICE_MIN_AUDIO_BYTES, VOICE_TRANSCRIBE_TIMEOUT_MS, VOICE_MIME_PREFERENCE } from './constants.js';
