/**
 * 화면 데이터 주입 경계(W-10b). 운영 구현은 `createHttpDataSource`(HTTP + WS, W-10c).
 * 값 필드는 TRD §3 `GET /api/conversations` 항목 필드(unread_count·mention_count·unread_thread_count)와 대응한다.
 */
import type { PendingMessage } from '../features/conversation';
import type { PushServerApi } from '../features/pwa';
import type { AttachmentSnapshot, AttachmentView, MessageReactionView } from '../../../../packages/shared/src/index.js';
import type { SttStatus } from './stt.js';
import type { StatusBoardFocusOutcome } from '../../../../packages/shared/src/status-board.js';

export { createLatestRequests, type LatestRequest, type LatestRequests } from './latest-request.js';
export type { SidebarDrop, SidebarFolderView, SidebarFoldersSnapshot, SidebarFoldersStatus } from './sidebar-folders.js';
export { applyDropOverlays, insertBefore } from './sidebar-folders.js';
import type { SidebarDrop, SidebarFolderView, SidebarFoldersSnapshot } from './sidebar-folders.js';
export type { StatusBoardError, StatusBoardItemView, StatusBoardsSnapshot, StatusBoardView } from './status-boards.js';
import type { StatusBoardsSnapshot } from './status-boards.js';

export type SpaceKind = 'channel' | 'dm';

export interface Space {
  readonly id: string;
  readonly kind: SpaceKind;
  readonly name: string;
  readonly unreadCount: number;
  readonly mentionCount: number;
  readonly unreadThreadCount: number;
  /** `unread_threads[]` 중 아직 새 답글이 남은 스레드 root id(CMP-14 「새 답글」, W-10i). */
  readonly unreadThreadRoots?: readonly string[];
  /** `unreadThreadRoots` 스레드들의 `unread_reply_count` 합 — 「새 글」 「스레드 새 답글 {n}개」(UI_STATES §2-18-2). 없으면 `unreadThreadCount`. */
  readonly unreadReplyCount?: number;
  /** 본문 읽음 위치(서버 `last_read_seq`와 `read.updated`의 단조 병합). 「새 글」 화면이 이 위치 뒤 원문만 보인다(FR-MSG-14). 없으면 0. */
  readonly lastReadSeq?: number;
  /** 이번 세션에 본인이 나간 채널(UI_STATES §2-3 「나간 채널」). 서버 목록은 나간 채널을 주지 않아 클라이언트가 기억한다. */
  readonly left?: boolean;
  /** 상대가 봇(`GET /api/members` kind)인 DM — 목록 최상단 고정 + CMP-26 배지(UI_STATES §2-3 「Jarvis DM」, W-19b). */
  readonly bot?: boolean;
  /** 비활성 상대 DM이면 접미 없는 상대 이름(`name`은 「{이름} (비활성)」 그대로). 화면이 이름·접미를 따로 그린다(QA D3). */
  readonly peerInactiveName?: string;
  /** 봇 DM의 상대 봇 사용자 id(진행 현황 「봇 대화 열기」, UI_STATES §2-24-3). 봇 DM이 아니면 없음. */
  readonly botUserId?: string;
}

export interface Message {
  readonly id: string;
  readonly conversationId: string;
  readonly rootId?: string;
  readonly author: string;
  /** 비활성 작성자면 접미 없는 이름(`author`는 「{이름} (비활성)」 그대로 — 접근 이름용). 화면이 이름·접미를 따로 그린다(QA D2). */
  readonly authorInactiveName?: string;
  readonly createdAt: string;
  readonly body: string;
  readonly replyCount: number;
  /** 내 전송 대기 항목(전송 중·저장 여부 확인 중·실패). 저장 확인이면 없음. */
  readonly pending?: PendingMessage;
  /** 서버 메시지 필드(HTTP 구현만 채운다). */
  readonly seq?: number;
  readonly authorId?: string;
  readonly clientMessageId?: string;
  readonly deleted?: boolean;
  /** 서버 `edited_at`(있으면 「(수정됨)」, W-10i). */
  readonly editedAt?: string;
  /** 서버 projection `author_kind`(W-19b). `bot`이면 CMP-26 배지. 없으면 사람으로 본다. */
  readonly authorKind?: 'human' | 'bot';
  /** 서버 projection `attachments`(W-21/W-22). 사람·봇 메시지 공통 CMP-27. */
  readonly attachments?: readonly AttachmentView[];
  /** 서버 반응 집계(FR-MSG-11, TRD R3.13). 없거나 비면 키를 두지 않는다. */
  readonly reactions?: readonly MessageReactionView[];
}

/** 디자인 §6-4 연결 상태 4종. */
export type { SearchAuthor, SearchAuthorFn, SearchFailure, SearchFailureCause, SearchFilterParams, SearchFn, SearchHitEntry, SearchMatchView, SearchPage, SearchResult, SearchSort } from './search.js';
import type { SearchAuthor, SearchFilterParams, SearchResult, SearchSort } from './search.js';

