import type { StatusBoardPutRequest } from '../../shared.js';

/** 저장된 행. doc은 jsonb 원형이라 서비스가 shared 스키마로 다시 검증한다. */
export interface StatusBoardRow {
  readonly botUserId: string;
  readonly doc: unknown;
  readonly revision: number;
  readonly updatedAt: Date;
}

export interface StatusBoardPutInput {
  readonly botUserId: string;
  readonly doc: StatusBoardPutRequest;
  readonly at: Date;
  /** 직전 doc과 내용(title·items)이 같은가. 같으면 doc·revision 유지, updated_at만 갱신. */
  readonly sameContent: (previous: unknown) => boolean;
}

/**
 * 쓰기 트랜잭션 결과. ownerUserId = 같은 트랜잭션에서 읽은 봇 워크스페이스의 활성 owner(`GET /api/bot/v1/me` owner_user_id와 같은 판정).
 * 서비스는 COMMIT 뒤 이 값으로 바로(await 없이) 프레임을 낸다 — 프레임 순서 = COMMIT 순서.
 */
export interface StatusBoardPutResult {
  readonly row: StatusBoardRow;
  readonly changed: boolean;
  readonly ownerUserId: string | undefined;
}

export interface StatusBoardRemoveResult {
  readonly removed: boolean;
  readonly ownerUserId: string | undefined;
}

/** 트랜잭션 첫 문장의 봇 활성 재확인(FOR SHARE)이 실패함 — 토큰 가드 뒤 비활성화가 커밋됨. 저장 0. */
export const STATUS_BOARD_BOT_INACTIVE = 'bot_inactive';
export type StatusBoardBotInactive = typeof STATUS_BOARD_BOT_INACTIVE;

/** 상태판 저장소(TRD §2 `status_boards`). 쓰기는 봇 행 단위로 직렬화된다(같은 봇의 동시 PUT). */
export interface StatusBoardStore {
  put(input: StatusBoardPutInput): Promise<StatusBoardPutResult | StatusBoardBotInactive>;
  /** removed = 행이 있어 지웠는가(멱등 — 없으면 false). */
  remove(botUserId: string): Promise<StatusBoardRemoveResult | StatusBoardBotInactive>;
  /** 요청자가 owner인 **활성** 봇의 상태판(bot_user_id 오름차순). */
  listForOwner(userId: string): Promise<readonly StatusBoardRow[]>;
}
