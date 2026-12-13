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

/** 상태판 저장소(TRD §2 `status_boards`). 쓰기는 봇 행 단위로 직렬화된다(같은 봇의 동시 PUT). */
export interface StatusBoardStore {
  put(input: StatusBoardPutInput): Promise<{ readonly row: StatusBoardRow; readonly changed: boolean }>;
  /** 행이 있어 지웠으면 true(멱등 — 없으면 false). */
  remove(botUserId: string): Promise<boolean>;
  /** 요청자가 owner인 **활성** 봇의 상태판(bot_user_id 오름차순). */
  listForOwner(userId: string): Promise<readonly StatusBoardRow[]>;
  /** 봇 워크스페이스의 활성 owner(`GET /api/bot/v1/me` owner_user_id와 같은 판정). */
  ownerOf(botUserId: string): Promise<string | undefined>;
}
