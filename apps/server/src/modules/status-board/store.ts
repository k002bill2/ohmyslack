import type { StatusBoardPutRequest } from '../../shared.js';

/** 저장된 행. doc은 jsonb 원형이라 서비스가 shared 스키마로 다시 검증한다. */
export interface StatusBoardRow {
  readonly botUserId: string;
  readonly doc: unknown;
  readonly revision: number;
  readonly updatedAt: Date;
}

/** 잠긴 행의 직전 doc으로 정한 다음 저장 doc(dismissed.ts reconcilePut). */
export interface StatusBoardReconciled {
  readonly doc: unknown;
  /** 거른 뒤 내용(title·items)이 직전과 같은가. 같으면 revision 유지(doc은 보류 갱신분만 바뀜), updated_at만 갱신. */
  readonly same: boolean;
  readonly dismissed: readonly string[];
}

export interface StatusBoardPutInput {
  readonly botUserId: string;
  /** 행이 없을 때 삽입할 doc(보류 없음). */
  readonly doc: StatusBoardPutRequest;
  readonly at: Date;
  /** 행이 있으면 잠근 뒤 그 doc으로 호출한다 — 보류 거르기·해제·만료와 내용 비교가 같은 행 잠금 안에서 일어난다. */
  readonly reconcile: (previous: unknown) => StatusBoardReconciled;
}

/**
 * 쓰기 트랜잭션 결과. ownerUserId = 같은 트랜잭션에서 읽은 봇 워크스페이스의 활성 owner(`GET /api/bot/v1/me` owner_user_id와 같은 판정).
 * 서비스는 COMMIT 뒤 이 값으로 바로(await 없이) 프레임을 낸다 — 프레임 순서 = COMMIT 순서.
 */
export interface StatusBoardPutResult {
  readonly row: StatusBoardRow;
  readonly changed: boolean;
  readonly ownerUserId: string | undefined;
  /** PUT 응답 `dismissed`(삽입이면 []). */
  readonly dismissed: readonly string[];
}

export interface StatusBoardDismissInput {
  readonly botUserId: string;
  /** 요청한 사람. 봇의 활성 owner가 아니면 not_found(존재 숨김). */
  readonly requesterId: string;
  /** 잠긴 행의 doc → 다음 doc, 또는 not_found(항목 없음·플래그 없음)·unchanged(이미 보류 중). */
  readonly apply: (doc: unknown) => { readonly doc: unknown } | 'not_found' | 'unchanged';
}

/** dismiss 트랜잭션 결과. not_found = 봇 비활성·owner 아님·상태판 없음·항목 없음·플래그 없음(모두 같은 404). */
export type StatusBoardDismissResult =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'dismissed'; readonly row: StatusBoardRow; readonly ownerUserId: string };

export interface StatusBoardRemoveResult {
  readonly removed: boolean;
  readonly ownerUserId: string | undefined;
}

/** 트랜잭션 안의 봇 활성 재확인(FOR SHARE)이 실패함 — 토큰 가드 뒤 비활성화가 커밋됨(focus는 토큰 폐기도). 저장 0. */
export const STATUS_BOARD_BOT_INACTIVE = 'bot_inactive';
export type StatusBoardBotInactive = typeof STATUS_BOARD_BOT_INACTIVE;

/** 토큰 가드가 확인한 봇과 그 요청에 쓰인 토큰. */
export interface StatusBoardBotToken {
  readonly botUserId: string;
  readonly tokenId: string;
}

/** 상태판 저장소(TRD §2 `status_boards`). 쓰기는 봇 행 단위로 직렬화된다(같은 봇의 동시 PUT). */
export interface StatusBoardStore {
  put(input: StatusBoardPutInput): Promise<StatusBoardPutResult | StatusBoardBotInactive>;
  /** removed = 행이 있어 지웠는가(멱등 — 없으면 false). */
  remove(botUserId: string): Promise<StatusBoardRemoveResult | StatusBoardBotInactive>;
  /** 소유자 항목 확인. PUT과 같은 잠금 순서(users FOR SHARE → status_boards 행 FOR UPDATE), revision +1, updated_at 불변. */
  dismiss(input: StatusBoardDismissInput): Promise<StatusBoardDismissResult>;
  /**
   * 봇이 활성이고 토큰이 폐기되지 않은 동안만 run을 부른다: 재확인(users → bot_tokens FOR SHARE)과 같은 트랜잭션 안에서 실행하므로
   * 비활성화·토큰 폐기는 run보다 먼저 커밋됐거나(→ bot_inactive, run 0회) run 뒤에 커밋된다. run은 동기 함수다(잠금을 오래 잡지 않는다).
   */
  whileTokenLive<T>(bot: StatusBoardBotToken, run: () => T): Promise<T | StatusBoardBotInactive>;
  /** 요청자가 owner인 **활성** 봇의 상태판(bot_user_id 오름차순). */
  listForOwner(userId: string): Promise<readonly StatusBoardRow[]>;
}
