/** CMP-41 나중에 알림 웹(UI_STATES §2-20, REMIND-AC-01–10). 참고 출처: 일반 관념(정한 시각에 메시지를 다시 알려 주는 기능). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageItem, type MessageItemData, type MessageItemProps } from '../../src/features/conversation/index.js';
import { Reminders, reminderFailureNote, type RemindersProps } from '../../src/features/reminders/index.js';
import { createReminderState, toReminderEntry } from '../../src/data/reminders.js';
import { U } from '../sync/fake-server.js';
import { Sidebar } from '../../src/features/sidebar/index.js';
import type { ActionResult, ReminderEntry, ReminderMark } from '../../src/data/index.js';
import { ERROR_COPY, REMINDER_COPY, SAVED_COPY, THREAD_MUTE_COPY } from '../../src/ui/copy.js';
import { openMessageMenu } from '../helpers/message-menu.js';

/** 2026-12-07 15:00 KST. */
const NOW = new Date('2026-12-07T06:00:00Z');
const ROOT: MessageItemData = { id: 'm1', author: '홍길동', createdAt: '2026-12-07T05:00:00Z', body: '나중에 볼 글', authorId: 'u2', replyCount: 2 };
const ok = async (): Promise<ActionResult<null>> => ({ ok: true, value: null });
type SetFn = NonNullable<MessageItemProps['onSetReminder']>;
type ClearFn = NonNullable<MessageItemProps['onClearReminder']>;
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderItem(props: Partial<MessageItemProps> = {}, message: Partial<MessageItemData> = {}, unconfirmed = false) {
  const onSetReminder = vi.fn<SetFn>(ok);
  const onClearReminder = vi.fn<ClearFn>(ok);
  const announce = vi.fn();
  const base: MessageItemProps = {
    message: { ...ROOT, ...message },
    selfId: 'me',
    onSave: ok,
    savedIds: new Set(),
    onThreadMute: ok,
    mutedThreadIds: new Set(),
    onReply: () => undefined,
    announce,
    actionMode: 'toolbar',
    ...(unconfirmed ? {} : { reminders: new Map() }),
    onSetReminder,
    onClearReminder,
    ...props,
  };
  const view = render(<ul><MessageItem {...base} /></ul>);
  const rerender = (next: Partial<MessageItemProps>) => view.rerender(<ul><MessageItem {...base} {...next} /></ul>);
  return { ...view, rerender, onSetReminder: (props.onSetReminder as typeof onSetReminder | undefined) ?? onSetReminder, onClearReminder: (props.onClearReminder as typeof onClearReminder | undefined) ?? onClearReminder, announce };
}

const item = () => screen.getAllByRole('listitem')[0]!;
const menuNames = () => within(openMessageMenu(item())).getAllByRole('menuitem').map((b) => b.querySelector('.msg-menu-label')?.textContent);
const pickMenu = (name: string) => fireEvent.click(within(openMessageMenu(item())).getByRole('menuitem', { name }));
const marks = (remindAt: string, firedAt: string | null = null): ReadonlyMap<string, ReminderMark> => new Map([['m1', { remindAt, firedAt }]]);

