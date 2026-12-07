import type { AttachmentAnyMime } from '../../shared.js';
/** 메시지 저장소 경계. 운영은 `repo.ts`(pg 단일 트랜잭션), 단위 테스트는 가짜 구현을 쓴다. */
/** 메시지 projection의 첨부 메타(TRD §4). 바이트는 attachments 모듈만 다룬다(B10). */
export interface MessageAttachment {
  readonly id: string;
  readonly mime: AttachmentAnyMime;
  readonly byteSize: number;
  readonly durationMs: number | null;
  readonly width: number | null;
  readonly height: number | null;
  /** 문서·텍스트의 정규화 파일명(미디어 null, TRD §6-1-1 (5)). */
  readonly filename: string | null;
  readonly hasMacros: boolean;
  readonly expiresAt: Date;
  /** 바이트 삭제됨(`deleted_at` 존재 또는 `expires_at` 경과). */
  readonly expired: boolean;
}

export interface MessageRecord {
  readonly id: string;
  readonly conversationId: string;
  readonly seq: number;
  readonly authorId: string;
  /** 작성자 종류. users.kind에서 읽는다(요청 입력 아님). */
  readonly authorKind: 'human' | 'bot';
  readonly clientMessageId: string;
  readonly threadRootId: string | null;
  readonly body: string | null;
  readonly createdAt: Date;
  readonly editedAt: Date | null;
  readonly deletedAt: Date | null;
  /** 삭제 행은 항상 빈 배열(삭제 트랜잭션이 mention 행을 지운다). */
  readonly mentionUserIds: readonly string[];
  /** 원문만: 살아 있는 답글 수. 답글은 null. */
  readonly rootReplyCount: number | null;
  /** 결속된 첨부(생략 = 없음). */
  readonly attachments?: readonly MessageAttachment[];
  /** 반응 집계(FR-MSG-11). 첫 반응 시각 오름차순, 삭제 메시지는 빈 배열. 생략 = 없음. */
  readonly reactions?: readonly MessageReaction[];
}

export interface MessageReaction {
  readonly emoji: string;
  readonly count: number;
  /** 반응 시각 오름차순. */
  readonly userIds: readonly string[];
}

export interface ReactionWrite {
  readonly messageId: string;
  readonly userId: string;
  /** 허용 목록 정본 문자열(서비스가 정규화한 뒤). */
  readonly emoji: string;
  readonly at: Date;
}

export type ReactionResult =
  | { readonly kind: 'changed'; readonly conversationId: string; readonly changeId: number; readonly reactions: readonly MessageReaction[] }
  | { readonly kind: 'unchanged'; readonly conversationId: string; readonly reactions: readonly MessageReaction[] }
  /** 없는·삭제된 메시지, 삭제 채널, 비참여자(존재 은폐). */
  | { readonly kind: 'not_found' }
  /** 서로 다른 이모지 상한(REACTION_DISTINCT_MAX) 초과의 새 이모지. */
  | { readonly kind: 'limit' };

/** 반응 저장소(TRD §2 message_reactions). 메시지 행 잠금 → 멤버십 재확인 → 반응 행 → change_id(op 'react')를 한 트랜잭션으로. */
export interface ReactionsStore {
  add(write: ReactionWrite): Promise<ReactionResult>;
  remove(write: ReactionWrite): Promise<ReactionResult>;
}

/** 저장 쓰기(FR-MSG-12). at = 서비스 시계(키셋 cursor와 같은 정밀도). */
export interface SavedWrite {
  readonly userId: string;
  readonly messageId: string;
  readonly at: Date;
  /**
   * 존재·접근 판정을 통과한 뒤에만 부르는 쓰기 상한 검사(검사·기록 동기). false면 저장소는 아무것도 바꾸지 않고 rate_limited.
   * 판정(404)이 상한(429)보다 먼저라야 삭제 메시지의 존재가 429로 드러나지 않는다(SEC-r1 P1, CWE-203).
   */
  readonly admit: () => boolean;
}

