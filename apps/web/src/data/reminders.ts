/**
 * 내 「나중에 알림」(FR-MSG-16, TRD R3.17). 알림은 sync·change log·WS 프레임에 없는 개인 상태라 버전이 없다:
 * 시작·재연결 복귀·목록 화면 열기·앱이 다시 보일 때 `GET /api/reminders` 1회로 표지·목록을 통째로 맞춘다(진행 중 요청 공유, 타이머 폴링 0).
 * 첫 조회 전(그리고 끊김·세션 종료 뒤)은 `undefined` = 「확인 전」 — 화면은 메뉴 항목을 `aria-disabled`로 둔다(UI_STATES §2-20-2).
 * 조회 중 반영된 쓰기는 그 조회의 오버레이에 기록해 응답에 병합한다 — 늦게 온 옛 목록이 성공한 쓰기를 되돌리지 않는다(W-33 r2 방식).
 */
import { reminderListResponseSchema, type ReminderItem } from '../../../../packages/shared/src/reminders.js';
import type { ActionFailure, ActionResult, ReminderEntry, ReminderMark } from './index.js';

export interface ReminderState {
  /** 메시지 id → 알림 시각. 첫 조회 성공 전이면 undefined(확인 전). */
  marks(): ReadonlyMap<string, ReminderMark> | undefined;
  /** 목록 화면 항목(`remind_at` 오름차순, 동률 message_id 오름차순). 첫 조회 성공 전이면 undefined. */
  entries(): readonly ReminderEntry[] | undefined;
  /** 접근 상실 대화. 확인 전에도 유지하며, 다음 성공 조회는 조회 중 새로 빠진 대화만 남긴다. */
  droppedConversations(): ReadonlySet<string>;
  /** 쓰기 2xx(null = 지움). 진행 중 조회의 오버레이에 기록하고, 확인된 상태면 바로 반영한다. 바뀌었으면 onChange. */
  apply(messageId: string, mark: ReminderMark | null): void;
  /** `GET /api/reminders` — 진행 중이면 그 요청을 공유한다. 결과 = 서버 목록 + 조회 중 반영된 쓰기(메시지별 마지막). */
  refresh(): Promise<ActionResult<null>>;
  /** 끊김·세션 종료: 확인 전으로 되돌리고 진행 중 조회를 무효화한다. */
  clear(): void;
  /** 대화 삭제·접근 상실: 그 대화 항목·표지를 바로 빼고, 지금 진행 중인 조회의 응답에서도 뺀다(뒤에 시작한 조회는 서버를 믿는다). */
  dropConversation(conversationId: string): void;
}

interface Overlay {
  readonly writes: Map<string, ReminderMark | null>;
  /** 조회 시작 뒤 빠진 대화(삭제·접근 상실) — 응답에서 그 대화 항목을 뺀다. */
  readonly dropped: Set<string>;
}

const byTime = (a: ReminderEntry, b: ReminderEntry) =>
  a.remindAt === b.remindAt ? (a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0) : Date.parse(a.remindAt) - Date.parse(b.remindAt);

/** 목록에 쓰기 하나를 반영한다. 목록에 없는 메시지의 새 알림은 본문을 몰라 목록에 넣지 않는다(다음 조회가 채운다). */
function withWrite(list: readonly ReminderEntry[], messageId: string, mark: ReminderMark | null): readonly ReminderEntry[] {
  if (mark === null) return list.filter((e) => e.messageId !== messageId);
  return list.map((e) => (e.messageId === messageId ? { ...e, remindAt: mark.remindAt, firedAt: mark.firedAt } : e)).sort(byTime);
}

const marksOf = (list: readonly ReminderEntry[]): Map<string, ReminderMark> =>
  new Map(list.map((e) => [e.messageId, { remindAt: e.remindAt, firedAt: e.firedAt }] as const));

/**
 * `api.get`: 응답은 unknown으로 받아 shared 스키마로 검증한다(REVIEW 3.7). 계약 위반은 결과 미확인(`timedOut`)으로 돌려준다.
 * `classify`: 요청 오류 → 실패 분류(호출자의 공용 분류). 없으면 네트워크 실패로 본다.
 */
