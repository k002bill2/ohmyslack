/** UI_STATES §2-16-1·2·3 메시지 저장 진입점·표지(SAVED-AC-01–05·08·09). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageItem, type MessageItemProps } from '../../src/features/conversation/index.js';
import { ERROR_COPY, SAVED_COPY } from '../../src/ui/copy.js';
import { SAVED_MAX_PER_USER } from '../../../../packages/shared/src/index.js';
import type { ActionResult } from '../../src/data/index.js';
import { openMessageMenu } from '../helpers/message-menu.js';

afterEach(cleanup);

const ME = 'me';
const base = { id: 'm1', author: '홍길동', createdAt: '2026-12-01T02:40:00Z', body: '본문', authorId: 'other' };

function renderItem(props: Partial<MessageItemProps> = {}, message: Partial<MessageItemProps['message']> = {}) {
  const onSave = vi.fn<NonNullable<MessageItemProps['onSave']>>(async () => ({ ok: true, value: null }));
  const announce = vi.fn();
  const utils = render(
    <ul>
      <MessageItem message={{ ...base, ...message }} selfId={ME} onReact={async () => ({ ok: true, value: null })} onSave={onSave} announce={announce} actionMode="toolbar" {...props} />
    </ul>,
  );
  return { ...utils, onSave, announce };
}

const menuNames = () => within(openMessageMenu(screen.getByRole('listitem'))).getAllByRole('menuitem').map((b) => b.textContent);

describe('SAVED-AC-01 메뉴 항목 이름(G-93)', () => {
  it('저장 안 됨 = 「반응 추가…」 다음 「저장」, 저장됨 = 「저장 취소」', () => {
    renderItem({ onReply: () => undefined });
    const names = menuNames();
    expect(names.slice(0, 3)).toEqual(['반응 추가…', SAVED_COPY.save, expect.stringContaining('스레드로 답글')]);
    cleanup();
    renderItem({ savedIds: new Set(['m1']) });
    expect(menuNames()[1]).toBe(SAVED_COPY.unsave);
  });
});

describe('SAVED-AC-02 저장 불가 상태', () => {
  it('전송 대기·삭제 자리표시자 → 메뉴·시트에 저장 항목 없음, 표지 없음', () => {
    renderItem({ savedIds: new Set(['m1']) }, { deleted: true });
    expect(screen.queryByRole('img', { name: SAVED_COPY.marker })).toBeNull();
    expect(screen.queryByRole('button', { name: '더보기' })).toBeNull();
    cleanup();
    renderItem({ actionMode: 'sheet' }, { pending: { clientMessageId: 'c1', conversationId: 'c', authorId: ME, body: 'x', status: 'sending' } as never });
    expect(screen.queryByRole('button', { name: SAVED_COPY.save })).toBeNull();
  });

  it('편집 중 → 저장 항목 숨김, 표지는 유지', () => {
    renderItem({ savedIds: new Set(['m1']), onEdit: async () => ({ ok: true, value: null }) }, { authorId: ME });
    fireEvent.click(screen.getByRole('button', { name: '수정' }));
    expect(screen.getByRole('img', { name: SAVED_COPY.marker })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: SAVED_COPY.unsave })).toBeNull();
  });

  it('시트(compact): 첫 항목(「답글」 위)이 저장', () => {
    renderItem({ actionMode: 'sheet', onReply: () => undefined });
    fireEvent.click(screen.getByRole('button', { name: '메시지 작업' }));
    const items = Array.from(document.querySelectorAll('.msg-sheet-items .msg-sheet-item')).map((b) => b.textContent);
    expect(items[0]).toBe(SAVED_COPY.save);
    expect(items[1]).toBe('답글');
  });
});

describe('SAVED-AC-03 툴바·단축키 불변', () => {
  it('툴바 버튼 수는 저장 콜백 유무와 같고, S 키는 아무 요청도 하지 않는다', () => {
    const { onSave } = renderItem();
    const withSave = within(screen.getByRole('toolbar')).getAllByRole('button').length;
    fireEvent.keyDown(screen.getByRole('listitem'), { key: 's' });
    fireEvent.keyDown(screen.getByRole('listitem'), { key: 'S', shiftKey: true });
    expect(onSave).not.toHaveBeenCalled();
    cleanup();
    renderItem({ onSave: undefined } as unknown as Partial<MessageItemProps>);
    expect(within(screen.getByRole('toolbar')).getAllByRole('button').length).toBe(withSave);
  });
});

describe('SAVED-AC-04·05 응답 뒤 표지 + 낭독', () => {
  it('PUT 응답 전 「저장됨」 없음·항목 aria-disabled, 2xx 후 칩 줄 북마크(aria-label) + 「저장했습니다」 1회', async () => {
    let resolve!: (r: ActionResult<null>) => void;
    const { onSave, announce, rerender } = renderItem();
    onSave.mockImplementation(() => new Promise((r) => (resolve = r)));
    fireEvent.click(within(openMessageMenu(screen.getByRole('listitem'))).getByRole('menuitem', { name: SAVED_COPY.save }));
    expect(onSave).toHaveBeenCalledWith('m1', true);
    expect(screen.queryByRole('img', { name: SAVED_COPY.marker })).toBeNull();
    const again = within(openMessageMenu(screen.getByRole('listitem'))).getByRole('menuitem', { name: SAVED_COPY.save });
    expect(again.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(again);
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ ok: true, value: null }));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(SAVED_COPY.saved);
    rerender(
      <ul>
        <MessageItem message={{ ...base, editedAt: '2026-12-01T02:41:00Z' }} selfId={ME} onSave={onSave} savedIds={new Set(['m1'])} actionMode="toolbar" />
      </ul>,
    );
    const marker = screen.getByRole('img', { name: SAVED_COPY.marker });
    expect(marker.parentElement?.className).toBe('msg-reactions');
    expect(marker.getAttribute('title')).toBe(SAVED_COPY.marker);
    expect(document.querySelector('.msg-saved')).toBeNull();
  });
});

describe('SAVED-AC-08 실패 문구', () => {
  const cases: [ActionResult<null>, string][] = [
    [{ ok: false, status: 409, code: 'saved_limit' }, SAVED_COPY.limit(SAVED_MAX_PER_USER)],
    [{ ok: false, status: 429, code: 'rate_limited' }, SAVED_COPY.saveFailed(ERROR_COPY.rateLimited)],
    [{ ok: false, status: 'network', timedOut: true }, SAVED_COPY.unconfirmed],
    [{ ok: false, status: 404, code: 'not_found' }, SAVED_COPY.notFound],
  ];
  it.each(cases)('%o → 안내', async (result, text) => {
    const { onSave, announce } = renderItem();
    onSave.mockResolvedValueOnce(result);
    const item = within(openMessageMenu(screen.getByRole('listitem'))).getByRole('menuitem', { name: SAVED_COPY.save });
    await act(async () => fireEvent.click(item));
    expect(screen.getByRole('status').textContent).toBe(text);
    expect(announce).not.toHaveBeenCalled();
  });
});

describe('SAVED-AC-09 끊김(메시지)', () => {
  it('메뉴 저장 항목 aria-disabled, 눌러도 요청 0 + G-101', () => {
    const { onSave } = renderItem({ saveDisabled: true });
    const item = within(openMessageMenu(screen.getByRole('listitem'))).getByRole('menuitem', { name: SAVED_COPY.save });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(item);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe(SAVED_COPY.offline);
  });
});