export type SavedResult =
  | { readonly kind: 'changed'; readonly savedAt: Date | null }
  | { readonly kind: 'unchanged'; readonly savedAt: Date | null }
  /** 없는·삭제된 메시지, 삭제 채널, 비참여자(존재 은폐). */
  | { readonly kind: 'not_found' }
  /** 사용자별 저장 상한(SAVED_MAX_PER_USER) 초과의 새 저장. */
  | { readonly kind: 'limit' }
  /** 쓰기 레이트 리밋 초과(admit false) — 존재·접근 판정을 통과한 메시지에만 나온다. */
  | { readonly kind: 'rate_limited' };

/** 저장 목록 1행(현재 활성 멤버인 대화·살아 있는 메시지·살아 있는 대화만). */
export interface SavedEntry {
  readonly messageId: string;
  readonly conversationId: string;
  readonly conversationKind: 'channel' | 'dm';
  readonly conversationName: string | null;
  readonly rootId: string | null;
  readonly authorId: string;
  readonly body: string;
  readonly createdAt: Date;
  readonly editedAt: Date | null;
  readonly attachmentCount: number;
  readonly savedAt: Date;
  /** 키셋 cursor용 saved_at 에포크 마이크로초(10진 문자열). */
  readonly savedAtMicros: string;
}

export interface SavedPageRequest {
  readonly after?: { readonly savedAtMicros: string; readonly messageId: string };
  readonly limit: number;
}

/**
 * 저장 저장소(TRD §2 saved_messages). 사용자별 advisory 잠금 → 메시지 행 잠금·멤버십 재확인 → 저장 행을 한 트랜잭션으로.
 * conversation_changes에는 쓰지 않는다(개인 상태).
 */
export interface SavedStore {
  save(write: SavedWrite): Promise<SavedResult>;
  unsave(write: SavedWrite): Promise<SavedResult>;
  /** 최근 저장 순. limit 행까지(호출자가 limit+1로 다음 페이지 여부를 판정). */
  list(userId: string, page: SavedPageRequest): Promise<readonly SavedEntry[]>;
  ids(userId: string, limit: number): Promise<readonly string[]>;
}

/** 스레드 알림 끄기 쓰기(FR-MSG-15). rootId = 원문 id(답글이면 저장소가 invalid). at = 서비스 시계. */
export interface ThreadMuteWrite {
  readonly userId: string;
  readonly rootId: string;
  readonly at: Date;
  /** 존재·접근·원문 판정을 통과한 뒤에만 부르는 쓰기 상한 검사(검사·기록 동기). false면 아무것도 바꾸지 않고 rate_limited. */
  readonly admit: () => boolean;
}

export type ThreadMuteResult =
  | { readonly kind: 'changed'; readonly mutedAt: Date | null }
  | { readonly kind: 'unchanged'; readonly mutedAt: Date | null }
  /** 없는·삭제된 원문, 삭제 채널, 비참여자(존재 은폐). */
  | { readonly kind: 'not_found' }
  /** 답글 id(원문만 끌 수 있다). */
  | { readonly kind: 'not_root' }
  /** 사용자별 끄기 상한(THREAD_MUTE_MAX_PER_USER) 이상에서의 새 끄기. */
  | { readonly kind: 'limit' }
  /** 쓰기 레이트 리밋 초과(admit false). */
  | { readonly kind: 'rate_limited' };

/**
 * 스레드 알림 끄기 저장소(TRD §2 thread_mutes). 사용자 advisory 잠금 → 원문 행 잠금·멤버십 재확인 → 끄기 행을 한 트랜잭션으로.
 * conversation_changes·thread_unread_targets에는 쓰지 않는다(개인 상태, 끄기 ≠ 팔로우).
 */
export interface ThreadMuteStore {
  mute(write: ThreadMuteWrite): Promise<ThreadMuteResult>;
  unmute(write: ThreadMuteWrite): Promise<ThreadMuteResult>;
  /** 현재 활성 멤버인 살아 있는 대화의 끈 원문 id(원문 삭제 여부 무관), muted_at 내림차순. */
  mutedRootIds(userId: string, limit: number): Promise<readonly string[]>;
}