describe('REMIND-AC-01 메뉴·시트 항목', () => {
  it('REMIND-AC-01 알림 없음 → 「나중에 알림…」이 저장·스레드 알림 끄기 다음, 답글 앞', () => {
    renderItem();
    const names = menuNames();
    const at = names.indexOf(REMINDER_COPY.menuSet);
    expect(at).toBe(names.indexOf(THREAD_MUTE_COPY.mute) + 1);
    expect(names.indexOf(SAVED_COPY.save)).toBeLessThan(at);
    expect(names[at + 1]).toBe('스레드로 답글');
    expect(names).not.toContain(REMINDER_COPY.menuClear);
  });

  it('REMIND-AC-01 알림 있음 → 「알림 시간 바꾸기…」 + 「알림 지우기」', () => {
    renderItem({ reminders: marks('2026-12-07T07:20:00Z') });
    const names = menuNames();
    expect(names).toContain(REMINDER_COPY.menuChange);
    expect(names[names.indexOf(REMINDER_COPY.menuChange) + 1]).toBe(REMINDER_COPY.menuClear);
    expect(names).not.toContain(REMINDER_COPY.menuSet);
  });

  it('REMIND-AC-01 compact 시트에도 같은 항목(저장 다음)', () => {
    renderItem({ actionMode: 'sheet', reminders: marks('2026-12-07T07:20:00Z') });
    fireEvent.click(screen.getByRole('button', { name: '메시지 작업' }));
    const names = Array.from(document.querySelectorAll('.msg-sheet-items .msg-sheet-item')).map((b) => b.textContent);
    expect(names.slice(0, 4)).toEqual([SAVED_COPY.save, THREAD_MUTE_COPY.mute, REMINDER_COPY.menuChange, REMINDER_COPY.menuClear]);
  });

  it('REMIND-AC-01 삭제·전송 중 메시지는 항목 없음', () => {
    renderItem({ actionMode: 'sheet' }, { deleted: true });
    expect(screen.queryByRole('button', { name: '메시지 작업' })).toBeNull();
    cleanup();
    renderItem({ actionMode: 'sheet' }, { pending: { clientMessageId: 'c1', conversationId: 'c', authorId: 'me', body: 'x', status: 'sending' } as never });
    const trigger = screen.queryByRole('button', { name: '메시지 작업' });
    if (trigger !== null) fireEvent.click(trigger);
    expect(document.body.textContent).not.toContain(REMINDER_COPY.menuSet);
  });

  it('REMIND-AC-01 편집 중에는 메뉴·시트 항목을 숨긴다(표지는 유지)', () => {
    renderItem({ actionMode: 'sheet', reminders: marks('2026-12-07T07:20:00Z'), onEdit: ok }, { authorId: 'me' });
    fireEvent.click(screen.getByRole('button', { name: '메시지 작업' }));
    fireEvent.click(screen.getByRole('button', { name: '수정' }));
    expect(document.querySelector('.msg-reminder-mark')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '메시지 작업' }));
    expect(document.body.textContent).not.toContain(REMINDER_COPY.menuChange);
  });

  it('REMIND-AC-01 목록 확인 전(reminders undefined) → 「나중에 알림…」 aria-disabled, 눌러도 Dialog·요청 0', () => {
    const h = renderItem({}, {}, true);
    const entry = within(openMessageMenu(item())).getByRole('menuitem', { name: REMINDER_COPY.menuSet });
    expect(entry.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(entry);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h.onSetReminder).not.toHaveBeenCalled();
  });

  it('REMIND-AC-01 쓰기 비행 중(reminderPending) → 항목 aria-disabled', () => {
    renderItem({ reminderPending: new Set(['m1']) });
    expect(within(openMessageMenu(item())).getByRole('menuitem', { name: REMINDER_COPY.menuSet }).getAttribute('aria-disabled')).toBe('true');
  });
});

describe('REMIND-AC-02 시각 선택 Dialog', () => {
  it('REMIND-AC-02 선택지 5개 + 계산된 절대 시각(오늘이면 「오늘」, 내일 오전 9시 = 12월 8일 오전 9:00)', () => {
    renderItem();
    pickMenu(REMINDER_COPY.menuSet);
    const dialog = screen.getByRole('dialog', { name: REMINDER_COPY.title });
    const group = within(dialog).getByRole('radiogroup', { name: REMINDER_COPY.choiceGroup });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-describedby') === null ? '' : document.getElementById(r.getAttribute('aria-describedby')!)?.textContent)).toEqual([
      '오늘 오후 3:20',
      '오늘 오후 4:00',
      '오늘 오후 6:00',
      '12월 8일 오전 9:00',
      '',
    ]);
    expect(within(group).getAllByRole('radio').map((r) => (r as HTMLInputElement).labels?.[0]?.textContent)).toEqual(['20분 뒤', '1시간 뒤', '3시간 뒤', '내일 오전 9시', '직접 선택']);
  });
});

describe('REMIND-AC-03 직접 선택 범위', () => {
  it('REMIND-AC-03 범위 밖 → G-161·「알림 설정」 aria-disabled, 요청 0', () => {
    const h = renderItem();
    pickMenu(REMINDER_COPY.menuSet);
    fireEvent.click(screen.getByRole('radio', { name: REMINDER_COPY.choices.custom }));
    const input = document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    expect(input.min).toBe('2026-12-07T15:01');
    expect(input.max).toBe('2027-01-06T15:00');
    fireEvent.change(input, { target: { value: '2027-02-01T09:00' } });
    expect(screen.getByText('1분 뒤부터 30일 안의 시각을 골라 주세요')).toBeTruthy();
    const confirm = screen.getByRole('button', { name: REMINDER_COPY.confirm });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(confirm);
    expect(h.onSetReminder).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '2026-12-07T15:00' } });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    fireEvent.change(input, { target: { value: '2026-12-07T18:30' } });
    expect(confirm.hasAttribute('aria-disabled')).toBe(false);
  });

  it('REMIND-AC-03 기존 알림 바꾸기는 「직접 선택」에 현재 값을 채워 연다', () => {
    renderItem({ reminders: marks('2026-12-08T00:00:00Z') });
    pickMenu(REMINDER_COPY.menuChange);
    expect((screen.getByRole('radio', { name: REMINDER_COPY.choices.custom }) as HTMLInputElement).checked).toBe(true);
    expect(document.querySelector<HTMLInputElement>('input[type="datetime-local"]')?.value).toBe('2026-12-08T09:00');
  });
});

