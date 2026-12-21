/** 닫기 X 아이콘 버튼 공통 단언: 보이는 글자 0, 장식 SVG 1개(aria-hidden), 접근 이름·title 「닫기」. */
import { expect } from 'vitest';
import { DIALOG_CLOSE_LABEL } from '../../src/ui/copy.js';

export function expectCloseIcon(button: HTMLElement): void {
  expect(button.getAttribute('aria-label')).toBe(DIALOG_CLOSE_LABEL);
  expect(button.getAttribute('title')).toBe(DIALOG_CLOSE_LABEL);
  expect((button.textContent ?? '').trim()).toBe('');
  const svgs = button.querySelectorAll('svg');
  expect(svgs).toHaveLength(1);
  expect(svgs[0]?.getAttribute('aria-hidden')).toBe('true');
  expect(svgs[0]?.querySelector('path')?.getAttribute('d')).toBe('M4 4l8 8M12 4l-8 8');
}
