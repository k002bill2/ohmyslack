import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { prefersNoAutoKeyboard } from '../../ui/no-auto-keyboard.js';
import { VOICE_COPY } from '../../ui/copy.js';
import { prefixedFailureText } from '../spaces/index.js';
import { VOICE_MAX_LISTEN_MS } from './constants.js';
import { useVoiceEngine } from './context.js';
import type { VoiceError, VoiceSession } from './engine.js';
import { insertTranscript } from './insert.js';

/** U §2-17-3 상태 머신. 미지원은 `supported=false`(버튼 없음). 완료는 곧바로 대기로 돌아간다. */
export type VoiceState = 'idle' | 'requesting' | 'listening' | 'transcribing' | 'denied' | 'error';

/** 음성 입력을 받는 입력란(작성기·편집기). */
export interface VoiceTarget {
  readonly area: RefObject<HTMLTextAreaElement | null>;
  readonly getText: () => string;
  /** 초안 갱신(기존 `updateText` 경로). `caret` = 삽입 끝. */
  readonly apply: (next: string, caret: number) => void;
  readonly isComposing: () => boolean;
  /** 멘션 후보 닫기(열려 있으면 시작 전에 닫는다, §2-17-6). */
  readonly closeMention?: () => void;
  /** 편집기 저장 중 — 버튼 `aria-disabled`. */
  readonly disabled?: boolean;
}

export interface VoiceLine {
  readonly text: string;
  readonly error: boolean;
  /** B 듣는 중 경과 시간 `m:ss`(낭독 안 함). */
  readonly elapsed?: string;
}

export interface VoiceInput {
  readonly supported: boolean;
  readonly state: VoiceState;
  /** 입력란 `readOnly`(권한 요청 중·듣는 중·변환 중). */
  readonly locked: boolean;
  readonly disabled: boolean;
  readonly line: VoiceLine | null;
  readonly live: string;
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly toggle: () => void;
  /** Enter·Esc(순위 1.5): 듣는 중·변환 중이면 소비하고 true. */
  readonly handleKey: (key: string) => boolean;
  /** 전송 버튼(듣는 중·변환 중이면 정지만 하고 true). */
  readonly interceptSend: () => boolean;
  readonly onCompositionEnd: () => void;
  /** 입력란 내용 변경 → 오류·거부 상태 줄을 지운다. */
  readonly clearError: () => void;
}

type StopReason = 'button' | 'enter' | 'escape' | 'hidden' | 'max';

/** 한 화면에 듣는 입력창은 하나 — 다른 입력창에서 시작하면 앞 세션을 정상 정지한다(§2-17-3). */
let activeStop: (() => void) | null = null;

const errorText = (e: VoiceError): string => {
  if (e.kind === 'denied') return VOICE_COPY.denied;
  if (e.kind === 'no-mic') return VOICE_COPY.noMic;
  if (e.kind === 'timeout') return VOICE_COPY.timeout;
  if (e.kind === 'no-audio') return VOICE_COPY.noAudio;
  if (e.kind === 'unsupported-media') return VOICE_COPY.unsupportedMedia;
  if (e.kind === 'failed') return prefixedFailureText(VOICE_COPY.failed, VOICE_COPY.timeout, e.failure);
  return VOICE_COPY.unknown;
};