describe('REMIND-AC-04 알림 설정', () => {
  it('REMIND-AC-04 「1시간 뒤」 → setReminder 1회(UTC ISO), 2xx 뒤 Dialog 닫힘·낭독 G-162·포커스 트리거(더보기)', async () => {
    const h = renderItem();
    const more = within(item()).getByRole('button', { name: '더보기' });
    pickMenu(REMINDER_COPY.menuSet);
    fireEvent.click(screen.getByRole('radio', { name: '1시간 뒤' }));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: REMINDER_COPY.confirm })));
    await settle();
    expect(h.onSetReminder).toHaveBeenCalledTimes(1);
    expect(h.onSetReminder).toHaveBeenCalledWith('m1', '2026-12-07T07:00:00.000Z');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h.announce).toHaveBeenCalledWith('오후 4:00에 알려 드립니다');
    expect(document.activeElement).toBe(more);
    // 낙관적 표시 없음 — 서버 2xx로 표지 집합이 바뀌어야 표지가 생긴다.
    expect(document.querySelector('.msg-reminder-mark')).toBeNull();
    h.rerender({ reminders: marks('2026-12-07T07:00:00.000Z') });
    expect(document.querySelector('.msg-reminder-mark')?.getAttribute('aria-label')).toBe('오후 4:00 알림');
  });

  it('REMIND-AC-08 메뉴 「알림 지우기」 → clearReminder 1회 + 낭독 「알림을 지웠습니다」', async () => {
    const h = renderItem({ reminders: marks('2026-12-07T07:20:00Z') });
    pickMenu(REMINDER_COPY.menuClear);
    await settle();
    expect(h.onClearReminder).toHaveBeenCalledTimes(1);
    expect(h.onClearReminder).toHaveBeenCalledWith('m1');
    expect(h.announce).toHaveBeenCalledWith(REMINDER_COPY.cleared);
  });

  it('REMIND-AC-04 같은 낭독이 연속이어도 매번 낭독 경로를 부른다', async () => {
    const h = renderItem({ reminders: marks('2026-12-07T07:20:00Z') });
    pickMenu(REMINDER_COPY.menuClear);
    await settle();
    pickMenu(REMINDER_COPY.menuClear);
    await settle();
    expect(h.announce.mock.calls.filter(([t]) => t === REMINDER_COPY.cleared)).toHaveLength(2);
  });
});

describe('REMIND-AC-05 메시지 표지', () => {
  it('REMIND-AC-05 저장 표지 바로 뒤, 시각 텍스트, role=img + 접근 이름, 탭 순서 0', () => {
    renderItem({ savedIds: new Set(['m1']), reminders: marks('2026-12-07T07:20:00Z') });
    const row = document.querySelector('.msg-reactions')!;
    const saved = row.querySelector('.msg-saved-mark')!;
    const mark = row.querySelector('.msg-reminder-mark')!;
    expect(saved.nextElementSibling).toBe(mark);
    expect(mark.getAttribute('role')).toBe('img');
    expect(mark.getAttribute('aria-label')).toBe('오후 4:20 알림');
    expect(mark.textContent).toBe('오후 4:20');
    expect(mark.querySelector('svg[data-icon="clock"][aria-hidden="true"]')).not.toBeNull();
    expect(mark.querySelector('button, a, [tabindex]')).toBeNull();
    expect(mark.hasAttribute('tabindex')).toBe(false);
  });

  it('REMIND-AC-05 다른 날이면 날짜 포함, 반응·저장 없어도 줄을 만든다', () => {
    renderItem({ reminders: marks('2026-12-08T00:00:00Z') });
    expect(document.querySelector('.msg-reactions .msg-reminder-mark')?.textContent).toBe('12월 8일 오전 9:00');
  });

  it('REMIND-AC-05 지난 알림(fired_at 또는 시각 지남) → G-167', () => {
    renderItem({ reminders: marks('2026-12-07T05:00:00Z') });
    const mark = document.querySelector('.msg-reminder-mark')!;
    expect(mark.textContent).toBe(REMINDER_COPY.past);
    expect(mark.getAttribute('aria-label')).toBe(REMINDER_COPY.past);
    cleanup();
    renderItem({ reminders: marks('2026-12-08T00:00:00Z', '2026-12-07T05:00:00Z') });
    expect(document.querySelector('.msg-reminder-mark')?.textContent).toBe(REMINDER_COPY.past);
  });
});