export type ConnectionState = 'connected' | 'reconnecting' | 'offline' | 'catching-up';

/** 내 계정(`GET /api/me` user). role로 owner 전용 진입점을 가린다 — 서버 403이 최종 진실. */
export interface Account {
  readonly id: string;
  readonly displayName: string;
  readonly role: 'owner' | 'member';
}

/** 공간 목록 요청 상태(UI_STATES §2-3 로딩·오류). 없으면 `ready`로 본다(메모리 구현). */
export type ListState = 'loading' | 'ready' | 'error';

/** `reachOlder` 연쇄 상한(페이지). 페이지당 원문 100개 → 최대 1,000개 추가(UI_STATES §2-10). */
export const HISTORY_REACH_MAX_PAGES = 10;

/** 같은 진입(구분선 공간·링크 앵커)에서 `cancelled` 뒤 다시 이어 받는 상한(history-reach-fix1 F1 안전망). */
export const HISTORY_REACH_MAX_RESTARTS = 2;

/** `reachOlder` 결과. */
export type ReachOutcome = 'reached' | 'done' | 'limit' | 'error' | 'cancelled';

/** 현재 대화의 이전 페이지 조회 상태(Snapshot.olderHistory). */
export interface OlderHistory {
  readonly conversationId: string;
  readonly state: 'idle' | 'loading' | 'error' | 'done';
  readonly failure?: ActionFailure;
}

export interface Snapshot {
  readonly spaces: readonly Space[];
  readonly messages: readonly Message[];
  readonly connection: ConnectionState;
  readonly account?: Account;
  readonly listState?: ListState;
  /**
   * 현재 연 대화 중 이력(`open` → 원문 조회) 요청이 끝난 대화 id. 조회 중·미개방이면 null.
   * 이력 조회가 없는 구현(메모리)은 생략한다 — 생략은 「항상 로드됨」으로 본다(W-11d 구분선 고정 시점, Codex r2 P2).
   */
  readonly loadedHistory?: string | null;
  /**
   * 현재 대화의 이전 페이지(`before_seq`) 조회 상태(CMP-06 위로 스크롤, FR-MSG-04). `done` = 서버가 더 없다고 답함(has_more=false).
   * 이전 페이지 조회가 없는 구현(메모리)은 생략한다 — 생략은 「더 없음·idle」로 본다.
   */
  readonly olderHistory?: OlderHistory | null;
  /** 기존 답글을 끝까지 읽은 스레드 root id들. 답글 조회가 없는 구현(메모리)은 생략 — 「항상 로드됨」(W-23b 위치 복원). */
  readonly loadedReplies?: readonly string[];
  /** 답글 조회가 실패로 끝난 열린 스레드의 root id. 완료(`loadedReplies`)가 아니다 — 스레드가 열리기를 더 기다리지 않는 데만 쓴다. */
  readonly failedReplies?: readonly string[];
  /**
   * 세션 중 활성 멤버 목록(`GET /api/members`)에서 사라진 ID를 알 때마다 오른다(QA D1). 바뀌면 화면이 대화 멤버
   * (멘션 후보·멤버 수)를 다시 읽는다 — 서버가 비활성을 이미 빼서 준다. 없으면 0으로 본다(메모리 구현).
   */
  readonly activeRevision?: number;
  /**
   * 동작(생성·참여·DM)은 성공했지만 아직 목록에서 확인되지 않은 대화 id(목록 재조회 실패). 다음 목록 조회가 성공하면
   * 비워진다 — 성공한 목록에 없으면 정말 없는 것. 없으면 빈 집합으로 본다(메모리 구현, Codex r3 P2).
   */
  readonly pendingIds?: readonly string[];
  /** 내 저장 메시지 id(FR-MSG-12). 시작·재연결 복귀·410 뒤 `GET /api/saved/ids`로 맞추고 `saved.changed`로 갱신. 없으면 빈 집합. */
  readonly savedIds?: ReadonlySet<string>;
  /**
   * 내가 알림을 끈 스레드 원문 id(FR-MSG-15). 시작·재연결 복귀·스레드 패널 열기 때 `GET /api/threads/muted`로 맞춘다(WS 프레임 없음).
   * undefined = 첫 조회 전(확인 전 — 토글 aria-disabled). 메모리 구현은 생략.
   */
  readonly mutedThreadIds?: ReadonlySet<string>;
  /** 스레드 알림 쓰기가 비행 중인 원문 id — 헤더·메뉴 토글이 함께 aria-disabled. 없으면 빈 집합(메모리 구현). */
  readonly muteInFlight?: ReadonlySet<string>;
  /**
   * 내 「나중에 알림」(FR-MSG-16): 메시지 id → 시각. 시작·재연결 복귀·목록 화면 열기·앱이 다시 보일 때 `GET /api/reminders`로 맞춘다(WS 프레임 없음).
   * undefined = 확인 전(메뉴 항목 aria-disabled). 메모리 구현은 생략.
   */
  readonly reminders?: ReadonlyMap<string, ReminderMark>;
  /** 「나중에 알림」 목록 항목(같은 조회 결과, `remind_at` 오름차순). undefined = 아직 목록 없음. */
  readonly reminderEntries?: readonly ReminderEntry[];
  /** 접근 상실 대화 ID. 알림 목록 확인 전에도 화면 보관 목록에서 제거한다. 없으면 빈 집합. */
  readonly reminderDroppedConversations?: ReadonlySet<string>;
  /** 알림 쓰기가 비행 중인 메시지 id — 메뉴·화면 버튼이 함께 aria-disabled. 없으면 빈 집합. */
  readonly reminderInFlight?: ReadonlySet<string>;
  /** 봇 상태판(진행 현황, UI_STATES §2-24). 시작·재연결·410 뒤 GET + WS `status_board.updated`. 없으면 기능 없음(메모리 구현). */
  readonly statusBoards?: StatusBoardsSnapshot;
  /**
   * 「새 글」(FR-MSG-14) 캐시 세대 신호: 대화별 메시지 변경(남의 생성·수정, 삭제 — 현재·배경 대화)·늦게 확인된 작성자 이름마다
   * 그 대화 값이 오른다. 대화 목록 수(unread)가 그대로인 변경(수정 등)도 화면이 다시 조회하게 한다. 없으면 0으로 본다(메모리 구현).
   */
  readonly unreadsRevision?: ReadonlyMap<string, number>;
  /** 「새 글」 전체 세대: snapshot 재초기화(새 기기·410)마다 오른다 — 받은 그룹 전부를 다시 조회한다. 없으면 0. */
  readonly unreadsEpoch?: number;
  /** 사이드바 폴더(FR-CONV-07, UI_STATES §2-22). 없으면(메모리 구현) 폴더 기능 꺼짐 — 사이드바는 기존과 같다. */
  readonly sidebarFolders?: SidebarFoldersSnapshot;
}

