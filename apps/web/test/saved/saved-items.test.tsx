/** UI_STATES §2-16-5·6·8 「저장된 항목」 화면(SAVED-AC-06·07·09·10·11·12). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SavedItems, savedItemHref, type SavedItemsProps } from '../../src/features/saved/index.js';
import { ERROR_COPY, SAVED_COPY } from '../../src/ui/copy.js';
import type { ActionResult, SavedEntry, SavedPage } from '../../src/data/index.js';

afterEach(cleanup);

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const C = U(10);

function entry(n: number, extra: Partial<SavedEntry> = {}): SavedEntry {
  return {
    messageId: U(n),
    conversationId: C,
    conversation: { kind: 'channel', name: '일반' },
    rootId: null,
    authorId: U(2),
    author: '홍길동',
    body: `본문 ${n}`,
    createdAt: '2026-12-01T02:40:00Z',
    editedAt: null,
    attachmentCount: 0,
    savedAt: '2026-12-02T00:00:00Z',
    ...extra,
  };
}

const page = (items: SavedEntry[], nextCursor: string | null = null): ActionResult<SavedPage> => ({ ok: true, value: { items, nextCursor } });

function setup(props: Partial<SavedItemsProps> = {}) {
  const load = vi.fn<SavedItemsProps['load']>(async () => page([entry(1), entry(2), entry(3)]));
  const unsave = vi.fn<SavedItemsProps['unsave']>(async () => ({ ok: true, value: null }));
  const announce = vi.fn();
  const onOpen = vi.fn();
  const all: SavedItemsProps = { load, unsave, announce, onOpen, connection: 'connected', savedIds: new Set([U(1), U(2), U(3)]), ...props };
  const utils = render(<SavedItems {...all} />);
  return { ...utils, load: all.load as typeof load, unsave, announce, onOpen, props: all };
}

const settle = () => act(async () => undefined);
const unsaveButtons = () => screen.getAllByRole('button', { name: new RegExp(`^${SAVED_COPY.unsave}`) });

describe('SAVED-AC-06 상태', () => {
  it('로딩: 스켈레톤 3개 + aria-busy, 0건: G-100, 오류: G-102 + 다시 시도가 재요청', async () => {
    let resolve!: (r: ActionResult<SavedPage>) => void;
    const { load } = setup({ load: vi.fn(() => new Promise<ActionResult<SavedPage>>((r) => (resolve = r))) });
    const list = screen.getByRole('list', { name: SAVED_COPY.title });
    expect(list.getAttribute('aria-busy')).toBe('true');
    expect(list.querySelectorAll('.skeleton')).toHaveLength(3);
    await act(async () => resolve(page([])));
    expect(screen.getByRole('heading', { level: 2, name: SAVED_COPY.emptyTitle })).toBeTruthy();
    expect(screen.getByText(SAVED_COPY.emptyHint)).toBeTruthy();
    cleanup();
    const failing = setup({ load: vi.fn(async () => ({ ok: false, status: 429 }) as const) });
    await settle();
    expect(screen.getByRole('alert').textContent).toContain(SAVED_COPY.loadFailed(ERROR_COPY.rateLimited));
    failing.load.mockResolvedValueOnce(page([entry(1)]));
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: SAVED_COPY.title }));
    await settle();
    expect(failing.load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('SAVED-AC-07 목록에서 저장 취소 → 포커스', () => {
  it('다음 항목 「저장 취소」 → 없으면 이전 → 0건이면 빈 상태 h2, body로 떨어지지 않음', async () => {
    const { unsave, announce } = setup();
    await settle();
    let buttons = unsaveButtons();
    buttons[0]!.focus();
    await act(async () => fireEvent.click(buttons[0]!));
    expect(unsave).toHaveBeenCalledWith(U(1));
    expect(announce).toHaveBeenCalledWith(SAVED_COPY.unsaved);
    buttons = unsaveButtons();
    expect(buttons).toHaveLength(2);
    expect(document.activeElement).toBe(buttons[0]);
    buttons[1]!.focus();
    await act(async () => fireEvent.click(buttons[1]!));
    expect(document.activeElement).toBe(unsaveButtons()[0]);
    await act(async () => fireEvent.click(unsaveButtons()[0]!));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: SAVED_COPY.emptyTitle }));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('저장 취소 실패(429) → 항목 유지 + G-105, 404 → 항목 제거 + G-106', async () => {
    const { unsave } = setup();
    await settle();
    unsave.mockResolvedValueOnce({ ok: false, status: 429 });
    await act(async () => fireEvent.click(unsaveButtons()[0]!));
    expect(unsaveButtons()).toHaveLength(3);
    expect(screen.getByRole('status').textContent).toBe(SAVED_COPY.unsaveFailed(ERROR_COPY.rateLimited));
    unsave.mockResolvedValueOnce({ ok: false, status: 404 });
    unsaveButtons()[0]!.focus();
    await act(async () => fireEvent.click(unsaveButtons()[0]!));
    expect(unsaveButtons()).toHaveLength(2);
    expect(screen.getByRole('status').textContent).toBe(SAVED_COPY.notFound);
    expect(document.activeElement).toBe(unsaveButtons()[0]);
  });
});

describe('「더 보기」', () => {
  it('next_cursor를 그대로 넘기고, 새로 붙은 첫 항목 링크로 포커스', async () => {
    const { load } = setup({ load: vi.fn(async (cursor: string | null) => (cursor === null ? page([entry(1)], 'c:2') : page([entry(2)]))) });
    await settle();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: SAVED_COPY.more })));
    expect(load).toHaveBeenLastCalledWith('c:2');
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(document.activeElement).toBe(links[1]);
    expect(screen.queryByRole('button', { name: SAVED_COPY.more })).toBeNull();
  });
});

describe('SAVED-AC-09 끊김(목록)', () => {
  it('「저장 취소」·「더 보기」 aria-disabled, 눌러도 요청 0 + G-101', async () => {
    const { unsave, load } = setup({ connection: 'offline', load: vi.fn(async () => page([entry(1)], 'c:2')) });
    await settle();
    const more = screen.getByRole('button', { name: SAVED_COPY.more });
    expect(more.getAttribute('aria-disabled')).toBe('true');
    expect(unsaveButtons()[0]!.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(unsaveButtons()[0]!);
    fireEvent.click(more);
    expect(unsave).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe(SAVED_COPY.offlineList);
  });
});

describe('SAVED-AC-10 saved.changed', () => {
  it('취소된 ID는 목록에서 빠지고, 새 ID는 첫 페이지 재조회, 낭독 0', async () => {
    const { rerender, load, announce, props } = setup();
    await settle();
    rerender(<SavedItems {...props} savedIds={new Set([U(1), U(3)])} />);
    expect(screen.getAllByRole('link')).toHaveLength(2);
    load.mockResolvedValueOnce(page([entry(4), entry(1), entry(3)]));
    rerender(<SavedItems {...props} savedIds={new Set([U(4), U(1), U(3)])} />);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(announce).not.toHaveBeenCalled();
  });
});

describe('SAVED-AC-11 링크', () => {
  it('원문 = /c/:id#message-:id, 답글 = ?thread=:root, 활성화 → onOpen, 복원 대상 링크에 포커스', async () => {
    expect(savedItemHref(entry(1))).toBe(`/c/${C}#message-${U(1)}`);
    expect(savedItemHref(entry(2, { rootId: U(9) }))).toBe(`/c/${C}?thread=${U(9)}#message-${U(2)}`);
    const { onOpen } = setup({ restoreFocusId: U(2), load: vi.fn(async () => page([entry(1), entry(2, { rootId: U(9) })])) });
    await settle();
    const links = screen.getAllByRole('link');
    expect(document.activeElement).toBe(links[1]);
    expect(links[1]!.getAttribute('href')).toBe(`/c/${C}?thread=${U(9)}#message-${U(2)}`);
    expect(links[1]!.textContent).toContain(SAVED_COPY.threadReply);
    fireEvent.click(links[1]!);
    expect(onOpen).toHaveBeenCalledWith(`/c/${C}?thread=${U(9)}#message-${U(2)}`, U(2));
  });
});

describe('SAVED-AC-12 미리보기', () => {
  it('서식은 텍스트로(HTML 요소 0), 첨부 수·DM 표기', async () => {
    setup({ load: vi.fn(async () => page([entry(1, { body: '**굵게** `코드` [링크](https://a.test)', attachmentCount: 2, conversation: { kind: 'dm', name: null } })])) });
    await settle();
    const preview = document.querySelector('.saved-preview')!;
    expect(preview.textContent).toBe('굵게 코드 링크');
    expect(preview.querySelector('strong, a, b, h1, h2, h3, ul, ol, li')).toBeNull();
    expect(screen.getByText(SAVED_COPY.attachments(2))).toBeTruthy();
    expect(screen.getByRole('link').textContent).toContain('DM ·');
  });
});