/** 나중에 알림 쓰기(FR-MSG-16). at = 서비스 시계. */
export interface ReminderWrite {
  readonly userId: string;
  readonly messageId: string;
  readonly at: Date;
  /** 존재·접근(·시각 범위) 판정을 통과한 뒤에만 부르는 쓰기 상한 검사(검사·기록 동기). false면 아무것도 바꾸지 않고 rate_limited. */
  readonly admit: () => boolean;
}

/** 걸기·바꾸기(PUT). inRange = 서비스가 서버 시각 기준으로 판정한 시각 범위(TRD §5) — 저장소는 404 판정 뒤에 본다(존재 은폐). */
export interface ReminderSet extends ReminderWrite {
  readonly remindAt: Date;
  readonly inRange: boolean;
}

export type ReminderResult =
  | { readonly kind: 'changed'; readonly remindAt: Date | null; readonly firedAt: Date | null }
  | { readonly kind: 'unchanged'; readonly remindAt: Date | null; readonly firedAt: Date | null }
  /** 없는·삭제된 메시지, 삭제 채널, 비참여자(존재 은폐). */
  | { readonly kind: 'not_found' }
  /** 시각 범위 밖(400 invalid_reminder_time, 버킷 미소비). */
  | { readonly kind: 'invalid_time' }
  /** 사용자별 알림 상한(REMINDER_MAX_PER_USER) 이상에서의 새 알림. */
  | { readonly kind: 'limit' }
  /** 쓰기 레이트 리밋 초과(admit false). */
  | { readonly kind: 'rate_limited' };

/** 알림 목록 1항목(저장 목록 항목 투영 + remind_at·fired_at). */
export interface ReminderEntry {
  readonly messageId: string;
  readonly conversationId: string;
  readonly conversationKind: 'channel' | 'dm';
  readonly conversationName: string | null;
  readonly rootId: string | null;
  readonly authorId: string;
  readonly body: string;
  readonly createdAt: Date;
  readonly editedAt: Date | null;
  readonly attachmentCount: number;
  readonly remindAt: Date;
  readonly firedAt: Date | null;
}

/** 스케줄러가 선점한 행(TRD §6-4). */
export interface ClaimedReminder {
  readonly userId: string;
  readonly messageId: string;
  readonly remindAt: Date;
}

/** 발송 판정 ①–⑤를 통과한 행의 발송 대상 메시지 식별자. */
export interface DeliverableReminder {
  readonly conversationId: string;
  readonly threadRootId: string | null;
  readonly fromBot: boolean;
}

/**
 * 나중에 알림 저장소(TRD §2 message_reminders, §6-4). 쓰기는 사용자 advisory 잠금 → 메시지 행 잠금·멤버십 재확인 → 알림 행을 한 트랜잭션으로.
 * conversation_changes·saved_messages에는 쓰지 않는다(개인 상태).
 */
export interface ReminderStore {
  set(write: ReminderSet): Promise<ReminderResult>;
  clear(write: ReminderWrite): Promise<ReminderResult>;
  /** 현재 활성 멤버인 살아 있는 대화·살아 있는 메시지의 알림, remind_at 오름차순(동률 message_id 오름차순). */
  list(userId: string, limit: number): Promise<readonly ReminderEntry[]>;
  /** 한 문장 선점(fired_at = now, FOR UPDATE SKIP LOCKED) — 선점 문장 하나만 담은 짧은 트랜잭션(statement_timeout)이라 돌아오면 커밋된 상태다. */
  claimDue(now: Date, limit: number): Promise<readonly ClaimedReminder[]>;
  /**
   * 전송 직전 재확인(한 쿼리): 선점한 그 행이 그대로(fired_at = claimedAt)이고 ① 메시지 ② 대화 살아 있음 ③ 현재 참여자 ④ 활성 사람 계정
   * ⑤ now − remind_at ≤ lateMaxMs면 발송 대상 식별자, 아니면 undefined.
   */
  deliverable(claimed: ClaimedReminder, claimedAt: Date, now: Date, lateMaxMs: number): Promise<DeliverableReminder | undefined>;
}