export function createReminderState(
  api: { readonly get: (path: string) => Promise<unknown> },
  onChange: () => void,
  toEntry: (item: ReminderItem) => ReminderEntry,
  classify: (e: unknown) => ActionFailure = () => ({ status: 'network' }),
): ReminderState {
  let entries: readonly ReminderEntry[] | undefined;
  let marks: ReadonlyMap<string, ReminderMark> | undefined;
  let droppedConversations: ReadonlySet<string> = new Set();
  let seq = 0;
  let flight: Promise<ActionResult<null>> | null = null;
  /** 진행 중 조회마다 하나: 조회 시작 뒤 반영된 쓰기(메시지 id → 알림, null = 지움)와 빠진 대화. */
  const overlays = new Set<Overlay>();

  const load = async (mine: number, overlay: Overlay): Promise<ActionResult<null>> => {
    let raw: unknown;
    try {
      raw = await api.get('/api/reminders');
    } catch (e) {
      return { ok: false, ...classify(e) };
    }
    const parsed = reminderListResponseSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, status: 'network', timedOut: true };
    if (mine !== seq) return { ok: false, status: 'network' };
    let list: readonly ReminderEntry[] = parsed.data.items
      .map(toEntry)
      .filter((e) => !overlay.dropped.has(e.conversationId))
      .sort(byTime);
    const next = marksOf(list);
    for (const [id, mark] of overlay.writes) {
      list = withWrite(list, id, mark);
      if (mark === null) next.delete(id);
      else next.set(id, mark);
    }
    droppedConversations = new Set(overlay.dropped);
    entries = list;
    marks = next;
    onChange();
    return { ok: true, value: null };
  };

  return {
    marks: () => marks,
    entries: () => entries,
    droppedConversations: () => droppedConversations,
    apply(messageId, mark) {
      for (const overlay of overlays) overlay.writes.set(messageId, mark);
      if (marks === undefined || entries === undefined) return;
      const next = new Map(marks);
      if (mark === null) next.delete(messageId);
      else next.set(messageId, mark);
      marks = next;
      entries = withWrite(entries, messageId, mark);
      onChange();
    },
    refresh() {
      if (flight !== null) return flight;
      const mine = seq;
      const overlay: Overlay = { writes: new Map(), dropped: new Set() };
      overlays.add(overlay);
      const run = load(mine, overlay).finally(() => {
        overlays.delete(overlay);
        if (flight === run) flight = null;
      });
      flight = run;
      return run;
    },
    clear() {
      seq += 1;
      flight = null;
      entries = undefined;
      marks = undefined;
    },
    dropConversation(conversationId) {
      for (const overlay of overlays) overlay.dropped.add(conversationId);
      droppedConversations = new Set([...droppedConversations, conversationId]);
      if (marks === undefined || entries === undefined || !entries.some((e) => e.conversationId === conversationId)) {
        onChange();
        return;
      }
      const gone = new Set(entries.filter((e) => e.conversationId === conversationId).map((e) => e.messageId));
      entries = entries.filter((e) => !gone.has(e.messageId));
      marks = new Map([...marks].filter(([id]) => !gone.has(id)));
      onChange();
    },
  };
}

/** shared 항목(snake_case) → 화면 항목. 작성자 이름은 호출자의 이름 해석 규칙(G-50·G-51)을 쓴다. */
export function toReminderEntry(item: ReminderItem, authorName: (id: string) => string, isBot: (id: string) => boolean = () => false): ReminderEntry {
  return {
    messageId: item.message_id,
    conversationId: item.conversation_id,
    conversation: { kind: item.conversation.kind, name: item.conversation.name },
    rootId: item.root_id,
    authorId: item.author_id,
    author: authorName(item.author_id),
    ...(isBot(item.author_id) ? { authorKind: 'bot' as const } : {}),
    body: item.body,
    createdAt: item.created_at,
    editedAt: item.edited_at,
    attachmentCount: item.attachment_count,
    remindAt: item.remind_at,
    firedAt: item.fired_at,
  };
}