/**
 * 사이드바 폴더 쓰기(TRD R3.36). 2xx 뒤 전체 목록 GET으로 다시 맞춘 다음 끝난다(목록 원천 = 전체 목록, UI_STATES §2-22-3).
 * 404(다른 기기에서 삭제 등)도 GET으로 다시 맞춘다.
 */
export interface SidebarFoldersApi {
  /** `GET /api/sidebar-folders`(「다시 시도」). */
  refresh(): Promise<boolean>;
  /** `POST /api/sidebar-folders` → 새 폴더 id. */
  create(name: string): Promise<ActionResult<string>>;
  /** `PATCH /api/sidebar-folders/{id}` `{name}`. */
  rename(id: string, name: string): Promise<ActionResult<null>>;
  /** `PATCH …` `{position}`(0-based 목표 인덱스). */
  move(id: string, position: number): Promise<ActionResult<null>>;
  /** `PATCH …` `{collapsed}` — 낙관 반영. 더 새 요청에 밀린 결과면 null. */
  setCollapsed(id: string, collapsed: boolean): Promise<ActionResult<null> | null>;
  /** `DELETE /api/sidebar-folders/{id}`. */
  remove(id: string): Promise<ActionResult<null>>;
  /**
   * `PUT /api/sidebar-folders/{id}/conversations/{conversationId}`. `before`를 주면 본문 `{before_conversation_id}`(그 행 앞, null = 끝 —
   * §2-22-16-0 ★1안), 없으면 기존처럼 빈 본문.
   */
  place(folderId: string, conversationId: string, before?: string | null): Promise<ActionResult<null>>;
  /** 끌어 놓기(§2-22-16-4): 즉시 낙관 반영 + 요청 1회. 실패면 모든 끌기 덧씌우기를 버리고 GET 1회. */
  drop(drop: SidebarDrop): Promise<ActionResult<null>>;
  /** 끄는 동안 전체 목록 보류(true) / 보류분 적용(false — 지금 보이는 폴더 목록을 돌려준다). */
  holdUpdates(on: boolean): readonly SidebarFolderView[];
  /** `DELETE /api/conversations/{conversationId}/sidebar-folder`. */
  unplace(conversationId: string): Promise<ActionResult<null>>;
}

/**
 * 「새 글」 이력 한 페이지(FR-MSG-14): `messages` = 다른 사람이 쓴 삭제 안 된 원문(오래된 순).
 * `hasMore`·`lastRawSeq`는 거르기 **전** 페이지 기준 — tombstone·내 글만 있는 페이지 뒤에도 이어서 조회할 수 있게(UI_STATES §2-18-6).
 */
