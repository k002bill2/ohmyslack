/** CMP-40 스레드 알림 끄기 웹(UI_STATES §2-19, TMUTE-AC-01–09). 참고 출처: 일반 관념(대화 묶음 단위로 알림을 끄는 기능). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageItem, type MessageItemData, type MessageItemProps } from '../../src/features/conversation/index.js';
import { ThreadPanel, type ThreadPanelProps } from '../../src/features/thread/index.js';
import { createUnreadLoader, UnreadsScreen } from '../../src/features/unreads/index.js';
import type { ActionResult, Space } from '../../src/data/index.js';
import { ERROR_COPY, SAVED_COPY, THREAD_MUTE_COPY, UNREADS_COPY } from '../../src/ui/copy.js';
import { openMessageMenu } from '../helpers/message-menu.js';
import { CONV, U, flush as tick, setup as setupHttp } from '../sync/fake-server.js';

afterEach(cleanup);

const ROOT: MessageItemData = { id: 'r1', author: '브리핑', createdAt: '2026-12-06T00:00:00Z', body: '오늘 브리핑', authorId: 'bot', replyCount: 3 };
const REPLY: MessageItemData = { id: 'a1', author: '홍길동', createdAt: '2026-12-06T00:01:00Z', body: '답글', authorId: 'u2' };
const ok = async (): Promise<ActionResult<null>> => ({ ok: true, value: null });
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};
type Toggle = NonNullable<MessageItemProps['onThreadMute']>;

function renderPanel(actions: Partial<NonNullable<ThreadPanelProps['messageActions']>> = {}, root: MessageItemData = ROOT, variant: ThreadPanelProps['variant'] = 'wide') {
  const onThreadMute = vi.fn<Toggle>(ok);
  const announce = vi.fn();
  const messageActions = { selfId: 'me', announce, onThreadMute, mutedThreadIds: new Set<string>(), threadMuteDisabled: false, ...actions };
  const props: ThreadPanelProps = { variant, root, replies: [REPLY], onClose: vi.fn(), onSend: vi.fn(), announce, messageActions, spaceTitle: 'general' };
  const view = render(<ThreadPanel {...props} />);
  const rerender = (next: Partial<NonNullable<ThreadPanelProps['messageActions']>>) => view.rerender(<ThreadPanel {...props} messageActions={{ ...messageActions, ...next }} />);
  return { onThreadMute: messageActions.onThreadMute, announce, rerender };
}

function renderItem(props: Partial<MessageItemProps> = {}, message: Partial<MessageItemData> = {}) {
  const onThreadMute = vi.fn<Toggle>(ok);
  const announce = vi.fn();
  const view = render(
    <ul>
      <MessageItem message={{ ...ROOT, ...message }} selfId="me" onSave={ok} savedIds={new Set()} onThreadMute={onThreadMute} mutedThreadIds={new Set()} onReact={ok} onReply={() => undefined} announce={announce} actionMode="toolbar" {...props} />
    </ul>,
  );
  return { ...view, onThreadMute: (props.onThreadMute as typeof onThreadMute | undefined) ?? onThreadMute, announce };
}

const headerButton = () => screen.getByRole('button', { name: /스레드 알림 (끄기|켜기)/ });
const menuNames = () => within(openMessageMenu(screen.getAllByRole('listitem')[0]!)).getAllByRole('menuitem').map((b) => b.textContent);

describe('TMUTE-AC-01 헤더 토글', () => {
  it('TMUTE-AC-01 G-146 버튼 → 토글 1회, 2xx 뒤 「스레드 알림 켜기」·부제 G-147·낭독 G-148', async () => {
    const h = renderPanel();
    const button = headerButton();
    expect(button.getAttribute('aria-label')).toBe(THREAD_MUTE_COPY.mute);
    expect(button.getAttribute('title')).toBe(THREAD_MUTE_COPY.mute);
    expect(button.hasAttribute('aria-pressed')).toBe(false);
    expect(button.querySelector('svg[data-icon="bell"][aria-hidden="true"]')).not.toBeNull();
    expect(button.closest('.thread-header')?.lastElementChild?.contains(button)).toBe(true);
    await act(async () => void fireEvent.click(button));
    expect(h.onThreadMute).toHaveBeenCalledTimes(1);
    expect(h.onThreadMute).toHaveBeenCalledWith('r1', true);
    expect(h.announce).toHaveBeenCalledWith(THREAD_MUTE_COPY.mutedDone);
    // 낙관적 표시 없음 — 서버 집합이 바뀌어야 라벨이 바뀐다.
    expect(headerButton().getAttribute('aria-label')).toBe(THREAD_MUTE_COPY.mute);
    h.rerender({ mutedThreadIds: new Set(['r1']) });
    expect(headerButton().getAttribute('aria-label')).toBe(THREAD_MUTE_COPY.unmute);
    expect(headerButton().querySelector('svg[data-icon="bell-off"]')).not.toBeNull();
    expect(document.querySelector('.thread-subtitle')?.textContent).toBe(`general · 답글 1 · ${THREAD_MUTE_COPY.mutedMark}`);
    await act(async () => void fireEvent.click(headerButton()));
    expect(h.onThreadMute).toHaveBeenLastCalledWith('r1', false);
    expect(h.announce).toHaveBeenLastCalledWith(THREAD_MUTE_COPY.unmutedDone);
  });

  it('TMUTE-AC-01 같은 결과 문구가 연속이어도 매번 낭독 경로를 부른다', async () => {
    const h = renderPanel();
    await act(async () => void fireEvent.click(headerButton()));
    h.rerender({ mutedThreadIds: new Set() });
    await act(async () => void fireEvent.click(headerButton()));
    expect(h.announce.mock.calls.filter(([t]) => t === THREAD_MUTE_COPY.mutedDone)).toHaveLength(2);
  });

  it('TMUTE-AC-01 원문이 삭제된 스레드·토글 콜백 없음 → 헤더 버튼 없음', () => {
    renderPanel({}, { ...ROOT, deleted: true });
    expect(screen.queryByRole('button', { name: THREAD_MUTE_COPY.mute })).toBeNull();
    cleanup();
    renderPanel({ onThreadMute: undefined } as never);
    expect(screen.queryByRole('button', { name: THREAD_MUTE_COPY.mute })).toBeNull();
  });

  it('TMUTE-AC-01 compact: 닫기(뒤로)가 앞, 토글은 제목 뒤 끝', () => {
    renderPanel({}, ROOT, 'compact');
    const header = document.querySelector('.thread-header')!;
    expect(header.firstElementChild).toBe(screen.getByRole('button', { name: '뒤로' }));
    expect(header.lastElementChild).toBe(headerButton());
  });
});

describe('TMUTE-AC-02 메뉴·시트 항목', () => {
  it('TMUTE-AC-02 답글 ≥ 1 원문 메뉴: 「저장」 다음 「스레드 알림 끄기」, 꺼져 있으면 「켜기」', () => {
    renderItem();
    expect(menuNames().slice(0, 4)).toEqual(['반응 추가…', SAVED_COPY.save, THREAD_MUTE_COPY.mute, expect.stringContaining('스레드로 답글')]);
    cleanup();
    renderItem({ mutedThreadIds: new Set(['r1']) });
    expect(menuNames()[2]).toBe(THREAD_MUTE_COPY.unmute);
  });

  it('TMUTE-AC-02 답글 0 원문·삭제·전송 중 메시지에는 항목 없음', () => {
    renderItem({}, { replyCount: 0 });
    expect(menuNames()).not.toContain(THREAD_MUTE_COPY.mute);
    cleanup();
    renderItem({ actionMode: 'sheet' }, { deleted: true });
    expect(screen.queryByRole('button', { name: '메시지 작업' })).toBeNull();
    cleanup();
    renderItem({ actionMode: 'sheet' }, { pending: { clientMessageId: 'c1', conversationId: 'c', authorId: 'me', body: 'x', status: 'sending' } as never });
    const trigger = screen.queryByRole('button', { name: '메시지 작업' });
    if (trigger !== null) fireEvent.click(trigger);
    expect(screen.queryByRole('button', { name: THREAD_MUTE_COPY.mute })).toBeNull();
  });

  it('TMUTE-AC-02 스레드 패널의 답글에는 항목 없음, 원문에는 있음', () => {
    renderPanel();
    const [rootItem, replyItem] = screen.getAllByRole('listitem');
    expect(within(openMessageMenu(replyItem!)).queryByRole('menuitem', { name: THREAD_MUTE_COPY.mute })).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(within(openMessageMenu(rootItem!)).getByRole('menuitem', { name: THREAD_MUTE_COPY.mute })).toBeTruthy();
  });

  it('TMUTE-AC-02 시트(compact): 「저장」 바로 다음 항목, 고르면 토글', async () => {
    const h = renderItem({ actionMode: 'sheet' });
    fireEvent.click(screen.getByRole('button', { name: '메시지 작업' }));
    const items = Array.from(document.querySelectorAll('.msg-sheet-items .msg-sheet-item')).map((b) => b.textContent);
    expect(items.slice(0, 3)).toEqual([SAVED_COPY.save, THREAD_MUTE_COPY.mute, '답글']);
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: THREAD_MUTE_COPY.mute })));
    expect(h.onThreadMute).toHaveBeenCalledWith('r1', true);
  });
});

describe('TMUTE-AC-03·04 스레드 요약 표지', () => {
  it('TMUTE-AC-03 꺼진 스레드 요약: 꺼짐 글리프 + visually-hidden G-147, 「새 답글」 없음', () => {
    renderItem({ onOpenThread: vi.fn(), mutedThreadIds: new Set(['r1']), threadUnread: false });
    const summary = document.querySelector('.thread-summary')!;
    expect(summary.querySelector('svg[data-icon="bell-off"][aria-hidden="true"]')).not.toBeNull();
    expect(summary.querySelector('.visually-hidden')?.textContent).toBe(THREAD_MUTE_COPY.mutedMark);
    expect(summary.textContent).not.toContain('새 답글');
    // 사용자 본문(MessageBody) 안에는 svg를 넣지 않는다.
    expect(document.querySelector('.msg-body svg')).toBeNull();
    cleanup();
    renderItem({ onOpenThread: vi.fn(), mutedThreadIds: new Set(), threadUnread: false });
    expect(document.querySelector('.thread-summary svg[data-icon="bell-off"]')).toBeNull();
  });

  it('TMUTE-AC-04 서버가 멘션으로 남긴 꺼진 스레드: 「새 답글」 + 꺼짐 글리프 둘 다', () => {
    renderItem({ onOpenThread: vi.fn(), mutedThreadIds: new Set(['r1']), threadUnread: true });
    const summary = document.querySelector('.thread-summary')!;
    expect(summary.textContent).toContain('새 답글');
    expect(summary.querySelector('svg[data-icon="bell-off"]')).not.toBeNull();
  });
});

describe('TMUTE-AC-05 새 글 화면', () => {
  it('TMUTE-AC-05 스레드 행은 서버 unread_threads만 따른다(끈 스레드여도 서버가 남기면 행이 있다)', async () => {
    const space: Space = { id: 'c1', kind: 'channel', name: 'general', unreadCount: 0, mentionCount: 0, unreadThreadCount: 1, unreadThreadRoots: ['r1'], unreadReplyCount: 1, lastReadSeq: 0 };
    const load = vi.fn(async () => ({ ok: true as const, value: { messages: [], hasMore: false, lastRawSeq: 0 } }));
    render(<UnreadsScreen spaces={[space]} connection="connected" loader={createUnreadLoader(load)} markRead={vi.fn(ok)} announce={vi.fn()} onOpen={vi.fn()} />);
    await settle();
    expect(screen.getAllByRole('link', { name: UNREADS_COPY.openThread }).map((a) => a.getAttribute('href'))).toEqual(['/c/c1?thread=r1']);
  });
});

describe('TMUTE-AC-06 확인 전·재조회', () => {
  it('TMUTE-AC-06 응답 전(mutedThreadIds 없음) 헤더·메뉴 토글 aria-disabled, 눌러도 요청 0 → 응답 뒤 활성', async () => {
    const h = renderPanel({ mutedThreadIds: undefined } as never);
    expect(headerButton().getAttribute('aria-disabled')).toBe('true');
    expect(headerButton().getAttribute('aria-label')).toBe(THREAD_MUTE_COPY.mute);
    await act(async () => void fireEvent.click(headerButton()));
    const rootItem = screen.getAllByRole('listitem')[0]!;
    const item = within(openMessageMenu(rootItem)).getByRole('menuitem', { name: THREAD_MUTE_COPY.mute });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    await act(async () => void fireEvent.click(item));
    expect(h.onThreadMute).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    h.rerender({ mutedThreadIds: new Set() });
    expect(headerButton().hasAttribute('aria-disabled')).toBe(false);
  });

  it('TMUTE-AC-06 시작·재연결 복귀·패널 열기에서 GET /api/threads/muted 1회씩', async () => {
    const h = setupHttp();
    h.server.on('GET /api/threads/muted', () => ({ status: 200, body: { root_message_ids: [U(101)] } }));
    const count = () => h.server.log.filter((l) => l === 'GET /api/threads/muted').length;
    const drain = async () => {
      for (let i = 0; i < 8; i += 1) await tick();
    };
    expect(h.ds.getSnapshot().mutedThreadIds).toBeUndefined();
    h.ds.open?.(CONV);
    await h.ds.resume();
    await drain();
    expect(count()).toBe(1);
    await h.ds.resume();
    await drain();
    expect(count()).toBe(2);
    h.ds.openThread?.(U(101));
    await drain();
    expect(count()).toBe(3);
    expect([...(h.ds.getSnapshot().mutedThreadIds ?? [])]).toEqual([U(101)]);
  });
});

describe('TMUTE-AC-07 끊김', () => {
  it('TMUTE-AC-07 끊김 → aria-disabled, 눌러도 요청 0 + G-149(role=alert)', async () => {
    const h = renderPanel({ threadMuteDisabled: true });
    expect(headerButton().getAttribute('aria-disabled')).toBe('true');
    await act(async () => void fireEvent.click(headerButton()));
    expect(h.onThreadMute).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(THREAD_MUTE_COPY.offline);
    cleanup();
    const item = renderItem({ threadMuteDisabled: true });
    const menuitem = within(openMessageMenu(screen.getByRole('listitem'))).getByRole('menuitem', { name: THREAD_MUTE_COPY.mute });
    expect(menuitem.getAttribute('aria-disabled')).toBe('true');
    await act(async () => void fireEvent.click(menuitem));
    expect(item.onThreadMute).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(THREAD_MUTE_COPY.offline);
  });
});

describe('TMUTE-AC-08 실패 안내', () => {
  it.each([
    [{ ok: false, status: 404 } as const, THREAD_MUTE_COPY.notFound],
    [{ ok: false, status: 409, code: 'thread_mute_limit' } as const, THREAD_MUTE_COPY.limit],
    [{ ok: false, status: 429 } as const, THREAD_MUTE_COPY.failed(ERROR_COPY.rateLimited)],
    [{ ok: false, status: 503 } as const, THREAD_MUTE_COPY.failed(ERROR_COPY.server)],
    [{ ok: false, status: 'network' } as const, THREAD_MUTE_COPY.failed(ERROR_COPY.network)],
    [{ ok: false, status: 'network', timedOut: true } as const, THREAD_MUTE_COPY.unconfirmed],
  ])('TMUTE-AC-08 %o → 항목 안내(role=alert), 낭독 없음', async (result, text) => {
    const h = renderPanel({ onThreadMute: vi.fn<Toggle>(async () => result) });
    await act(async () => void fireEvent.click(headerButton()));
    expect(screen.getByRole('alert').textContent).toBe(text);
    expect(h.announce).not.toHaveBeenCalled();
  });

  it('TMUTE-AC-08 404 → G-150 + muted ids 재조회(데이터 계층)', async () => {
    const h = setupHttp();
    h.server.on('GET /api/threads/muted', () => ({ status: 200, body: { root_message_ids: [] } }));
    h.server.on(`PUT /api/threads/${U(101)}/mute`, () => ({ status: 404, body: { error: { code: 'not_found', message: 'x' } } }));
    await h.ds.resume();
    for (let i = 0; i < 8; i += 1) await tick();
    const before = h.server.log.filter((l) => l === 'GET /api/threads/muted').length;
    const result = await h.ds.muteThread?.(U(101));
    for (let i = 0; i < 8; i += 1) await tick();
    expect(result).toMatchObject({ ok: false, status: 404 });
    expect(h.server.log.filter((l) => l === 'GET /api/threads/muted').length).toBe(before + 1);
    renderPanel({ onThreadMute: vi.fn<Toggle>(async () => result!) });
    await act(async () => void fireEvent.click(headerButton()));
    expect(screen.getByRole('alert').textContent).toBe(THREAD_MUTE_COPY.notFound);
  });
});

describe('TMUTE-AC-09 포커스', () => {
  it('TMUTE-AC-09 헤더 토글 뒤 포커스는 누른 버튼 그대로(라벨만 바뀜)', async () => {
    const h = renderPanel();
    const button = headerButton();
    button.focus();
    await act(async () => void fireEvent.click(button));
    h.rerender({ mutedThreadIds: new Set(['r1']) });
    expect(headerButton()).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('TMUTE-AC-09 메뉴에서 고르면 포커스는 returnFocus(더보기 버튼)', async () => {
    renderItem();
    const li = screen.getByRole('listitem');
    const more = within(li).getByRole('button', { name: '더보기' });
    const menu = openMessageMenu(li);
    await act(async () => void fireEvent.click(within(menu).getByRole('menuitem', { name: THREAD_MUTE_COPY.mute })));
    expect(document.activeElement).toBe(more);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('r1 리뷰 반영 (W-33 r1)', () => {
  it('[P2] 헤더 요청이 비행 중이면 메뉴 항목도 aria-disabled — 골라도 토글 요청 1회', async () => {
    let finish: (r: ActionResult<null>) => void = () => undefined;
    const onThreadMute = vi.fn<Toggle>(() => new Promise((r) => (finish = r)));
    const h = renderPanel({ onThreadMute });
    await act(async () => void fireEvent.click(headerButton()));
    // 데이터 계층이 비행 중 id를 스냅샷(muteInFlight → threadMutePending)으로 알린다.
    h.rerender({ threadMutePending: new Set(['r1']) });
    expect(headerButton().getAttribute('aria-disabled')).toBe('true');
    const item = within(openMessageMenu(screen.getAllByRole('listitem')[0]!)).getByRole('menuitem', { name: THREAD_MUTE_COPY.mute });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    await act(async () => void fireEvent.click(item));
    expect(onThreadMute).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true, value: null }));
  });

  it('[P2] 부제: 「채널 · 답글 n」만 말줄임 요소 안, 「· 알림 꺼짐」 표지는 그 밖(DOM 구조)', () => {
    renderPanel({ mutedThreadIds: new Set(['r1']) });
    const subtitle = document.querySelector('.thread-subtitle')!;
    const text = subtitle.querySelector('.thread-subtitle-text')!;
    const mark = subtitle.querySelector('.thread-mute-mark')!;
    expect(text.textContent).toBe('general · 답글 1');
    expect(text.contains(mark)).toBe(false);
    expect(mark.parentElement).toBe(subtitle);
    // CSS 규칙(flex·말줄임·flex: none)은 jsdom이 적용하지 않는다 — thread-subtitle-css.test.ts가 규칙으로 본다.
  });
});