describe('REMIND-AC-10 끊김·오류 문구', () => {
  it('REMIND-AC-10 끊김 → 항목 aria-disabled, 누르면 G-175(role=alert), Dialog·요청 0', () => {
    const h = renderItem({ reminderDisabled: true });
    const entry = within(openMessageMenu(item())).getByRole('menuitem', { name: REMINDER_COPY.menuSet });
    expect(entry.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(entry);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe(REMINDER_COPY.offline);
    expect(h.onSetReminder).not.toHaveBeenCalled();
  });

  it('REMIND-AC-10 끊김 중 「알림 지우기」도 요청 0 + G-175', () => {
    const h = renderItem({ reminderDisabled: true, reminders: marks('2026-12-07T07:20:00Z') });
    pickMenu(REMINDER_COPY.menuClear);
    expect(h.onClearReminder).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(REMINDER_COPY.offline);
  });

  it.each([
    [{ status: 400, code: 'invalid_reminder_time' }, '1분 뒤부터 30일 안의 시각을 골라 주세요'],
    [{ status: 404, code: 'not_found' }, '메시지를 찾을 수 없습니다'],
    [{ status: 409, code: 'reminder_limit' }, '알림이 너무 많습니다. 지난 알림을 정리한 뒤 다시 시도해 주세요.'],
    [{ status: 429, code: 'rate_limited' }, `알림을 설정하지 못했습니다. ${ERROR_COPY.rateLimited}`],
    [{ status: 503 }, `알림을 설정하지 못했습니다. ${ERROR_COPY.server}`],
    [{ status: 'network' }, `알림을 설정하지 못했습니다. ${ERROR_COPY.network}`],
    [{ status: 'network', timedOut: true }, '알림 설정 결과를 확인하지 못했습니다'],
  ] as const)('REMIND-AC-10 설정 실패 %o → Dialog 유지 + 오류 줄(role=alert)', async (failure, text) => {
    const onSetReminder = vi.fn<SetFn>(async () => ({ ok: false, ...failure }) as ActionResult<null>);
    renderItem({ onSetReminder });
    pickMenu(REMINDER_COPY.menuSet);
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: REMINDER_COPY.confirm })));
    await settle();
    const dialog = screen.getByRole('dialog', { name: REMINDER_COPY.title });
    expect(within(dialog).getByRole('alert').textContent).toBe(text);
  });

  it('REMIND-AC-10 지우기 실패 문구는 「알림을 지우지 못했습니다」 접두', () => {
    expect(reminderFailureNote(false, { status: 429 })).toBe(`알림을 지우지 못했습니다. ${ERROR_COPY.rateLimited}`);
    expect(reminderFailureNote(false, { status: 'network', timedOut: true })).toBe(REMINDER_COPY.unconfirmed);
  });
});

const entry = (id: string, remindAt: string, firedAt: string | null = null): ReminderEntry => ({
  messageId: id,
  conversationId: 'c1',
  conversation: { kind: 'channel', name: 'general' },
  rootId: id === 'r2' ? 'root' : null,
  authorId: 'u2',
  author: '홍길동',
  body: `본문 ${id}`,
  createdAt: '2026-12-07T05:00:00Z',
  editedAt: null,
  attachmentCount: 0,
  remindAt,
  firedAt,
});

function renderScreen(props: Partial<RemindersProps> = {}) {
  const refresh = vi.fn<RemindersProps['refresh']>(ok);
  const onSet = vi.fn<RemindersProps['onSet']>(ok);
  const onClear = vi.fn<RemindersProps['onClear']>(ok);
  const announce = vi.fn();
  const onOpen = vi.fn();
  const base: RemindersProps = { entries: [], refresh, onSet, onClear, connection: 'connected', announce, onOpen, ...props };
  const view = render(<Reminders {...base} />);
  const rerender = (next: Partial<RemindersProps>) => view.rerender(<Reminders {...base} {...next} />);
  return { ...view, rerender, refresh: (props.refresh as typeof refresh | undefined) ?? refresh, onClear: (props.onClear as typeof onClear | undefined) ?? onClear, onSet, announce, onOpen };
}

