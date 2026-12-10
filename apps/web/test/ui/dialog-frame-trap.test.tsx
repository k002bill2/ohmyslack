/**
 * dialog-frame-trap(QA P1-1, REVIEW 3.14): Dialog 안 iframe은 Tab 정지점이고(들어갈 수 있음), 앞뒤 보초가 iframe에서 나오는 포커스를
 * 상자 안 이웃 정지점으로 되돌린다(트랩 순환 유지). jsdom은 iframe 안 Tab을 흉내 내지 못하므로 「iframe에서 나와 보초가 포커스를 받음」을
 * 보초 focus()로 재현한다. 실브라우저 재현은 REPORT(ego 원시 CDP Tab 45회).
 * 참고 출처: 일반 관념(포커스 트랩).
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Dialog, DialogFrame } from '../../src/ui/Dialog.js';

afterEach(cleanup);

function Viewer({ after = true }: { readonly after?: boolean }) {
  return (
    <Dialog title="뷰어" onClose={() => undefined}>
      <button type="button">앞</button>
      <DialogFrame>
        <iframe title="문서" sandbox="" />
      </DialogFrame>
      {after && <button type="button">뒤</button>}
    </Dialog>
  );
}

const dialog = () => screen.getByRole('dialog', { name: '뷰어' });
const frame = () => dialog().querySelector('iframe') as HTMLIFrameElement;
const guard = (side: 'before' | 'after') => dialog().querySelector(`[data-frame-guard="${side}"]`) as HTMLElement;
const button = (name: string) => within(dialog()).getByRole('button', { name });

describe('Dialog — iframe 포커스 트랩(보초)', () => {
  it('iframe은 Tab 정지점: 앞 요소에서 Tab → 보초를 건너뛰고 iframe으로 들어간다', () => {
    render(<Viewer />);
    button('앞').focus();
    expect(fireEvent.keyDown(button('앞'), { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(frame());
  });

  it('뒤 요소에서 Shift+Tab → 보초를 건너뛰고 iframe으로', () => {
    render(<Viewer />);
    button('뒤').focus();
    expect(fireEvent.keyDown(button('뒤'), { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(frame());
  });

  it('iframe 안 마지막에서 Tab(뒤 보초가 포커스) → iframe 다음 정지점', () => {
    render(<Viewer />);
    guard('after').focus();
    expect(document.activeElement).toBe(button('뒤'));
  });

  it('iframe이 마지막 정지점이면 뒤 보초 → 첫 정지점(「닫기」)으로 순환', () => {
    render(<Viewer after={false} />);
    guard('after').focus();
    expect(document.activeElement).toBe(button('닫기'));
  });

  it('iframe 안 처음에서 Shift+Tab(앞 보초가 포커스) → iframe 이전 정지점', () => {
    render(<Viewer />);
    guard('before').focus();
    expect(document.activeElement).toBe(button('앞'));
  });

  it('iframe이 마지막 정지점이면 첫 정지점에서 Shift+Tab → iframe(트랩 순환이 iframe을 포함)', () => {
    render(<Viewer after={false} />);
    button('닫기').focus();
    expect(fireEvent.keyDown(button('닫기'), { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(frame());
  });

  it('보초는 정지점이 아니다: 초기 포커스·순환 끝이 보초가 아니고, 글자·이름·aria-hidden이 없다', () => {
    render(<Viewer after={false} />);
    expect(document.activeElement).toBe(button('닫기'));
    for (const side of ['before', 'after'] as const) {
      const g = guard(side);
      expect(g.tabIndex).toBe(0);
      expect(g.textContent).toBe('');
      expect(g.hasAttribute('aria-hidden')).toBe(false);
      expect(g.hasAttribute('role')).toBe(false);
    }
  });

  it('보초가 iframe 밖 정지점 사이(앞 → 뒤)의 일반 Tab은 기본 동작에 맡긴다', () => {
    render(
      <Dialog title="뷰어" onClose={() => undefined}>
        <button type="button">앞</button>
        <button type="button">뒤</button>
      </Dialog>,
    );
    button('앞').focus();
    expect(fireEvent.keyDown(button('앞'), { key: 'Tab' })).toBe(true);
  });
});
