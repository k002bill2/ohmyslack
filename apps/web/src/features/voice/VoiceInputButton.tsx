import type { KeyboardEvent } from 'react';
import { VOICE_COPY } from '../../ui/copy.js';
import type { VoiceInput } from './use-voice-input.js';

/** Lucide `mic`(ISC) — 24 격자 경로 원문, 16px 렌더(ASSETS §9). */
function MicGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 19v3" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        <rect x="9" y="2" width="6" height="13" rx="3" />
      </g>
    </svg>
  );
}

/** Lucide `square`(ISC) — 듣는 중 정지 글리프, 채움. */
function SquareGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <rect width="18" height="18" x="3" y="3" rx="2" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * CMP-38 음성 입력 토글 버튼 + 진행 안내 live 노드(U §2-17-2·§2-17-11). 미지원이면 렌더하지 않는다.
 * 접근 이름은 상태와 무관하게 「음성 입력」(G-107), 상태는 `aria-pressed`가 말한다. 단축키 없음(§2-17-8).
 */
export function VoiceInputButton({ voice }: { readonly voice: VoiceInput }) {
  if (!voice.supported) return null;
  const { state } = voice;
  const pressed = state === 'requesting' || state === 'listening';
  const busy = state === 'requesting' || state === 'transcribing';
  const inactive = state === 'transcribing' || voice.disabled;
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    // Esc는 음성만 멈춘다(스레드 패널·편집기 Esc보다 먼저). Enter는 버튼 기본 동작(토글)에 맡긴다.
    if (e.key === 'Escape' && voice.handleKey('Escape')) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  return (
    <>
      <button
        ref={voice.buttonRef}
        type="button"
        className="composer-tool composer-voice"
        aria-label={VOICE_COPY.button}
        title={VOICE_COPY.button}
        aria-pressed={pressed}
        {...(busy ? { 'aria-busy': true } : {})}
        {...(inactive ? { 'aria-disabled': true } : {})}
        data-voice={state}
        onClick={voice.toggle}
        onKeyDown={onKeyDown}
      >
        {state === 'listening' ? <SquareGlyph /> : <MicGlyph />}
      </button>
      <span className="visually-hidden" aria-live="polite">
        {voice.live}
      </span>
    </>
  );
}

/** 상태 줄(권한 요청 중·듣는 중·변환 중·오류만). 오류·거부는 `role="alert"`로 1회 알린다. */
export function VoiceStatusLine({ voice }: { readonly voice: VoiceInput }) {
  const { line } = voice;
  if (!voice.supported || line === null) return null;
  return (
    <p className="composer-voice-line" {...(line.error ? { role: 'alert', 'data-error': 'true' } : {})}>
      {line.text}
      {line.elapsed !== undefined && <span aria-hidden="true"> {line.elapsed}</span>}
    </p>
  );
}