export const elapsedText = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export function useVoiceInput(target: VoiceTarget): VoiceInput {
  const engine = useVoiceEngine();
  const [state, setState] = useState<VoiceState>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [live, setLive] = useState('');
  const [seconds, setSeconds] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const session = useRef<VoiceSession | null>(null);
  const anchor = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  /** anchor를 잡은 시점의 초안 — 다르면 anchor 선택 영역을 믿지 않는다(선택 밖 글자 삭제 방지). */
  const anchorText = useRef('');
  const inserted = useRef(0);
  const pendingStart = useRef(false);
  const pendingFocus = useRef<number | null>(null);
  const touched = useRef(false);
  const timers = useRef<{ tick?: ReturnType<typeof setInterval>; max?: ReturnType<typeof setTimeout> }>({});
  const targetRef = useRef(target);
  targetRef.current = target;
  const stopRef = useRef<(reason: StopReason) => void>(() => undefined);

  const clearTimers = () => {
    clearInterval(timers.current.tick);
    clearTimeout(timers.current.max);
    timers.current = {};
  };
  const end = (next: VoiceState, message = '') => {
    clearTimers();
    session.current = null;
    if (activeStop === stopActive) activeStop = null;
    setErrorMsg(message);
    // 오류·거부는 상태 줄 role=alert가 1회 낭독한다: polite 영역의 직전 진행 안내(「변환 중…」 등)를 비워 남기지 않는다(U §2-17-11).
    if (next === 'error' || next === 'denied') setLive('');
    setState(next);
  };
  const stopActive = useRef(() => stopRef.current('button')).current;

  // 입력란에 포커스가 한 번이라도 있었는가 — 없으면 초안 끝에 넣는다(§2-17-4).
  useEffect(() => {
    const el = target.area.current;
    if (el === null) return undefined;
    const onFocus = () => (touched.current = true);
    if (document.activeElement === el) touched.current = true;
    el.addEventListener('focus', onFocus);
    return () => el.removeEventListener('focus', onFocus);
  }, [target.area]);

  useLayoutEffect(() => {
    const caret = pendingFocus.current;
    if (caret === null) return;
    pendingFocus.current = null;
    if (prefersNoAutoKeyboard()) buttonRef.current?.focus();
    else {
      target.area.current?.focus();
      target.area.current?.setSelectionRange(caret, caret);
    }
  });

  const begin = () => {
    if (engine === null) return;
    activeStop?.();
    const t = targetRef.current;
    t.closeMention?.();
    const el = t.area.current;
    const text = t.getText();
    anchor.current = touched.current && el !== null ? { start: el.selectionStart, end: el.selectionEnd } : { start: text.length, end: text.length };
    anchorText.current = text;
    inserted.current = 0;
    if (el !== null && document.activeElement === el) buttonRef.current?.focus();
    setErrorMsg('');
    setLive('');
    setSeconds(0);
    setState('requesting');
    activeStop = stopActive;
    let ended = false;
    session.current = engine.start({
      onListening: () => {
        if (ended) return;
        setState('listening');
        setLive(VOICE_COPY.listeningAnnounce);
        timers.current.tick = setInterval(() => setSeconds((s) => s + 1), 1000);
        timers.current.max = setTimeout(() => stopRef.current('max'), VOICE_MAX_LISTEN_MS);
      },
      onTranscribing: () => {
        if (ended) return;
        clearTimers();
        setState('transcribing');
        setLive(VOICE_COPY.transcribing);
      },
      onFinal: (piece) => {
        if (ended) return;
        const cur = targetRef.current;
        const now = cur.getText();
        if (now !== anchorText.current) {
          // 잠금 중 다른 경로로 초안이 바뀌었다 → 시작 선택 영역 교체 대신 현재 캐럿(없으면 끝)에 넣는다.
          const caret = cur.area.current?.selectionEnd ?? now.length;
          anchor.current = { start: caret, end: caret };
        }
        const r = insertTranscript(now, anchor.current.start, anchor.current.end, piece);
        if (r.text === now) return;
        inserted.current += 1;
        anchor.current = { start: r.caret, end: r.caret };
        anchorText.current = r.text;
        cur.apply(r.text, r.caret);
      },
      onError: (e) => {
        if (ended) return;
        ended = true;
        end(e.kind === 'denied' ? 'denied' : 'error', errorText(e));
      },
      onEnd: () => {
        if (ended) return;
        ended = true;
        if (inserted.current === 0) {
          end('error', VOICE_COPY.noSpeech);
          return;
        }
        setLive(VOICE_COPY.inserted);
        pendingFocus.current = anchor.current.start;
        end('idle');
      },
    });
    // abort 경로에서 이후 이벤트를 막는다.
    const s = session.current;
    session.current = {
      stop: () => s.stop(),
      abort: () => {
        ended = true;
        s.abort();
      },
    };
  };

  const stop = (reason: StopReason) => {
    const s = session.current;
    if (s === null) return;
    if (reason === 'enter') setLive(VOICE_COPY.stoppedBeforeSend);
    if (reason === 'max') setLive(VOICE_COPY.maxDuration);
    clearTimers();
    s.stop();
  };
  stopRef.current = stop;

  const abort = (message = '') => {
    session.current?.abort();
    end('idle');
    if (message !== '') setLive(message);
  };

  // 페이지 숨김 → 정상 정지(백그라운드에서 마이크를 쓰지 않는다).
  const active = state === 'requesting' || state === 'listening';
  useEffect(() => {
    if (!active) return undefined;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stopRef.current('hidden');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [active]);

  // 언마운트(대화 전환·스레드 닫기·편집 취소) → 중단. 늦은 결과는 어느 초안에도 넣지 않는다(VOICE-AC-07).
  useEffect(
    () => () => {
      session.current?.abort();
      session.current = null;
      clearTimers();
      if (activeStop === stopActive) activeStop = null;
    },
    // 언마운트 1회.
    [],
  );

  const disabled = target.disabled === true;
  const toggle = () => {
    if (disabled || state === 'transcribing') return;
    if (state === 'requesting') return abort();
    if (state === 'listening') return stop('button');
    if (targetRef.current.isComposing()) {
      pendingStart.current = true;
      return;
    }
    begin();
  };

  const handleKey = (key: string): boolean => {
    if (key !== 'Enter' && key !== 'Escape') return false;
    if (state === 'listening' || state === 'requesting') {
      if (state === 'requesting' && key === 'Escape') abort();
      else stop(key === 'Enter' ? 'enter' : 'escape');
      return true;
    }
    if (state === 'transcribing') {
      if (key === 'Escape') abort(VOICE_COPY.canceled);
      else setLive(VOICE_COPY.stoppedBeforeSend);
      return true;
    }
    return false;
  };

  const locked = state === 'requesting' || state === 'listening' || state === 'transcribing';
  const line: VoiceLine | null =
    state === 'requesting'
      ? { text: VOICE_COPY.requesting, error: false }
      : state === 'listening'
        ? { text: VOICE_COPY.listening, error: false, elapsed: elapsedText(seconds) }
        : state === 'transcribing'
          ? { text: VOICE_COPY.transcribing, error: false }
          : errorMsg !== ''
            ? { text: errorMsg, error: true }
            : null;

  return {
    supported: engine !== null,
    state,
    locked,
    disabled,
    line,
    live,
    buttonRef,
    toggle,
    handleKey,
    interceptSend: () => {
      if (!locked) return false;
      handleKey('Enter');
      return true;
    },
    onCompositionEnd: () => {
      if (!pendingStart.current) return;
      pendingStart.current = false;
      begin();
    },
    clearError: () => {
      if (errorMsg === '') return;
      setErrorMsg('');
      if (state === 'error' || state === 'denied') setState('idle');
    },
  };
}
