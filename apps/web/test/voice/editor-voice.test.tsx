/** CMP-38 음성 입력 — 메시지 편집기(U §2-17-7). 엔진은 모의 어댑터. 참고 출처: 일반 관념. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageEditor } from '../../src/features/conversation/MessageItemEditor.js';
import { VoiceEngineContext, type VoiceEngine, type VoiceHandlers } from '../../src/features/voice';
import { CANCEL_LABEL, MESSAGE_ACTION_COPY, VOICE_COPY } from '../../src/ui/copy.js';

afterEach(cleanup);

function setup(engine: VoiceEngine | null, onSave = vi.fn(async () => ({ ok: true as const, value: null }))) {
  const onCancel = vi.fn();
  render(
    <VoiceEngineContext.Provider value={engine}>
      <MessageEditor initial="고칠 원문" onSave={onSave} onCancel={onCancel} />
    </VoiceEngineContext.Provider>,
  );
  return { onCancel, onSave, area: () => screen.getByRole('textbox', { name: MESSAGE_ACTION_COPY.edit }) as HTMLTextAreaElement };
}

function fakeEngine() {
  const calls = { start: 0, stop: 0, abort: 0 };
  let h: VoiceHandlers | null = null;
  const engine: VoiceEngine = {
    kind: 'batch',
    start(handlers) {
      calls.start += 1;
      h = handlers;
      return { stop: () => (calls.stop += 1), abort: () => (calls.abort += 1) };
    },
  };
  return { engine, calls, emit: (fn: (h: VoiceHandlers) => void) => act(() => fn(h as unknown as VoiceHandlers)) };
}

describe('편집기 음성 입력', () => {
  it('VOICE-AC-01 미지원이면 버튼 없음, 지원이면 입력란 → 음성 → 취소 순서', () => {
    const { unmount } = render(
      <VoiceEngineContext.Provider value={null}>
        <MessageEditor initial="a" onSave={async () => ({ ok: true, value: null })} onCancel={() => undefined} />
      </VoiceEngineContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: VOICE_COPY.button })).toBeNull();
    unmount();
    setup(fakeEngine().engine);
    const order = Array.from(document.querySelectorAll('textarea, button')).map((el) => el.getAttribute('aria-label') ?? el.textContent);
    expect(order).toEqual([MESSAGE_ACTION_COPY.edit, VOICE_COPY.button, CANCEL_LABEL]);
  });

  it('VOICE-AC-06 듣는 중 Esc → 음성만 정지, 편집 취소 안 함 / Enter → 저장 안 함 + G-119', () => {
    const { engine, emit, calls } = fakeEngine();
    const { onCancel, onSave, area } = setup(engine);
    fireEvent.click(screen.getByRole('button', { name: VOICE_COPY.button }));
    emit((h) => h.onListening());
    fireEvent.keyDown(area(), { key: 'Escape' });
    expect(calls.stop).toBe(1);
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(area(), { key: 'Enter' });
    expect(onSave).not.toHaveBeenCalled();
    expect(area().value).toBe('고칠 원문');
  });

  it('IME 확정 Enter(keyCode 229, isComposing false)는 음성이 소비하지 않는다 — 듣는 중 유지·저장 0', () => {
    const { engine, emit, calls } = fakeEngine();
    const { onSave, onCancel, area } = setup(engine);
    fireEvent.compositionStart(area());
    fireEvent.click(screen.getByRole('button', { name: VOICE_COPY.button }));
    fireEvent.compositionEnd(area());
    expect(calls.start).toBe(1);
    emit((h) => h.onListening());
    fireEvent.keyDown(area(), { key: 'Enter', keyCode: 229, isComposing: false });
    fireEvent.keyDown(area(), { key: 'Escape', keyCode: 229, isComposing: false });
    expect(calls.stop).toBe(0);
    expect(screen.getByRole('button', { name: VOICE_COPY.button }).getAttribute('aria-pressed')).toBe('true');
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(area().value).toBe('고칠 원문');
  });

  it('받아쓴 텍스트를 편집기 캐럿 위치에 넣는다', () => {
    const { engine, emit } = fakeEngine();
    const { area } = setup(engine);
    act(() => area().setSelectionRange(2, 2));
    fireEvent.click(screen.getByRole('button', { name: VOICE_COPY.button }));
    emit((h) => h.onListening());
    emit((h) => {
      h.onFinal('잘');
      h.onEnd();
    });
    expect(area().value).toBe('고칠 잘 원문');
  });

  it('VOICE-AC-07 편집 취소(언마운트) → abort 1회', () => {
    const { engine, emit, calls } = fakeEngine();
    const onCancel = vi.fn();
    const { unmount } = render(
      <VoiceEngineContext.Provider value={engine}>
        <MessageEditor initial="x" onSave={async () => ({ ok: true, value: null })} onCancel={onCancel} />
      </VoiceEngineContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: VOICE_COPY.button }));
    emit((h) => h.onListening());
    unmount();
    expect(calls.abort).toBe(1);
  });

  it('저장 중에는 음성 버튼 aria-disabled', async () => {
    const { engine, calls } = fakeEngine();
    let resolve: () => void = () => undefined;
    const onSave = vi.fn(() => new Promise<{ ok: true; value: null }>((r) => (resolve = () => r({ ok: true, value: null }))));
    const { area } = setup(engine, onSave);
    fireEvent.change(area(), { target: { value: '바뀐 내용' } });
    fireEvent.keyDown(area(), { key: 'Enter' });
    const btn = screen.getByRole('button', { name: VOICE_COPY.button });
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(btn);
    expect(calls.start).toBe(0);
    await act(async () => resolve());
  });
});
