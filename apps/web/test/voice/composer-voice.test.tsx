/**
 * CMP-38 음성 입력 — 작성기 연결(U §2-17, VOICE-AC-01~03·05~11). 엔진은 모의 어댑터(A 스트리밍·B 일괄)를 주입한다.
 * 참고 출처: 일반 관념(받아쓰기 버튼), MDN MediaRecorder·getUserMedia.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Composer, createDraftStore, type DraftStore } from '../../src/features/conversation';
import { VOICE_MAX_LISTEN_MS, VoiceEngineContext, type VoiceEngine, type VoiceHandlers } from '../../src/features/voice';
import { COMPOSER_COPY, ERROR_COPY, VOICE_COPY } from '../../src/ui/copy.js';
import { installViewport, setCoarsePointer } from '../helpers/viewport.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => installViewport(1280));

function fakeEngine(kind: 'stream' | 'batch' = 'batch') {
  const calls = { start: 0, stop: 0, abort: 0 };
  let h: VoiceHandlers | null = null;
  const engine: VoiceEngine = {
    kind,
    start(handlers) {
      calls.start += 1;
      h = handlers;
      return { stop: () => (calls.stop += 1), abort: () => (calls.abort += 1) };
    },
  };
  const emit = (fn: (h: VoiceHandlers) => void) => act(() => fn(h as unknown as VoiceHandlers));
  return { engine, calls, emit };
}

const LABEL = '메시지 입력';
function renderComposer(engine: VoiceEngine | null, opts: { initial?: string; onSend?: () => void; upload?: boolean; mentions?: boolean } = {}) {
  const store: DraftStore = createDraftStore();
  if (opts.initial !== undefined) store.set('c1', opts.initial);
  const onSend = vi.fn(opts.onSend ?? (() => undefined));
  const ui = (
    <VoiceEngineContext.Provider value={engine}>
      <Composer
        label={LABEL}
        onSend={onSend}
        draft={{ store, key: 'c1' }}
        {...(opts.upload === true ? { onUpload: async () => ({ ok: false as const, status: 'network' as const }) } : {})}
        {...(opts.mentions === true ? { mentions: { candidates: [{ id: 'u2', displayName: '홍길동' }] } } : {})}
      />
    </VoiceEngineContext.Provider>
  );
  const r = render(ui);
  return { ...r, store, onSend, area: () => screen.getByRole('textbox', { name: LABEL }) as HTMLTextAreaElement };
}
const voiceButton = () => screen.getByRole('button', { name: VOICE_COPY.button });
const live = () => voiceButton().nextElementSibling as HTMLElement;

describe('VOICE-AC-01 지원 판정·버튼 위치', () => {
  it('미지원(엔진 없음) → 음성 버튼 0개', () => {
    renderComposer(null, { upload: true, mentions: true });
    expect(screen.queryByRole('button', { name: VOICE_COPY.button })).toBeNull();
  });

  it('지원 → 도구 줄 순서 멘션 → 첨부 → 음성 → 전송', () => {
    const { container } = renderComposer(fakeEngine().engine, { upload: true, mentions: true });
    const names = Array.from(container.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'));
    const order = [COMPOSER_COPY.mentionButton, VOICE_COPY.button, '전송'].map((n) => names.indexOf(n));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const voiceIdx = names.indexOf(VOICE_COPY.button);
    // 첨부 버튼(멘션 뒤 다음 도구)이 음성 앞에 있다.
    expect(names.slice(names.indexOf(COMPOSER_COPY.mentionButton) + 1, voiceIdx).length).toBeGreaterThan(0);
  });
});

describe('VOICE-AC-02·03 상태 머신 (B 일괄형)', () => {
  it('FR-MSG-13 음성 입력 — 변환 텍스트를 캐럿 위치에 삽입한다', () => {
    const { engine, emit } = fakeEngine('batch');
    const { area, store } = renderComposer(engine, { initial: '오늘회의' });
    const el = area();
    act(() => {
      el.focus();
      el.setSelectionRange(2, 2);
    });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    emit((h) => h.onTranscribing?.());
    emit((h) => {
      h.onFinal('오후');
      h.onEnd();
    });
    expect(area().value).toBe('오늘 오후 회의');
    expect(store.get('c1')).toBe('오늘 오후 회의');
    expect(document.activeElement).toBe(area());
    expect(area().selectionStart).toBe(5);
    expect(live().textContent).toBe(VOICE_COPY.inserted);
  });

  it('접근 이름 고정 · aria-pressed · 변환 중 aria-busy/aria-disabled · 상태 줄 문구', () => {
    vi.useFakeTimers();
    const { engine, emit, calls } = fakeEngine('batch');
    const { area, container } = renderComposer(engine, { initial: '초안' });
    expect(voiceButton().getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(voiceButton());
    // 권한 요청 중
    expect(voiceButton().getAttribute('aria-pressed')).toBe('true');
    expect(voiceButton().getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('.composer-voice-line')?.textContent).toBe(VOICE_COPY.requesting);
    expect(area().readOnly).toBe(true);
    // 듣는 중
    emit((h) => h.onListening());
    expect(voiceButton().getAttribute('aria-pressed')).toBe('true');
    expect(live().textContent).toBe(VOICE_COPY.listeningAnnounce);
    act(() => vi.advanceTimersByTime(12_000));
    expect(container.querySelector('.composer-voice-line')?.textContent).toBe(`${VOICE_COPY.listening} 0:12`);
    // 다시 누름 → 정지
    fireEvent.click(voiceButton());
    expect(calls.stop).toBe(1);
    emit((h) => h.onTranscribing?.());
    expect(voiceButton().getAttribute('aria-pressed')).toBe('false');
    expect(voiceButton().getAttribute('aria-busy')).toBe('true');
    expect(voiceButton().getAttribute('aria-disabled')).toBe('true');
    expect(container.querySelector('.composer-voice-line')?.textContent).toBe(VOICE_COPY.transcribing);
    expect(live().textContent).toBe(VOICE_COPY.transcribing);
    // 변환 중 누름은 무시
    fireEvent.click(voiceButton());
    expect(calls.start).toBe(1);
    expect(voiceButton().getAttribute('aria-label')).toBe(VOICE_COPY.button);
    // 무음(빈 결과) → 오류 상태 줄, 초안 보존
    emit((h) => {
      h.onFinal('   ');
      h.onEnd();
    });
    expect(screen.getByRole('alert').textContent).toBe(VOICE_COPY.noSpeech);
    // 오류가 뜨면 polite 영역의 직전 진행 안내(「변환 중…」)는 비운다 — 오류는 alert 1회만(§2-17-11).
    expect(live().textContent).toBe('');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(area().value).toBe('초안');
    expect(area().readOnly).toBe(false);
  });

  it.each([
    [{ kind: 'denied' } as const, VOICE_COPY.denied],
    [{ kind: 'no-mic' } as const, VOICE_COPY.noMic],
    [{ kind: 'timeout' } as const, VOICE_COPY.timeout],
    [{ kind: 'unknown' } as const, VOICE_COPY.unknown],
    [{ kind: 'no-audio' } as const, VOICE_COPY.noAudio],
    [{ kind: 'unsupported-media' } as const, VOICE_COPY.unsupportedMedia],
    [{ kind: 'failed', failure: { status: 'network' } } as const, `${VOICE_COPY.failed} ${ERROR_COPY.network}`],
    [{ kind: 'failed', failure: { status: 503, code: 'stt_busy' } } as const, `${VOICE_COPY.failed} ${ERROR_COPY.server}`],
    [{ kind: 'failed', failure: { status: 429 } } as const, `${VOICE_COPY.failed} ${ERROR_COPY.rateLimited}`],
  ])('오류 %o → 상태 줄 role=alert 문구, 초안 보존, 내용 변경 시 사라짐', (error, text) => {
    const { engine, emit } = fakeEngine('batch');
    const { area } = renderComposer(engine, { initial: '보존할 초안' });
    fireEvent.click(voiceButton());
    emit((h) => h.onTranscribing?.());
    expect(live().textContent).toBe(VOICE_COPY.transcribing);
    emit((h) => h.onError(error));
    expect(screen.getByRole('alert').textContent).toBe(text);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(live().textContent).toBe('');
    expect(voiceButton().getAttribute('aria-pressed')).toBe('false');
    expect(area().value).toBe('보존할 초안');
    fireEvent.change(area(), { target: { value: '보존할 초안!' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('최대 시간 도달 → 자동 정지 + G-120', () => {
    vi.useFakeTimers();
    const { engine, emit, calls } = fakeEngine('batch');
    renderComposer(engine);
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    act(() => vi.advanceTimersByTime(VOICE_MAX_LISTEN_MS));
    expect(calls.stop).toBe(1);
    expect(live().textContent).toBe(VOICE_COPY.maxDuration);
  });

  it('변환 중 Esc → 취소(G-110b), 늦은 결과 삽입 0', () => {
    const { engine, emit, calls } = fakeEngine('batch');
    const { area } = renderComposer(engine, { initial: '그대로' });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    fireEvent.click(voiceButton());
    emit((h) => h.onTranscribing?.());
    fireEvent.keyDown(voiceButton(), { key: 'Escape' });
    expect(calls.abort).toBe(1);
    expect(live().textContent).toBe(VOICE_COPY.canceled);
    emit((h) => {
      h.onFinal('늦은 결과');
      h.onEnd();
    });
    expect(area().value).toBe('그대로');
  });
});

describe('VOICE-AC-03·05 (A 스트리밍형 모의)', () => {
  it('interim은 입력란에 넣지 않고 final만 이어 붙인다', () => {
    const { engine, emit } = fakeEngine('stream');
    const { area, store } = renderComposer(engine, { initial: '' });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    emit((h) => h.onInterim?.('안녕하'));
    expect(area().value).toBe('');
    emit((h) => h.onFinal('안녕하세요.'));
    emit((h) => h.onFinal('반갑습니다'));
    expect(area().value).toBe('안녕하세요. 반갑습니다');
    expect(store.get('c1')).toBe('안녕하세요. 반갑습니다');
    emit((h) => h.onEnd());
    expect(live().textContent).toBe(VOICE_COPY.inserted);
  });
});

describe('VOICE-AC-06 Enter·전송·Esc', () => {
  it('듣는 중 Enter → 전송 0회 + 정지 + G-119', () => {
    const { engine, emit, calls } = fakeEngine();
    const { area, onSend } = renderComposer(engine, { initial: '보낼 초안' });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    fireEvent.keyDown(area(), { key: 'Enter' });
    expect(onSend).not.toHaveBeenCalled();
    expect(calls.stop).toBe(1);
    expect(live().textContent).toBe(VOICE_COPY.stoppedBeforeSend);
    expect(area().value).toBe('보낼 초안');
  });

  it('듣는 중 전송 버튼 → 전송 0회 + 정지 + G-119', () => {
    const { engine, emit, calls } = fakeEngine();
    const { onSend, area } = renderComposer(engine, { initial: '보낼 초안' });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    fireEvent.click(screen.getByRole('button', { name: '전송' }));
    expect(onSend).not.toHaveBeenCalled();
    expect(calls.stop).toBe(1);
    expect(live().textContent).toBe(VOICE_COPY.stoppedBeforeSend);
    expect(area().value).toBe('보낼 초안');
  });

  it('듣는 중 Esc → 정지만, 이벤트는 상위(패널 닫기)로 가지 않는다', () => {
    const { engine, emit, calls } = fakeEngine();
    const outer = vi.fn();
    const store = createDraftStore();
    render(
      <div onKeyDown={outer}>
        <VoiceEngineContext.Provider value={engine}>
          <Composer label={LABEL} onSend={() => undefined} draft={{ store, key: 'k' }} />
        </VoiceEngineContext.Provider>
      </div>,
    );
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    fireEvent.keyDown(screen.getByRole('textbox', { name: LABEL }), { key: 'Escape' });
    fireEvent.keyDown(voiceButton(), { key: 'Escape' });
    expect(calls.stop).toBe(2);
    expect(outer).not.toHaveBeenCalled();
  });
});

describe('VOICE-AC-07 중단', () => {
  it('언마운트 → abort 1회, 늦은 결과 삽입 0', () => {
    const { engine, emit, calls } = fakeEngine();
    const { unmount, store } = renderComposer(engine, { initial: '원래 초안' });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    unmount();
    expect(calls.abort).toBe(1);
    emit((h) => {
      h.onFinal('늦은 결과');
      h.onEnd();
    });
    expect(store.get('c1')).toBe('원래 초안');
  });

  it('visibilitychange hidden → stop 1회', () => {
    const { engine, emit, calls } = fakeEngine();
    renderComposer(engine);
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    spy.mockRestore();
    expect(calls.stop).toBe(1);
  });
});

describe('VOICE-AC-08 상한', () => {
  it('4,000 code point를 넘어도 잘림 없이 전부 삽입 + 상한 초과 표시', () => {
    const { engine, emit } = fakeEngine();
    const long = '가'.repeat(3990);
    const { area } = renderComposer(engine, { initial: long });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    emit((h) => {
      h.onFinal('나'.repeat(20));
      h.onEnd();
    });
    expect(Array.from(area().value).length).toBe(3990 + 1 + 20);
    expect(screen.getByText(COMPOSER_COPY.limit)).toBeTruthy();
    expect((screen.getByRole('button', { name: '전송' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('VOICE-AC-09 IME·멘션', () => {
  it('조합 중 시작 요청 → compositionend 전 start 0회, 뒤에 시작', () => {
    const { engine, calls } = fakeEngine();
    const { area } = renderComposer(engine);
    fireEvent.compositionStart(area());
    fireEvent.click(voiceButton());
    expect(calls.start).toBe(0);
    fireEvent.compositionEnd(area());
    expect(calls.start).toBe(1);
  });

  it('조합 예약 → compositionend로 시작 → 확정 Enter(keyCode 229, isComposing false)는 음성이 소비하지 않는다', () => {
    const { engine, emit, calls } = fakeEngine();
    const { area, onSend } = renderComposer(engine, { initial: '초안' });
    fireEvent.compositionStart(area());
    fireEvent.click(voiceButton());
    fireEvent.compositionEnd(area());
    expect(calls.start).toBe(1);
    emit((h) => h.onListening());
    fireEvent.keyDown(area(), { key: 'Enter', keyCode: 229, isComposing: false });
    expect(calls.stop).toBe(0);
    expect(voiceButton().getAttribute('aria-pressed')).toBe('true');
    expect(onSend).not.toHaveBeenCalled();
    expect(area().value).toBe('초안');
  });

  it('멘션 후보 열림 중 시작 → 후보 닫힘 후 시작, @질의 텍스트 보존', () => {
    const { engine, calls } = fakeEngine();
    const store = createDraftStore();
    render(
      <VoiceEngineContext.Provider value={engine}>
        <Composer label={LABEL} onSend={() => undefined} draft={{ store, key: 'k' }} mentions={{ candidates: [{ id: 'u2', displayName: '홍길동' }] }} />
      </VoiceEngineContext.Provider>,
    );
    const el = screen.getByRole('textbox', { name: LABEL }) as HTMLTextAreaElement;
    fireEvent.change(el, { target: { value: '@홍', selectionStart: 2 } });
    expect(screen.getByRole('combobox', { name: LABEL }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(voiceButton());
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(calls.start).toBe(1);
    expect((screen.getByRole('textbox', { name: LABEL }) as HTMLTextAreaElement).value).toBe('@홍');
  });
});

describe('VOICE-AC-05 녹음 중 초안 보존(초안을 바꾸는 도구 잠금)', () => {
  it('ABCDE에서 BCD 선택 → 녹음 → @ 버튼 → 결과: 선택 밖 글자 손실 0, 후보 열림 0', () => {
    const { engine, emit } = fakeEngine('batch');
    const { area, store } = renderComposer(engine, { initial: 'ABCDE', mentions: true });
    const el = area();
    act(() => {
      el.focus();
      el.setSelectionRange(1, 4);
    });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    const mention = screen.getByRole('button', { name: COMPOSER_COPY.mentionButton });
    expect(mention.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(mention);
    expect(area().value).toBe('ABCDE');
    expect(screen.queryByRole('combobox')).toBeNull();
    emit((h) => h.onTranscribing?.());
    emit((h) => {
      h.onFinal('X');
      h.onEnd();
    });
    expect(area().value).toBe('A X E');
    expect(store.get('c1')).toBe('A X E');
    expect(screen.getByRole('button', { name: COMPOSER_COPY.mentionButton }).getAttribute('aria-disabled')).toBeNull();
  });

  it('녹음 중 「코드 블록」 버튼: aria-disabled=true, 눌러도 값·커서 불변, 끝나면 해제', () => {
    const { engine, emit } = fakeEngine('batch');
    const { area, store } = renderComposer(engine, { initial: 'ABCDE' });
    const el = area();
    act(() => {
      el.focus();
      el.setSelectionRange(1, 4);
    });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    const code = screen.getByRole('button', { name: COMPOSER_COPY.codeButton });
    expect(code.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(code);
    expect(area().value).toBe('ABCDE');
    expect(store.get('c1')).toBe('ABCDE');
    expect([area().selectionStart, area().selectionEnd]).toEqual([1, 4]);
    emit((h) => h.onFinal(''));
    emit((h) => h.onEnd());
    expect(screen.getByRole('button', { name: COMPOSER_COPY.codeButton }).getAttribute('aria-disabled')).toBeNull();
  });

  it('잠금 중 다른 경로로 초안이 바뀌면 시작 선택 영역을 교체하지 않고 현재 캐럿에 넣는다', () => {
    const { engine, emit } = fakeEngine('batch');
    const { area } = renderComposer(engine, { initial: 'ABCDE' });
    const el = area();
    act(() => {
      el.focus();
      el.setSelectionRange(1, 4);
    });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    fireEvent.change(el, { target: { value: 'ABCDEZ' } });
    act(() => el.setSelectionRange(6, 6));
    emit((h) => {
      h.onFinal('X');
      h.onEnd();
    });
    expect(area().value).toBe('ABCDEZ X');
  });
});

describe('VOICE-AC-10 포커스', () => {
  it('터치: 완료·오류 후 포커스 = 음성 버튼(입력란·body 아님)', () => {
    setCoarsePointer(true);
    const { engine, emit } = fakeEngine();
    renderComposer(engine, { initial: '초안' });
    act(() => voiceButton().focus());
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    emit((h) => {
      h.onFinal('추가');
      h.onEnd();
    });
    expect(document.activeElement).toBe(voiceButton());
    fireEvent.click(voiceButton());
    emit((h) => h.onError({ kind: 'unknown' }));
    expect(document.activeElement).toBe(voiceButton());
  });

  it('시작 시 입력란 포커스는 음성 버튼으로 옮긴다(소프트 키보드 닫기)', () => {
    const { engine } = fakeEngine();
    const { area } = renderComposer(engine);
    act(() => area().focus());
    fireEvent.click(voiceButton());
    expect(document.activeElement).toBe(voiceButton());
  });

  it('포커스가 한 번도 없었으면 초안 끝에 넣는다', () => {
    const { engine, emit } = fakeEngine();
    const { area } = renderComposer(engine, { initial: '앞 문장' });
    fireEvent.click(voiceButton());
    emit((h) => h.onListening());
    emit((h) => {
      h.onFinal('뒷말');
      h.onEnd();
    });
    expect(area().value).toBe('앞 문장 뒷말');
  });
});

describe('VOICE-AC-11 단축키 없음', () => {
  it('입력란·문서의 수식 키 조합으로 음성이 시작되지 않는다', () => {
    const { engine, calls } = fakeEngine();
    const { area } = renderComposer(engine);
    for (const key of ['m', 'M', ' ', '.']) {
      fireEvent.keyDown(area(), { key, ctrlKey: true });
      fireEvent.keyDown(area(), { key, metaKey: true, shiftKey: true });
      fireEvent.keyDown(document.body, { key, altKey: true });
    }
    expect(calls.start).toBe(0);
  });
});