export interface UnreadPage {
  readonly messages: readonly Message[];
  readonly hasMore: boolean;
  /** 이 페이지의 마지막 원문 seq(거르기 전). 빈 페이지면 요청한 after_seq. */
  readonly lastRawSeq: number;
}

/** `GET /api/saved` 항목(camelCase). author = 표시 이름(모르면 G-51 규칙의 이름 해석 결과). */
export interface SavedEntry {
  readonly messageId: string;
  readonly conversationId: string;
  readonly conversation: { readonly kind: 'channel' | 'dm'; readonly name: string | null };
  readonly rootId: string | null;
  readonly authorId: string;
  readonly author: string;
  /** 작성자 종류 — 멤버 디렉터리(kind)·메시지 author_kind 기준. 모르면(탈퇴 등) 없음 = 배지 없음. */
  readonly authorKind?: 'human' | 'bot';
  readonly body: string;
  readonly createdAt: string;
  readonly editedAt: string | null;
  readonly attachmentCount: number;
  readonly savedAt: string;
}

/** 내 알림 한 건(FR-MSG-16, TRD R3.17 — shared `reminderItemSchema`의 시각 필드). firedAt null = 예정. */
export interface ReminderMark {
  readonly remindAt: string;
  readonly firedAt: string | null;
}

/** `GET /api/reminders` 항목(camelCase) = 저장 목록 항목에서 savedAt을 빼고 시각 필드를 더한 것. */
export interface ReminderEntry extends Omit<SavedEntry, 'savedAt'>, ReminderMark {}

/** 저장 목록 한 페이지. nextCursor는 불투명 — 다음 요청에 그대로 넘긴다. */
export interface SavedPage {
  readonly items: readonly SavedEntry[];
  readonly nextCursor: string | null;
}

/** 서버 요청 실패: HTTP 상태(+오류 code) 또는 네트워크 오류. */
/** `timedOut`: 응답 없음 중 시간 상한 초과(REQUEST_TIMEOUT_MS) — 서버 동작 여부를 확인하지 못했다(`ERROR_COPY.timeout`). 또는 2xx 응답이 shared 계약과 달라 결과를 확인하지 못함(`response_contract`). */
export type ActionFailure = { readonly status: number; readonly code?: string } | { readonly status: 'network'; readonly timedOut?: true };

/** 첨부 업로드 옵션: 문서·텍스트는 원 파일명(`X-Attachment-Filename`, 퍼센트 인코딩)·선언 형식, `signal`은 취소. */
export interface UploadAttachmentOptions {
  readonly filename?: string;
  readonly type?: string;
  readonly signal?: AbortSignal;
}

/** 음성 변환 업로드 옵션. `timeoutMs`: 업로드 시간 상한(VOICE_TRANSCRIBE_TIMEOUT_MS). */
export interface TranscribeOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export type { SttStatus };

/** 공간 진입 동작 결과. */
export type ActionResult<T> = { readonly ok: true; readonly value: T } | ({ readonly ok: false } & ActionFailure);

/**
 * 확인 Dialog의 동작 결과를 받는다. 분류 체계 밖 예외도 일반 실패(`{ status: 'network' }`, ERROR_COPY.network)로 바꿔
 * busy가 반드시 풀리게 한다 — 요청 중 닫기 차단이 영구 잠금이 되지 않게(action-timeout Codex r1 P1).
 */
export async function settleAction<T>(run: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await run();
  } catch {
    return { ok: false, status: 'network' };
  }
}

export interface DiscoverChannel {
  readonly id: string;
  readonly name: string;
}

export interface Member {
  readonly id: string;
  readonly displayName: string;
  readonly role: 'owner' | 'member';
  /** 서버 `users.kind`(W-19b). 없으면 사람으로 본다. */
  readonly kind?: 'human' | 'bot';
}

/** `POST /api/invites` 2xx(원문 token은 이 응답에서 한 번만 보인다 — 호출자는 메모리에만 둔다). */
export interface Invite {
  readonly id: string;
  readonly token: string;
  readonly expiresAt: string;
}

/** `GET /api/sessions` 항목(TRD §3·§5-3, W-30 CMP-22). `deviceLabel`은 서버가 만든 거친 라벨 — 모르면 null. */
export interface DeviceSession {
  readonly id: string;
  readonly deviceLabel: string | null;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly current: boolean;
}

/**
 * 공간 진입점(W-10g): 채널 만들기·찾기·참여·DM·로그아웃. 성공한 생성·참여·DM은 **목록을 다시 읽은 뒤** 대화 ID를 돌려준다
 * — 호출자는 그 ID로 이동(`open`)만 하면 기존 구독·checkpoint 규칙이 그대로 적용된다.
 */
