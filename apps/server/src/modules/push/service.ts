import { HttpError } from '../../http/errors.js';
import { isAllowedPushEndpoint, PUSH_COALESCE_WINDOW_MS, PUSH_TTL_SECONDS, pushPayloadSchema, REMINDER_LATE_PUSH_MAX_MS, type PushPayload, type PushSubscriptionCreate } from '../../shared.js';
import type { MessageChange } from '../messages/events.js';
import type { OpsLogger } from '../ops/logger.js';
import type { MetricsRecorder } from '../ops/metrics.js';
import type { PushConfig } from './config.js';
import { isDecisionRequest, shouldPushBotReply } from './decision.js';
import { PushAccountInactiveError, type PushContext, type PushStore, type PushTarget } from './repo.js';
import { topicOf, vapidDetailsOf, webPushSend, type PushSend } from './sender.js';

/** push 서비스(정본: TRD §6-2). 등록·해제와 메시지 생성 뒤 비동기 전송을 맡는다. */
export interface PushOptions {
  /** 미설정이면 push 비활성: vapid-public-key·구독 등록 404, 전송 0. */
  readonly config?: PushConfig;
  readonly send?: PushSend;
  /** 전송 작업 예약(기본 setImmediate). 테스트가 작업 실행 시점을 제어한다. */
  readonly schedule?: (task: () => void) => void;
}

export interface PushServiceDeps extends PushOptions {
  readonly store: PushStore;
  readonly logger: OpsLogger;
  readonly clock: () => number;
  /** 있으면 전송 결과를 `push_send_result`(outcome만)로 기록한다(PRD §10, endpoint 미기록). */
  readonly metrics?: MetricsRecorder;
}

export interface PushService {
  readonly enabled: boolean;
  publicKey(): string;
  subscribe(userId: string, sessionId: string, input: PushSubscriptionCreate): Promise<string>;
  unsubscribe(userId: string, id: string): Promise<void>;
  /** 메시지 생성(커밋 후) 이벤트 → 예약만 하고 즉시 돌아온다. */
  onMessageCreated(event: MessageChange): void;
  /**
   * 나중에 알림 발송(TRD §6-2·§6-4 R3.17, 스케줄러가 선점·판정 커밋 뒤 호출) → 예약만 하고 즉시 돌아온다.
   * 대상 = 그 사용자 본인의 살아 있는 세션·현재 VAPID 키 구독 전부. Topic 없음, 대화별 60초 묶음 맵을 읽지도 쓰지도 않는다. 재시도 0.
   */
  notifyReminder(userId: string, message: ReminderPushMessage): void;
  onSessionsRevoked(sessionIds: readonly string[]): void;
  /** 예약된 전송이 모두 끝날 때까지 기다린다(테스트·종료용). */
  idle(): Promise<void>;
}

/** 나중에 알림 대상 메시지 식별자(payload에 식별자만 싣는다 — 본문 없음). */
export interface ReminderPushMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly threadRootId: string | null;
  /** 대상 메시지 작성자가 봇인지(표시용). */
  readonly fromBot: boolean;
  /** 예정 시각 — 실제 전송 직전에 늦은 발송 상한(⑤)을 다시 판정한다(payload에는 싣지 않음). */
  readonly remindAt: Date;
  /** 선점 식별(선점 시각 = 그 행의 fired_at; payload에는 싣지 않음). */
  readonly claimedAt: Date;
}

type Outcome = 'sent' | 'expired' | 'failed';

/**
 * ① Jarvis DM 새 원문 → 모든 멤버, Jarvis DM 사람 답글 → 원문 작성자 ② 채널 최상위 봇 게시 → 채널 사람 멤버 전원
 * ③ 봇 스레드 답글(DM·채널) → 결정 요청·브리핑·점검 보고(shouldPushBotReply)일 때만: 원문 작성자가 사람이면 그 사람,
 *   봇(날짜별 브리핑 스레드)이면 대화 사람 멤버 전원 ④ 멘션 대상.
 * 사람이 채널에 쓴 글(최상위·답글)은 멘션만. 진행 표시·일반 답변 같은 봇 답글은 멘션이 없으면 보내지 않는다.
 * 작성자·봇 원문 작성자는 저장소 질의에서 제외한다.
 */
