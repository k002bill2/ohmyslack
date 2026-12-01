/**
 * 서버 변경 → 화면 메시지 상태 병합(순수). TRD §4: 적용 키는 `change_id` — live·replay·REST catch-up이
 * 같은 변경을 여러 번 보내도 한 번만 반영한다. 반환값은 항상 새 객체(입력 불변).
 */
import type { MessageReactionView, MessageView } from '../../../../packages/shared/src/index.js';
import type { Message } from './index.js';

export interface FoldState {
  /** message id → 마지막으로 반영한 change_id(이력 응답처럼 change_id가 없으면 0). */
  readonly applied: ReadonlyMap<string, number>;
  /**
   * message id → 마지막으로 반응 집계를 반영한 change_id(rx-fix). 본문 버전(`applied`)과 분리해
   * 반응 변경이 그보다 작은 change_id의 본문 수정·같은 change_id의 전체 projection을 막지 않게 한다(B4 순서 무관 수렴).
   */
  readonly reactionsApplied: ReadonlyMap<string, number>;
  readonly messages: ReadonlyMap<string, Message>;
}

export const emptyFold: FoldState = Object.freeze({ applied: new Map(), reactionsApplied: new Map(), messages: new Map() });

/** 그 메시지의 반응 집계가 반영된 최신 버전: max(본문/전체 버전, 반응 버전). 모르면 undefined. */
export function reactionVersion(state: FoldState, messageId: string): number | undefined {
  const a = state.applied.get(messageId);
  const r = state.reactionsApplied.get(messageId);
  return a === undefined ? r : r === undefined ? a : Math.max(a, r);
}

export type AuthorName = (authorId: string) => string;
/** 비활성 작성자면 접미 없는 원래 이름(QA D2·D3), 아니면 undefined. */
export type InactiveName = (authorId: string) => string | undefined;

function toMessage(view: MessageView, prev: Message | undefined, author: AuthorName, inactiveName: InactiveName): Message {
  const bare = inactiveName(view.author_id);
  return {
    id: view.id,
    conversationId: view.conversation_id,
    ...(view.thread_root_id === null ? {} : { rootId: view.thread_root_id }),
    author: author(view.author_id),
    ...(bare === undefined ? {} : { authorInactiveName: bare }),
    createdAt: view.created_at,
    body: view.body ?? '',
    // 원문의 root_reply_count가 오면 그 값이 정본(TRD §4). 오지 않으면 이전 값을 유지한다.
    replyCount: typeof view.root_reply_count === 'number' ? view.root_reply_count : (prev?.replyCount ?? 0),
    seq: view.seq,
    authorId: view.author_id,
    clientMessageId: view.client_message_id,
    deleted: view.deleted_at !== null,
    ...(view.edited_at === null ? {} : { editedAt: view.edited_at }),
    authorKind: view.author_kind,
    // 구 서버·테스트 픽스처는 필드가 없을 수 있다 — 없거나 비면 키를 두지 않는다.
    ...(Array.isArray(view.attachments) && view.attachments.length > 0 ? { attachments: view.attachments } : {}),
    // 반응(FR-MSG-11): 필드가 오면 전체 교체, 안 오면(구 서버·수정 프레임) 이전 집계 유지.
    ...reactionsField(Array.isArray(view.reactions) ? view.reactions : prev?.reactions),
  };
}

function reactionsField(list: readonly MessageReactionView[] | undefined): { readonly reactions?: readonly MessageReactionView[] } {
  return list === undefined || list.length === 0 ? {} : { reactions: list };
}

/** 반응만 바꾼 새 메시지(비면 키 제거). */
function withReactions(prev: Message, list: readonly MessageReactionView[]): Message {
  const copy: { -readonly [K in keyof Message]?: Message[K] } = { ...prev };
  delete copy.reactions;
  return { ...(copy as Message), ...reactionsField(list) };
}

export interface ReactionsFrame {
  readonly change_id: number;
  readonly message_id: string;
  readonly reactions: readonly MessageReactionView[];
}

/** `message.reactions_updated`·반응 쓰기 응답: 그 메시지의 반응 전체 교체. 모르는 메시지·이미 반영한 change_id면 그대로. */
export function foldReactions(state: FoldState, frame: ReactionsFrame): FoldState {
  const prev = state.messages.get(frame.message_id);
  // 전체 projection이 이미 더 새(같은) 반응을 실었을 수 있으므로 두 버전 중 큰 값과 비교한다. 본문 버전은 건드리지 않는다.
  const seen = reactionVersion(state, frame.message_id);
  if (prev === undefined || (seen !== undefined && frame.change_id <= seen)) return state;
  const next = withReactions(prev, frame.reactions);
  return {
    ...state,
    reactionsApplied: new Map(state.reactionsApplied).set(frame.message_id, frame.change_id),
    messages: new Map(state.messages).set(frame.message_id, next),
  };
}

/** `changeId`가 이미 반영한 값 이하이면 그대로 돌려준다(멱등). */
export function foldMessage(state: FoldState, changeId: number, view: MessageView, author: AuthorName, inactiveName: InactiveName = () => undefined): FoldState {
  const seen = state.applied.get(view.id);
  if (seen !== undefined && changeId <= seen) return state;
  const applied = new Map(state.applied).set(view.id, changeId);
  const prev = state.messages.get(view.id);
  const seenReactions = state.reactionsApplied.get(view.id);
  // 반응은 이 projection이 반응 버전보다 새로울 때만 교체한다 — 아니면 이미 반영한 더 새 반응 집계를 유지.
  const carriesNewerReactions = Array.isArray(view.reactions) && (seenReactions === undefined || changeId > seenReactions);
  const next = toMessage(carriesNewerReactions ? view : { ...view, reactions: undefined }, prev, author, inactiveName);
  const reactionsApplied = carriesNewerReactions ? new Map(state.reactionsApplied).set(view.id, changeId) : state.reactionsApplied;
  return { applied, reactionsApplied, messages: new Map(state.messages).set(view.id, next) };
}

export interface DeletedFrame {
  readonly change_id: number;
  readonly message_id: string;
  readonly deleted_at: string;
}

/** 삭제: 본문 없는 tombstone으로 바꾼다. 모르는 메시지면 무시(다음 catch-up이 tombstone을 준다). */
export function foldDeleted(state: FoldState, frame: DeletedFrame): FoldState {
  const seen = state.applied.get(frame.message_id);
  const prev = state.messages.get(frame.message_id);
  if (prev === undefined || (seen !== undefined && frame.change_id <= seen)) return state;
  const applied = new Map(state.applied).set(frame.message_id, frame.change_id);
  const messages = new Map(state.messages).set(frame.message_id, { ...prev, body: '', deleted: true });
  return { ...state, applied, messages };
}

/** 화면 순서: 대화별 seq 오름차순. */
export function orderedMessages(state: FoldState): readonly Message[] {
  return [...state.messages.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}
