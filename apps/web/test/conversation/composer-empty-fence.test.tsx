/** 빈 코드 블록(백틱 fence 내용이 공백뿐)은 빈 본문과 같이 보내지 않는다. 참고 출처: 일반 관념. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Composer } from '../../src/features/conversation/index.js';
import { isEmptyCodeFence } from '../../src/features/conversation/ime.js';

afterEach(cleanup);

const EMPTY = ['``````', '``` ```', '```\n\n```', '```\n  \n\t\n```', '  ```\n```  \n', '````````'];
const FILLED = ['```a```', '```\ncode\n```', '안녕', '```js\n```', '```', '``', '```\n\nx'];

function mount(onSend = vi.fn()) {
  render(<Composer label="작성기" onSend={onSend} />);
  const box = screen.getByRole('textbox', { name: '작성기' });
  const send = screen.getByRole('button', { name: '전송' }) as HTMLButtonElement;
  return { box, send, onSend };
}

describe('빈 코드 블록 전송 차단', () => {
  it.each(EMPTY)('빈 fence %j → 전송 버튼 비활성, Enter 무시', (value) => {
    const { box, send, onSend } = mount();
    fireEvent.change(box, { target: { value } });
    expect(send.disabled).toBe(true);
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.click(send);
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each(FILLED)('내용 있는 본문 %j → 전송된다', (value) => {
    const { box, send, onSend } = mount();
    fireEvent.change(box, { target: { value } });
    expect(send.disabled).toBe(false);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('판정은 선형이다: 긴 백틱·공백 입력도 즉시 끝난다', () => {
    const t0 = performance.now();
    isEmptyCodeFence('`'.repeat(200_000) + ' '.repeat(200_000) + 'x');
    isEmptyCodeFence('```' + ' `'.repeat(100_000));
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
