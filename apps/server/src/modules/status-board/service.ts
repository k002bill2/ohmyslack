import { HttpError } from '../../http/errors.js';
import { STATUS_BOARD_ERROR_CODES, statusBoardPutRequestSchema, statusBoardSchema, type StatusBoard, type StatusBoardListResponse, type StatusBoardPutRequest } from '../../shared.js';
import type { ConversationsService } from '../conversations/service.js';
import type { OpsLogger } from '../ops/logger.js';
import type { StatusBoardEvents } from './events.js';
import { statusBoardContentKey } from './normalize.js';
import type { StatusBoardRow, StatusBoardStore } from './store.js';

/**
 * 봇 상태판 서비스(정본: TRD §3 status board routes·§4 `status_board.updated`, PRD FR-BOT-12, ADR-008).
 * 쓰기는 봇 리스너(PUT/DELETE), 읽기는 사람 메인 리스너(GET)만 부른다. 프레임은 COMMIT 뒤에만 발행한다(B3).
 * 로그는 이벤트 코드·바이트 수만 — title·label·detail은 기록하지 않는다(B6).
 */
export interface StatusBoardService {
  /** 검증된 본문으로 전체 교체. link 대화에 봇이 활성 멤버가 아니면 400 `status_board_link_invalid`(없는 대화와 같은 응답). */
  put(botUserId: string, request: StatusBoardPutRequest, byteSize: number): Promise<StatusBoard>;
  /** 멱등 삭제. 행이 있었을 때만 프레임(board null). */
  remove(botUserId: string): Promise<void>;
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
  const doc = row.doc as Record<string, unknown>;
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
  const notify = async (botUserId: string, board: StatusBoard | null): Promise<void> => {
    const ownerUserId = await store.ownerOf(botUserId);
    if (ownerUserId !== undefined) events.changed({ ownerUserId, botUserId, board });
  };
  return {
    async put(botUserId, request, byteSize) {
      await assertLinks(deps.conversations, botUserId, request);
      const key = statusBoardContentKey(request);
      const sameContent = (previous: unknown): boolean => {
        const parsed = statusBoardPutRequestSchema.safeParse(previous);
        return parsed.success && statusBoardContentKey(parsed.data) === key;
      };
      const { row, changed } = await store.put({ botUserId, doc: request, at: new Date(clock()), sameContent });
      const board = toBoard(row);
      if (changed) {
        logger.log({ event: 'status_board_put', byte_size: byteSize });
        await notify(botUserId, board);
      }
      return board;
    },
    async remove(botUserId) {
      if (!(await store.remove(botUserId))) return;
      logger.log({ event: 'status_board_delete' });
      await notify(botUserId, null);
    },
    async listFor(userId) {
      const rows = await store.listForOwner(userId);
      return { boards: rows.map(toBoard) };
    },
  };
}
