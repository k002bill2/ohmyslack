/** 작성기 첨부 칩 「첨부 제거」(chip-polish ★alt-A): 보이는 글자 대신 `x` 아이콘, title·접근 이름 유지. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ComposerAttachments } from '../../../src/features/conversation/attachments/ComposerAttachments.js';
import type { ComposerChip } from '../../../src/features/conversation/attachments/composer-upload.js';

afterEach(cleanup);

const noop = () => undefined;
const chip = (key: number, name: string, status: ComposerChip['status'] = 'done'): ComposerChip => ({
  key,
  file: new File([new Uint8Array(4)], name),
  status,
  kind: 'document',
});

describe('작성기 칩 제거 버튼 — x 아이콘', () => {
  it('버튼 안 장식 svg(x), 보이는 글자 없음, title 「첨부 제거」, 접근 이름 「첨부 제거: {파일명}」', () => {
    render(
      <ComposerAttachments chips={[chip(1, '보고서.pdf'), chip(2, '표.xlsx')]} full={false} uploading={false} onAdd={noop} onRemove={noop} onRetry={noop} />,
    );
    for (const name of ['보고서.pdf', '표.xlsx']) {
      const button = screen.getByRole('button', { name: `첨부 제거: ${name}` });
      const svg = button.querySelector('svg[aria-hidden="true"]');
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute('data-icon')).toBe('x');
      expect(button.getAttribute('title')).toBe('첨부 제거');
      expect(button.textContent).toBe('');
      expect(button.className).toBe('msg-action');
      expect(button.hasAttribute('data-chip-key')).toBe(true);
    }
  });
});
