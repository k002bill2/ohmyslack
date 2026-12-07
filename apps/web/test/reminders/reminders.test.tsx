/** CMP-41 나중에 알림 웹(UI_STATES §2-20, REMIND-AC-01–10). 참고 출처: 일반 관념(정한 시각에 메시지를 다시 알려 주는 기능). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageItem, type MessageItemData, type MessageItemProps } from '../../src/features/conversation/index.js';
import { reminderFailureNote } from '../../src/features/reminders/index.js';
import type { ActionResult, ReminderMark } from '../../src/data/index.js';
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