export interface NewMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly authorId: string;
  readonly clientMessageId: string;
  readonly threadRootId: string | null;
  readonly body: string;
  readonly mentionUserIds: readonly string[];
  /** 결속할 미결속 첨부(같은 요청자·같은 대화, 최대 4). 생략 = 없음. */
  readonly attachmentIds?: readonly string[];
  readonly at: Date;
}

/**
 * 답글 쓰기(생성·삭제)의 원문 현재 상태. 같은 트랜잭션에서 change 기록 뒤에 읽어 root_reply_count가 commit 결과와 같다(TRD §4).
 * 원문 쓰기·수정·멱등 재시도에는 없다.
 */
export interface ReplyRoot {
  readonly root?: MessageRecord;
}

export type SendResult =
  | ({ readonly kind: 'created'; readonly message: MessageRecord; readonly changeId: number } & ReplyRoot)
  | { readonly kind: 'replayed'; readonly message: MessageRecord; readonly changeId: number }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'not_member' }
  /** DM 상대가 비활성(받을 수 없음). 멱등 재시도(원결과)는 이 판정보다 앞선다. */
  | { readonly kind: 'peer_inactive' }
  | { readonly kind: 'bad_root' }
  | { readonly kind: 'bad_attachments' };

export interface MessageEdit {
  readonly id: string;
  readonly editorId: string;
  readonly body: string;
  readonly mentionUserIds: readonly string[];
  readonly at: Date;
}

export type WriteResult =
  | ({ readonly kind: 'ok'; readonly message: MessageRecord; readonly changeId: number } & ReplyRoot)
  | { readonly kind: 'not_found' }
  | { readonly kind: 'forbidden' };

/** 메시지 → 대화 해석 결과(B2: `message` 메타 라우트가 assertAccess 입력으로 쓴다). */
export interface MessageLocator {
  readonly conversationId: string;
  readonly authorId: string;
  readonly threadRootId: string | null;
}

export interface PageRequest {
  readonly beforeSeq?: number;
  readonly afterSeq?: number;
  readonly aroundSeq?: number;
  readonly limit: number;
}

export interface Page {
  readonly messages: readonly MessageRecord[];
  readonly hasMore: boolean;
}

export interface MessagesStore {
  locate(messageId: string): Promise<MessageLocator | undefined>;
  /** 대화 행 잠금 → 멱등 키 조회 → 멤버십 재확인 → seq·mention·스레드 대상·change_id를 한 트랜잭션으로 기록한다. */
  send(message: NewMessage): Promise<SendResult>;
  edit(edit: MessageEdit): Promise<WriteResult>;
  remove(id: string, actorId: string, at: Date): Promise<WriteResult>;
  /** top-level 원문만(답글은 페이지 크기를 쓰지 않는다), seq 오름차순. */
  history(conversationId: string, page: PageRequest): Promise<Page>;
  get(messageId: string): Promise<MessageRecord | undefined>;
  /** 한 원문의 답글, seq 오름차순. */
  replies(rootId: string, page: PageRequest): Promise<Page>;
  /** 반응 저장소(FR-MSG-11). 없으면 반응 라우트를 등록하지 않는다(가짜 store 테스트 호환). */
  readonly reactions?: ReactionsStore;
  /** 저장 저장소(FR-MSG-12). 없으면 저장 라우트를 등록하지 않는다(가짜 store 테스트 호환). */
  readonly saved?: SavedStore;
  /** 스레드 알림 끄기 저장소(FR-MSG-15). 없으면 끄기 라우트를 등록하지 않는다(가짜 store 테스트 호환). */
  readonly threadMutes?: ThreadMuteStore;
  /** 나중에 알림 저장소(FR-MSG-16). 없으면 알림 라우트를 등록하지 않는다(가짜 store 테스트 호환). */
  readonly reminders?: ReminderStore;
}
