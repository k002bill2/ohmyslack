/**
 * CMP-38 상태 줄 DOM 위치(U §2-17-2·§2-17-7): 입력란 → 상태 줄 → 도구(첫 `.composer-tool`). 시각 순서는 voice-line-css.test.ts.
 * 참고 출처: 일반 관념.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Composer, createDraftStore } from '../../src/features/conversation';
import { MessageEditor } from '../../src/features/conversation/MessageItemEditor.js';
import { VoiceEngineContext, type VoiceEngine, type VoiceHandlers } from '../../src/features/voice';
import { VOICE_COPY } from '../../src/ui/copy.js';

afterEach(cleanup);

function fakeEngine() {
  let h: VoiceHandlers | null = null;
  const engine: VoiceEngine = {
    kind: 'batch',
    start(handlers) {
      h = handlers;
      return { stop: () => undefined, abort: () => undefined };
    },
  };
  return { engine, emit: (fn: (h: VoiceHandlers) => void) => act(() => fn(h as unknown as VoiceHandlers)) };
}

function expectLineBetweenInputAndTools(root: HTMLElement) {
  const area = root.querySelector('textarea');
  const line = root.querySelector('.composer-voice-line');
  const tool = root.querySelector('.composer-tool');
  expect(area).not.toBeNull();
  expect(line).not.toBeNull();
  expect(tool).not.toBeNull();
  expect(area!.compareDocumentPosition(line!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(line!.compareDocumentPosition(tool!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe('음성 상태 줄 DOM 위치', () => {
  it('작성기: 입력란 다음, 도구 줄(멘션·첨부·음성) 앞', () => {
    const { engine, emit } = fakeEngine();
    const { container } = render(
      <VoiceEngineContext.Provider value={engine}>
        <Composer
          label="메시지 입력"
          onSend={() => undefined}
          draft={{ store: createDraftStore(), key: 'c1' }}
          onUpload={async () => ({ ok: false as const, status: 'network' as const })}
          mentions={{ candidates: [{ id: 'u2', displayName: '홍길동' }] }}
        />
      </VoiceEngineContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: VOICE_COPY.button }));
    emit((h) => h.onListening());
    expectLineBetweenInputAndTools(container);
  });

  it('편집기: 입력란 다음, 음성·취소 버튼 줄 앞', () => {
    const { engine, emit } = fakeEngine();
    const { container } = render(
      <VoiceEngineContext.Provider value={engine}>
        <MessageEditor initial="원문" onSave={async () => ({ ok: true, value: null })} onCancel={() => undefined} />
      </VoiceEngineContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: VOICE_COPY.button }));
    emit((h) => h.onListening());
    expectLineBetweenInputAndTools(container);
  });
});