function recipientsOf(event: MessageChange, ctx: PushContext): { readonly everyone: boolean; readonly userIds: readonly string[] } {
  const message = event.message;
  const userIds = new Set<string>(message.mentionUserIds);
  const fromBot = message.authorKind === 'bot';
  // 결정·보고 판정(본문 스캔)은 봇 스레드 답글일 때만 한다.
  const isReply = message.threadRootId !== null && ctx.rootAuthorId !== null;
  const notableBotReply = isReply && fromBot && shouldPushBotReply(message.body);
  const botRoot = ctx.rootAuthorKind === 'bot';
  const notifiesRootAuthor = isReply && ((ctx.botDm && !fromBot) || (notableBotReply && !botRoot));
  if (notifiesRootAuthor && ctx.rootAuthorId !== null) userIds.add(ctx.rootAuthorId);
  userIds.delete(message.authorId);
  const everyone = message.threadRootId === null ? ctx.botDm || (ctx.channel && fromBot) : notableBotReply && botRoot;
  return { everyone, userIds: [...userIds] };
}

/** 묶음 창(60초)이 지난 항목을 지운다 — 창 밖 항목은 판정에 쓰이지 않으므로 맵이 무한히 자라지 않게(W-23b). */
export function pruneCoalesce(lastSent: Map<string, number>, now: number, windowMs = PUSH_COALESCE_WINDOW_MS): void {
  for (const [key, at] of lastSent) if (now - at >= windowMs) lastSent.delete(key);
}

