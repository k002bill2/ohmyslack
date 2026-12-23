import { HttpError } from '../../http/errors.js';
import {
  STATUS_BOARD_ERROR_CODES,
  statusBoardSchema,
  type StatusBoard,
  type StatusBoardFocusClaimResponse,
  type StatusBoardFocusResultRequest,
  type StatusBoardListResponse,
  type StatusBoardPutRequest,
  type StatusBoardPutResponse,
} from '../../shared.js';
import type { ConversationsService } from '../conversations/service.js';
import type { OpsLogger } from '../ops/logger.js';
import type { StatusBoardEvents } from './events.js';
import { planDismiss, reconcilePut, withoutReserved } from './dismissed.js';
import { createFocusBroker, type FocusReply } from './focus.js';
import { STATUS_BOARD_BOT_INACTIVE, type StatusBoardBotToken, type StatusBoardRow, type StatusBoardStore } from './store.js';

/**
 * 봇 상태판 서비스(정본: TRD §3 status board routes·§4 `status_board.updated`, PRD FR-BOT-12, ADR-008).
 * 봇 리스너는 PUT/DELETE와 focus claim/result, 사람 메인 리스너는 GET과 소유자 항목 확인(dismiss — ADR-008 §7)·Orca에서 보기(focus — §8)만 부른다. 프레임은 COMMIT 뒤에만, 저장 트랜잭션이 함께 읽은 owner로
 * await 없이 바로 발행한다(B3 — 같은 봇의 PUT·DELETE가 겹쳐도 프레임 순서 = COMMIT 순서).
 * 저장 트랜잭션의 봇 활성 재확인이 실패하면(토큰 가드 뒤 비활성화 커밋) 저장·프레임 0으로 401 `unauthenticated`.
 * 로그는 이벤트 코드·바이트 수만 — title·label·detail·항목 id는 기록하지 않는다(B6).
 */
export interface StatusBoardService {
  /** 검증된 본문으로 전체 교체. link 대화에 봇이 활성 멤버가 아니면 400 `status_board_link_invalid`(없는 대화와 같은 응답). */
  put(botUserId: string, request: StatusBoardPutRequest, byteSize: number): Promise<StatusBoardPutResponse>;
  /** 멱등 삭제. 행이 있었을 때만 프레임(board null). */
  remove(botUserId: string): Promise<void>;
  /**
   * 소유자 항목 확인(TRD §3). 요청자가 그 봇의 owner가 아님·상태판 없음·항목 없음·`dismiss: true` 없음은 모두 404 `not_found`(존재 숨김).
   * 이미 보류 중이면 변화·프레임 0(멱등). 반영되면 커밋 뒤 owner에게 `status_board.updated` 1회.
   */
  dismiss(userId: string, botUserId: string, itemId: string): Promise<void>;
  /**
   * 소유자가 실행 중 항목의 작업 탭을 Mac에서 열어 달라고 요청하고 결과를 기다린다(TRD §3, 최대 STATUS_BOARD_FOCUS_WAIT_MS). 요청자가 그 봇의 owner가 아님·봇 비활성·
   * 상태판 없음·항목 없음·`focus: true` 없음·`running` 아님은 모두 404 `not_found`(존재 숨김). signal = 응답 전에 이 연결이 끊김.
   */
  focus(userId: string, botUserId: string, itemId: string, signal: AbortSignal): Promise<FocusReply>;
  /** 봇이 자기 요청 1건을 가져간다. 토큰 가드 뒤 비활성화·토큰 폐기가 커밋됐으면 요청을 소비하지 않고 401 `unauthenticated`. */
  claimFocus(bot: StatusBoardBotToken): Promise<StatusBoardFocusClaimResponse>;
  /** 봇의 결과 보고. 모르는·남의·claim 안 한·만료·끝난 id는 DB를 읽지 않고 모두 404 `not_found`. claim된 id면 비활성화·토큰 폐기는 claim과 같이 401. */
  reportFocus(bot: StatusBoardBotToken, result: StatusBoardFocusResultRequest): Promise<void>;
  /** 서버 종료: 기다리는 사람을 모두 no_reply로 푼다. */
  closeFocus(): void;
  /** 요청자가 owner인 활성 봇의 상태판. */
  listFor(userId: string): Promise<StatusBoardListResponse>;
}

export interface StatusBoardServiceDeps {
  readonly store: StatusBoardStore;
  readonly conversations: Pick<ConversationsService, 'assertAccess'>;
  readonly events: StatusBoardEvents;
  readonly logger: OpsLogger;
  readonly clock: () => number;
}

function toBoard(row: StatusBoardRow): StatusBoard {
  // 예약 키(_dismissed 보류 목록)는 어떤 읽기 응답에도 내보내지 않는다(strict 스키마).
  const doc = withoutReserved(row.doc);
  return statusBoardSchema.parse({ ...doc, bot_user_id: row.botUserId, revision: row.revision, updated_at: row.updatedAt.toISOString() });
}

