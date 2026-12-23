/**
 * 운영 DataSource(W-10c): REST(TRD §3) + WS(TRD §4).
 * 복귀 순서: 인증(`GET /api/me`) → `GET /api/sync` 페이지 catch-up(410 → snapshot 절차) → `GET /api/conversations`
 * → 현재 대화 구독 ACK → 그때만 checkpoint 전진·「연결됨」(UI_STATES §5 C2). live 이벤트는 `change_id`로 멱등 병합하고
 * checkpoint를 움직이지 않는다. 401 → 화면 본문·checkpoint 삭제 후 세션 종료(S11).
 */
import type {
  ConversationMembersResponse,
  ConversationRef,
  AttachmentUploadResponse,
  MessageDeleteResponse,
  ConversationsResponse,
  DiscoverResponse,
  MeResponse,
  MembersResponse,
  MessageView,
  MessageWriteResponse,
  RepliesResponse,
  SessionsResponse,
  SnapshotResponse,
  ReadStateResponse,
  SyncResponse,
  WsServerFrame,
} from '../../../../packages/shared/src/index.js';
import { createSendController, LOAD_OLDER_AUTO_GAP_MS, type PendingMessage, type PostResult } from '../features/conversation';
import { adoptAccount, clearCheckpoints, readCheckpoint, writeCheckpoint, type SessionBus, type StorageLike } from '../features/sync';
import { pushSubscriptionCreatedSchema, pushSubscriptionCreateSchema, vapidPublicKeyResponseSchema } from '../../../../packages/shared/src/push.js';
import { ATTACHMENT_FILENAME_HEADER, attachmentSnapshotSchema } from '../../../../packages/shared/src/attachments.js';
import { historyResponseSchema, messageWriteResponseSchema } from '../../../../packages/shared/src/messages.js';
import { reactionWriteResponseSchema } from '../../../../packages/shared/src/reactions.js';
import { SAVED_PAGE_LIMIT_DEFAULT, savedListResponseSchema, savedWriteResponseSchema } from '../../../../packages/shared/src/saved.js';
import { createSavedState, toSavedEntry } from './saved.js';
import { createSearch } from './search.js';
import { createSidebarFolderState } from './sidebar-folders.js';
import { sidebarFolderSchema, type SidebarFolderPlaceRequest } from '../../../../packages/shared/src/sidebar-folders.js';
import { threadMuteWriteResponseSchema } from '../../../../packages/shared/src/thread-mute.js';
import { createThreadMuteState } from './thread-mutes.js';
import { reminderWriteResponseSchema } from '../../../../packages/shared/src/reminders.js';
import { statusBoardFocusResponseSchema, type StatusBoardDismissRequest, type StatusBoardFocusRequest } from '../../../../packages/shared/src/status-board.js';
import { createReminderState, toReminderEntry } from './reminders.js';
import { createStatusBoardState } from './status-boards.js';
import { parseSttStatus, parseTranscript } from './stt.js';
import { createApi, HttpStatusError, isUnreachable, NetworkError, TimeoutError, type FetchLike } from './api.js';
import { emptyFold, foldDeleted, foldMessage, foldReactions, orderedMessages, type FoldState } from './fold.js';
import type { Account, ActionFailure, ActionResult, ConnectionState, DataSource, ListState, Message, OlderHistory, ReachOutcome, Snapshot, Space } from './index.js';
import { HISTORY_REACH_MAX_PAGES } from './index.js';
import { backoffDelay, createRealtimeClient, type SocketLike } from './realtime.js';
import { probeMark } from '../measure/hook.js';
import { AUTHOR_NAME_COPY } from '../ui/copy.js';
import { lookupUserNames } from './user-names.js';
import { bucketCount, bucketDurationMs, type METRIC_ENUMS } from '../../../../packages/shared/src/metrics.js';
import { createMetricsBuffer, type MetricDims, type MetricsRecorder } from './metrics.js';

export interface HttpDataSourceDeps {
  readonly fetch: FetchLike;
  readonly createSocket: (url: string) => SocketLike;
  readonly wsUrl: string;
  readonly session: SessionBus;
  readonly storage?: StorageLike | null;
  readonly isOnline?: () => boolean;
  readonly newClientMessageId?: () => string;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  /** 전경 복귀(`visibilitychange`)·`online`/`offline` 이벤트 대상. 없으면 수동 resume만. */
  readonly lifecycle?: { readonly doc: EventTarget & { readonly visibilityState: string }; readonly win: EventTarget };
  /** 계측 기록기(PRD §10 2단계). 없으면 메모리 버퍼(`data/metrics.ts`)를 만들어 `start()`에서 주기·이탈 전송을 건다. */
  readonly metrics?: MetricsRecorder;
  /** 계측 소요 시간 시계(ms). 없으면 `performance.now`. */
  readonly now?: () => number;
}

export interface HttpDataSource extends DataSource {
  /** 생명주기 이벤트를 걸고 첫 복귀 절차를 시작한다. */
  start(): Promise<boolean>;
  /** 복귀 절차 1회. 완료(연결됨)면 true, 실패·중단이면 false. */
  resume(): Promise<boolean>;
  retry(clientMessageId: string): Promise<void>;
  discard(clientMessageId: string): void;
  logout(): Promise<void>;
  stop(): void;
}

/** 끊김 판정: HTTP 네트워크 오류 연속 횟수(디자인 §6-4 제안값). */
const OFFLINE_AFTER_FAILURES = 2;
const HISTORY_LIMIT = 100;
/** 읽음 저장 묶음 지연(BRIEF ★1: 1초 이내 trailing). */
export const READ_FLUSH_MS = 500;
/** 배경 대화 변경 → 목록 재조회 묶음 지연(BRIEF ★2). */
export const BACKGROUND_RELOAD_MS = 300;
/** 읽음 저장 실패 재시도 백오프(Codex r1 P2-3): 1s에서 2배씩, 상한 30s. */
export const READ_RETRY_BASE_MS = 1000;
export const READ_RETRY_MAX_MS = 30_000;

type Summary = ConversationsResponse['conversations'][number];
type SyncTrigger = (typeof METRIC_ENUMS.sync_trigger)[number];
type SyncOutcome = (typeof METRIC_ENUMS.sync_outcome)[number];

/** 화면 연결 상태 → 계측 client_state. `catching-up`은 복귀 절차의 중간 단계라 기록하지 않는다. */
const CLIENT_STATE: Readonly<Partial<Record<ConnectionState, string>>> = Object.freeze({
  connected: 'online',
  offline: 'offline',
  reconnecting: 'reconnecting',
});

/**
 * send·edit 2xx 응답이 shared 계약(`messageWriteResponseSchema`)과 다르다. 서버는 이미 저장했을 수 있어 실패로 단정하지 않고
 * 응답 없는 실패와 같은 「확인 중」 경로로 보낸다(같은 client_message_id 재시도·sync로 수렴). 원시 응답은 담지 않는다(FR-OPS-03).
 */
class ResponseContractError extends Error {
  constructor() {
    super('response_contract');
  }
}

/** write 응답 런타임 검증 — 위반이면 `ResponseContractError`(고정 코드만). */
const parseWriteResponse = (body: unknown): MessageWriteResponse => {
  const parsed = messageWriteResponseSchema.safeParse(body);
  if (!parsed.success) throw new ResponseContractError();
  return parsed.data;
};

/** 구독 거절(`error` 프레임에 대화 ID가 실린 경우). */
class SubscribeRejected extends Error {
  constructor(readonly code: string) {
    super('subscribe rejected');
  }
}

/** 읽음 위치 키: 대화 본문은 대화 ID, 스레드는 `대화:root`. */
/** 읽음 큐 항목. `done`이 있으면 「읽음으로 표시」(FR-MSG-14) 명시 요청 — 결과를 그 호출자에게 돌려준다. */
interface ReadItem {
  readonly conversationId: string;
  readonly rootId: string | null;
  readonly seq: number;
  readonly done?: (result: ActionResult<null>) => void;
  /** 잠정 대화 읽음(`readAwaiting`)이 기다리는 스레드. */
  readonly awaitingRoot?: string;
}

const readKey = (conversationId: string, rootId: string | null) => (rootId === null ? conversationId : `${conversationId}:${rootId}`);

/**
 * 목록 항목 → Space. `reads`(WS `read.updated`로 받은 읽음 위치)와 서버 값을 단조 병합해 큰 쪽을 쓴다.
 * 병합한 위치가 마지막 seq에 닿으면 미읽음을 0으로, 스레드는 마지막 답글에 닿으면 미읽음 스레드에서 뺀다.
 */
function toSpace(c: Summary, names: ReadonlyMap<string, string>, reads: ReadonlyMap<string, number>, inactive: ReadonlyMap<string, string>): Space {
  const peer = c.peer_user_id === null ? undefined : names.get(c.peer_user_id);
  const peerInactive = c.name === null && c.peer_user_id !== null ? inactive.get(c.peer_user_id) : undefined;
  const read = Math.max(c.last_read_seq, reads.get(c.id) ?? 0);
  const caughtUp = read > c.last_read_seq && read >= c.last_seq;
  // mention_count는 본문·스레드 합산이라 로컬에서 줄이지 않는다 — read.updated 뒤 목록 재조회(서버 집계)를 따른다(Codex r1 P2).
  const threadsRead = c.unread_threads.filter((t) => {
    const r = Math.max(t.last_read_seq, reads.get(readKey(c.id, t.root_message_id)) ?? 0);
    return r > t.last_read_seq && r >= t.last_reply_seq;
  }).length;
  return {
    id: c.id,
    kind: c.kind,
    name: c.name ?? peer ?? '',
    unreadCount: caughtUp ? 0 : c.unread_count,
    mentionCount: c.mention_count,
    unreadThreadCount: Math.max(0, c.unread_thread_count - threadsRead),
    unreadThreadRoots: unreadRoots(c, reads),
    unreadReplyCount: unreadReplies(c, reads),
    lastReadSeq: read,
    // 봇 DM 판정은 목록 projection의 peer_kind — 비활성 봇은 GET /api/members(활성만)에 없어도 배지·고정 유지(W-22b, Codex W-19b P2).
    ...(c.kind === 'dm' && c.peer_kind === 'bot' ? { bot: true, ...(c.peer_user_id === null ? {} : { botUserId: c.peer_user_id }) } : {}),
    ...(peerInactive === undefined ? {} : { peerInactiveName: peerInactive }),
  };
}

/** 새 답글이 남은 스레드 root id(CMP-14): `unread_reply_count > 0`이고 로컬 읽음 위치가 마지막 답글에 닿지 않은 것(W-10i). */
function remainingThreads(c: Summary, reads: ReadonlyMap<string, number>): Summary['unread_threads'] {
  return c.unread_threads.filter((t) => t.unread_reply_count > 0 && (reads.get(readKey(c.id, t.root_message_id)) ?? 0) < t.last_reply_seq);
}

function unreadRoots(c: Summary, reads: ReadonlyMap<string, number>): readonly string[] {
  return remainingThreads(c, reads).map((t) => t.root_message_id);
}

/** 남은 스레드들의 안 읽은 답글 수 합(「새 글」 §2-18-2 n). */
function unreadReplies(c: Summary, reads: ReadonlyMap<string, number>): number {
  return remainingThreads(c, reads).reduce((sum, t) => sum + t.unread_reply_count, 0);
}

/** 요청 오류 → ActionFailure(분류 밖 예외는 null). 401은 api가 이미 세션 종료를 처리했다. */
function knownFailure(e: unknown): ActionFailure | null {
  if (e instanceof TimeoutError) return { status: 'network', timedOut: true };
  if (e instanceof NetworkError) return { status: 'network' };
  // 계약 위반 2xx: 서버 동작 여부를 확인하지 못했다(timedOut 문구) — 실패로 단정하지 않는다.
  if (e instanceof ResponseContractError) return { status: 'network', timedOut: true };
  if (e instanceof HttpStatusError) return e.code === undefined ? { status: e.status } : { status: e.status, code: e.code };
  return null;
}
/** 읽음 송신 실패 분류 — 분류 밖 예외도 일반 실패로(명시 요청의 busy가 반드시 풀리게). */
const failureOf = (e: unknown): ActionFailure => knownFailure(e) ?? { status: 'network' };

/**
 * push API 요청 실패(CMP-30). 화면은 클래스를 import하지 않고 `failure` 필드만 읽는다(B8 — duck typing).
 * 분류는 다른 화면과 같은 `failureOf`(시간 초과·네트워크·HTTP 상태).
 */
class PushRequestError extends Error {
  override readonly name = 'PushRequestError';
  constructor(readonly failure: ActionFailure) {
    super('push request failed');
  }
}

/** `run`의 오류를 ActionFailure를 담은 오류로 바꿔 던진다. */
async function pushRequest<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw new PushRequestError(failureOf(e));
  }
}