export interface SpacesApi {
  /** `POST /api/conversations`(owner). 409 name_taken·403 forbidden은 실패로 돌려준다. */
  createChannel?(name: string): Promise<ActionResult<string>>;
  /** `GET /api/conversations/discover` 전 페이지. */
  discoverChannels?(): Promise<ActionResult<readonly DiscoverChannel[]>>;
  /** `POST /api/conversations/:id/join`. */
  joinChannel?(conversationId: string): Promise<ActionResult<string>>;
  /** `GET /api/members`. */
  listMembers?(): Promise<ActionResult<readonly Member[]>>;
  /** `POST /api/dms` — 같은 상대면 서버가 기존 DM ID를 돌려준다(FR-CONV-03). */
  startDm?(userId: string): Promise<ActionResult<string>>;
  /** `POST /api/invites`(owner, W-10h). */
  createInvite?(): Promise<ActionResult<Invite>>;
  /** `POST /api/admin/members/:user_id/deactivate`(owner, W-10h). 204 → ok. */
  deactivateMember?(userId: string): Promise<ActionResult<null>>;
  /** `GET /api/sessions`(본인의 살아 있는 세션, W-30). */
  listSessions?(): Promise<ActionResult<readonly DeviceSession[]>>;
  /** `DELETE /api/sessions/:id`(본인 다른 기기, 204 → ok. 현재 세션 400·남의/없는 ID 404, W-30). */
  revokeSession?(sessionId: string): Promise<ActionResult<null>>;
  /** 목록 오류 「다시 시도」 — 복귀 절차 1회. */
  reload?(): void;
  /** `POST /api/auth/logout` → 본문·checkpoint 정리 → 세션 종료. */
  logout?(): Promise<void>;
}