describe('REMIND-AC-06 사이드바 행', () => {
  const sidebar = (extra: Partial<Parameters<typeof Sidebar>[0]> = {}) =>
    render(<Sidebar spaces={[]} selectedId={null} collapsed={false} onSelect={() => undefined} onOpenSaved={() => undefined} onOpenUnreads={() => undefined} onOpenReminders={() => undefined} {...extra} />);

  it('REMIND-AC-06 상태판 0개일 때 「새 글」 바로 다음 「나중에 알림」 링크(/reminders, 시계 글리프, 배지 없음 — 상태판 ≥ 1은 STBOARD-AC-02)', () => {
    sidebar({ onOpenStatus: () => undefined, statusSummary: null });
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['저장된 항목', '새 글', REMINDER_COPY.screenTitle]);
    const link = links[2]!;
    expect(link.getAttribute('href')).toBe('/reminders');
    expect(link.querySelector('svg[data-icon="clock"]')).not.toBeNull();
    expect(link.querySelector('.unread-badge')).toBeNull();
    expect(link.hasAttribute('aria-current')).toBe(false);
  });

  it('REMIND-AC-06 현재 화면이면 aria-current=page, 누르면 onOpenReminders(같은 탭)', () => {
    const onOpenReminders = vi.fn();
    sidebar({ remindersCurrent: true, onOpenReminders });
    const link = screen.getByRole('link', { name: REMINDER_COPY.screenTitle });
    expect(link.getAttribute('aria-current')).toBe('page');
    fireEvent.click(link);
    expect(onOpenReminders).toHaveBeenCalledTimes(1);
  });

  it('REMIND-AC-06 접힘: 글자는 시각적으로 숨기고 title로', () => {
    sidebar({ collapsed: true });
    const link = screen.getByRole('link', { name: REMINDER_COPY.screenTitle });
    expect(link.getAttribute('title')).toBe(REMINDER_COPY.screenTitle);
    expect(link.querySelector('.visually-hidden')?.textContent).toBe(REMINDER_COPY.screenTitle);
  });
});

describe('REMIND-AC-07 「나중에 알림」 화면', () => {
  it('REMIND-AC-07 두 섹션: 지난 알림(위)·예정(아래), 섹션 안 remind_at 오름차순', () => {
    renderScreen({
      entries: [entry('p1', '2026-12-07T04:00:00Z'), entry('f1', '2026-12-09T00:00:00Z', '2026-12-07T05:00:00Z'), entry('u1', '2026-12-07T07:20:00Z'), entry('u2', '2026-12-08T00:00:00Z')],
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(REMINDER_COPY.screenTitle);
    const sections = screen.getAllByRole('region');
    expect(sections.map((s) => within(s).getByRole('heading', { level: 2 }).textContent)).toEqual([REMINDER_COPY.sectionPast, REMINDER_COPY.sectionUpcoming]);
    const ids = (s: HTMLElement) => [...s.querySelectorAll('[data-reminder-id]')].map((li) => li.getAttribute('data-reminder-id'));
    expect(ids(sections[0]!)).toEqual(['p1', 'f1']);
    expect(ids(sections[1]!)).toEqual(['u1', 'u2']);
    expect(sections[0]!.querySelector('.reminder-when')?.textContent).toBe(REMINDER_COPY.past);
    expect(sections[1]!.querySelector('.reminder-when')?.textContent).toBe('오후 4:20');
    expect(within(sections[0]!).getAllByRole('button', { name: REMINDER_COPY.done })).toHaveLength(2);
    expect(within(sections[1]!).getAllByRole('button', { name: REMINDER_COPY.menuClear })).toHaveLength(2);
    expect(within(sections[1]!).getAllByRole('button', { name: REMINDER_COPY.change })).toHaveLength(2);
  });

  it('REMIND-AC-07 빈 섹션은 렌더하지 않는다', () => {
    renderScreen({ entries: [entry('u1', '2026-12-07T07:20:00Z')] });
    expect(screen.getAllByRole('region')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: REMINDER_COPY.sectionPast })).toBeNull();
  });

  it('REMIND-AC-07 0건 → 빈 상태 G-172만(섹션·오류 없음)', () => {
    renderScreen({ entries: [] });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(REMINDER_COPY.empty);
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
  });

  it('REMIND-AC-07 목록 전(undefined) → Skeleton·aria-busy, 실패 → G-174 + 「다시 시도」만(빈 문구 동시 표시 0)', async () => {
    const refresh = vi.fn<RemindersProps['refresh']>(async () => ({ ok: false, status: 'network' }));
    renderScreen({ entries: undefined, refresh });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    await settle();
    expect(screen.getByText(`나중에 알림 목록을 불러오지 못했습니다. ${ERROR_COPY.network}`)).toBeTruthy();
    expect(screen.queryByText(REMINDER_COPY.empty)).toBeNull();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: '다시 시도' })));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('REMIND-AC-07 항목 링크 = 원래 위치(답글이면 스레드)', () => {
    const h = renderScreen({ entries: [entry('r2', '2026-12-07T07:20:00Z')] });
    const link = document.querySelector<HTMLAnchorElement>('.saved-link')!;
    expect(link.getAttribute('href')).toBe('/c/c1?thread=root#message-r2');
    fireEvent.click(link);
    expect(h.onOpen).toHaveBeenCalledWith('/c/c1?thread=root#message-r2', 'r2');
  });
});

