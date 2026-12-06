/**
 * compact(≤640px) 본문 작성기 placeholder 1줄 고정(결정 3의 compact 예외, 2026-12-06).
 * compact 폭에서 「#채널에 남기기」가 입력 폭보다 길어 여러 줄로 꺾였다 — compact 본문 작성기만 「메시지 남기기」.
 * 접근 이름(G-29)·스레드 작성기 「답글 남기기」·wide 문구는 그대로. 기대값은 리터럴로 비교한다. 참고 출처: 일반 관념.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../../src/features/layout/AppShell.js';
import { ThreadPanel } from '../../src/features/thread/index.js';
import { memory, T0 } from '../helpers/fixtures.js';
import { installViewport } from '../helpers/viewport.js';

afterEach(cleanup);

async function enter(width: number, spaceName: string) {
  installViewport(width);
  const user = userEvent.setup();
  render(<AppShell dataSource={memory()} />);
  await user.click(screen.getByRole('button', { name: spaceName }));
  return user;
}

describe('compact 본문 작성기 placeholder', () => {
  it('채널: 「메시지 남기기」, 접근 이름은 「#general에 메시지 작성」 그대로', async () => {
    await enter(400, 'general');
    const box = screen.getByRole('textbox', { name: '#general에 메시지 작성' });
    expect(box.getAttribute('placeholder')).toBe('메시지 남기기');
  });

  it('DM: 같은 「메시지 남기기」, 접근 이름은 「홍길동에 메시지 작성」 그대로', async () => {
    await enter(400, '홍길동');
    const box = screen.getByRole('textbox', { name: '홍길동에 메시지 작성' });
    expect(box.getAttribute('placeholder')).toBe('메시지 남기기');
  });

  it('대조: wide에서는 「#general에 남기기」', async () => {
    await enter(1440, 'general');
    expect(screen.getByRole('textbox', { name: '#general에 메시지 작성' }).getAttribute('placeholder')).toBe('#general에 남기기');
  });

  it('compact 스레드 작성기는 「답글 남기기」 그대로', () => {
    installViewport(400);
    const root = { id: 'r1', author: '나', createdAt: T0, body: '원문' };
    render(<ThreadPanel variant="compact" root={root} replies={[]} onClose={vi.fn()} onSend={vi.fn()} announce={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: '답글 작성' }).getAttribute('placeholder')).toBe('답글 남기기');
  });

  it('작성기 textarea는 rows="1"(field-sizing 미지원 브라우저에서 빈 높이 2줄 방지)', async () => {
    await enter(400, 'general');
    expect(screen.getByRole('textbox', { name: '#general에 메시지 작성' }).getAttribute('rows')).toBe('1');
  });
});

describe('rows=1은 compact 본문 작성기에만(나머지는 rows 속성 없음 — 브라우저 기본 2행 유지)', () => {
  it('대조: wide 본문 작성기에는 rows 속성이 없다', async () => {
    await enter(1440, 'general');
    expect(screen.getByRole('textbox', { name: '#general에 메시지 작성' }).hasAttribute('rows')).toBe(false);
  });

  it('대조: medium 본문 작성기에는 rows 속성이 없다', async () => {
    await enter(800, 'general');
    expect(screen.getByRole('textbox', { name: '#general에 메시지 작성' }).hasAttribute('rows')).toBe(false);
  });

  it.each([
    ['compact', 400],
    ['wide', 1440],
  ] as const)('대조: %s 스레드 작성기에는 rows 속성이 없다', (variant, width) => {
    installViewport(width);
    const root = { id: 'r1', author: '나', createdAt: T0, body: '원문' };
    render(<ThreadPanel variant={variant} root={root} replies={[]} onClose={vi.fn()} onSend={vi.fn()} announce={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: '답글 작성' }).hasAttribute('rows')).toBe(false);
  });
});