export interface DataSource extends SpacesApi, MembershipApi {
  getSnapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  send(
    target: { readonly conversationId: string; readonly rootId?: string },
    body: string,
    mentionUserIds?: readonly string[],
    attachmentIds?: readonly string[],
  ): void;
  /** Web Push 구독 API(W-23, CMP-30). 없으면 PushSettings를 렌더하지 않는다. */
  readonly push?: PushServerApi;
  /** 사이드바 폴더 쓰기(FR-CONV-07). 없으면 폴더 UI를 렌더하지 않는다. */
  readonly sidebarFolders?: SidebarFoldersApi;
  /** `POST /api/attachments?conversation_id=`(원시 바이트, W-21). 성공하면 미결속 첨부 — `send`의 `attachmentIds`로 결속한다. */
  uploadAttachment?(conversationId: string, file: Blob, options?: UploadAttachmentOptions): Promise<ActionResult<AttachmentView>>;
  /** `POST /api/attachments/{id}/preview/snapshot`(좁은 화면 HTML 「전체 보기」, TRD §6-1-2 (8)) — 응답은 shared `attachmentSnapshotSchema`로 판정. 메모리 구현은 없음. */
  requestHtmlSnapshot?(attachmentId: string): Promise<ActionResult<AttachmentSnapshot>>;
  /** 현재 대화가 바뀔 때 호출(구독·이력 로드). 메모리 구현은 없음. */
  open?(conversationId: string | null): void;
  /**
   * 현재 대화의 이전 페이지(`before_seq` = 가진 원문 중 최소 seq, `roots_only=true`)를 하나 더 받는다(CMP-06, FR-MSG-04).
   * 첫 이력 조회 전·조회 중·더 없음이면 아무것도 안 한다. 메모리 구현은 없음(= 기능 꺼짐).
   */
  loadOlder?(conversationId: string): void;
  /**
   * 조건(`until`, 받은 원문 오름차순)이 참이 될 때까지 `loadOlder`와 같은 경로로 이전 페이지를 이어 받는다(CMP-06·CMP-09, UI_STATES §2-10).
   * 대화당 하나씩(겹치면 앞 것이 끝난 뒤), 최대 `maxPages` 페이지. 결과: 조건 충족 `reached` / 더 없음 `done` / 상한 `limit` /
   * 요청 실패 `error` / 대화 전환·나가기·세션 종료 `cancelled`. 메모리 구현은 없음(= 기능 꺼짐).
   * `hold`가 참이면(화면 보류 — 링크 강조 중) 다음 페이지를 보내지 않고 `limit`으로 끝낸다 — 보내기 직전마다 다시 본다.
   */
  reachOlder?(conversationId: string, until: (roots: readonly Message[]) => boolean, maxPages?: number, hold?: () => boolean): Promise<ReachOutcome>;
  /** 스레드를 열거나(root id) 닫을 때(null) 호출 — 기존 답글 조회. 메모리 구현은 없음. */
  openThread?(rootId: string | null): void;
  /**
   * 화면이 실제로 보여 준 마지막 seq(본문: rootId null, 스레드: root id). 전경·현재 대화·단조 조건은 구현이 판정한다
   * (FR-SYNC-03, PRD §7-7). 메모리 구현은 없음.
   */
  markRead?(conversationId: string, rootId: string | null, seq: number, awaitingRoot?: string): void;
  /** `awaitingRoot` 스레드가 대화를 덮었다: 그 스레드를 기다리며 보고한 대화 읽음 중 서버에 저장되지 않은 것을 거둔다. */
  recallRead?(conversationId: string, awaitingRoot: string): void;
  /** 실패·확인 중 전송 항목 다시 시도/삭제(W-10a 전송 FSM). 메모리 구현은 없음. */
  retry?(clientMessageId: string): void;
  discard?(clientMessageId: string): void;
  /** `PATCH /api/messages/:id`(본인 메시지, W-10i). 2xx면 화면 상태에 이미 반영됐다. */
  editMessage?(messageId: string, body: string): Promise<ActionResult<null>>;
  /** `DELETE /api/messages/:id`(본인 메시지, W-10i). 2xx면 자리표시자로 이미 바뀌었다. */
  deleteMessage?(messageId: string): Promise<ActionResult<null>>;
  /** 반응 토글(FR-MSG-11): add=true → PUT, false → DELETE `/api/messages/{id}/reactions/{emoji}`. 성공하면 서버 집계로 덮어쓴다. */
  react?(messageId: string, emoji: string, add: boolean): Promise<ActionResult<null>>;
  /** `PUT /api/messages/{id}/saved`(FR-MSG-12). 2xx 뒤에만 `savedIds`에 반영(낙관적 표시 없음). */
  save?(messageId: string): Promise<ActionResult<null>>;
  /** `DELETE /api/messages/{id}/saved`. 2xx 뒤 `savedIds`에서 뺀다. */
  unsave?(messageId: string): Promise<ActionResult<null>>;
  /** `PUT /api/threads/{root_id}/mute`(FR-MSG-15). 2xx 뒤에만 `mutedThreadIds`에 반영(낙관적 표시 없음). 404·미확인이면 ids 재조회. */
  muteThread?(rootId: string): Promise<ActionResult<null>>;
  /** `DELETE /api/threads/{root_id}/mute`. 2xx 뒤 `mutedThreadIds`에서 뺀다. */
  unmuteThread?(rootId: string): Promise<ActionResult<null>>;
  /** `PUT /api/messages/{id}/reminder`(FR-MSG-16, `remind_at` UTC ISO). 2xx 뒤에만 `reminders`에 반영(낙관적 표시 없음). 404·미확인이면 목록 재조회. */
  setReminder?(messageId: string, remindAt: string): Promise<ActionResult<null>>;
  /** `DELETE /api/messages/{id}/reminder`. 2xx 뒤 `reminders`·목록에서 뺀다. */
  clearReminder?(messageId: string): Promise<ActionResult<null>>;
  /** `GET /api/reminders` 1회(진행 중 요청 공유) — 목록 화면 열기·「다시 시도」. 실패면 그 분류를 돌려준다. */
  refreshReminders?(): Promise<ActionResult<null>>;
  /** `GET /api/status-boards` 1회(진행 중 요청 공유) — 화면의 확인 GET·「다시 시도」. 결과는 스냅샷 `statusBoards`로 본다. */
  refreshStatusBoards?(): Promise<void>;
  /**
   * `POST /api/status-boards/:bot_user_id/dismiss` `{ item_id }`(TRD R3.50, CSRF). 204면 그 항목을 스냅샷에서 바로 뺀다(프레임이 늦어도).
   * 404(이미 정리됨·존재 숨김)·기타 실패는 분류 그대로 돌려준다 — 404 뒤 목록 재조회는 화면이 1회(UI_STATES §2-24-22).
   */
  dismissStatusItem?(botUserId: string, itemId: string): Promise<ActionResult<null>>;
  /**
   * `POST /api/status-boards/:bot_user_id/focus` `{ item_id }`(TRD R3.51, CSRF) — Mac에서 그 레인의 탭을 열고 결과를 기다린다(서버가 12초 안에 답한다).
   * 시간 초과·응답 형식 오류는 `timedOut`(보냈는지·열렸는지 모름). 404 뒤 목록 재조회는 화면이 1회(UI_STATES §2-24-24).
   */
  focusStatusItem?(botUserId: string, itemId: string): Promise<ActionResult<StatusBoardFocusOutcome>>;
  /** `GET /api/saved?cursor=&limit=` 한 페이지(cursor null = 첫 페이지). */
  listSaved?(cursor: string | null): Promise<ActionResult<SavedPage>>;
  /** `GET /api/search?q=&sort=&cursor=`(FR-OPS-06, U §2-23) 한 페이지. 검색어·결과는 어디에도 저장하지 않는다(B7). */
  search?(q: string, sort: SearchSort, cursor: string | null, filters?: SearchFilterParams): Promise<SearchResult>;
  /** 검색 결과 행 작성자 — 렌더 때마다 지금 아는 이름·봇 여부(리뷰 P3-2). */
  searchAuthor?(authorId: string): SearchAuthor;
  /** `GET /api/stt/status`(음성 입력 지원 판정, U §2-17-1). 계정 준비(CSRF) 뒤에만 호출한다. */
  sttStatus?(): Promise<ActionResult<SttStatus>>;
  /** `POST /api/stt`(녹음 원시 바이트 → 받아쓴 텍스트, 빈 문자열 = 무음). 바이트는 어디에도 저장하지 않는다(B7). */
  transcribe?(audio: Blob, options?: TranscribeOptions): Promise<ActionResult<string>>;
  /**
   * 「새 글」(FR-MSG-14): `GET /api/conversations/{id}/messages?after_seq=` 원문 중 다른 사람이 쓴 삭제 안 된 것(서버 unread_count와 같은 기준),
   * 오래된 순. 화면 상태(fold)에는 넣지 않는다.
   */
  listUnread?(conversationId: string, afterSeq: number): Promise<ActionResult<UnreadPage>>;
  /**
   * 「읽음으로 표시」(FR-MSG-14): 사용자가 누른 명시 동작이라 열린 대화가 아니어도 기존 `PUT /api/read-state`(본문)로 그 seq를 보낸다.
   * 단조 — 이미 그 위치 이하면 보내지 않고 성공으로 본다. 대화 화면 읽음과 같은 읽음 큐를 타며(즉시 송신), 실패하면 이 요청 때문에
   * 보류한 더 작은 대기 위치를 되살려 다시 보낸다. 연결됨이 아니면 보내지 않고 실패(network)로 끝난다.
   */
  markReadUpTo?(conversationId: string, seq: number): Promise<ActionResult<null>>;
}