export function createPushService(deps: PushServiceDeps): PushService {
  const { store, logger, clock, config } = deps;
  const send = deps.send ?? webPushSend;
  const schedule = deps.schedule ?? ((task: () => void) => void setImmediate(task));
  /** (구독, 대화) → 마지막 전송 시각. 창 안의 후속 알림은 보내지 않는다. */
  const lastSent = new Map<string, number>();
  let chain: Promise<void> = Promise.resolve();

  const enqueue = (work: () => Promise<void>): void => {
    const done = new Promise<void>((resolve) => {
      schedule(() => {
        work()
          .catch(() => logger.log({ event: 'push_send_error', error_code: 'push_job_failed' }))
          .finally(resolve);
      });
    });
    chain = chain.then(() => done);
  };

  /** topic이 없으면 Topic 헤더 없이 보낸다(나중에 알림). */
  const deliver = async (target: PushTarget, payload: string, topic: string | undefined, active: PushConfig): Promise<void> => {
    let outcome: Outcome = 'failed';
    let status = 0;
    try {
      status = await send({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, payload, {
        TTL: PUSH_TTL_SECONDS,
        ...(topic === undefined ? {} : { topic }),
        vapidDetails: vapidDetailsOf(active),
      });
      if (status >= 200 && status < 300) {
        outcome = 'sent';
        await store.markSuccess(target.id, new Date(clock()));
      } else if (status === 404 || status === 410) {
        outcome = 'expired';
        await store.deleteById(target.id);
      }
    } catch {
      outcome = 'failed';
    }
    // endpoint·키·payload는 싣지 않는다(허용 필드만: error_code=결과, status_code=응답 코드).
    logger.log({ event: 'push_send_result', error_code: outcome, status_code: status });
    deps.metrics?.record({ event: 'push_send_result', outcome });
  };

  const notify = async (event: MessageChange, active: PushConfig): Promise<void> => {
    const message = event.message;
    if (message.deletedAt !== null) return;
    const ctx = await store.context(message.conversationId, message.threadRootId);
    const wanted = recipientsOf(event, ctx);
    if (!wanted.everyone && wanted.userIds.length === 0) return;
    const now = clock();
    const targets = await store.targets({
      conversationId: message.conversationId,
      messageId: message.id,
      threadRootId: message.threadRootId,
      seq: message.seq,
      everyone: wanted.everyone,
      userIds: wanted.userIds,
      authorId: message.authorId,
      keyId: active.keyId,
      now: new Date(now),
      // 끄기 예외(FR-MSG-15): 결정 요청은 봇 답글만(사람이 쓴 ❓는 예외 아님), 멘션은 이 답글의 멘션 대상만.
      decisionRequest: message.threadRootId !== null && message.authorKind === 'bot' && isDecisionRequest(message.body),
      mentionUserIds: message.mentionUserIds,
    });
    const payload: PushPayload = pushPayloadSchema.parse({
      v: 1,
      kind: 'message',
      conversation_id: message.conversationId,
      message_id: message.id,
      ...(message.threadRootId === null ? {} : { thread_root_id: message.threadRootId }),
      from_bot: message.authorKind === 'bot',
    });
    const body = JSON.stringify(payload);
    pruneCoalesce(lastSent, now);
    for (const target of targets) {
      if (target.userId === message.authorId) continue;
      const key = `${target.id}:${message.conversationId}`;
      const coalesced = (): boolean => {
        const last = lastSent.get(key);
        return last !== undefined && now - last < PUSH_COALESCE_WINDOW_MS;
      };
      if (coalesced()) continue;
      // 전송은 대상별 순차라 조회 뒤 메시지·채널 삭제, 수신자 퇴장·세션 폐기·비활성화가 끼어들 수 있다 — 매 전송 직전 대상별 재확인.
      // 묶음 맵은 실제 전송할 때만 갱신한다(건너뛴 대상이 60초 동안 막히지 않게).
      if (!(await store.isLive(message.id, target.id, new Date(clock())))) continue;
      // 재확인 await 사이 같은 대화의 다른 작업이 먼저 보냈을 수 있다 — 검사와 갱신 사이에는 await를 두지 않는다.
      if (coalesced()) continue;
      lastSent.set(key, now);
      await deliver(target, body, topicOf(message.conversationId), active);
    }
  };

  const remind = async (userId: string, message: ReminderPushMessage, active: PushConfig): Promise<void> => {
    const payload: PushPayload = pushPayloadSchema.parse({
      v: 1,
      kind: 'reminder',
      conversation_id: message.conversationId,
      message_id: message.id,
      ...(message.threadRootId === null ? {} : { thread_root_id: message.threadRootId }),
      from_bot: message.fromBot,
    });
    const body = JSON.stringify(payload);
    const targets = await store.reminderTargets(userId, active.keyId, new Date(clock()));
    for (const target of targets) {
      // 스케줄러 판정 뒤 전송까지 메시지·대화 삭제, 퇴장, 세션 폐기·비활성화가 끼어들 수 있다 — 매 전송 직전 대상별 재확인(메시지 알림과 같음).
      if (!(await store.isLive(message.id, target.id, new Date(clock())))) continue;
      // ⑤ 발송 직전 재판정(TRD §6-4): 판정 뒤 작업 실행 전 잠자기·큐 지연으로 12시간을 넘겼으면 보내지 않는다(경계 포함 발송 — 스케줄러 SQL과 같음).
      if (clock() - message.remindAt.getTime() > REMINDER_LATE_PUSH_MAX_MS) continue;
      await deliver(target, body, undefined, active);
    }
  };

  return {
    enabled: config !== undefined,
    publicKey() {
      if (config === undefined) throw new HttpError(404, 'not_found');
      return config.publicKey;
    },
    async subscribe(userId, sessionId, input) {
      if (config === undefined) throw new HttpError(404, 'not_found');
      if (!isAllowedPushEndpoint(input.endpoint)) throw new HttpError(400, 'invalid_request');
      try {
        return await store.upsert({ userId, sessionId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, keyId: config.keyId, at: new Date(clock()) });
      } catch (error) {
        if (error instanceof PushAccountInactiveError) throw new HttpError(401, 'unauthenticated');
        throw error;
      }
    },
    async unsubscribe(userId, id) {
      if (!(await store.deleteOwn(id, userId))) throw new HttpError(404, 'not_found');
    },
    onMessageCreated(event) {
      const active = config;
      if (active === undefined) return;
      enqueue(() => notify(event, active));
    },
    notifyReminder(userId, message) {
      const active = config;
      if (active === undefined) return;
      enqueue(() => remind(userId, message, active));
    },
    onSessionsRevoked(sessionIds) {
      enqueue(() => store.deleteBySessions(sessionIds));
    },
    idle() {
      return chain;
    },
  };
}