describe('REMIND-AC-08 완료·지우기', () => {
  it('REMIND-AC-08 「완료」 → DELETE 1회, 항목 제거 뒤 포커스 다음 항목 → 이전 항목 → 빈 상태 h2(body 금지)', async () => {
    const list = [entry('p1', '2026-12-07T04:00:00Z'), entry('p2', '2026-12-07T05:00:00Z')];
    const h = renderScreen({ entries: list });
    const first = screen.getAllByRole('button', { name: REMINDER_COPY.done })[0]!;
    first.focus();
    await act(async () => void fireEvent.click(first));
    await settle();
    expect(h.onClear).toHaveBeenCalledTimes(1);
    expect(h.onClear).toHaveBeenCalledWith('p1');
    expect(h.announce).toHaveBeenCalledWith(REMINDER_COPY.cleared);
    h.rerender({ entries: [list[1]!] });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: REMINDER_COPY.done }));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: REMINDER_COPY.done })));
    await settle();
    h.rerender({ entries: [] });
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toBe(REMINDER_COPY.empty);
  });

  it('REMIND-AC-08 섹션 마지막 항목을 지우면 이전 항목 → 없으면 남은 섹션 h2', async () => {
    const list = [entry('p1', '2026-12-07T04:00:00Z'), entry('u1', '2026-12-07T07:20:00Z')];
    const h = renderScreen({ entries: list });
    const clear = screen.getByRole('button', { name: REMINDER_COPY.menuClear });
    clear.focus();
    await act(async () => void fireEvent.click(clear));
    await settle();
    h.rerender({ entries: [list[0]!] });
    expect(document.activeElement?.textContent).toBe(REMINDER_COPY.sectionPast);
  });

  it('REMIND-AC-08 404 → G-163 + 목록 재조회', async () => {
    const onClear = vi.fn<RemindersProps['onClear']>(async () => ({ ok: false, status: 404 }));
    const h = renderScreen({ entries: [entry('u1', '2026-12-07T07:20:00Z')], onClear });
    await settle();
    const before = h.refresh.mock.calls.length;
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: REMINDER_COPY.menuClear })));
    await settle();
    expect(screen.getByText(REMINDER_COPY.notFound)).toBeTruthy();
    expect(h.refresh.mock.calls.length - before).toBe(1);
  });

  it('REMIND-AC-10 화면: 끊김 → 버튼 aria-disabled, 눌러도 요청 0 + G-175', async () => {
    const h = renderScreen({ entries: [entry('u1', '2026-12-07T07:20:00Z')], connection: 'offline' });
    const clear = screen.getByRole('button', { name: REMINDER_COPY.menuClear });
    expect(clear.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: REMINDER_COPY.change }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(clear);
    expect(h.onClear).not.toHaveBeenCalled();
    expect(screen.getByText(REMINDER_COPY.offline)).toBeTruthy();
  });

  it('REMIND-AC-10 화면: 비행 중(inFlight) 항목 버튼 aria-disabled', () => {
    renderScreen({ entries: [entry('u1', '2026-12-07T07:20:00Z')], inFlight: new Set(['u1']) });
    expect(screen.getByRole('button', { name: REMINDER_COPY.menuClear }).getAttribute('aria-disabled')).toBe('true');
  });

  it('REMIND-AC-04 화면 「시간 바꾸기…」 → Dialog(현재 값) → setReminder 1회, 포커스 버튼 복귀', async () => {
    const h = renderScreen({ entries: [entry('u1', '2026-12-08T00:00:00Z')] });
    const change = screen.getByRole('button', { name: REMINDER_COPY.change });
    change.focus();
    fireEvent.click(change);
    expect(document.querySelector<HTMLInputElement>('input[type="datetime-local"]')?.value).toBe('2026-12-08T09:00');
    fireEvent.click(screen.getByRole('radio', { name: '3시간 뒤' }));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: REMINDER_COPY.confirm })));
    await settle();
    expect(h.onSet).toHaveBeenCalledWith('u1', '2026-12-07T09:00:00.000Z');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(change);
  });
});