export interface MemoryDataSource extends DataSource {
  setConnection(state: ConnectionState): void;
}

/** 메모리 구현(테스트·개발용). 스냅숏은 매 변경마다 새 객체로 교체한다(불변). */
export function createMemoryDataSource(seed: Snapshot): MemoryDataSource {
  let snapshot: Snapshot = Object.freeze({ ...seed });
  let nextId = 0;
  const listeners = new Set<() => void>();
  const replace = (next: Snapshot) => {
    snapshot = Object.freeze(next);
    listeners.forEach((l) => l());
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(target, body) {
      nextId += 1;
      const message: Message = {
        id: `local-${nextId}`,
        conversationId: target.conversationId,
        ...(target.rootId === undefined ? {} : { rootId: target.rootId }),
        author: '나',
        createdAt: new Date().toISOString(),
        body,
        replyCount: 0,
      };
      const messages = snapshot.messages.map((m) =>
        m.id === target.rootId ? { ...m, replyCount: m.replyCount + 1 } : m,
      );
      replace({ ...snapshot, messages: [...messages, message] });
    },
    setConnection(connection) {
      replace({ ...snapshot, connection });
    },
    ...memorySaved(() => snapshot, replace),
    search: (q) => Promise.resolve(memorySearch(snapshot, q)),
    searchAuthor: (authorId) => {
      const m = snapshot.messages.find((x) => x.authorId === authorId);
      return { name: m?.author ?? '', bot: m?.authorKind === 'bot' };
    },
    ...memoryUnreads(() => snapshot, replace),
  };
}

/** 메모리 구현의 새 글(개발·테스트용 fake): 대화 원문 순번을 seq로 보고, 마지막 unreadCount개를 안 읽은 것으로 본다. */
function memoryUnreads(get: () => Snapshot, replace: (next: Snapshot) => void): Pick<DataSource, 'listUnread' | 'markReadUpTo'> {
  const rootsOf = (snap: Snapshot, conversationId: string): readonly Message[] =>
    snap.messages.filter((m) => m.conversationId === conversationId && m.rootId === undefined).map((m, i) => ({ ...m, seq: m.seq ?? i + 1 }));
  return {
    listUnread: (conversationId, afterSeq) => {
      const snap = get();
      const space = snap.spaces.find((s) => s.id === conversationId);
      const roots = rootsOf(snap, conversationId).filter((m) => m.deleted !== true);
      const unread = roots.slice(Math.max(0, roots.length - (space?.unreadCount ?? 0))).filter((m) => (m.seq ?? 0) > afterSeq);
      return Promise.resolve({ ok: true, value: { messages: unread, hasMore: false, lastRawSeq: unread.at(-1)?.seq ?? afterSeq } });
    },
    markReadUpTo: (conversationId, seq) => {
      const snap = get();
      const remaining = (s: Space) => rootsOf(snap, s.id).slice(-s.unreadCount).filter((m) => (m.seq ?? 0) > seq).length;
      replace({
        ...snap,
        spaces: snap.spaces.map((s) => (s.id === conversationId ? { ...s, lastReadSeq: Math.max(s.lastReadSeq ?? 0, seq), unreadCount: remaining(s) } : s)),
      });
      return Promise.resolve({ ok: true, value: null });
    },
  };
}