/** link 대화마다 B2 단일 경계(assertAccess 'read', 활성 멤버만)로 판정한다. 4xx(비참여·없음·삭제)는 모두 같은 400. */
async function assertLinks(conversations: StatusBoardServiceDeps['conversations'], botUserId: string, request: StatusBoardPutRequest): Promise<void> {
  const ids = new Set(request.items.flatMap((item) => (item.link === undefined ? [] : [item.link.conversation_id.toLowerCase()])));
  for (const id of ids) {
    try {
      await conversations.assertAccess(botUserId, id, 'read');
    } catch (error) {
      if (error instanceof HttpError && error.statusCode < 500) throw new HttpError(400, STATUS_BOARD_ERROR_CODES.linkInvalid);
      throw error;
    }
  }
}

export function createStatusBoardService(deps: StatusBoardServiceDeps): StatusBoardService {
  const { store, events, logger, clock } = deps;
  // 결과 코드는 기존 허용 필드 error_code로 남긴다(B6 허용 목록을 넓히지 않는다). 항목 id·request_id는 기록하지 않는다.
  const focus = createFocusBroker({ clock, onSettled: (outcome) => logger.log({ event: 'status_board_focus', error_code: outcome }) });
  const notify = (ownerUserId: string | undefined, botUserId: string, board: StatusBoard | null): void => {
    if (ownerUserId !== undefined) events.changed({ ownerUserId, botUserId, board });
  };
  return {
    async put(botUserId, request, byteSize) {
      await assertLinks(deps.conversations, botUserId, request);
      const now = clock();
      const result = await store.put({ botUserId, doc: request, at: new Date(now), reconcile: (previous) => reconcilePut(previous, request, now) });
      if (result === STATUS_BOARD_BOT_INACTIVE) throw new HttpError(401, 'unauthenticated');
      const board = toBoard(result.row);
      if (result.changed) {
        logger.log({ event: 'status_board_put', byte_size: byteSize });
        notify(result.ownerUserId, botUserId, board);
      }
      return { ...board, dismissed: [...result.dismissed] };
    },
    async dismiss(userId, botUserId, itemId) {
      const now = clock();
      const result = await store.dismiss({
        botUserId,
        requesterId: userId,
        apply: (doc) => {
          const plan = planDismiss(doc, itemId, now);
          return plan.kind === 'dismissed' ? { doc: plan.doc } : plan.kind === 'already' ? 'unchanged' : 'not_found';
        },
      });
      if (result.kind === 'not_found') throw new HttpError(404, 'not_found');
      if (result.kind === 'unchanged') return;
      logger.log({ event: 'status_board_dismiss' });
      notify(result.ownerUserId, botUserId, toBoard(result.row));
    },
    async remove(botUserId) {
      const result = await store.remove(botUserId);
      if (result === STATUS_BOARD_BOT_INACTIVE) throw new HttpError(401, 'unauthenticated');
      if (!result.removed) return;
      logger.log({ event: 'status_board_delete' });
      notify(result.ownerUserId, botUserId, null);
    },
    async focus(userId, botUserId, itemId, signal) {
      const row = (await store.listForOwner(userId)).find((r) => r.botUserId === botUserId);
      const items = row === undefined ? [] : toBoard(row).items;
      if (!items.some((i) => i.id === itemId && i.focus === true && i.state === 'running')) throw new HttpError(404, 'not_found');
      return focus.request(botUserId, itemId, signal);
    },
    async claimFocus(bot) {
      // 대기가 없으면(대부분의 1초 주기 claim) DB를 읽지 않는다.
      if (!focus.hasUnclaimed(bot.botUserId)) return { request: null };
      const claim = await store.whileTokenLive(bot, () => focus.claim(bot.botUserId));
      if (claim === STATUS_BOARD_BOT_INACTIVE) throw new HttpError(401, 'unauthenticated');
      return { request: claim === null ? null : { request_id: claim.requestId, item_id: claim.itemId, expires_in_ms: claim.expiresInMs } };
    },
    async reportFocus(bot, result) {
      const requestId = result.request_id.toLowerCase();
      // claim으로 받은 id가 아니면 DB를 읽지 않는다 — 아무 id나 보내 토큰 행 잠금을 이어 가며 폐기를 늦출 수 없다. 최종 판정은 트랜잭션 안의 settle.
      if (!focus.isClaimed(bot.botUserId, requestId)) throw new HttpError(404, 'not_found');
      const settled = await store.whileTokenLive(bot, () => focus.settle(bot.botUserId, requestId, result.outcome));
      if (settled === STATUS_BOARD_BOT_INACTIVE) throw new HttpError(401, 'unauthenticated');
      if (!settled) throw new HttpError(404, 'not_found');
    },
    closeFocus: () => focus.close(),
    async listFor(userId) {
      const rows = await store.listForOwner(userId);
      return { boards: rows.map(toBoard) };
    },
  };
}