export function createHttpDataSource(deps: HttpDataSourceDeps): HttpDataSource {
  const storage = deps.storage === undefined ? undefined : deps.storage;
  const isOnline = deps.isOnline ?? (() => navigator.onLine);
  const listeners = new Set<() => void>();
  /** 채널 삭제 알림 구독자(FR-CONV-06) — 화면이 그 대화의 초안·첨부 초안을 버린다. */
  const deletedListeners = new Set<(conversationId: string) => void>();
  let snapshot: Snapshot = Object.freeze({ spaces: [], messages: [], connection: 'catching-up' as ConnectionState, listState: 'loading' as ListState, loadedHistory: null });
  let fold: FoldState = emptyFold;
  let spaces: readonly Space[] = [];
  let summaries: readonly Summary[] = [];
  /** 다른 기기 읽음 위치(단조 증가만). 목록을 다시 읽어도 뒤로 가지 않는다. */
  let reads: ReadonlyMap<string, number> = new Map();
  let pending: readonly PendingMessage[] = [];
  let connection: ConnectionState = 'catching-up';
  /** FR-MSG-12 저장 ID 집합(개인 상태, 버전 없음 — saved.ts). */
  const saved = createSavedState({ get: (path: string) => api.get(path) }, () => emit());
  /** FR-CONV-07 사이드바 폴더(개인 상태, 버전 없음 — sidebar-folders.ts). */
  const sidebarFolders = createSidebarFolderState({ get: (path: string) => api.get(path) }, () => emit());
  /** FR-MSG-15 끈 스레드 ID 집합(개인 상태, 버전·WS 프레임 없음 — thread-mutes.ts). */
  const mutes = createThreadMuteState({ get: (path: string) => api.get(path) }, () => emit());
  const muteFlights = new Map<string, Promise<ActionResult<null>>>();
  let muteInFlight: ReadonlySet<string> = new Set();
  /** FR-MSG-16 나중에 알림 표지·목록(개인 상태, 버전·WS 프레임 없음 — reminders.ts). */
  const reminders = createReminderState(
    { get: (path: string) => api.get(path) },
    () => emit(),
    (item) => toReminderEntry(item, (id) => author(id) || AUTHOR_NAME_COPY.unknown, (id) => bots.has(id)),
    failureOf,
  );
  /** 봇 상태판(진행 현황, TRD R3.40 — status-boards.ts). 메모리만. */
  const statusBoards = createStatusBoardState({ fetchList: () => api.get('/api/status-boards'), failureOf, onChange: () => emit() });
  const reminderFlights = new Map<string, Promise<ActionResult<null>>>();
  let reminderInFlight: ReadonlySet<string> = new Set();
  let account: Account | undefined;
  /** 목록이 한 번이라도 2xx로 왔는가 — 이후 실패는 목록을 유지하고 배너(연결 상태)로만 알린다. */
  let listState: ListState = 'loading';
  /** 목록 조회 시작 순번(발급한 마지막 값). 응답 순서가 바뀌어도 시작 순번으로 신·구를 가린다. */
  let listRequests = 0;
  /** 화면에 반영한 성공 목록 응답 중 가장 늦게 시작된 것의 순번 — 이보다 먼저 시작된 응답은 버린다. */
  let listApplied = 0;
  /**
   * 동작은 성공했지만 목록 재조회가 실패해 아직 확인되지 않은 대화 id → 동작 성공 시점까지 발급한 순번(snapshot `pendingIds`).
   * 이 값보다 나중에 시작된 성공 목록이 반영되면 「목록에 있음/없음」이 확정된다.
   */
  let unlisted: ReadonlyMap<string, number> = new Map();
  let names: ReadonlyMap<string, string> = new Map();
  /** `GET /api/members` kind = bot인 사용자 ID(W-19b): 멘션 후보 배지. 봇 DM 고정·배지는 목록의 peer_kind(W-22b). */
  let bots: ReadonlySet<string> = new Set();
  const noteKinds = (members: MembersResponse['members']) => {
    bots = new Set(members.filter((m) => m.kind === 'bot').map((m) => m.id));
  };
  let userId: string | null = null;
  let checkpoint: number | null = null;
  let current: string | null = null;
  let generation = 0;
  let resuming = false;
  /**
   * 복귀 절차의 HTTP catch-up 구간(인증~목록·emit). 이 구간에 늦게 도착한 WS 종료는 「최신 상태 확인 중」(배지·구분선 보류)을
   * 덮지 않고 기록만 해 두었다가, 구간이 끝난 뒤 소켓이 여전히 닫혀 있으면 「다시 연결 중」으로 바꾼다(W-16 F-5, QA-FR-SYNC-07).
   */
  let inCatchUp = false;
  let closedInCatchUp = false;
  let ended = false;
  let failures = 0;
  const rootFor = new Map<string, string>();
  /** 전송 대기 항목의 작성 시각(로컬). 빈 문자열이면 시각 포맷이 RangeError를 낸다(Codex r1 P1). */
  const createdFor = new Map<string, string>();
  const acks = new Map<string, { resolve: () => void; reject: (e: Error) => void }>();
  let nextRoot: string | undefined;
  let nextMentions: readonly string[] | undefined;
  /** 전송 대기 항목의 멘션 ID(다시 시도도 같은 ID로 보낸다). */
  const mentionsFor = new Map<string, readonly string[]>();
  let nextAttachments: readonly string[] | undefined;
  /** 전송 대기 항목의 첨부 ID(업로드 완료분만, 다시 시도도 같은 ID). 메모리 전용(B7). */
  const attachmentsFor = new Map<string, readonly string[]>();
  /** 이번 세션에 나간 채널(서버 목록은 `left_at IS NULL`만 준다 — REPORT 계약 부족). 다시 참여하면 지운다. */
  let leftChannels: ReadonlyMap<string, Space> = new Map();
  /** 목록 + 나간 채널(목록에 다시 나타나면 목록이 이긴다). */
  const withLeft = (list: readonly Space[]): readonly Space[] => {
    const ids = new Set(list.map((sp) => sp.id));
    // 다른 탭·기기에서 다시 참여해 서버 목록에 돌아온 채널은 나가기 기억에서도 지운다(Codex r1 P2).
    if ([...leftChannels.keys()].some((id) => ids.has(id))) {
      leftChannels = new Map([...leftChannels].filter(([id]) => !ids.has(id)));
    }
    const all = [...list, ...leftChannels.values()];
    return deleted.size === 0 ? all : all.filter((sp) => !deleted.has(sp.id));
  };
  /** 이번 세션에 삭제된 채널(FR-CONV-06). 삭제 전에 시작된 목록 응답이 늦게 와도 되살리지 않는다. */
  let deleted: ReadonlySet<string> = new Set();
  /** 삭제 제외 목록 — `summaries`는 항상 이 필터를 거친다(목록·배경 구독·open 존재 판정의 단일 정본). */
  const listed = (list: readonly Summary[]): readonly Summary[] => (deleted.size === 0 ? list : list.filter((c) => !deleted.has(c.id)));
  let detach = () => undefined as void;
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  /**
   * 끊김 복구 재시도(net-recover N1): 끊김 + `isOnline()`이면 재연결 백오프(UI_STATES §9 G-37)로 복귀 절차를 다시 시도한다 —
   * `online` 직후 네트워크 스택이 붙기 전에 복귀가 2회 실패해도 끊김에 고착되지 않게. 간격은 연결됨·`online` 이벤트에서만 초기화한다.
   */
  let recoverTimer: unknown = null;
  let recoverAttempt = 0;
  /** 즉시 복귀 트리거(프레임·C7 일반 HTTP 성공)는 오프라인 구간당 합쳐 1회 — 실패 뒤엔 recoverTimer 백오프만 다음 시도를 맡는다. 연결됨에서 초기화. */
  let immediateRecoverUsed = false;
  /**
   * 즉시 복귀 공통 술어: 끊김 + 비진행 + 온라인 + 이번 구간 미사용일 때만 복귀 절차를 시작한다(UI_STATES §5-2).
   * 프레임 시도도 1회 시도로 센다 — 다음 백오프 간격이 늘어난다. 브라우저 `online` 이벤트의 복귀는 별개 예산이다.
   * `resume`은 아래에서 선언되므로(호출 시점엔 초기화 끝) 함수 안에서만 참조한다.
   */
  const tryImmediateRecover = (trigger: 'foreground' | 'reconnect') => {
    if (connection !== 'offline' || resuming || ended || !isOnline() || immediateRecoverUsed) return;
    immediateRecoverUsed = true;
    recoverAttempt += 1;
    void resume(trigger);
  };
  const clearRecover = () => {
    if (recoverTimer !== null) clearTimer(recoverTimer);
    recoverTimer = null;
  };
  const scheduleRecover = () => {
    if (recoverTimer !== null || ended || stopped || !isOnline()) return;
    recoverTimer = setTimer(() => {
      recoverTimer = null;
      // 진행 중 복귀가 있으면 그 결과에 맡긴다 — 실패하면 끊김 전이가 다시 예약한다.
      if (ended || stopped || connection !== 'offline' || resuming || !isOnline()) return;
      // 간격은 실제로 발화한 재시도마다 늘린다 — 한 복귀 절차 안의 예약·해제 반복(재시도 1회·끊김 판정)은 세지 않는다.
      recoverAttempt += 1;
      void resume('reconnect');
    }, backoffDelay(recoverAttempt));
  };
  /** 배경 구독 중인 대화(현재 대화 제외). 소켓이 닫히면 비운다 — 다음 연결 완료 때 다시 구독한다. */
  let background: ReadonlySet<string> = new Set();
  let reloadTimer: unknown = null;
  let reloading = false;
  let reloadAgain = false;
  /** 보낼 읽음 위치(키별 최대 seq)와 보낸 최대 위치(단조, 같은 값 재송신 방지). */
  let readQueue: ReadonlyMap<string, ReadItem> = new Map();
  let readSent: ReadonlyMap<string, number> = new Map();
  /**
   * 더 큰 위치가 진행 중이라(낙관적 `readSent`) 보내지 않고 보류한 대화 화면 읽음 위치(키별 최대, FR-MSG-14 Codex r1 P1-1).
   * 그 큰 요청이 명시 동작(「읽음으로 표시」)이고 실패하면 큐로 되살려 다시 보낸다 — 성공하면 버린다(단조, FR-SYNC-06).
   */
  let readHeld: ReadonlyMap<string, ReadItem> = new Map();
  /**
   * 원문을 기다리는 스레드가 곧 덮을 수 있는 대화 화면의 잠정 읽음(키 = 대화:기다리는 스레드, FR-SYNC-03). 정상 위치(`readQueue`·`readHeld`)와
   * 섞지 않아, 거두면 그 전의 정상 위치가 그대로 남는다. 보내는 중에도 저장이 확인될 때까지 두어, 거둔 뒤의 전송 실패가 되살리지 않는다.
   */
  let readAwaiting: ReadonlyMap<string, ReadItem> = new Map();
  const dropAwaiting = (drop: (item: ReadItem) => boolean) => {
    if ([...readAwaiting.values()].some(drop)) readAwaiting = new Map([...readAwaiting].filter(([, item]) => !drop(item)));
  };
  /** 키별 진행 중 명시 읽음 요청(seq·결과) — 같은 키 재호출은 확정 성공으로 보지 않고 이 결과를 공유한다(Codex r2 P2-1). */
  const explicitReads = new Map<string, { readonly seq: number; readonly result: Promise<ActionResult<null>> }>();
  /** 「새 글」 세대 신호(Snapshot.unreadsRevision·unreadsEpoch). */
  let unreadsRevision: ReadonlyMap<string, number> = new Map();
  let unreadsEpoch = 0;
  const bumpUnreads = (conversationId: string) => {
    unreadsRevision = new Map(unreadsRevision).set(conversationId, (unreadsRevision.get(conversationId) ?? 0) + 1);
  };
  let readTimer: unknown = null;
  /** 현재 `readTimer`가 실패 재시도(백오프) 타이머인지와 연속 실패 횟수(Codex r1 P2-3). */
  let readTimerIsRetry = false;
  /** `stop()` 뒤: 읽음 송신·재시도·목록 재조회를 예약하지 않는다(`start()`가 다시 연다, Codex r2 P2). */
  let stopped = false;
  /** 답글 이력을 끝까지(has_more=false) 받은 root — 누락 없는 로드 전에는 스레드 읽음을 보내지 않는다(PRD §7-7, Codex r2 P2). */
  let repliesLoaded: ReadonlySet<string> = new Set();
  /** 답글 조회가 실패로 끝난 열린 root(Snapshot.failedReplies). 닫기·다른 스레드 열기·재시도가 비운다. */
  let failedReplies: readonly string[] = [];
  /** 현재 대화의 이력 조회가 끝났으면 그 id(Snapshot.loadedHistory). */
  let loadedHistory: string | null = null;
  /** 이력 응답으로만 확보한 연속 원문 구간의 바닥. sync·WS·답글은 바꾸지 않는다. */
  const historyFloor = new Map<string, number>();
  /** 대화별 이전 페이지 조회 상태(없음 = idle). */
  let olderState: ReadonlyMap<string, 'loading' | 'error' | 'done'> = new Map();
  let olderFailure: ReadonlyMap<string, ActionFailure> = new Map();
  /** 대화 전환·snapshot 재구성·세션 종료마다 오른다 — 그 전에 시작된 이전 페이지 응답은 버린다. */
  let olderEpoch = 0;
  /** 대화별 진행 중 이전 페이지 조회 — 공개 `loadOlder`와 `reachOlder`가 같은 요청을 기다린다(겹치면 하나로). */
  let olderInFlight: ReadonlyMap<string, Promise<void>> = new Map();
  /** 대화별 마지막 `reachOlder` — 다음 호출은 앞 것이 끝난 뒤 시작한다. */
  let reachChain: ReadonlyMap<string, Promise<unknown>> = new Map();
  /**
   * 이번 세대의 첫 이력 응답(성공·실패)이 끝나면 풀린다. snapshot 재구성은 floor를 비운 채 목록·snapshot·catch-up을 기다린 뒤
   * 첫 페이지를 다시 받는다(loadedHistory는 그대로) — 그 틈에 시작한 reachOlder가 진전 없음으로 끝나지 않고 이것을 기다린다.
   */
  const settledSignal = () => {
    let resolve: (result?: 'ok' | 'error') => void = () => undefined;
    const promise = new Promise<'ok' | 'error'>((r) => (resolve = (result = 'ok') => r(result)));
    return { promise, resolve };
  };
  let historySettled = settledSignal();
  /**
   * 첫 이력을 기다리는 reach를 지금 깨운다 — 재구성 실패는 'error', 나가기·접근 상실(current 해제)은 깨어난 쪽이 stale로
   * cancelled를 확인한다. 영원히 기다리는 reach가 없게(history-reach-fix1 F3).
   */
  const wakeHistoryWaiters = (result: 'ok' | 'error') => {
    historySettled.resolve(result);
    historySettled = settledSignal();
    // 간격을 기다리는 연쇄도 지금 깨운다 — 타이머를 해제하고, 깨어난 쪽이 보내기 직전 판정으로 무효·조건을 다시 본다(fix2 G3).
    for (const wake of gapWaits) wake();
  };
  /** 연쇄가 기다리는 간격 타이머의 깨우기 함수들 — 무효(전환·재구성·나가기)면 남김없이 해제한다. */
  let gapWaits: ReadonlySet<() => void> = new Set();
  /** 대화별 직전 이전 페이지 응답 시각(now()) — 연쇄의 다음 페이지도 이 뒤 LOAD_OLDER_AUTO_GAP_MS(UI_STATES §2-4, F4). */
  let olderSettledAt: ReadonlyMap<string, number> = new Map();
  let olderView: OlderHistory | null = null;
  const olderHistoryView = (): OlderHistory | null => {
    if (current === null) return (olderView = null);
    const state = olderState.get(current) ?? 'idle';
    const failure = state === 'error' ? olderFailure.get(current) : undefined;
    if (olderView !== null && olderView.conversationId === current && olderView.state === state && olderView.failure === failure) return olderView;
    olderView = Object.freeze({ conversationId: current, state, ...(failure === undefined ? {} : { failure }) });
    return olderView;
  };
  const setOlder = (conversationId: string, state: 'loading' | 'error' | 'done' | 'idle', failure?: ActionFailure) => {
    const next = new Map(olderState);
    if (state === 'idle') next.delete(conversationId);
    else next.set(conversationId, state);
    olderState = next;
    const failures = new Map(olderFailure);
    if (failure === undefined) failures.delete(conversationId);
    else failures.set(conversationId, failure);
    olderFailure = failures;
  };
  /**
   * 진행 중인 이전 페이지 조회를 버리고 floor·상태(done 포함)를 잊는다 — 대화 전환·snapshot 재구성·종료.
   * floor는 「이번 방문」에서만 유효하다: 나가 있던 동안의 틈을 옛 floor가 건너뛰지 않게(older-history-fix3 P1).
   */
  const resetOlder = () => {
    olderEpoch += 1;
    historyFloor.clear();
    olderState = new Map();
    olderFailure = new Map();
    // 옛 세대의 진행 중 요청·연쇄에 새 조회가 묶이지 않게(늦은 응답은 epoch로 버려진다).
    olderInFlight = new Map();
    reachChain = new Map();
    olderSettledAt = new Map();
    // 옛 세대를 기다리던 reach는 깨어나 무효(cancelled)를 확인한다.
    wakeHistoryWaiters('ok');
  };
  let readFailures = 0;
  /** 오래된 목록 때문에 보류한 스레드 위치 — 목록 재조회 뒤 다시 평가한다(Codex r1 P2-1). */
  let deferredThreadReads: ReadonlyMap<string, { readonly conversationId: string; readonly rootId: string; readonly seq: number }> = new Map();
  /**
   * 화면이 마지막으로 연 스레드(닫으면 null)와 그 대화 — 410 재초기화 뒤 그 답글을 다시 조회한다.
   * 대화 전환·접근 정리·나가기·종료에서 비운다 — 지난 스레드를 다시 조회하지 않게(agy r3 #2b).
   */
  let openRoot: { readonly conversationId: string | null; readonly rootId: string } | null = null;
  /**
   * 답글 조회 세대: snapshot 재초기화·대화 전환·종료에서 올린다. 그 전에 시작한 조회는 남은 페이지를 버린다 — 비워진 fold에
   * 뒤 페이지만 접고 "조회 완료"로 표시하면 앞 페이지 답글이 빠진 채 스레드 읽음이 저장된다(PRD §7-7, agy r3 #2a).
   */
  let repliesEpoch = 0;
  /** root별 진행 중 답글 조회의 세대 — 같은 세대 중복 조회를 막는다. */
  let repliesInFlight: ReadonlyMap<string, number> = new Map();
  /** 생성·참여·DM 직후 호출자가 `open(id)`할 대화 — 배경 구독에서 빼 이중 구독을 막는다. */
  let opening: string | null = null;
  const isVisible = () => (deps.lifecycle?.doc.visibilityState ?? 'visible') === 'visible';

  /** 이름 확인 전에는 빈 이름(UUID를 화면에 내지 않는다, W-10k A). */
  const author = (id: string) => names.get(id) ?? '';
  /** 비활성으로 확인한 사용자 → 접미 없는 이름(QA D2·D3). 활성 멤버 목록에서 다시 보이면 지운다. */
  let inactiveNames: ReadonlyMap<string, string> = new Map();
  const inactiveName = (id: string) => inactiveNames.get(id);
  /** 활성 멤버 목록(대화·워크스페이스)으로 이름을 배운다 — 그 ID는 더 이상 비활성이 아니다. */
  const learnActive = (members: readonly { readonly id: string; readonly display_name: string }[]) => {
    names = new Map([...names, ...members.map((m) => [m.id, m.display_name] as const)]);
    const ids = new Set(members.map((m) => m.id));
    if ([...inactiveNames.keys()].some((id) => ids.has(id))) inactiveNames = new Map([...inactiveNames].filter(([id]) => !ids.has(id)));
    // 멤버 목록으로 배운 이름도 같은 신호를 낸다(refreshNames를 거치지 않는 loadMembers·listMembers 경로).
    bumpNamedAuthorConvs();
  };
  /** 재조회를 이미 시도한 미지 ID(실패·응답에 없음 포함) — 같은 ID로 무한 재조회하지 않는다. */
  const triedAuthors = new Set<string>();
  /** 대화별 in-flight 재조회. */
  const authorFetches = new Map<string, Promise<void>>();
  /** 이름을 모르는 채 본 작성자 → 그 작성자를 쓰는 대화 — 이름이 도착하면 그 대화 모두의 세대를 올린다(Codex r2 P2-2). */
  let unnamedAuthorConvs: ReadonlyMap<string, ReadonlySet<string>> = new Map();

  /** 이름 갱신 뒤 이미 접은 메시지 작성자·DM 이름을 다시 맞춘다(바뀐 항목만 새 객체). */
  const refreshNames = () => {
    // 이름이 바뀌는 모든 경로(fetchNames·notePeers·noteGone·recheckDmPeer)가 지나는 단일 지점 — 늦게 확인된 이름의 「새 글」 그룹 세대를 여기서만 올린다(Codex r3 P2).
    bumpNamedAuthorConvs();
    let changed = false;
    const messages = new Map(fold.messages);
    for (const [id, m] of fold.messages) {
      const name = m.authorId === undefined ? undefined : names.get(m.authorId);
      const bare = m.authorId === undefined ? undefined : inactiveNames.get(m.authorId);
      if (name !== undefined && (name !== m.author || bare !== m.authorInactiveName)) {
        // 다시 활성이 된 작성자는 키 자체를 뺀다(선택 필드는 undefined 대신 생략).
        const rest = Object.fromEntries(Object.entries(m).filter(([k]) => k !== 'authorInactiveName')) as Message;
        messages.set(id, { ...rest, author: name, ...(bare === undefined ? {} : { authorInactiveName: bare }) });
        changed = true;
      }
    }
    if (changed) fold = { ...fold, messages };
    spaces = withLeft(summaries.map((c) => toSpace(c, names, reads, inactiveNames)));
    emit();
  };

  /**
   * 멤버 조회에도 없던 ID는 `GET /api/users/names`(비활성 포함)로 찾고, 그래도 없으면 「알 수 없는 사용자」로 굳힌다
   * — 조회가 끝난 뒤 빈 이름 0(G-50·G-51). 나중에 멤버 조회로 실제 이름이 오면 덮어쓴다.
   */
  const settleNames = async (ids: readonly string[], recheck = false) => {
    const want = recheck ? ids : ids.filter((id) => !names.has(id));
    const found = await lookupUserNames(api, want);
    if (ended) return;
    const rest = want.filter((id) => (recheck || !names.has(id)) && !found.has(id));
    names = new Map([...names, ...[...found].map(([id, n]) => [id, n.label] as const), ...rest.map((id) => [id, AUTHOR_NAME_COPY.unknown] as const)]);
    const wanted = new Set(want);
    inactiveNames = new Map([
      ...[...inactiveNames].filter(([id]) => !wanted.has(id)),
      ...[...found].flatMap(([id, n]) => (n.inactiveName === undefined ? [] : [[id, n.inactiveName] as const])),
    ]);
  };

  /** 직전 `GET /api/members`(활성만)의 ID. 세션 중 비활성화돼 목록에서 사라진 ID는 캐시된 이름을 다시 확인한다(Codex r1 P2). */
  let activeIds: ReadonlySet<string> = new Set();
  /** Snapshot.activeRevision — 활성 목록에서 사라진 ID를 알 때마다 +1(QA D1: 대화 멤버·멘션 후보 재조회 신호). */
  let activeRevision = 0;
  const noteActive = (members: MembersResponse['members']) => {
    const next = new Set(members.map((m) => m.id));
    const gone = [...activeIds].filter((id) => !next.has(id));
    activeIds = next;
    if (gone.length > 0) noteGone(gone);
  };
  /** 활성에서 빠진 ID: 대화 멤버 재조회 신호를 올리고(QA D1) 캐시 이름을 「(비활성)」로 다시 확인한다. */
  const noteGone = (gone: readonly string[]) => {
    activeRevision += 1;
    emit();
    void settleNames(gone, true).then(
      () => {
        if (!ended) refreshNames();
      },
      () => undefined,
    );
  };

  /** 이름이 생긴(조회 실패의 「알 수 없음」 제외) 작성자의 대화 세대를 올리고 추적에서 뺀다. */
  const bumpNamedAuthorConvs = () => {
    const named = [...unnamedAuthorConvs.keys()].filter((id) => names.has(id));
    if (named.length === 0) return;
    const convs = new Set(named.filter((id) => names.get(id) !== AUTHOR_NAME_COPY.unknown).flatMap((id) => [...(unnamedAuthorConvs.get(id) ?? [])]));
    unnamedAuthorConvs = new Map([...unnamedAuthorConvs].filter(([id]) => !names.has(id)));
    convs.forEach(bumpUnreads);
  };

  const fetchNames = async (conversationId: string, ids: readonly string[]) => {
    if (ended) return;
    try {
      let members: readonly { readonly id: string; readonly display_name: string }[];
      try {
        members = (await api.get<ConversationMembersResponse>(`/api/conversations/${encodeURIComponent(conversationId)}/members`)).members;
      } catch (e) {
        if (!(e instanceof HttpStatusError) || ended) throw e;
        members = (await api.get<MembersResponse>('/api/members')).members;
      }
      if (ended) return;
      learnActive(members);
    } finally {
      if (!ended) {
        await settleNames(ids);
        if (!ended) refreshNames();
      }
    }
  };

  /** 처음 보는 author_id면 그 대화 멤버를 1회 in-flight로 다시 읽는다(초기 이력·sync·WS·답글 공통). */
  /** 재조회 진행 중에 발견한 다른 미지 ID(대화별). 응답 뒤에도 이름이 없으면 1회 후속 조회한다(Codex r1 P2). */
  const waitingAuthors = new Map<string, ReadonlySet<string>>();

  /** 남은 ID는 한 번에 묶는다 — 후속 조회 1회가 모두를 시도한 것으로 친다. */
  const startNameFetch = (conv: string, ids: readonly string[]) => {
    ids.forEach((id) => triedAuthors.add(id));
    const run = fetchNames(conv, ids)
      .catch((e: unknown) => {
        if (!(e instanceof NetworkError) && !(e instanceof HttpStatusError)) throw e;
      })
      .finally(() => {
        authorFetches.delete(conv);
        const waiting = [...(waitingAuthors.get(conv) ?? [])].filter((w) => !names.has(w) && !triedAuthors.has(w));
        waitingAuthors.delete(conv);
        if (waiting.length === 0 || ended) return;
        startNameFetch(conv, waiting);
      });
    authorFetches.set(conv, run);
  };

  const noteAuthor = (view: MessageView) => {
    const id = view.author_id;
    const conv = view.conversation_id;
    if (ended) return;
    if (!names.has(id)) unnamedAuthorConvs = new Map(unnamedAuthorConvs).set(id, new Set([...(unnamedAuthorConvs.get(id) ?? []), conv]));
    if (names.has(id) || triedAuthors.has(id)) return;
    if (authorFetches.has(conv)) {
      waitingAuthors.set(conv, new Set([...(waitingAuthors.get(conv) ?? []), id]));
      return;
    }
    startNameFetch(conv, [id]);
  };

  /** DM 상대가 비활성이면 멤버 조회(활성만)에 없다 — 목록을 받은 뒤 이름 없는 상대만 한 번 찾는다(G-50). */
  const notePeers = () => {
    const peers = summaries.flatMap((c) =>
      c.peer_user_id !== null && c.name === null && !names.has(c.peer_user_id) && !triedAuthors.has(c.peer_user_id) ? [c.peer_user_id] : [],
    );
    if (peers.length === 0) return;
    peers.forEach((id) => triedAuthors.add(id));
    void settleNames(peers).then(
      () => {
        if (!ended) refreshNames();
      },
      () => undefined,
    );
  };

  const foldView = (changeId: number, view: MessageView) => {
    noteAuthor(view);
    return foldMessage(fold, changeId, view, author, inactiveName);
  };

  const pendingAsMessage = (p: PendingMessage): Message => {
    const rootId = rootFor.get(p.clientMessageId);
    return {
      id: `pending:${p.clientMessageId}`,
      conversationId: p.conversationId,
      ...(rootId === undefined ? {} : { rootId }),
      author: author(userId ?? p.authorId),
      createdAt: createdFor.get(p.clientMessageId) ?? new Date().toISOString(),
      body: p.body,
      replyCount: 0,
      pending: p,
    };
  };

  const emit = () => {
    const shown = pending.filter((p) => p.status !== 'confirmed').map(pendingAsMessage);
    const mutedIds = mutes.ids();
    const reminderMarks = reminders.marks();
    const reminderEntries = reminders.entries();
    snapshot = Object.freeze({
      spaces,
      messages: [...orderedMessages(fold), ...shown],
      connection,
      listState,
      loadedHistory,
      olderHistory: olderHistoryView(),
      unreadsRevision,
      unreadsEpoch,
      loadedReplies: [...repliesLoaded],
      failedReplies,
      activeRevision,
      pendingIds: [...unlisted.keys()],
      savedIds: saved.ids(),
      sidebarFolders: sidebarFolders.snapshot(),
      ...(mutedIds === undefined ? {} : { mutedThreadIds: mutedIds }),
      muteInFlight,
      ...(reminderMarks === undefined ? {} : { reminders: reminderMarks }),
      ...(reminderEntries === undefined ? {} : { reminderEntries }),
      reminderDroppedConversations: reminders.droppedConversations(),
      reminderInFlight,
      statusBoards: statusBoards.snapshot(),
      ...(account === undefined ? {} : { account }),
    });
    listeners.forEach((l) => l());
  };

  const setConnection = (next: ConnectionState) => {
    // 끊김이면 복구 재시도를 예약하고(이미 예약됐으면 그대로), 끊김을 벗어나면 해제한다(net-recover N1).
    if (next === 'offline') scheduleRecover();
    else clearRecover();
    // 끊김·재연결 중에는 끈 스레드 표시를 「확인 전」으로 — 복귀 성공 뒤 재조회가 다시 채운다(UI_STATES §2-19-4, TMUTE-AC-06).
    if ((next === 'offline' || next === 'reconnecting') && connection !== next) {
      mutes.clear();
      // 나중에 알림도 같은 규칙 — 재연결 직후 응답 전은 「확인 전」(UI_STATES §2-20-2).
      reminders.clear();
    }
    if (next === 'connected') {
      recoverAttempt = 0;
      immediateRecoverUsed = false;
    }
    if (connection === next) return;
    connection = next;
    const state = CLIENT_STATE[next];
    if (state !== undefined) recordMetric('client_state', { state, count: 1 });
    emit();
  };

  /** 401·로그아웃: 화면 본문·대기 항목·checkpoint를 지우고 세션 종료를 알린다(S11, FR-CLIENT-04). */
  const end = (reason: 'unauthorized' | 'logout') => {
    if (ended) return;
    ended = true;
    generation += 1;
    clearRecover();
    realtime.stop();
    acks.forEach((a) => a.reject(new Error('ended')));
    acks.clear();
    detach();
    fold = emptyFold;
    saved.clear();
    sidebarFolders.clear();
    mutes.clear();
    reminders.clear();
    statusBoards.clear();
    spaces = [];
    summaries = [];
    leftChannels = new Map();
    reads = new Map();
    readQueue = new Map();
    readSent = new Map();
    readHeld = new Map();
    readAwaiting = new Map();
    deferredThreadReads = new Map();
    repliesLoaded = new Set();
    failedReplies = [];
    repliesEpoch += 1;
    repliesInFlight = new Map();
    openRoot = null;
    loadedHistory = null;
    resetOlder();
    readFailures = 0;
    background = new Set();
    deleted = new Set();
    if (readTimer !== null) clearTimer(readTimer);
    if (reloadTimer !== null) clearTimer(reloadTimer);
    readTimer = null;
    reloadTimer = null;
    pending = [];
    // 진행 중인 오프라인 재전송 루프가 남은 항목을 보내지 않게(Codex r1 P2).
    sendController.reset();
    unlisted = new Map();
    stopMetrics();
    checkpoint = null;
    clearCheckpoints(storage);
    emit();
    deps.session.end(reason);
  };

  const api = createApi({
    fetch: deps.fetch,
    onUnauthorized: () => end('unauthorized'),
    onNetwork: (ok) => {
      failures = ok ? 0 : failures + 1;
      if (failures >= OFFLINE_AFTER_FAILURES) setConnection('offline');
      // C7: 끊김 중 일반 요청이 서버 응답을 받으면 복귀 절차(따라잡기)를 시작한다 — 끊김에서 바로 연결됨으로 가지 않는다(F-8, Codex r1 P2).
      else if (ok) tryImmediateRecover('foreground'); // 구간당 1회 예산을 프레임 경로와 공유 — 부분 장애에서 재조회마다 복귀가 반복되지 않게(net-recover-fix2).
    },
  });

  /**
   * 기본 계측 버퍼: 메모리 전용, 전송은 api 요청 경로(끊김 판정·401 종료)와 분리된 keepalive fetch(`data/metrics.ts`).
   * 주기 타이머는 전역 타이머를 쓴다 — 주입 타이머(`deps.setTimer`: 재연결 백오프·읽음 묶음)의 순서에 끼어들지 않게.
   */
  const metricsBuffer = deps.metrics === undefined ? createMetricsBuffer({ fetch: deps.fetch, csrfToken: () => api.csrfToken() }) : undefined;
  const recorder: MetricsRecorder | undefined = deps.metrics ?? metricsBuffer;
  const now = deps.now ?? (() => performance.now());
  /** 계측 격리: 기록기 예외가 sync·전송·화면 결과를 바꾸지 못하게 삼킨다(기록은 버퍼링만, 전송은 비동기). */
  const recordMetric: MetricsRecorder['record'] = (event, dims) => {
    try {
      recorder?.record(event, dims);
    } catch {
      // 계측 실패는 무시한다.
    }
  };
  /** sync_result 전용: dims 계산(구간화·시계)까지 격리 안에서 한다 — 계측 코드가 던져도 sync 흐름은 그대로. */
  const recordSyncMetric = (trigger: SyncTrigger, outcome: SyncOutcome, changes: number, elapsedMs: () => number) => {
    try {
      recorder?.record('sync_result', syncDims(trigger, outcome, changes, elapsedMs()));
    } catch {
      // 계측 실패는 무시한다.
    }
  };
  let stopMetrics = () => undefined as void;

  /**
   * G-52 경합: DM 전송이 403이면 상대가 비활성화됐을 수 있다 — 상대를 다시 조회해 비활성으로 확인될 때만 반영(작성기 잠김).
   * 조회 실패·응답에 없음은 무시한다(활성 상대 이름을 「알 수 없는 사용자」로 덮지 않게).
   */
  const recheckDmPeer = (conversationId: string) => {
    const peer = summaries.find((c) => c.id === conversationId && c.name === null)?.peer_user_id;
    if (peer === null || peer === undefined || ended) return;
    void lookupUserNames(api, [peer]).then(
      (found) => {
        const hit = found.get(peer);
        if (ended || hit?.inactiveName === undefined) return;
        names = new Map([...names, [peer, hit.label]]);
        inactiveNames = new Map([...inactiveNames, [peer, hit.inactiveName]]);
        refreshNames();
      },
      () => undefined,
    );
  };

  const sendController = createSendController({
    me: '',
    post: async (req): Promise<PostResult> => {
      const rootId = rootFor.get(req.clientMessageId);
      const mentionIds = mentionsFor.get(req.clientMessageId);
      const attachmentIds = attachmentsFor.get(req.clientMessageId);
      try {
        const raw = await api.post<unknown>(`/api/conversations/${encodeURIComponent(req.conversationId)}/messages`, {
          client_message_id: req.clientMessageId,
          body: req.body,
          ...(rootId === undefined ? {} : { thread_root_id: rootId }),
          ...(mentionIds === undefined ? {} : { mention_user_ids: mentionIds }),
          ...(attachmentIds === undefined ? {} : { attachment_ids: attachmentIds }),
        });
        // 계약 위반은 throw → 전송 컨트롤러가 응답 없는 실패와 같이 「확인 중」(unknown)으로 둔다.
        const res = parseWriteResponse(raw);
        if (!ended) fold = foldView(res.change_id, res.message);
        return { ok: true, messageId: res.message.id };
      } catch (e) {
        if (e instanceof HttpStatusError && e.status === 403) recheckDmPeer(req.conversationId);
        if (e instanceof HttpStatusError) return { ok: false, status: e.status };
        throw e;
      }
    },
    newClientMessageId: () => {
      const id = deps.newClientMessageId?.() ?? crypto.randomUUID();
      if (nextRoot !== undefined) rootFor.set(id, nextRoot);
      if (nextMentions !== undefined && nextMentions.length > 0) mentionsFor.set(id, nextMentions);
      if (nextAttachments !== undefined && nextAttachments.length > 0) attachmentsFor.set(id, nextAttachments);
      createdFor.set(id, new Date().toISOString());
      return id;
    },
    isOnline,
    onChange: (items) => {
      // 세션 종료 뒤 늦게 끝난 전송이 본문을 되살리지 않는다(Codex r1 P2).
      if (ended) return;
      pending = items;
      emit();
    },
  });

  const subscribe = (conversationId: string, after: number): Promise<void> =>
    new Promise((resolve, reject) => {
      acks.get(conversationId)?.reject(new Error('superseded'));
      acks.set(conversationId, { resolve, reject });
      if (!realtime.send({ type: 'conversation.subscribe', conversation_id: conversationId, after_cursor: after })) {
        acks.delete(conversationId);
        reject(new Error('socket closed'));
      }
    });

  /**
   * 채널 삭제 확정(FR-CONV-06 — WS `conversation.deleted`·본인 `deleteChannel` 204·`joinChannel` 404만):
   * `deleted` 등록 + 접근 정리(`releaseConversation`) + 초안 폐기 알림·오프라인 전송 큐 폐기·접힌 본문 정리.
   * 현재 대화였으면 화면은 목록에 없는 대화(MissingConversation)로 바뀐다.
   */
  const forgetConversation = (conversationId: string) => {
    deleted = new Set(deleted).add(conversationId);
    if (leftChannels.has(conversationId)) leftChannels = new Map([...leftChannels].filter(([id]) => id !== conversationId));
    releaseConversation(conversationId);
    deletedListeners.forEach((l) => l(conversationId));
    // 저장 ID 집합은 대화를 모른다 — 서버(삭제 대화 제외 필터)로 다시 맞춘다(SEC-r1 P1, TM-HTTP-24).
    void saved.refresh();
    // 알림 목록도 삭제 대화를 서버가 뺀다 — 본문이 목록에 남지 않게 다시 맞춘다.
    void reminders.refresh();
    // 오프라인 큐의 메시지가 online 복귀 때 삭제된 대화로 POST되지 않게 버리고, 접힌 본문도 지운다(agy r2).
    sendController.discardConversation(conversationId);
    if ([...fold.messages.values()].some((m) => m.conversationId === conversationId)) {
      fold = { ...fold, messages: new Map([...fold.messages].filter(([, m]) => m.conversationId !== conversationId)) };
    }
    emit();
  };

  /**
   * 접근 상실·미확정(재연결 구독 not_found·snapshot 404 — 삭제와 다른 기기 나가기를 구분할 수 없다, Aside r3):
   * 구독·배경 구독·ACK·current·읽음 대기열·보류 스레드 읽음을 비우고 목록에서 내린다.
   * 초안·오프라인 전송 큐·`deleted`는 건드리지 않는다 — 다시 참여해 목록에 돌아오면 그대로 이어진다.
   */
  const releaseConversation = (conversationId: string) => {
    historyFloor.delete(conversationId);
    setOlder(conversationId, 'idle');
    if (background.has(conversationId)) {
      background = new Set([...background].filter((b) => b !== conversationId));
      if (realtime.isOpen()) realtime.send({ type: 'conversation.unsubscribe', conversation_id: conversationId });
    }
    if (unlisted.has(conversationId)) unlisted = new Map([...unlisted].filter(([id]) => id !== conversationId));
    if (current === conversationId) {
      // 재연결(runResume) 중이면 접근 거절과 같은 정상 경로(MissingConversation)로 끝나게 not_found로 거절한다(agy).
      acks.get(conversationId)?.reject(new SubscribeRejected('not_found'));
      acks.delete(conversationId);
      current = null;
      wakeHistoryWaiters('ok');
    }
    summaries = listed(summaries).filter((c) => c.id !== conversationId);
    if ([...readQueue.values()].some((r) => r.conversationId === conversationId)) {
      readQueue = new Map([...readQueue].filter(([, r]) => r.conversationId !== conversationId));
    }
    if ([...readHeld.values()].some((r) => r.conversationId === conversationId)) {
      readHeld = new Map([...readHeld].filter(([, r]) => r.conversationId !== conversationId));
    }
    dropAwaiting((r) => r.conversationId === conversationId);
    if ([...deferredThreadReads.values()].some((r) => r.conversationId === conversationId)) {
      deferredThreadReads = new Map([...deferredThreadReads].filter(([, r]) => r.conversationId !== conversationId));
    }
    if (openRoot?.conversationId === conversationId) openRoot = null;
    spaces = spaces.filter((sp) => sp.id !== conversationId);
    // 알림 목록의 그 대화 본문을 바로 내린다 — 재조회가 실패·공유돼도 남지 않게(W-35 fix1 Codex P1).
    reminders.dropConversation(conversationId);
    emit();
  };

  const onFrame = (frame: WsServerFrame) => {
    if (ended) return;
    // 끊김 중 프레임 수신 = 서버에 닿는다 → 복귀 절차(따라잡기 경유, F-8)를 1회 시작한다. 소켓이 복귀 시도 중에 열려
    // onOpen 복귀가 건너뛰어진 뒤 그 시도가 실패하면, 프레임은 들어오는데 상태만 끊김으로 남았다(net-recover N1).
    // 구독 ACK는 제외 — 우리 요청에 대한 응답이라 서버가 밀어 준 변경이 아니다(F-8: 게이트웨이 응답 끊김 판정 유지).
    // 오프라인 구간당 1회 + `isOnline()`일 때만(UI_STATES §5-2: 브라우저 오프라인 시도 0회) — 실패 뒤엔 백오프가 맡는다.
    if (frame.type !== 'conversation.subscribed') tryImmediateRecover('reconnect');
    if (frame.type === 'conversation.deleted') {
      forgetConversation(frame.conversation_id);
      return;
    }
    // 저장(FR-MSG-12): 본인 연결의 saved.changed는 바로 반영, 삭제된 메시지는 집합에서 뺀다(배경 대화 포함).
    if (frame.type === 'saved.changed') {
      saved.apply(frame.message_id, frame.saved);
      return;
    }
    // 사이드바 폴더(FR-CONV-07): 본인 연결의 전체 목록으로 통째로 교체(진행 중 GET은 버림).
    if (frame.type === 'sidebar_folders.changed') {
      sidebarFolders.replace(frame.folders);
      return;
    }
    // 봇 상태판(UI_STATES §2-24-4): 그 봇 상태판 통째 교체·제거(revision 규칙은 status-boards.ts).
    if (frame.type === 'status_board.updated') {
      statusBoards.applyFrame(frame.bot_user_id, frame.board);
      return;
    }
    if (frame.type === 'message.deleted') {
      saved.apply(frame.message_id, false);
      reminders.apply(frame.message_id, null);
    }
    // 「새 글」 세대: 남의 생성·수정과 삭제(현재·배경 대화 공통). 배경은 목록 재조회 emit이, 현재 대화는 아래 emit이 싣는다(Codex r1 P2-4).
    if (frame.type === 'message.deleted' || ((frame.type === 'message.created' || frame.type === 'message.updated') && frame.message.author_id !== userId)) {
      bumpUnreads(frame.conversation_id);
    }
    if (onBackgroundFrame(frame)) return;
    switch (frame.type) {
      case 'conversation.subscribed':
        acks.get(frame.conversation_id)?.resolve();
        acks.delete(frame.conversation_id);
        return;
      case 'message.created':
      case 'message.updated':
        if (frame.type === 'message.created') probeMark('ws', frame.message.id, frame.message.created_at);
        fold = foldView(frame.change_id, frame.message);
        if (frame.type === 'message.created' && frame.message.author_id === userId) {
          const key = { conversationId: frame.conversation_id, authorId: '', clientMessageId: frame.message.client_message_id };
          sendController.messageCreated(key, frame.message.id);
        }
        emit();
        // 현재 대화의 남의 답글: 스레드 unread 대상(서버 집계)을 목록 재조회로 맞춘다 — 열린 스레드 읽음 저장의 전제(Codex r1 P2-1).
        if (frame.type === 'message.created' && frame.message.thread_root_id != null && frame.message.author_id !== userId) scheduleReload();
        if (frame.type === 'message.created') probeMark('emit', frame.message.id, frame.message.created_at);
        return;
      case 'message.deleted':
        fold = foldDeleted(fold, frame);
        emit();
        return;
      case 'message.reactions_updated':
        fold = foldReactions(fold, frame);
        emit();
        return;
      case 'sync.required':
        void resume('reconnect');
        return;
      case 'read.updated':
        applyRead(frame.conversation_id, frame.thread_root_id, frame.last_read_seq);
        return;
      case 'error':
        // 대화 ID가 실린 오류는 그 대화의 구독 거절 — ACK 대기를 끝낸다(Codex r3 P2).
        if (frame.conversation_id !== undefined) {
          acks.get(frame.conversation_id)?.reject(new SubscribeRejected(frame.code));
          acks.delete(frame.conversation_id);
        }
        if (frame.code === 'cursor_expired') void resume('reconnect');
        return;
      default:
        return;
    }
  };

  /**
   * 배경 대화 프레임(BRIEF ★2): 본문은 fold에 넣지 않고 목록 재조회 1회로 묶어 unread·멘션·스레드 수를 맞춘다.
   * 구독 거절·오류는 조용히 배경 집합에서 뺀다(복귀 절차·checkpoint와 무관). 처리했으면 true.
   */
  const onBackgroundFrame = (frame: WsServerFrame): boolean => {
    if (!('conversation_id' in frame) || typeof frame.conversation_id !== 'string') return false;
    const id = frame.conversation_id;
    if (id === current || !background.has(id)) return false;
    switch (frame.type) {
      case 'message.created':
      case 'message.updated':
        if (frame.message.author_id !== userId) scheduleReload();
        return true;
      case 'message.deleted':
        scheduleReload();
        return true;
      // 배경 대화 반응: unread·멘션 불변(UI_STATES §2-15-4) — 재조회 없이 버린다(열 때 이력이 집계를 준다).
      case 'message.reactions_updated':
      case 'conversation.subscribed':
        return true;
      case 'error':
        background = new Set([...background].filter((b) => b !== id));
        return true;
      default:
        return false;
    }
  };

  /** 목록 재조회 묶음: trailing 지연 + in-flight 1개(진행 중 요청이 끝나면 1회 더). */
  const scheduleReload = () => {
    if (stopped) return;
    if (reloading) {
      reloadAgain = true;
      return;
    }
    if (reloadTimer !== null) return;
    reloadTimer = setTimer(() => {
      reloadTimer = null;
      reloading = true;
      void loadList()
        .then(
          () => {
            if (!ended) emit();
          },
          () => undefined,
        )
        .finally(() => {
          reloading = false;
          if (reloadAgain && !ended) {
            reloadAgain = false;
            scheduleReload();
          }
        });
    }, BACKGROUND_RELOAD_MS);
  };

  /** 참여 중(나가지 않은) 대화 전부를 배경 구독으로 맞춘다. 연결됨 상태에서만(따라잡기 중 보류, UI_STATES C1–C2). */
  const syncBackground = () => {
    if (ended || checkpoint === null || connection !== 'connected' || !realtime.isOpen()) return;
    const want = new Set(summaries.map((c) => c.id).filter((id) => id !== current && id !== opening && !leftChannels.has(id)));
    for (const id of background) {
      if (!want.has(id) && id !== current) realtime.send({ type: 'conversation.unsubscribe', conversation_id: id });
    }
    const after = checkpoint;
    const next = new Set<string>();
    for (const id of want) {
      if (background.has(id) || realtime.send({ type: 'conversation.subscribe', conversation_id: id, after_cursor: after })) next.add(id);
    }
    background = next;
  };

  const realtime = createRealtimeClient({
    url: deps.wsUrl,
    createSocket: deps.createSocket,
    onFrame,
    onOpen: () => {
      if (!resuming && !ended) void resume('reconnect');
      opened?.();
    },
    onClose: ({ policy }) => {
      acks.forEach((a) => a.reject(new Error('socket closed')));
      acks.clear();
      background = new Set();
      sendController.wsClosed();
      // 1008: 세션 종료 가능성 — 복귀 절차의 `GET /api/me`가 401이면 end(), 200이면 소켓 재연결·catch-up·구독(UI_STATES C9, Codex r3 P2).
      if (policy) void resume('reconnect');
      else if (inCatchUp) closedInCatchUp = true;
      else if (connection !== 'offline') setConnection('reconnecting');
    },
    ...(deps.setTimer === undefined ? {} : { setTimer: deps.setTimer }),
    ...(deps.clearTimer === undefined ? {} : { clearTimer: deps.clearTimer }),
  });

  let opened: (() => void) | null = null;
  const waitOpen = (): Promise<void> =>
    realtime.isOpen()
      ? Promise.resolve()
      : new Promise((resolve) => {
          opened = () => {
            opened = null;
            resolve();
          };
        });

  /** REST로 받은 내 메시지가 전송 대기(unknown) 항목과 같은 client_message_id면 확정한다(Codex r2 P2). */
  const confirmOwn = (m: MessageView) => {
    if (m.author_id !== userId) return;
    sendController.messageCreated({ conversationId: m.conversation_id, authorId: '', clientMessageId: m.client_message_id }, m.id);
  };

  /** 이번 sync 구간에 접은 변경 수(계측 caught_up_count). `syncPhase`가 시작 때 0으로 되돌린다. */
  let changesApplied = 0;
  /** 이번 복귀 절차(재시도 포함)의 마지막 실패한 sync 결과(시작 시각은 첫 시도 것). resume이 절차를 마칠 때 sync_result 1건으로 기록하고 비운다. */
  let syncReport: { readonly outcome: SyncOutcome; readonly changes: number; readonly startedAt: number; readonly endedAt: number } | null = null;
  /**
   * 이번 복귀 절차에서 sync_result를 이미 기록했는지. sync가 성공(던지지 않음)하면 그 자리에서 바로 기록한다 — 뒤이은 목록 로드·
   * 소켓 열림 대기(waitOpen, 상한 없음)에 기록이 묶이지 않게. 실패는 재시도 여부가 정해지는 resume 끝에서 1건만 기록한다.
   */
  let syncRecorded = false;
  const foldChanges = (res: SyncResponse) => {
    changesApplied += res.changes.length;
    for (const c of res.changes) {
      fold = foldView(c.change_id, c.message);
      confirmOwn(c.message);
      if (c.message.author_id !== userId) bumpUnreads(c.message.conversation_id);
    }
  };

  /** 페이지 catch-up. 첫 페이지 watermark(`through_cursor`)를 후속 페이지에 그대로 전달한다(TRD §3). */
  const catchUp = async (after: number): Promise<number> => {
    let res = await api.get<SyncResponse>(`/api/sync?after=${after}`);
    const through = res.through_cursor;
    foldChanges(res);
    while (res.has_more) {
      res = await api.get<SyncResponse>(`/api/sync?after=${res.next_cursor}&through=${through}`);
      foldChanges(res);
    }
    return through;
  };

  /** `next_cursor`가 null이 될 때까지 모든 페이지를 합친다(Codex r1 P2). */
  const loadList = async () => {
    listRequests += 1;
    const startedAt = listRequests;
    let page = await api.get<ConversationsResponse>('/api/conversations');
    const all = [...page.conversations];
    while (page.next_cursor !== null) {
      page = await api.get<ConversationsResponse>(`/api/conversations?after=${encodeURIComponent(page.next_cursor)}`);
      all.push(...page.conversations);
    }
    // 세션 종료 뒤 늦게 도착한 목록 응답은 버린다(Codex r1 P2).
    if (ended) return [];
    // 더 늦게 시작된 성공 응답을 이미 반영했다 — 오래된 목록이 최신 목록·pending을 덮지 않게 버리고 반영된 목록을 돌려준다(PR 28 Codex r4 P2).
    if (startedAt < listApplied) return summaries;
    listApplied = startedAt;
    summaries = listed(all);
    // 목록에서 빠진 대화의 floor는 버린다 — 다시 나타나면 첫 페이지부터(방어선).
    for (const id of [...historyFloor.keys()]) if (!summaries.some((c) => c.id === id)) historyFloor.delete(id);
    spaces = withLeft(summaries.map((c) => toSpace(c, names, reads, inactiveNames)));
    listState = 'ready';
    // 성공한 목록이 진실 — 동작 성공 뒤에 시작된 조회면 그 id는 이제 「목록에 있음/없음」이 확정됐다.
    // 동작 성공 전에 시작된 조회(동작 전 상태)는 확정할 수 없으므로 남긴다.
    unlisted = new Map([...unlisted].filter(([, succeededAt]) => startedAt <= succeededAt));
    notePeers();
    syncBackground();
    retryDeferredThreadReads();
    return summaries;
  };

  /** 거절된 대화를 현재 대화에서 내리고 목록을 다시 읽는다(접근 권한이 사라졌으면 목록에서도 빠진다). */
  const release = async (conversationId: string) => {
    if (current === conversationId) {
      current = null;
      wakeHistoryWaiters('ok');
    }
    const list = await loadList();
    // not_found + 다시 읽은 목록에도 없음 → 오프라인 중 삭제 또는 다른 기기에서 나감(구분 불가): 접근 정리만 한다(Aside r3).
    // 초안·전송 큐·`deleted`는 남긴다 — 다시 참여하면 목록이 되살린다.
    if (!ended && !list.some((c) => c.id === conversationId) && !leftChannels.has(conversationId)) releaseConversation(conversationId);
    if (!ended) emit();
  };

  /** WS `read.updated`: 읽음 위치를 단조 병합해 배지를 즉시 다시 계산하고, 멘션·부분 읽음은 서버 집계(목록 재조회)로 맞춘다. */
  const applyRead = (conversationId: string, rootId: string | null, seq: number) => {
    const key = readKey(conversationId, rootId);
    if (seq <= (reads.get(key) ?? 0)) return;
    reads = new Map(reads).set(key, seq);
    spaces = withLeft(summaries.map((c) => toSpace(c, names, reads, inactiveNames)));
    emit();
    void loadList().then(
      () => {
        if (!ended) emit();
      },
      () => undefined,
    );
  };

  /** 새 기기·410: 목록 → 대화별 snapshot → 첫 snapshot_cursor부터 catch-up(TRD §3). */
  const snapshotProcedure = async (): Promise<number> => {
    // snapshot이 정본: 만료 기간의 수정·삭제가 이전 applied change_id에 막혀 무시되지 않도록 fold를 새로 쌓는다(Codex r1 P1).
    fold = emptyFold;
    // 답글 로드 완료·보류 위치도 옛 fold 기준이다 — 비우고, 열린 스레드는 snapshot 뒤 다시 끝까지 조회한다(agy r2 #3).
    repliesLoaded = new Set();
    failedReplies = [];
    deferredThreadReads = new Map();
    repliesEpoch += 1;
    // 「새 글」 받은 그룹도 snapshot 기준으로 다시 조회한다(Codex r1 P2-4).
    unreadsEpoch += 1;
    // 이전 페이지 상태·floor도 옛 fold 기준. 첫 이력 재조회 전에는 이전 페이지를 요청하지 않는다.
    resetOlder();
    // 이 재구성의 세대와 신호 — 실패가 늦게 와도 뒤 세대(전환·새 복귀 절차)의 대기는 깨우지 않는다(REVIEW §3-13, fix2 G1).
    const epoch = olderEpoch;
    const settled = historySettled;
    try {
      return await rebuildFromSnapshot();
    } catch (e) {
      // 재구성 실패: 새 첫 이력을 기다리던 reach는 오류로 끝낸다(F3) — 여전히 이 세대일 때만.
      if (epoch === olderEpoch && settled === historySettled) wakeHistoryWaiters('error');
      throw e;
    }
  };
  const rebuildFromSnapshot = async (): Promise<number> => {
    let first: number | null = null;
    for (const c of await loadList()) {
      if (deleted.has(c.id)) continue;
      let snap: SnapshotResponse;
      try {
        snap = await api.get<SnapshotResponse>(`/api/sync/snapshot?conversation_id=${encodeURIComponent(c.id)}`);
      } catch (e) {
        // 목록 뒤 순회 중 접근을 잃은 대화(404 — 삭제 또는 다른 기기에서 나감)는 접근 정리만 하고 계속한다(agy r2, Aside r3).
        if (!(e instanceof HttpStatusError) || e.status !== 404) throw e;
        releaseConversation(c.id);
        continue;
      }
      first ??= snap.snapshot_cursor;
      for (const m of snap.messages) {
        fold = foldView(0, m);
        confirmOwn(m);
      }
    }
    const through = await catchUp(first ?? 0);
    if (current !== null && !ended && !leftChannels.has(current) && !deleted.has(current)) void loadHistory(current);
    if (openRoot !== null && !ended) void loadReplies(openRoot.rootId);
    return through;
  };

  const loadMembers = async () => {
    try {
      const res = await api.get<MembersResponse>('/api/members');
      learnActive(res.members);
      noteKinds(res.members);
      noteActive(res.members);
    } catch (e) {
      if (!(e instanceof NetworkError) && !(e instanceof HttpStatusError)) throw e;
    }
  };

  /**
   * catch-up(checkpoint 없음 → snapshot, 410 → snapshot 재초기화) 1회. sync_result는 복귀 절차(재시도 포함)당 1건(결과 단위, QA P3-2):
   * 성공은 여기서 바로 기록하고, 실패는 결과만 `syncReport`에 남겨 재시도 여부가 정해지는 resume 끝에서 기록한다. 다른 복귀·종료가
   * 끼어들었으면(gen) 결과가 아니므로 남기지 않는다. 410 뒤 재초기화까지 실패하면 client_state resync_error는 시도마다 남긴다.
   */
  const syncPhase = async (gen: number, trigger: SyncTrigger, saved: number | null): Promise<number> => {
    // 소요 시간은 이 절차의 첫 sync 시작부터 잰다 — 재시도해도 시작 시각은 첫 시도 것을 유지한다.
    const startedAt = syncReport?.startedAt ?? now();
    changesApplied = 0;
    let resynced = false;
    let outcome: SyncOutcome = 'ok';
    try {
      let watermark: number;
      try {
        watermark = saved === null ? await snapshotProcedure() : await catchUp(saved);
      } catch (e) {
        if (!(e instanceof HttpStatusError) || e.status !== 410) throw e;
        resynced = true;
        outcome = 'resync_required';
        watermark = await snapshotProcedure();
      }
      // 성공한 sync는 이 절차의 최종 sync 결과다 — 바로 기록한다(뒤 단계가 서버 불가로 재시도해도 syncRecorded로 1건).
      if (gen === generation && !syncRecorded) {
        syncRecorded = true;
        syncReport = null;
        recordSyncMetric(trigger, outcome, changesApplied, () => now() - startedAt);
      }
      return watermark;
    } catch (e) {
      if (resynced && gen === generation) recordMetric('client_state', { state: 'resync_error', count: 1 });
      outcome = e instanceof TimeoutError ? 'timeout' : 'failed';
      // 실패는 재시도 여부가 정해지는 resume 끝에서 기록한다.
      if (gen === generation) syncReport = { outcome, changes: changesApplied, startedAt, endedAt: now() };
      throw e;
    }
  };

  const runResume = async (gen: number, trigger: SyncTrigger): Promise<boolean> => {
    const me = await api.get<MeResponse>('/api/me');
    if (gen !== generation) return false;
    api.setCsrf(me.csrf_token);
    userId = me.user.id;
    names = new Map(names).set(me.user.id, me.user.display_name);
    account = { id: me.user.id, displayName: me.user.display_name, role: me.user.role };
    adoptAccount(userId, storage);
    // 이름이 먼저 있어야 catch-up·snapshot 메시지 작성자와 DM 이름이 UUID·빈 값으로 굳지 않는다(Codex r1 P2).
    await loadMembers();
    if (gen !== generation) return false;
    realtime.start();
    const watermark = await syncPhase(gen, trigger, readCheckpoint(userId, storage));
    await loadList();
    if (gen !== generation) return false;
    emit();
    endCatchUp();
    // 복귀 중 대화가 바뀌었으면 바뀐 대화를 다시 구독한다 — 현재 대화의 ACK 뒤에만 연결됨·checkpoint 전진(Codex r2 P2).
    for (let target = current; target !== null; target = current) {
      await waitOpen();
      // 소켓을 기다리는 동안 삭제(forgetConversation)·전환됐으면 그 대화는 구독하지 않는다(agy r2).
      if (current !== target) continue;
      try {
        await subscribe(target, watermark);
      } catch (e) {
        // 접근 거절(not_found)만 현재 대화를 내린다. cursor_expired 등은 프레임 처리가 시작한 복귀 절차가 재구독한다(Codex r1 P2).
        if (!(e instanceof SubscribeRejected) || e.code !== 'not_found') throw e;
        if (gen !== generation) return false;
        await release(target);
        continue;
      }
      if (gen !== generation) return false;
      if (current === target) break;
    }
    if (gen !== generation) return false;
    checkpoint = watermark;
    writeCheckpoint(userId, watermark, storage);
    failures = 0;
    setConnection('connected');
    syncBackground();
    // 따라잡기 중 보류한 읽음 위치를 연결 완료 뒤 보낸다(BRIEF ★1, UI_STATES C1–C2).
    flushReads();
    return true;
  };

  /** 읽음 위치 하한: 서버 목록 값·`read.updated`·이미 보낸 값 중 최대(단조, TRD §3). */
  const readFloor = (conversationId: string, rootId: string | null): number => {
    const key = readKey(conversationId, rootId);
    const c = summaries.find((x) => x.id === conversationId);
    const server = rootId === null ? (c?.last_read_seq ?? 0) : (c?.unread_threads.find((t) => t.root_message_id === rootId)?.last_read_seq ?? 0);
    return Math.max(server, reads.get(key) ?? 0, readSent.get(key) ?? 0);
  };

  /** 서버가 확인한 읽음 위치(목록·`read.updated`) — 진행 중 낙관적 송신(`readSent`)은 뺀다. */
  const confirmedReadFloor = (conversationId: string, rootId: string | null): number => {
    const c = summaries.find((x) => x.id === conversationId);
    const server = rootId === null ? (c?.last_read_seq ?? 0) : (c?.unread_threads.find((t) => t.root_message_id === rootId)?.last_read_seq ?? 0);
    return Math.max(server, reads.get(readKey(conversationId, rootId)) ?? 0);
  };

  /** 진행 중인 더 큰 위치 때문에 보내지 않는 위치를 보류한다(키별 최대). 확인된 위치 이하면 버린다. */
  const holdRead = (item: ReadItem) => {
    const key = readKey(item.conversationId, item.rootId);
    if (item.seq <= confirmedReadFloor(item.conversationId, item.rootId) || item.seq <= (readHeld.get(key)?.seq ?? 0)) return;
    readHeld = new Map(readHeld).set(key, { conversationId: item.conversationId, rootId: item.rootId, seq: item.seq });
  };

  /** 명시 요청 실패: 그 요청 때문에 보류한 대기 위치를 큐로 되살리고 재시도를 예약한다(Codex r1 P1-1). */
  const restoreHeld = (key: string) => {
    const held = readHeld.get(key);
    if (held === undefined) return;
    readHeld = new Map([...readHeld].filter(([k]) => k !== key));
    if (held.seq <= confirmedReadFloor(held.conversationId, held.rootId) || held.seq <= (readQueue.get(key)?.seq ?? 0)) return;
    readQueue = new Map(readQueue).set(key, held);
    scheduleReadRetry();
  };

  /**
   * 읽음 위치 1건 송신(대화 화면 묶음·「읽음으로 표시」 공용). 명시 요청(`done`)은 실패해도 스스로 다시 넣지 않는다 —
   * 다시 누르는 것이 재시도다(G-128). 대신 보류한 더 작은 위치를 되살린다. 대화 화면 위치는 기존 규칙(4xx 버림·일시 오류 재시도).
   */
  const sendRead = (item: ReadItem) => {
    const key = readKey(item.conversationId, item.rootId);
    readSent = new Map(readSent).set(key, item.seq);
    const startedAt = now();
    api
      .put<ReadStateResponse>('/api/read-state', {
        conversation_id: item.conversationId,
        thread_root_id: item.rootId,
        last_read_seq: item.seq,
      })
      .then(
        (res) => {
          item.done?.({ ok: true, value: null });
          if (ended) return;
          // 서버는 max로 병합한다 — 보낸 값보다 낮게 돌아오면 저장 위치가 어긋난 것(mismatch). 높으면 다른 기기 위치라 정상.
          recordMetric('read_sync_result', { outcome: res.last_read_seq < item.seq ? 'mismatch' : 'ok', duration_ms: bucketDurationMs(now() - startedAt) });
          readFailures = 0;
          if ((readHeld.get(key)?.seq ?? Infinity) <= res.last_read_seq) readHeld = new Map([...readHeld].filter(([k]) => k !== key));
          if (item.rootId === null) dropAwaiting((r) => r.conversationId === item.conversationId && r.seq <= res.last_read_seq);
          applyRead(res.conversation_id, res.thread_root_id, res.last_read_seq);
        },
        (e: unknown) => {
          if (!ended) recordMetric('read_sync_result', { outcome: 'failed', duration_ms: bucketDurationMs(now() - startedAt) });
          const sent = new Map(readSent);
          if (sent.get(key) === item.seq) sent.delete(key);
          if (item.done !== undefined) {
            item.done({ ok: false, ...failureOf(e) });
            if (ended) return;
            readSent = sent;
            restoreHeld(key);
            if ([...readAwaiting.values()].some((r) => r.conversationId === item.conversationId)) scheduleReadRetry();
            return;
          }
          const transient = e instanceof NetworkError || (e instanceof HttpStatusError && e.status >= 500);
          if (!transient || ended) {
            dropAwaiting((r) => r === item);
            return;
          }
          // 네트워크 오류·5xx: 보낸 기록을 되돌리고 대기열에 다시 넣은 뒤 백오프 재시도를 예약한다(Codex r1 P2-2·3). 4xx는 버린다.
          readSent = sent;
          // 잠정 위치는 거두지 않았으면 아직 `readAwaiting`에 있다 — 그 요청에 가려 보류한 정상 위치만 되살린다.
          if (item.awaitingRoot !== undefined) restoreHeld(key);
          else if ((readQueue.get(key)?.seq ?? 0) < item.seq) readQueue = new Map(readQueue).set(key, item);
          scheduleReadRetry();
        },
      );
  };

  /** 묶인 읽음 위치를 보낸다. 연결됨이 아니면(따라잡기·끊김) 보류한다. 4xx는 버리고, 네트워크 오류는 다음 기회에 다시 보낸다. */
  const flushReads = () => {
    if (readTimer !== null) clearTimer(readTimer);
    readTimer = null;
    readTimerIsRetry = false;
    if (ended || stopped || connection !== 'connected' || (readQueue.size === 0 && readAwaiting.size === 0)) return;
    const batch = [...readQueue.values()];
    // 정상 위치보다 큰 잠정 위치부터(큰 순서) — 그러면 나머지는 아래에서 보류되어 대화당 요청이 하나다.
    const awaiting = [...readAwaiting.values()].filter((item) => item.seq > (readQueue.get(item.conversationId)?.seq ?? 0)).sort((a, b) => b.seq - a.seq);
    readQueue = new Map();
    for (const item of awaiting) if (item.seq > readFloor(item.conversationId, null)) sendRead(item);
    for (const item of batch) {
      if (item.seq <= readFloor(item.conversationId, item.rootId)) {
        // 더 큰 위치가 진행 중이면(확인 전) 버리지 않고 보류한다 — 그 요청이 실패하면 되살린다(Codex r1 P1-1).
        holdRead(item);
        continue;
      }
      sendRead(item);
    }
  };

  /** 실패한 읽음 재시도: 1s→2s→4s… 상한 30s. 연결됨이 아니면 복귀 완료 때 `flushReads`가 보낸다. */
  const scheduleReadRetry = () => {
    if (stopped || readTimer !== null || (readQueue.size === 0 && readAwaiting.size === 0)) return;
    const delay = Math.min(READ_RETRY_BASE_MS * 2 ** readFailures, READ_RETRY_MAX_MS);
    readFailures += 1;
    readTimerIsRetry = true;
    readTimer = setTimer(flushReads, delay);
  };

  /** 목록 재조회 뒤 보류한 스레드 위치를 다시 평가한다 — 서버 unread 대상 root일 때만 통과한다(PRD §7-7). */
  const retryDeferredThreadReads = () => {
    if (deferredThreadReads.size === 0) return;
    const items = [...deferredThreadReads.values()];
    deferredThreadReads = new Map();
    for (const item of items) markRead(item.conversationId, item.rootId, item.seq, undefined, false);
  };

  /**
   * 화면이 실제로 보여 준 위치(BRIEF ★1, PRD §7-7): 전경·현재 대화일 때만 받는다. 스레드는 서버 unread 대상 root일 때만.
   * 같은 키는 최대 seq로 합치고 trailing 지연 뒤 보낸다. `awaitingRoot`가 있으면 거둘 수 있는 잠정 위치로 따로 둔다(대화 본문만).
   */
  function markRead(conversationId: string, rootId: string | null, seq: number, awaitingRoot?: string, defer = true): void {
    if (ended || conversationId !== current || !isVisible()) return;
    const key = readKey(conversationId, rootId);
    // 답글 이력 로드가 끝나기 전 위치는 버린다(표시 안 된 중간 답글 보호, PRD §7-7). 보류했다 되살리면 그새 닫거나 위로
    // 올렸어도 저장된다(agy r2 #3) — 로드 완료 emit 뒤 열려 있는 화면이 그때 위치로 다시 보고한다(ThreadPanel reportSeen).
    if (rootId !== null && !repliesLoaded.has(rootId)) return;
    if (rootId !== null) {
      const c = summaries.find((x) => x.id === conversationId);
      if (c?.unread_threads.some((t) => t.root_message_id === rootId) !== true) {
        // 목록이 오래됐을 수 있다: 다음 재조회 뒤 다시 평가한다(재조회 결과에도 없으면 버린다).
        if (defer && seq > (deferredThreadReads.get(key)?.seq ?? 0)) deferredThreadReads = new Map(deferredThreadReads).set(key, { conversationId, rootId, seq });
        return;
      }
    }
    if (seq <= (readQueue.get(key)?.seq ?? 0)) return;
    if (awaitingRoot !== undefined) {
      const slot = readKey(conversationId, awaitingRoot);
      if (seq <= confirmedReadFloor(conversationId, null) || seq <= (readAwaiting.get(slot)?.seq ?? 0)) return;
      readAwaiting = new Map(readAwaiting).set(slot, { conversationId, rootId: null, seq, awaitingRoot });
      // 더 큰 위치가 진행 중이면 예약하지 않는다 — 그 요청이 실패하면 재시도가 함께 보낸다.
      if (seq <= readFloor(conversationId, null)) return;
    } else if (seq <= readFloor(conversationId, rootId)) {
      holdRead({ conversationId, rootId, seq });
      return;
    } else {
      readQueue = new Map(readQueue).set(key, { conversationId, rootId, seq });
    }
    // 새 위치는 백오프 대기 중이어도 짧은 묶음 지연으로 다시 예약한다(대기열 전체를 함께 보낸다).
    if (readTimer !== null && readTimerIsRetry) {
      clearTimer(readTimer);
      readTimer = null;
      readTimerIsRetry = false;
    }
    if (readTimer === null && !stopped) readTimer = setTimer(flushReads, READ_FLUSH_MS);
  }

  /** catch-up 구간 종료: 그 사이 소켓이 닫혔고 아직 다시 열리지 않았으면 이제 「다시 연결 중」을 보인다(F-5). */
  const endCatchUp = () => {
    const closed = closedInCatchUp;
    inCatchUp = false;
    closedInCatchUp = false;
    if (closed && connection === 'catching-up' && !realtime.isOpen()) setConnection('reconnecting');
  };

  /** `trigger`: sync_result 계측의 복귀 계기. 생략하면 첫 연결(`start()`·직접 호출). */
  const resume = async (trigger: SyncTrigger = 'connect', retried = false): Promise<boolean> => {
    if (ended) return false;
    // 새 복귀 절차면 이전 결과를 비운다. 재시도는 첫 시도 결과·시작 시각을 이어받는다(첫 시도 sync 실패 뒤 /api/me에서 실패해도 1건).
    if (!retried) {
      syncReport = null;
      syncRecorded = false;
    }
    generation += 1;
    const gen = generation;
    resuming = true;
    inCatchUp = true;
    setConnection(connection === 'offline' && !isOnline() ? 'offline' : 'catching-up');
    try {
      const ok = await runResume(gen, trigger);
      // 시작·재연결 복귀·410 재초기화 뒤 저장 표시를 서버 기준으로 맞춘다(저장은 sync에 없다, TRD R3.14).
      // 끈 스레드도 sync에 없다 — 같은 시점에 다시 맞춘다(TMUTE-AC-06).
      if (ok && gen === generation && !ended) {
        void saved.refresh();
        void mutes.refresh();
        // 사이드바 폴더도 sync에 없다 — 시작·재연결·410 리셋 뒤 GET으로 통째로 맞춘다(FOLDER-AC-09).
        void sidebarFolders.refresh();
        // 나중에 알림도 sync에 없다 — 시작·재연결·전경 복귀(visibilitychange) 때 1회(REMIND-AC-09).
        void reminders.refresh();
        // 봇 상태판도 sync에 없다 — 시작·재연결·410 리셋 뒤 1회(STBOARD-AC-13). 끊김 전 요청을 공유하지 않는다(REVIEW 3.13).
        void statusBoards.resync();
      } else if (gen === generation && !ended && listState === 'ready' && sidebarFolders.snapshot().status === 'loading') {
        // 위 catch와 같은 규칙(예외 없이 ok=false로 끝난 복귀).
        void sidebarFolders.refresh();
      }
      return ok;
    } catch (e) {
      if (gen !== generation || ended) return false;
      // 목록을 아직 한 번도 받지 못했으면 사이드바 오류 상태(UI_STATES §2-3 「오류」 + 「다시 시도」).
      if (listState !== 'ready' && (!isUnreachable(e) || retried)) {
        listState = 'error';
        emit();
      }
      // 서버 불가(네트워크 오류·게이트웨이 응답, F-8): 최신으로 표시하지 않는다. 1회뿐이면 한 번 더 시도해 끊김 판정을 확정한다.
      // 재시도는 복귀 절차당 1회 — 중간 HTTP 성공이 실패 횟수를 초기화해도 무한 재호출하지 않는다(Codex r1 P2).
      if (isUnreachable(e) && !retried) return resume(trigger, true);
      // 복귀 실패여도 목록이 보이면 첫 폴더 조회는 끝을 낸다(성공 = 폴더, 실패 = 평면 목록 + G-214) — Skeleton이 목록을 계속 가리지 않게.
      if (listState === 'ready' && sidebarFolders.snapshot().status === 'loading') void sidebarFolders.refresh();
      if (isUnreachable(e)) setConnection('offline');
      return false;
    } finally {
      if (gen === generation) {
        resuming = false;
        if (inCatchUp) endCatchUp();
        // 실패 결과는 마지막 시도에서만 기록한다 — 재시도가 세대를 올리므로 앞선 시도의 finally는 여기 오지 않는다.
        const report = syncReport;
        syncReport = null;
        if (report !== null && !syncRecorded) recordSyncMetric(trigger, report.outcome, report.changes, () => report.endedAt - report.startedAt);
      }
    }
  };

  /** 페이지 원문의 최소 seq(없으면 undefined). sync·WS·답글은 floor에 쓰지 않는다. */
  const pageFloor = (messages: readonly MessageView[]): number | undefined => {
    let floor: number | undefined;
    for (const m of messages) {
      if (m.thread_root_id === null && (floor === undefined || m.seq < floor)) floor = m.seq;
    }
    return floor;
  };

  const loadHistory = async (conversationId: string) => {
    const epoch = olderEpoch;
    const settled = historySettled;
    const stale = () => ended || stopped || epoch !== olderEpoch || current !== conversationId;
    try {
      const parsed = historyResponseSchema.safeParse(await api.get<unknown>(
        `/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=${HISTORY_LIMIT}&roots_only=true`,
      ));
      if (!parsed.success) throw new ResponseContractError();
      if (stale()) return settled.resolve();
      const res = parsed.data;
      for (const m of res.messages) fold = foldView(0, m);
      // 첫 페이지는 floor·done을 새로 정한다(min 아님) — 이번 방문의 연속 구간만 믿는다.
      const floor = pageFloor(res.messages);
      if (floor === undefined) historyFloor.delete(conversationId);
      else historyFloor.set(conversationId, floor);
      setOlder(conversationId, res.has_more && floor !== undefined ? 'idle' : 'done');
    } catch (e) {
      const failure = knownFailure(e);
      if (failure === null) {
        settled.resolve();
        throw e;
      }
      // floor 없이 끝나면 이전 페이지가 조용히 꺼지지 않게 오류 + 「다시 시도」(첫 페이지 재요청).
      if (!stale()) {
        historyFloor.delete(conversationId);
        setOlder(conversationId, 'error', failure);
      }
    }
    settled.resolve();
    if (stale()) return;
    // 실패해도 「끝남」으로 알린다. snapshot 재조회 중에는 기존 loadedHistory를 내리지 않는다.
    loadedHistory = conversationId;
    emit();
  };

  /** CMP-06 위로 스크롤 → 이전 페이지(`before_seq`, roots_only). 늦은 응답(전환·재구성·종료 뒤)은 fold·상태를 건드리지 않는다. */
  const loadOlder = async (conversationId: string) => {
    if (ended || stopped || conversationId !== current || loadedHistory !== conversationId) return;
    const state = olderState.get(conversationId);
    if (state === 'loading' || state === 'done') return;
    const before = historyFloor.get(conversationId);
    if (before === undefined) {
      // 첫 페이지 실패 뒤 「다시 시도」: before_seq 없이 첫 페이지부터.
      if (state !== 'error') return;
      setOlder(conversationId, 'loading');
      emit();
      await loadHistory(conversationId);
      return;
    }
    const epoch = olderEpoch;
    setOlder(conversationId, 'loading');
    emit();
    const stale = () => ended || stopped || epoch !== olderEpoch || current !== conversationId;
    try {
      const parsed = historyResponseSchema.safeParse(await api.get<unknown>(
        `/api/conversations/${encodeURIComponent(conversationId)}/messages?before_seq=${before}&limit=${HISTORY_LIMIT}&roots_only=true`,
      ));
      if (!parsed.success) throw new ResponseContractError();
      const res = parsed.data;
      if (stale()) return;
      for (const m of res.messages) fold = foldView(0, m);
      // floor는 반드시 내려가야 한다 — 같은(또는 위) 페이지를 돌려주는 비정상 응답에서 무한 재요청하지 않게 done.
      const floor = pageFloor(res.messages);
      olderSettledAt = new Map(olderSettledAt).set(conversationId, now());
      const lowered = floor !== undefined && floor < before;
      if (lowered) historyFloor.set(conversationId, floor);
      setOlder(conversationId, res.has_more && lowered ? 'idle' : 'done');
    } catch (e) {
      // 분류되는 요청 오류(네트워크·시간 초과·HTTP·계약 위반 2xx)는 오류 상태로 — 「불러오는 중」에 갇히지 않게. 그 밖은 그대로 던진다.
      const failure = knownFailure(e);
      if (failure === null) throw e;
      if (stale()) return;
      // 404 등 접근 정리는 다른 경로(구독 거절·목록 재조회)가 맡는다 — 여기서는 오류 상태만 둔다.
      setOlder(conversationId, 'error', failure);
    }
    emit();
  };

  /** 진행 중인 이전 페이지 조회가 있으면 그것을, 없으면 새로 시작한 `loadOlder`를 돌려준다 — before_seq 병렬 요청 0. */
  const runOlder = (conversationId: string): Promise<void> => {
    const running = olderInFlight.get(conversationId);
    if (running !== undefined) return running;
    const p: Promise<void> = loadOlder(conversationId).finally(() => {
      if (olderInFlight.get(conversationId) !== p) return;
      const next = new Map(olderInFlight);
      next.delete(conversationId);
      olderInFlight = next;
    });
    olderInFlight = new Map(olderInFlight).set(conversationId, p);
    return p;
  };

  /**
   * 같은 대화의 직전 이전 페이지 응답 뒤 LOAD_OLDER_AUTO_GAP_MS가 안 지났으면 남은 만큼 기다린다. 기다렸으면 true —
   * 호출자는 깨어난 뒤 판정을 처음부터 다시 한다(그사이 응답이 오면 새 시각으로 다시 기다린다, fix2 G2).
   * 무효(wakeHistoryWaiters)면 타이머를 해제하고 바로 깨어난다.
   */
  const olderGap = async (conversationId: string): Promise<boolean> => {
    const at = olderSettledAt.get(conversationId);
    const wait = at === undefined ? 0 : at + LOAD_OLDER_AUTO_GAP_MS - now();
    if (wait <= 0) return false;
    await new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        const next = new Set(gapWaits);
        next.delete(wake);
        gapWaits = next;
        resolve();
      };
      const timer = setTimeout(wake, wait);
      gapWaits = new Set(gapWaits).add(wake);
    });
    return true;
  };

  /** 화면과 같은 원문 목록: 그 대화의 최상위 메시지(보류 포함), seq 오름차순. */
  const reachRoots = (conversationId: string): readonly Message[] =>
    snapshot.messages.filter((m) => m.conversationId === conversationId && m.rootId === undefined);

  /**
   * `reachOlder` 본체. 매 페이지 뒤 순서: 무효(cancelled) → 조건(reached) → done → error → 상한(limit).
   * 다음 페이지를 보낼지는 보내기 직전 한 곳(fix2 원칙)에서 최신 상태로 정한다: 무효 → 조건(최신 roots) → done/error →
   * 화면 보류(`hold`, 강조 중 — 상한처럼 끝낸다) → 최신 응답 + 간격. 기다렸으면 처음부터 다시 판정한다.
   */
  const reachLoop = async (
    conversationId: string,
    until: (roots: readonly Message[]) => boolean,
    maxPages: number,
    stale: () => boolean,
    hold: () => boolean,
  ): Promise<ReachOutcome> => {
    if (stale() || loadedHistory !== conversationId) return 'cancelled';
    if (until(reachRoots(conversationId))) return 'reached';
    // snapshot 재구성 틈(floor 없음·idle): 새 첫 페이지를 기다린다 — 페이지로 세지 않는다.
    if (historyFloor.get(conversationId) === undefined && olderState.get(conversationId) === undefined) {
      const waited = await historySettled.promise;
      if (stale()) return 'cancelled';
      if (waited === 'error') return 'error';
      if (until(reachRoots(conversationId))) return 'reached';
    }
    const initial = olderState.get(conversationId);
    if (initial === 'error') return 'error';
    if (initial === 'done') return 'done';
    if (maxPages < 1) return 'limit';
    for (let pages = 1; ; pages += 1) {
      // 보내기 직전 판정. 간격은 같은 대화의 최신 응답 시각 기준(#115와 같은 기준) — 그사이 사용자 스크롤이 받은 페이지도 반영한다.
      for (;;) {
        if (stale()) return 'cancelled';
        if (until(reachRoots(conversationId))) return 'reached';
        const before = olderState.get(conversationId);
        if (before === 'done') return 'done';
        if (before === 'error') return 'error';
        // 강조 중 이전 페이지 보류(UI_STATES §2-10): 받은 데까지만 — 그 위는 사용자 스크롤로(fix2 G3).
        if (hold()) return 'limit';
        if (!(await olderGap(conversationId))) break;
      }
      const floorBefore = historyFloor.get(conversationId);
      const stateBefore = olderState.get(conversationId);
      try {
        await runOlder(conversationId);
      } catch (e) {
        // 분류되는 요청 오류는 loadOlder가 error 상태로 바꾼다 — 여기 오는 것은 그 밖의 오류라 그대로 던진다(loadOlder 계약).
        if (stale()) return 'cancelled';
        throw e;
      }
      if (stale()) return 'cancelled';
      if (until(reachRoots(conversationId))) return 'reached';
      const state = olderState.get(conversationId);
      if (state === 'done') return 'done';
      if (state === 'error') return 'error';
      if (pages >= maxPages) return 'limit';
      // 방어: floor도 상태도 그대로면(진전 없음) 같은 요청을 되풀이하지 않는다.
      if (state !== 'loading' && state === stateBefore && historyFloor.get(conversationId) === floorBefore) return 'done';
    }
  };

  /** CMP-06·CMP-09 조건까지 이전 페이지 연쇄(UI_STATES §2-10). 대화당 하나씩 — 겹치면 앞 것이 끝난 뒤 자기 조건으로 다시 본다. */
  const reachOlder = (
    conversationId: string,
    until: (roots: readonly Message[]) => boolean,
    maxPages: number = HISTORY_REACH_MAX_PAGES,
    hold: () => boolean = () => false,
  ): Promise<ReachOutcome> => {
    // 호출 시점의 세대·대화 기준: 기다리는 사이 전환·나가기·재구성·종료가 있으면 cancelled.
    const epoch = olderEpoch;
    const stale = () => ended || stopped || epoch !== olderEpoch || current !== conversationId;
    const prev = reachChain.get(conversationId) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(() => reachLoop(conversationId, until, maxPages, stale, hold));
    const tail = run.catch(() => undefined);
    reachChain = new Map(reachChain).set(conversationId, tail);
    void tail.then(() => {
      if (reachChain.get(conversationId) !== tail) return;
      const next = new Map(reachChain);
      next.delete(conversationId);
      reachChain = next;
    });
    return run;
  };

  const clearFailedReplies = () => {
    if (failedReplies.length === 0) return;
    failedReplies = [];
    emit();
  };

  /** 스레드 기존 답글: `after_seq`로 오름차순 페이지를 끝까지 읽는다(TRD §3 replies, Codex r2 P1). */
  const loadReplies = async (rootId: string) => {
    const epoch = repliesEpoch;
    if (repliesInFlight.get(rootId) === epoch) return;
    repliesInFlight = new Map(repliesInFlight).set(rootId, epoch);
    clearFailedReplies();
    const path = `/api/messages/${encodeURIComponent(rootId)}/replies`;
    try {
      let after = 0;
      for (;;) {
        const res = await api.get<RepliesResponse>(`${path}?after_seq=${after}&limit=${HISTORY_LIMIT}`);
        // 그새 snapshot·대화 전환·종료로 세대가 바뀌었으면 fold·로드 완료를 건드리지 않고 끝낸다.
        if (ended || epoch !== repliesEpoch) return;
        fold = foldView(0, res.root);
        for (const m of res.replies) fold = foldView(0, m);
        emit();
        const last = res.replies.at(-1);
        if (!res.has_more || last === undefined) {
          repliesLoaded = new Set(repliesLoaded).add(rootId);
          emit();
          retryDeferredThreadReads();
          return;
        }
        after = last.seq;
      }
    } catch (e) {
      if (!ended && epoch === repliesEpoch && openRoot?.rootId === rootId) {
        failedReplies = [rootId];
        emit();
      }
      if (!(e instanceof NetworkError) && !(e instanceof HttpStatusError)) throw e;
    } finally {
      if (repliesInFlight.get(rootId) === epoch) repliesInFlight = new Map([...repliesInFlight].filter(([id]) => id !== rootId));
    }
  };

  /** 요청 실패를 ActionResult로. 401은 api가 이미 세션 종료를 처리했다. */
  /** 반응 결과 미확인(timedOut)이면 서버 기준으로 맞추려 catch-up을 건다(§2-15-6, B4). */
  const attemptReact = async (run: () => Promise<null>): Promise<ActionResult<null>> => {
    const result = await attempt(run);
    if (!result.ok && result.status === 'network' && result.timedOut === true && !ended) void resume('reconnect');
    return result;
  };
  /** 사이드바 폴더 쓰기: 2xx·404·결과 미확인이면 전체 목록 GET으로 다시 맞춘 뒤 끝난다(목록 원천 = 전체 목록). */
  const folderWrite = async <T>(run: () => Promise<T>): Promise<ActionResult<T>> => {
    const result = await attempt(run);
    const resync = result.ok || result.status === 404 || (result.status === 'network' && result.timedOut === true);
    if (resync && !ended) await sidebarFolders.refresh();
    return result;
  };
  const folderPath = (id: string) => `/api/sidebar-folders/${encodeURIComponent(id)}`;
  const patchFolder = (id: string, body: { readonly name?: string; readonly position?: number; readonly collapsed?: boolean }) => async (): Promise<null> => {
    if (!sidebarFolderSchema.safeParse(await api.patch<unknown>(folderPath(id), body)).success) throw new ResponseContractError();
    return null;
  };
  // PUT 앵커 본문(§2-22-16-0 ★1안, TRD R3.38): 타입은 shared 요청 스키마 입력 타입.
  const putPlacement = (folderId: string, conversationId: string, before?: string | null) => async (): Promise<null> => {
    const body: SidebarFolderPlaceRequest = before === undefined ? {} : { before_conversation_id: before };
    await api.put<unknown>(`${folderPath(folderId)}/conversations/${encodeURIComponent(conversationId)}`, body);
    return null;
  };
  const unplaceFolder = (conversationId: string) => async (): Promise<null> => {
    await api.del<unknown>(`/api/conversations/${encodeURIComponent(conversationId)}/sidebar-folder`);
    return null;
  };
  /** 저장 쓰기: 2xx 응답대로 반영(낙관적 표시 없음). 404는 저장 불가 → 집합에서 뺀다. 미확인은 ids 재조회로 맞춘다(G-105b). */
  const attemptSaved = async (messageId: string, on: boolean): Promise<ActionResult<null>> => {
    const result = await attempt(async () => {
      const path = `/api/messages/${encodeURIComponent(messageId)}/saved`;
      const parsed = savedWriteResponseSchema.safeParse(on ? await api.put<unknown>(path, {}) : await api.del<unknown>(path));
      if (!parsed.success) throw new ResponseContractError();
      if (!ended) saved.apply(parsed.data.message_id, parsed.data.saved);
      return null;
    });
    if (!result.ok && !ended) {
      if (result.status === 404) saved.apply(messageId, false);
      else if (result.status === 'network' && result.timedOut === true) void saved.refresh();
    }
    return result;
  };
  /** 스레드 알림 끄기 쓰기: 2xx 응답대로 반영(낙관적 표시 없음). 404·미확인은 ids 재조회로 맞춘다(G-150·G-153). */
  const sendMute = async (rootId: string, on: boolean): Promise<ActionResult<null>> => {
    const result = await attempt(async () => {
      const path = `/api/threads/${encodeURIComponent(rootId)}/mute`;
      const parsed = threadMuteWriteResponseSchema.safeParse(on ? await api.put<unknown>(path, {}) : await api.del<unknown>(path));
      if (!parsed.success) throw new ResponseContractError();
      if (!ended) mutes.apply(parsed.data.root_message_id, parsed.data.muted);
      return null;
    });
    if (!result.ok && !ended && (result.status === 404 || (result.status === 'network' && result.timedOut === true))) void mutes.refresh();
    // 끄기·켜기는 서버 unread_threads 집계를 바로 바꾸지만 이벤트가 없다 — 목록(서버 집계)을 다시 읽는다. 멘션 예외도 서버가 판단한다.
    if (result.ok && !ended) {
      void loadList().then(
        () => {
          if (!ended) emit();
        },
        () => undefined,
      );
    }
    return result;
  };
  /** 나중에 알림 쓰기(remindAt null = 지우기): 2xx 응답대로 반영(낙관적 표시 없음). 404·미확인은 목록 재조회(G-163·G-166). */
  const sendReminder = async (messageId: string, remindAt: string | null): Promise<ActionResult<null>> => {
    const result = await attempt(async () => {
      const path = `/api/messages/${encodeURIComponent(messageId)}/reminder`;
      const raw = remindAt === null ? await api.del<unknown>(path) : await api.put<unknown>(path, { remind_at: remindAt });
      const parsed = reminderWriteResponseSchema.safeParse(raw);
      if (!parsed.success) throw new ResponseContractError();
      const res = parsed.data;
      if (!ended) reminders.apply(res.message_id, res.remind_at === null ? null : { remindAt: res.remind_at, firedAt: res.fired_at });
      return null;
    });
    if (!result.ok && !ended && (result.status === 404 || (result.status === 'network' && result.timedOut === true))) void reminders.refresh();
    return result;
  };
  /** 같은 메시지 알림 쓰기는 하나만 비행: 메뉴·화면이 겹쳐 눌러도 요청 1개, 비행 중 id는 스냅샷 `reminderInFlight`로 알린다. */
  const attemptReminder = (messageId: string, remindAt: string | null): Promise<ActionResult<null>> => {
    const flying = reminderFlights.get(messageId);
    if (flying !== undefined) return flying;
    const run = sendReminder(messageId, remindAt).finally(() => {
      reminderFlights.delete(messageId);
      reminderInFlight = new Set(reminderFlights.keys());
      if (!ended) emit();
    });
    reminderFlights.set(messageId, run);
    reminderInFlight = new Set(reminderFlights.keys());
    if (!ended) emit();
    return run;
  };
  /** 같은 스레드 쓰기는 하나만 비행: 헤더·메뉴가 겹쳐 눌러도 요청 1개, 비행 중 id는 스냅샷 `muteInFlight`로 알린다. */
  const attemptMute = (rootId: string, on: boolean): Promise<ActionResult<null>> => {
    const flying = muteFlights.get(rootId);
    if (flying !== undefined) return flying;
    const run = sendMute(rootId, on).finally(() => {
      muteFlights.delete(rootId);
      muteInFlight = new Set(muteFlights.keys());
      if (!ended) emit();
    });
    muteFlights.set(rootId, run);
    muteInFlight = new Set(muteFlights.keys());
    if (!ended) emit();
    return run;
  };
  const attempt = async <T>(run: () => Promise<T>): Promise<ActionResult<T>> => {
    try {
      return { ok: true, value: await run() };
    } catch (e) {
      const failure = knownFailure(e);
      if (failure === null) throw e;
      return { ok: false, ...failure };
    }
  };

  /** 생성·참여·DM 성공 뒤: 목록 갱신 → 화면 반영. 이동·구독은 호출자의 `open(id)`이 기존 규칙으로 한다. */
  const refreshThen = async (id: string, arrived = true): Promise<string> => {
    // 생성·참여·DM은 이미 성공했다 — 목록 조회 실패를 동작 실패로 돌려주면 재제출이 409가 된다(Codex r1 P2).
    // 목록은 다음 복귀 절차가 다시 읽는다. 401은 api가 세션을 이미 끝냈다.
    opening = id;
    // 동작 성공 시점까지 발급한 순번 — 이후 시작되는 조회(아래 재조회 포함)만 이 대화의 목록 반영을 확정할 수 있다.
    const succeededAt = listRequests;
    try {
      await loadList();
    } catch (e) {
      if (!(e instanceof NetworkError) && !(e instanceof HttpStatusError)) throw e;
      // 도착한 대화가 목록에서 아직 확인되지 않았다 — 화면이 「없음」으로 오진하지 않게 알린다(Codex r3 P2).
      // 동작 뒤에 시작된 다른 성공 조회가 이미 반영됐으면 확정된 상태다 — 늦은 실패가 pending을 되살리지 않는다(PR 28 Codex r4 P2).
      if (arrived && !ended && listApplied <= succeededAt) unlisted = new Map(unlisted).set(id, succeededAt);
    } finally {
      opening = null;
    }
    if (!ended) emit();
    return id;
  };

  return {
    getSnapshot: () => snapshot,
    createChannel: (name) =>
      attempt(async () => refreshThen((await api.post<ConversationRef>('/api/conversations', { kind: 'channel', name })).id)),
    discoverChannels: () =>
      attempt(async () => {
        let page = await api.get<DiscoverResponse>('/api/conversations/discover');
        const all = [...page.channels];
        while (page.next_cursor !== null) {
          page = await api.get<DiscoverResponse>(`/api/conversations/discover?after=${encodeURIComponent(page.next_cursor)}`);
          all.push(...page.channels);
        }
        return all;
      }),
    joinChannel: (conversationId) =>
      attempt(async () => {
        let ref: ConversationRef;
        try {
          ref = await api.post<ConversationRef>(`/api/conversations/${encodeURIComponent(conversationId)}/join`);
        } catch (e) {
          // 나가 있는 동안 삭제된 채널(404 — 서버 join 404는 없는 ID·삭제·DM뿐): 확정 삭제로 정리하고 실패를 돌려준다(agy r2).
          if (e instanceof HttpStatusError && e.status === 404) forgetConversation(conversationId);
          throw e;
        }
        const next = new Map(leftChannels);
        next.delete(conversationId);
        leftChannels = next;
        // 재참여 성공 = 살아 있는 채널: 삭제 기억이 남아 있어도 목록·열기를 막지 않게 지운다(방어, Aside r3).
        if (deleted.has(conversationId)) deleted = new Set([...deleted].filter((d) => d !== conversationId));
        return refreshThen(ref.id);
      }),
    leaveChannel: (conversationId) =>
      attempt(async () => {
        await api.del<undefined>(`/api/conversations/${encodeURIComponent(conversationId)}/membership`);
        const space = spaces.find((sp) => sp.id === conversationId);
        if (space !== undefined) leftChannels = new Map(leftChannels).set(conversationId, { ...space, left: true, unreadCount: 0, mentionCount: 0, unreadThreadCount: 0 });
        // 구독 해제: 현재 대화면 내린다 — 다시 참여 후 `open(id)`이 이력·구독을 다시 연다.
        if (current === conversationId) {
          realtime.send({ type: 'conversation.unsubscribe', conversation_id: conversationId });
          acks.get(conversationId)?.reject(new Error('left'));
          acks.delete(conversationId);
          current = null;
          wakeHistoryWaiters('ok');
        }
        historyFloor.delete(conversationId);
        setOlder(conversationId, 'idle');
        if (openRoot?.conversationId === conversationId) openRoot = null;
        // 목록 재조회가 실패해도 나간 상태는 바로 보인다(Codex r1 P2).
        spaces = withLeft(spaces.filter((sp) => sp.id !== conversationId));
        emit();
        // 나간 대화의 저장은 서버가 ids에서 뺀다 — 집합도 다시 맞춘다(SEC-r1 P1).
        void saved.refresh();
        await refreshThen(conversationId, false);
        return null;
      }),
    deleteChannel: (conversationId) =>
      attempt(async () => {
        await api.del<undefined>(`/api/conversations/${encodeURIComponent(conversationId)}`);
        if (current === conversationId) realtime.send({ type: 'conversation.unsubscribe', conversation_id: conversationId });
        forgetConversation(conversationId);
        return null;
      }),
    listConversationMembers: (conversationId) =>
      attempt(async () => {
        const res = await api.get<ConversationMembersResponse>(`/api/conversations/${encodeURIComponent(conversationId)}/members`);
        return res.members.map((m) => ({ id: m.id, displayName: m.display_name, ...(bots.has(m.id) ? { bot: true } : {}) }));
      }),
    addBotToChannel: (conversationId, botUserId) =>
      attempt(async () => {
        await api.post<unknown>(`/api/conversations/${encodeURIComponent(conversationId)}/bots`, { bot_user_id: botUserId });
        return null;
      }),
    removeBotFromChannel: (conversationId, botUserId) =>
      attempt(async () => {
        await api.del<undefined>(`/api/conversations/${encodeURIComponent(conversationId)}/bots/${encodeURIComponent(botUserId)}`);
        return null;
      }),
    listMembers: () =>
      attempt(async () => {
        const res = await api.get<MembersResponse>('/api/members');
        learnActive(res.members);
        noteKinds(res.members);
        noteActive(res.members);
        return res.members.map((m) => ({ id: m.id, displayName: m.display_name, role: m.role, kind: m.kind }));
      }),
    createInvite: () =>
      attempt(async () => {
        const res = await api.post<{ id: string; token: string; expires_at: string }>('/api/invites');
        return { id: res.id, token: res.token, expiresAt: res.expires_at };
      }),
    deactivateMember: (userId) =>
      attempt(async () => {
        await api.post<undefined>(`/api/admin/members/${encodeURIComponent(userId)}/deactivate`);
        // 멤버 관리는 성공 뒤 목록을 다시 읽지 않는다 — 여기서 바로 활성에서 빼야 멘션 후보·이름이 맞는다(QA D1).
        activeIds = new Set([...activeIds].filter((id) => id !== userId));
        noteGone([userId]);
        return null;
      }),
    listSessions: () =>
      attempt(async () => {
        const res = await api.get<SessionsResponse>('/api/sessions');
        return res.sessions.map((x) => ({ id: x.id, deviceLabel: x.device_label, createdAt: x.created_at, lastSeenAt: x.last_seen_at, current: x.current }));
      }),
    revokeSession: (sessionId) =>
      attempt(async () => {
        await api.del<undefined>(`/api/sessions/${encodeURIComponent(sessionId)}`);
        return null;
      }),
    startDm: (userId) => attempt(async () => refreshThen((await api.post<ConversationRef>('/api/dms', { user_id: userId })).id)),
    reload: () => {
      if (listState === 'error') {
        listState = 'loading';
        emit();
      }
      void resume('manual');
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onConversationDeleted(listener) {
      deletedListeners.add(listener);
      return () => {
        deletedListeners.delete(listener);
      };
    },
    send(target, body, mentionUserIds, attachmentIds) {
      nextRoot = target.rootId;
      nextMentions = mentionUserIds;
      nextAttachments = attachmentIds;
      void sendController.submit(target.conversationId, body);
      nextRoot = undefined;
      nextMentions = undefined;
      nextAttachments = undefined;
    },
    /** Web Push 구독(W-23, TRD §6-2). 키 404 = push 비활성 → null. 그 밖의 오류는 `failure`(ActionFailure)를 담아 던진다(CMP-30 단계별 실패). */
    push: {
      async vapidPublicKey() {
        try {
          const parsed = vapidPublicKeyResponseSchema.safeParse(await api.get('/api/push/vapid-public-key'));
          if (!parsed.success) throw new ResponseContractError();
          return parsed.data.public_key;
        } catch (e) {
          if (e instanceof HttpStatusError && e.status === 404) return null;
          throw new PushRequestError(failureOf(e));
        }
      },
      register(subscription) {
        return pushRequest(async () => {
          // 요청 본문 불량은 요청 전 실패(일반 실패). 2xx 응답 계약 위반은 서버가 저장했을 수 있어 미확인(G-79).
          const body = pushSubscriptionCreateSchema.parse(subscription);
          const parsed = pushSubscriptionCreatedSchema.safeParse(await api.post('/api/push/subscriptions', body));
          if (!parsed.success) throw new ResponseContractError();
          return parsed.data.subscription.id;
        });
      },
      unregister(id) {
        return pushRequest(async () => {
          await api.del(`/api/push/subscriptions/${encodeURIComponent(id)}`);
        });
      },
    },
    sttStatus() {
      return attempt(async () => {
        const status = parseSttStatus(await api.get<unknown>('/api/stt/status'));
        if (status === null) throw new ResponseContractError();
        return status;
      });
    },
    /** 음성 변환(U §2-17 엔진 B). `Content-Type` = 녹음 Blob 형식 그대로. 바이트는 보내기만 한다(B7). */
    transcribe(audio, options = {}) {
      return attempt(async () => {
        const text = parseTranscript(
          await api.upload<unknown>('/api/stt', audio, audio.type === '' ? 'application/octet-stream' : audio.type, {
            ...(options.signal === undefined ? {} : { signal: options.signal }),
            ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
          }),
        );
        if (text === null) throw new ResponseContractError();
        return text;
      });
    },
    uploadAttachment(conversationId, file, options = {}) {
      return attempt(async () => {
        const headers = options.filename === undefined ? undefined : { [ATTACHMENT_FILENAME_HEADER]: encodeURIComponent(options.filename) };
        const res = await api.upload<AttachmentUploadResponse>(
          `/api/attachments?conversation_id=${encodeURIComponent(conversationId)}`,
          file,
          options.type ?? file.type,
          { ...(headers === undefined ? {} : { headers }), ...(options.signal === undefined ? {} : { signal: options.signal }) },
        );
        return res.attachment;
      });
    },
    requestHtmlSnapshot(attachmentId) {
      return attempt(async () => {
        const parsed = attachmentSnapshotSchema.safeParse(await api.post<unknown>(`/api/attachments/${encodeURIComponent(attachmentId)}/preview/snapshot`));
        if (!parsed.success) throw new ResponseContractError();
        return parsed.data;
      });
    },
    open(conversationId) {
      if (ended || conversationId === current) return;
      // 이전 대화는 참여 중이면 배경 구독으로 남기고(BRIEF ★2), 아니면 구독을 푼다.
      const prev = current;
      const keep = prev !== null && connection === 'connected' && summaries.some((c) => c.id === prev) && !leftChannels.has(prev);
      if (keep) background = new Set(background).add(prev);
      else if (prev !== null) realtime.send({ type: 'conversation.unsubscribe', conversation_id: prev });
      // 나간 채널은 구독·이력을 열지 않는다(구독은 서버가 거절한다) — 다시 참여 뒤 `open(id)`이 연다.
      current = conversationId !== null && (leftChannels.has(conversationId) || deleted.has(conversationId)) ? null : conversationId;
      // 대화 전환: 보류 스레드 위치와 재시도 백오프를 초기화한다(Codex r1 P2-1·3).
      deferredThreadReads = new Map();
      repliesLoaded = new Set();
      failedReplies = [];
      // 지난 대화의 스레드·진행 중 답글 조회는 버린다(agy r3 #2). 새 스레드는 이 뒤 `openThread`가 연다.
      repliesEpoch += 1;
      openRoot = null;
      readFailures = 0;
      loadedHistory = null;
      resetOlder();
      // 배경 구독 중이었어도 현재 대화는 기존 절차(ACK 구독)로 다시 구독한다(BRIEF ★2 현재 대화 절차 불변).
      if (current !== null && background.has(current)) background = new Set([...background].filter((b) => b !== current));
      // 비운 상태를 화면에 바로 알린다 — 옛 스냅샷이 남으면 같은 대화로 돌아올 때 이력·답글을 이미 받은 것으로 본다.
      emit();
      if (current === null || conversationId === null) return;
      void loadHistory(conversationId);
      if (!resuming && checkpoint !== null) {
        subscribe(conversationId, checkpoint).catch((e: unknown) => {
          if (e instanceof SubscribeRejected && e.code === 'not_found' && !ended) void release(conversationId).catch(() => undefined);
        });
      }
    },
    markRead: (conversationId, rootId, seq, awaitingRoot) => markRead(conversationId, rootId, seq, rootId === null ? awaitingRoot : undefined),
    recallRead: (conversationId, awaitingRoot) => dropAwaiting((r) => r.conversationId === conversationId && r.awaitingRoot === awaitingRoot),
    loadOlder(conversationId) {
      void runOlder(conversationId);
    },
    reachOlder,
    openThread(rootId) {
      if (ended) return;
      clearFailedReplies();
      openRoot = rootId === null ? null : { conversationId: current, rootId };
      if (rootId === null) return;
      void loadReplies(rootId);
      // 다른 기기에서 바꾼 끄기는 프레임이 없다 — 패널을 열 때 다시 맞춘다(TMUTE-AC-06).
      void mutes.refresh();
    },
    start() {
      stopped = false;
      const life = deps.lifecycle;
      // 계측 주기·이탈 전송(기본 버퍼일 때만). 다시 `start()`하면 이전 배선을 먼저 푼다.
      stopMetrics();
      stopMetrics = metricsBuffer?.start(life) ?? (() => undefined);
      if (life !== undefined) {
        // 전경 복귀는 WS가 살아 있어도 항상 catch-up(UI_STATES C8, DD R-03) — 5분 이상 백그라운드 복귀를 포함한다.
        const onVisible = () => {
          if (life.doc.visibilityState === 'visible') void resume('foreground');
          // 전경에서 본 위치는 전경 이탈 즉시 보낸다(대기분 손실 방지, BRIEF ★1).
          else flushReads();
        };
        const onOnline = () => {
          recoverAttempt = 0;
          void resume('foreground');
          // 오프라인으로 못 보낸 메시지는 복귀 때 같은 ID로 한 번 다시 보낸다(2026-11-17 결정, UI_STATES §2-5).
          if (!ended) void sendController.resendOffline();
        };
        const onOffline = () => {
          clearRecover();
          setConnection('offline');
        };
        life.doc.addEventListener('visibilitychange', onVisible);
        life.win.addEventListener('online', onOnline);
        life.win.addEventListener('offline', onOffline);
        detach = () => {
          life.doc.removeEventListener('visibilitychange', onVisible);
          life.win.removeEventListener('online', onOnline);
          life.win.removeEventListener('offline', onOffline);
        };
      }
      return resume();
    },
    resume,
    editMessage: (messageId, body) =>
      attempt(async () => {
        const res = parseWriteResponse(await api.patch<unknown>(`/api/messages/${encodeURIComponent(messageId)}`, { body }));
        if (!ended) {
          fold = foldView(res.change_id, res.message);
          emit();
        }
        return null;
      }),
    deleteMessage: (messageId) =>
      attempt(async () => {
        const res = await api.del<MessageDeleteResponse>(`/api/messages/${encodeURIComponent(messageId)}`);
        if (!ended) {
          saved.apply(messageId, false);
          fold = foldDeleted(fold, res);
          emit();
        }
        return null;
      }),
    react: (messageId, emoji, add) =>
      attemptReact(async () => {
        const path = `/api/messages/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(emoji)}`;
        const raw = add ? await api.put<unknown>(path, {}) : await api.del<unknown>(path);
        const parsed = reactionWriteResponseSchema.safeParse(raw);
        if (!parsed.success) throw new ResponseContractError();
        const res = parsed.data;
        if (ended) return null;
        // change_id null = 변화 없음(멱등): 버전 없는 집계는 순서를 판정할 수 없어 fold에 병합하지 않고(동시 응답·410 재초기화 경계, rx-sec2),
        // 버전 있는 catch-up으로 서버 진실에 수렴한다(B4). 이미 복귀 중이면 그 catch-up에 합친다(중복 요청 없음).
        if (res.change_id === null) {
          if (!resuming) void resume('reconnect');
          return null;
        }
        fold = foldReactions(fold, { change_id: res.change_id, message_id: res.message_id, reactions: res.reactions });
        emit();
        return null;
      }),
    sidebarFolders: {
      refresh: () => sidebarFolders.refresh(),
      create: (name) =>
        folderWrite(async () => {
          const parsed = sidebarFolderSchema.safeParse(await api.post<unknown>('/api/sidebar-folders', { name }));
          if (!parsed.success) throw new ResponseContractError();
          return parsed.data.id;
        }),
      rename: (id, name) => folderWrite(patchFolder(id, { name })),
      move: (id, position) => folderWrite(patchFolder(id, { position })),
      setCollapsed: (id, collapsed) =>
        sidebarFolders.toggleCollapsed(id, collapsed, async () => {
          const result = await attempt(patchFolder(id, { collapsed }));
          if (!result.ok && result.status === 404 && !ended) void sidebarFolders.refresh();
          return result;
        }),
      remove: (id) => folderWrite(async () => (await api.del<unknown>(folderPath(id)), null)),
      place: (folderId, conversationId, before) => folderWrite(putPlacement(folderId, conversationId, before)),
      drop: (d) =>
        sidebarFolders.drop(d, () => {
          if (d.kind === 'move') return attempt(patchFolder(d.folderId, { position: d.position }));
          if (d.kind === 'place') return attempt(putPlacement(d.folderId, d.conversationId, d.before));
          return attempt(unplaceFolder(d.conversationId));
        }),
      holdUpdates: (on) => sidebarFolders.holdUpdates(on),
      unplace: (conversationId) => folderWrite(unplaceFolder(conversationId)),
    },
    save: (messageId) => attemptSaved(messageId, true),
    unsave: (messageId) => attemptSaved(messageId, false),
    muteThread: (rootId) => attemptMute(rootId, true),
    unmuteThread: (rootId) => attemptMute(rootId, false),
    setReminder: (messageId, remindAt) => attemptReminder(messageId, remindAt),
    clearReminder: (messageId) => attemptReminder(messageId, null),
    refreshReminders: () => (ended ? Promise.resolve({ ok: false, status: 'network' }) : reminders.refresh()),
    refreshStatusBoards: () => (ended ? Promise.resolve() : statusBoards.refresh()),
    dismissStatusItem: async (botUserId, itemId) => {
      if (ended) return { ok: false, status: 'network' };
      const result = await attempt(async () => {
        const body: StatusBoardDismissRequest = { item_id: itemId };
        await api.post(`/api/status-boards/${encodeURIComponent(botUserId)}/dismiss`, body);
        return null;
      });
      if (result.ok && !ended) statusBoards.removeItem(botUserId, itemId);
      return result;
    },
    focusStatusItem: (botUserId, itemId) => {
      if (ended) return Promise.resolve({ ok: false, status: 'network' });
      return attempt(async () => {
        const body: StatusBoardFocusRequest = { item_id: itemId };
        const parsed = statusBoardFocusResponseSchema.safeParse(await api.post(`/api/status-boards/${encodeURIComponent(botUserId)}/focus`, body));
        if (!parsed.success) throw new ResponseContractError();
        return parsed.data.outcome;
      });
    },
    listUnread: (conversationId, afterSeq) => {
      // 세션 종료·삭제·목록에 없는 대화(접근 상실)는 GET 0(Codex r1 P2-5).
      if (ended || deleted.has(conversationId) || !summaries.some((c) => c.id === conversationId)) return Promise.resolve({ ok: false, status: 'network' });
      return attempt(async () => {
        const query = new URLSearchParams({ after_seq: String(afterSeq), limit: String(HISTORY_LIMIT), roots_only: 'true' });
        // 그룹 조회는 연결 상태를 읽기만 한다 — 실패·성공을 끊김 판정(C6·C7)에 알리지 않는다(UI_STATES §2-18-6, unreads-storm).
        const res = await api.get<{ messages: SnapshotResponse['messages']; has_more: boolean }>(
          `/api/conversations/${encodeURIComponent(conversationId)}/messages?${query.toString()}`,
          { reportNetwork: false },
        );
        // 응답 뒤 세션 종료·접근 상실을 다시 확인한다 — 결과를 버리고 후속 요청(이름 조회)을 시작하지 않는다(Codex r2 P2-3).
        if (ended || deleted.has(conversationId) || !summaries.some((c) => c.id === conversationId)) throw new NetworkError('session ended');
        // 화면 fold와 섞지 않는 임시 접기 — 이름 해석·tombstone 규칙은 같은 함수로. 이름을 모르는 작성자는 noteAuthor가 조회하고,
        // 끝나면 그 대화 세대가 올라 화면이 다시 조회한다(Codex r1 P2-6).
        let temp = emptyFold;
        for (const view of res.messages) {
          if (view.author_id === userId || view.deleted_at !== null || view.thread_root_id !== null) continue;
          noteAuthor(view);
          temp = foldMessage(temp, 0, view, author, inactiveName);
        }
        // has_more·마지막 seq는 거르기 전 페이지 기준 — tombstone만 있는 페이지 뒤도 이어서 조회한다(Codex r1 P2-3).
        const lastRawSeq = Math.max(afterSeq, ...res.messages.map((m) => m.seq));
        return { messages: orderedMessages(temp), hasMore: res.has_more, lastRawSeq };
      });
    },
    markReadUpTo: (conversationId, seq) => {
      // 같은 읽음 큐의 한 경로(Codex r1 P1-1): 명시 동작이라 그 키만 즉시 보낸다. 연결됨이 아니면 보내지 않는다(§2-18-3).
      if (ended || stopped || connection !== 'connected') return Promise.resolve({ ok: false, status: 'network' });
      if (seq <= confirmedReadFloor(conversationId, null)) return Promise.resolve({ ok: true, value: null });
      const key = readKey(conversationId, null);
      const inFlight = explicitReads.get(key);
      if (inFlight !== undefined && seq <= inFlight.seq) return inFlight.result;
      const queued = readQueue.get(key);
      if (queued !== undefined) {
        // 대기 중인 대화 화면 위치는 이 요청이 덮는다 — 버리지 않고 보류했다가 실패하면 되살린다.
        readQueue = new Map([...readQueue].filter(([k]) => k !== key));
        if (queued.seq < seq) holdRead(queued);
        else readQueue = new Map(readQueue).set(key, queued);
      }
      const result = new Promise<ActionResult<null>>((resolve) => {
        sendRead({
          conversationId,
          rootId: null,
          seq,
          done: (result) => {
            // 결과 미확인: 실패를 단정하지 않고 목록을 다시 읽어 서버 위치로 맞춘다(§2-18-3, G-78·G-79).
            if (!result.ok && result.status === 'network' && result.timedOut === true && !ended) {
              void loadList().then(
                () => {
                  if (!ended) emit();
                },
                () => undefined,
              );
            }
            if (explicitReads.get(key)?.result === pendingResult) explicitReads.delete(key);
            resolve(result);
          },
        });
      });
      const pendingResult = result;
      explicitReads.set(key, { seq, result });
      return result;
    },
    listSaved: (cursor) =>
      attempt(async () => {
        const query = new URLSearchParams(cursor === null ? {} : { cursor });
        query.set('limit', String(SAVED_PAGE_LIMIT_DEFAULT));
        const parsed = savedListResponseSchema.safeParse(await api.get<unknown>(`/api/saved?${query.toString()}`));
        if (!parsed.success) throw new ResponseContractError();
        return { items: parsed.data.items.map((item) => toSavedEntry(item, (id) => author(id) || AUTHOR_NAME_COPY.unknown, (id) => bots.has(id))), nextCursor: parsed.data.next_cursor };
      }),
    search: createSearch({ get: (path, options) => api.get<unknown>(path, options) }),
    searchAuthor: (id) => ({ name: author(id) || AUTHOR_NAME_COPY.unknown, bot: bots.has(id) }),
    retry: (clientMessageId) => sendController.retry(clientMessageId),
    discard: (clientMessageId) => sendController.discard(clientMessageId),
    async logout() {
      try {
        await api.post('/api/auth/logout');
      } finally {
        end('logout');
      }
    },
    stop() {
      stopped = true;
      resetOlder();
      clearRecover();
      if (readTimer !== null) clearTimer(readTimer);
      if (reloadTimer !== null) clearTimer(reloadTimer);
      readTimer = null;
      readTimerIsRetry = false;
      reloadTimer = null;
      detach();
      stopMetrics();
      generation += 1;
      realtime.stop();
    },
  };
}

/** sync_result dims(구간값만, PRD §10). 구간 밖 값은 allowlist 검증에서 버려진다. */
function syncDims(trigger: SyncTrigger, outcome: SyncOutcome, changes: number, ms: number): MetricDims {
  return { trigger, outcome, caught_up_count: bucketCount(changes), duration_ms: bucketDurationMs(ms) };
}