/** 메모리 구현의 검색(개발·테스트용 fake): 받은 메시지 중 모든 낱말을 포함한 것(대소문자 무시), 한 페이지. */
function memorySearch(snap: Snapshot, q: string): SearchResult {
  const terms = q.normalize('NFC').trim().toLocaleLowerCase().split(/\s+/u).filter((t) => t.length > 0);
  if (terms.length === 0) return { ok: false, kind: 'invalid' };
  const hits = snap.messages
    .filter((m) => m.deleted !== true && m.pending === undefined && terms.every((t) => m.body.toLocaleLowerCase().includes(t)))
    .map((m) => {
      const lower = m.body.toLocaleLowerCase();
      const at = lower.indexOf(terms[0] ?? '');
      return {
        messageId: m.id,
        conversationId: m.conversationId,
        seq: m.seq ?? 0,
        threadRootId: m.rootId ?? null,
        authorId: m.authorId ?? '',
        createdAt: m.createdAt,
        body: m.body,
        matches: at < 0 ? [] : [{ start: at, length: (terms[0] ?? '').length }],
      };
    });
  return { ok: true, value: { hits, nextCursor: null, total: hits.length, totalCapped: false } };
}

/** 메모리 구현의 저장(개발·테스트용 fake): 즉시 2xx, 목록은 받은 메시지에서 만든다(한 페이지). */
function memorySaved(get: () => Snapshot, replace: (next: Snapshot) => void): Pick<DataSource, 'save' | 'unsave' | 'listSaved'> {
  const set = (messageId: string, saved: boolean): Promise<ActionResult<null>> => {
    const snap = get();
    const next = new Set(snap.savedIds ?? []);
    if (saved) next.add(messageId);
    else next.delete(messageId);
    replace({ ...snap, savedIds: next });
    return Promise.resolve({ ok: true, value: null });
  };
  return {
    save: (id) => set(id, true),
    unsave: (id) => set(id, false),
    listSaved: () => {
      const snap = get();
      const ids = [...(snap.savedIds ?? [])].reverse();
      const items = ids.flatMap((id): SavedEntry[] => {
        const m = snap.messages.find((x) => x.id === id && x.deleted !== true);
        const space = m === undefined ? undefined : snap.spaces.find((s) => s.id === m.conversationId);
        if (m === undefined) return [];
        return [{
          messageId: m.id,
          conversationId: m.conversationId,
          conversation: { kind: space?.kind ?? 'channel', name: space?.kind === 'dm' ? null : (space?.name ?? null) },
          rootId: m.rootId ?? null,
          authorId: m.authorId ?? '',
          author: m.author,
          ...(m.authorKind === undefined ? {} : { authorKind: m.authorKind }),
          body: m.body,
          createdAt: m.createdAt,
          editedAt: m.editedAt ?? null,
          attachmentCount: m.attachments?.length ?? 0,
          savedAt: m.createdAt,
        }];
      });
      return Promise.resolve({ ok: true, value: { items, nextCursor: null } });
    },
  };
}

/** CMP-12 멘션 후보·채널 나가기(W-10j). 구현이 없으면 화면은 진입점을 렌더하지 않는다. */
export interface MembershipApi {
  /** `DELETE /api/conversations/:id/membership`(204). 성공하면 목록에 「나간 채널」로 남긴다. */
  leaveChannel?(conversationId: string): Promise<ActionResult<null>>;
  /** FR-CONV-06 owner 채널 삭제(`DELETE /api/conversations/{id}`). 성공하면 목록·배경 구독에서 바로 뺀다. */
  deleteChannel?(conversationId: string): Promise<ActionResult<null>>;
  /** 채널 삭제(본인 동작 성공·WS `conversation.deleted` 공용) 알림 구독. 반환값은 해제 함수. */
  onConversationDeleted?(listener: (conversationId: string) => void): () => void;
  /** `GET /api/conversations/:id/members`. */
  listConversationMembers?(
    conversationId: string,
  ): Promise<ActionResult<readonly { readonly id: string; readonly displayName: string; readonly bot?: boolean }[]>>;
  /** `POST /api/conversations/:id/bots` `{bot_user_id}`(owner, FR-BOT-11). 201(추가)·200(이미 멤버) → ok. */
  addBotToChannel?(conversationId: string, botUserId: string): Promise<ActionResult<null>>;
  /** `DELETE /api/conversations/:id/bots/:bot_user_id`(owner, 204 멱등, FR-BOT-11). */
  removeBotFromChannel?(conversationId: string, botUserId: string): Promise<ActionResult<null>>;
}