describe('REMIND-AC-04 화면 Dialog 닫힌 뒤 포커스(REVIEW 3.14)', () => {
  it('REMIND-AC-04 지난 알림 「시간 바꾸기…」 → 예정 섹션으로 옮겨져도 포커스는 그 항목 「시간 바꾸기…」(body 금지)', async () => {
    const past = entry('p1', '2026-12-07T04:00:00Z', '2026-12-07T04:00:01Z');
    const other = entry('u1', '2026-12-08T00:00:00Z');
    const box: { h?: ReturnType<typeof renderScreen> } = {};
    const onSet = vi.fn<RemindersProps['onSet']>(async (_id, remindAt) => {
      // 실제 데이터 소스처럼 2xx 반영(스냅샷 갱신)이 약속 해소보다 먼저 온다.
      box.h?.rerender({ entries: [{ ...past, remindAt, firedAt: null }, other] });
      return { ok: true, value: null };
    });
    box.h = renderScreen({ entries: [past, other], onSet });
    const change = document.querySelector<HTMLElement>('[data-reminder-id="p1"] .reminder-change')!;
    change.focus();
    fireEvent.click(change);
    fireEvent.click(screen.getByRole('radio', { name: '1시간 뒤' }));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: REMINDER_COPY.confirm })));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    const moved = document.querySelector<HTMLElement>('[data-reminder-id="p1"] .reminder-change')!;
    expect(moved.closest('section')?.querySelector('h2')?.textContent).toBe(REMINDER_COPY.sectionUpcoming);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(moved);
  });

  it('REMIND-AC-04 Dialog가 열린 동안 항목이 사라지면(404 재조회) 포커스는 이웃 항목·섹션 h2(body 금지)', async () => {
    const a = entry('u1', '2026-12-07T07:20:00Z');
    const b = entry('u2', '2026-12-08T00:00:00Z');
    const box: { h?: ReturnType<typeof renderScreen> } = {};
    const onSet = vi.fn<RemindersProps['onSet']>(async () => {
      box.h?.rerender({ entries: [b] });
      return { ok: false, status: 404 };
    });
    box.h = renderScreen({ entries: [a, b], onSet });
    const change = document.querySelector<HTMLElement>('[data-reminder-id="u1"] .reminder-change')!;
    change.focus();
    fireEvent.click(change);
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: REMINDER_COPY.confirm })));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-reminder-id="u2"] .reminder-change'));
  });
});

describe('REMIND-AC-09 화면 열기 재조회·타이머 폴링 0', () => {
  it('REMIND-AC-09 화면을 열면 refresh 1회, 10분이 지나도 추가 요청 0(가짜 타이머)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const h = renderScreen({ entries: [entry('u1', '2026-12-07T07:20:00Z')] });
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await act(async () => void vi.advanceTimersByTime(10 * 60_000));
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it('REMIND-AC-09 연결 복귀(끊김 → 연결됨)는 데이터 소스 복귀가 재조회한다 — 화면은 추가 요청하지 않는다', async () => {
    const h = renderScreen({ entries: [entry('u1', '2026-12-07T07:20:00Z')], connection: 'offline' });
    h.rerender({ connection: 'connected' });
    await settle();
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });
});

describe('W-35 fix1 — Dialog 기준 시각 하나(Codex P2-1·QA P2-1)', () => {
  it('REMIND-AC-03 15:00 열기·15:02 입력·15:01:30 제출 → G-161(aria-invalid·aria-disabled), 요청 0', async () => {
    const h = renderItem();
    pickMenu(REMINDER_COPY.menuSet);
    fireEvent.click(screen.getByRole('radio', { name: REMINDER_COPY.choices.custom }));
    const input = document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    fireEvent.change(input, { target: { value: '2026-12-07T15:02' } });
    const confirm = screen.getByRole('button', { name: REMINDER_COPY.confirm });
    expect(confirm.hasAttribute('aria-disabled')).toBe(false);
    vi.setSystemTime(new Date('2026-12-07T06:01:30Z'));
    await act(async () => void fireEvent.click(confirm));
    await settle();
    expect(h.onSetReminder).not.toHaveBeenCalled();
    expect(screen.getByText('1분 뒤부터 30일 안의 시각을 골라 주세요')).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(input.min).toBe('2026-12-07T15:03');
  });

  it('REMIND-AC-02 23:59 열기·00:00 제출 「내일 오전 9시」 → 표시와 전송이 같은 시각', async () => {
    vi.setSystemTime(new Date('2026-12-07T14:59:00Z'));
    let resolve: (r: ActionResult<null>) => void = () => undefined;
    const onSetReminder = vi.fn<SetFn>(() => new Promise((r) => (resolve = r)));
    renderItem({ onSetReminder });
    pickMenu(REMINDER_COPY.menuSet);
    const radio = screen.getByRole('radio', { name: REMINDER_COPY.choices.tomorrow9 });
    const hint = () => document.getElementById(radio.getAttribute('aria-describedby')!)?.textContent;
    expect(hint()).toBe('12월 8일 오전 9:00');
    fireEvent.click(radio);
    vi.setSystemTime(new Date('2026-12-07T15:00:30Z'));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: REMINDER_COPY.confirm })));
    expect(onSetReminder).toHaveBeenCalledTimes(1);
    expect(onSetReminder.mock.calls[0]?.[1]).toBe('2026-12-09T00:00:00.000Z');
    expect(hint()).toBe('12월 9일 오전 9:00');
    await act(async () => resolve({ ok: true, value: null }));
  });
});

