/** 작성기 「코드 블록」 버튼 — 휴대폰에 백틱 키가 없어서. 기대값은 리터럴. */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../../src/features/conversation/index.js';

afterEach(cleanup);

function setup(initial = '', select?: [number, number]) {
  const user = userEvent.setup();
  render(<Composer label="입력" onSend={vi.fn()} />);
  const box = screen.getByRole('textbox', { name: '입력' }) as HTMLTextAreaElement;
  return { user, box, init: async () => {
    if (initial !== '') await user.type(box, initial.replace(/\n/g, '{Shift>}{Enter}{/Shift}'));
    if (select) box.setSelectionRange(select[0], select[1]);
  } };
}

describe('작성기 「코드 블록」 버튼', () => {
  it('선택 없음: ``` ``` 쌍(6개)을 넣고 커서를 가운데에', async () => {
    const { user, box } = setup();
    await user.click(screen.getByRole('button', { name: '코드 블록' }));
    expect(box.value).toBe('``````');
    expect(box.selectionStart).toBe(3);
    expect(box.selectionEnd).toBe(3);
  });

  it('한 줄 선택: 한 줄 fence로 감싼다', async () => {
    const { user, box, init } = setup('a dl b', [2, 4]);
    await init();
    await user.click(screen.getByRole('button', { name: '코드 블록' }));
    expect(box.value).toBe('a \n```dl```\n b');
  });

  it('여러 줄 선택: 앞뒤 줄바꿈을 넣은 여러 줄 fence', async () => {
    const { user, box, init } = setup('x\ny', [0, 3]);
    await init();
    await user.click(screen.getByRole('button', { name: '코드 블록' }));
    expect(box.value).toBe('```\nx\ny\n```');
  });
});