describe('W-35 fix1 — 목록 조회 실패는 캐시가 있어도 보인다(Codex P2-2)', () => {
  const failing = () => vi.fn<RemindersProps['refresh']>(async () => ({ ok: false, status: 503 }));

  it('REMIND-AC-07 빈 캐시(0건) + 조회 실패 → G-174 + 「다시 시도」(빈 상태 G-172 대신)', async () => {
    const refresh = failing();
    renderScreen({ entries: [], refresh });
    await settle();
    expect(screen.getByRole('alert').textContent).toContain('나중에 알림 목록을 불러오지 못했습니다.');
    expect(screen.queryByText(REMINDER_COPY.empty)).toBeNull();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: '다시 시도' })));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('REMIND-AC-07 항목 있는 캐시 + 조회 실패 → 목록 위 오류 줄 + 「다시 시도」, 항목은 그대로', async () => {
    const refresh = failing();
    renderScreen({ entries: [entry('u1', '2026-12-07T07:20:00Z')], refresh });
    await settle();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('나중에 알림 목록을 불러오지 못했습니다.');
    const section = screen.getByRole('region');
    expect(alert.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('[data-reminder-id="u1"]')).not.toBeNull();
    refresh.mockImplementation(ok);
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: '다시 시도' })));
    await settle();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('W-35 fix1 — 뒤로 돌아온 포커스(Codex P2-3)', () => {
  it('REMIND-AC-07 캐시 있는 복귀 → 포커스 = 방금 연 항목 링크(h1이 덮어쓰지 않는다)', async () => {
    renderScreen({ entries: [entry('u1', '2026-12-07T07:20:00Z'), entry('u2', '2026-12-08T00:00:00Z')], restoreFocusId: 'u2' });
    await settle();
    expect(document.activeElement).toBe(document.querySelector('[data-reminder-id="u2"] .saved-link'));
  });

  it('REMIND-AC-07 복귀 대상 없이 열면 포커스 = h1', async () => {
    renderScreen({ entries: [entry('u1', '2026-12-07T07:20:00Z')] });
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });
});


describe('W-35 fix2 — 복귀 대상 삭제·공간 목록 확인', () => {
  it('캐시 복귀 대상이 다른 기기에서 지워졌으면 GET 대기 중에도 h1 포커스', async () => {
    renderScreen({ entries: [entry('u1', '2026-12-08T00:00:00Z')], restoreFocusId: 'gone', refresh: () => new Promise(() => undefined) });
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('공간 목록 확인 전에는 유지하고 확인 후 없는 대화의 본문·이름은 숨긴다', () => {
    const h = renderScreen({ entries: [entry('u1', '2026-12-08T00:00:00Z')] });
    expect(screen.getByText('본문 u1')).toBeTruthy();
    h.rerender({ spaces: [] });
    expect(screen.queryByText('본문 u1')).toBeNull();
    expect(screen.queryByText('general')).toBeNull();
  });
});


it('공간 목록 확인 전에도 데이터 계층의 삭제 ID가 보관 목록을 지우며 clear·GET 실패 뒤 되살리지 않는다', async () => {
  let fail = false;
  const state = createReminderState({ get: async () => {
    if (fail) throw new TypeError('offline');
    return { items: [{ message_id: U(201), conversation_id: U(10), conversation: { kind: 'channel', name: '삭제 전 대화' }, root_id: null, author_id: U(2), body: '삭제 전 본문', created_at: '2026-12-07T00:00:00Z', edited_at: null, attachment_count: 0, remind_at: '2026-12-08T00:00:00Z', fired_at: null }] };
  } }, () => undefined, (i) => toReminderEntry(i, () => 'B'));
  await state.refresh();
  const h = renderScreen({ entries: state.entries(), droppedConversations: state.droppedConversations(), refresh: () => new Promise(() => undefined) });
  expect(screen.getByText('삭제 전 본문')).toBeTruthy();
  state.clear();
  state.dropConversation(U(10));
  h.rerender({ entries: state.entries(), droppedConversations: state.droppedConversations() });
  expect(screen.queryByText('삭제 전 본문')).toBeNull();
  expect(screen.queryByText(/삭제 전 대화/)).toBeNull();
  fail = true;
  expect((await state.refresh()).ok).toBe(false);
  state.clear();
  h.rerender({ entries: state.entries(), droppedConversations: state.droppedConversations() });
  expect(screen.queryByText('삭제 전 본문')).toBeNull();
  h.rerender({ entries: undefined, droppedConversations: new Set() });
  expect(screen.queryByText('삭제 전 본문')).toBeNull();
});
