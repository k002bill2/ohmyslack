import { z } from 'zod';

/**
 * 「봇 상태판」 계약(정본: TRD §2 `status_boards`, §3 status board routes, §4 `status_board.updated`, §5 상한, PRD FR-BOT-12, ADR-008).
 * 봇 1개당 상태판 1개를 봇이 통째로 올리고(PUT 전체 교체), 그 봇의 owner(`GET /api/bot/v1/me`의 owner_user_id)만 본다.
 * 푸시·sync·`conversation_changes`·메시지 본문화 0. 모든 문자열은 평문이다 — 웹은 텍스트 노드로만 렌더하고 링크·마크다운 해석 0.
 */

/** 항목 상태. 미완료(배지·레이어 대상) = STATUS_BOARD_OPEN_STATES. */
export const STATUS_BOARD_ITEM_STATES = ['running', 'queued', 'waiting', 'failed', 'attention', 'done'] as const;
export const STATUS_BOARD_OPEN_STATES = ['running', 'queued', 'waiting', 'failed', 'attention'] as const;

/** 상태판 1개의 항목 상한(TRD §5). 초과는 400 `invalid_request`. */
export const STATUS_BOARD_ITEMS_MAX = 50;
/** PUT 본문 바이트 상한(TRD §5, 라우트 bodyLimit). 초과는 413 `payload_too_large`. 프레임 64 KiB(WS_FRAME_MAX_BYTES) 안에 봉투 포함 여유. */
export const STATUS_BOARD_BODY_MAX_BYTES = 32_768;
/** 봇별 PUT 상한(TRD §5, 메모리 60초 이동 창, 버킷 `status_board`). 초과는 429 `status_board_rate_limited` + Retry-After. */
export const STATUS_BOARD_PUTS_PER_MINUTE = 30;
/** 웹이 「갱신 끊김」을 표시하는 `updated_at` 경과(TRD §5, 10분). */
export const STATUS_BOARD_STALE_MS = 600_000;

/** 오류 코드(TRD §3). linkInvalid = 400(link 대화에 봇이 활성 멤버가 아님 — 존재 여부 숨김), rateLimited = 429. */
export const STATUS_BOARD_ERROR_CODES = Object.freeze({
  linkInvalid: 'status_board_link_invalid',
  rateLimited: 'status_board_rate_limited',
} as const);

export const statusBoardItemStateSchema = z.enum(STATUS_BOARD_ITEM_STATES);

/**
 * 상태판 문자열(평문). NUL·짝 없는 서로게이트는 PG jsonb에 넣을 수 없다(500·버킷 소비) — 검증 단계에서 400으로 거른다(SB-F2, search SS-02와 같은 방식).
 * `\p{Cs}`는 u 플래그에서 짝 없는 서로게이트에만 맞는다(서로게이트 쌍 = 한 코드 포인트 — 이모지 허용).
 */
const storableText = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .refine((s) => !s.includes(String.fromCodePoint(0)) && !/\p{Cs}/u.test(s));
export type StatusBoardItemState = z.infer<typeof statusBoardItemStateSchema>;

/**
 * 항목 1개. group 표시 순서 = 첫 등장 순서. link.message_id는 형식만 검증한다(존재 확인 0 — 웹이 접근 가능할 때만 이동).
 * copy = 사람이 복사해 쓰는 짧은 식별 문자열(예 `%cd6a`, `#95d2`, TRD R3.43). 평문, 해석 0 — 웹 행의 복사 버튼이 그대로 클립보드에 쓴다.
 */
export const statusBoardItemSchema = z
  .object({
    id: storableText(1, 64),
    state: statusBoardItemStateSchema,
    group: storableText(1, 24),
    label: storableText(1, 120),
    detail: storableText(0, 200).optional(),
    started_at: z.iso.datetime().optional(),
    ended_at: z.iso.datetime().optional(),
    link: z.object({ conversation_id: z.uuid(), message_id: z.uuid().optional() }).strict().optional(),
    copy: storableText(1, 16).optional(),
  })
  .strict();

export type StatusBoardItem = z.infer<typeof statusBoardItemSchema>;

/** `PUT /api/bot/v1/status-board` 본문(전체 교체). generated_at = 봇이 상태를 계산한 시각. */
export const statusBoardPutRequestSchema = z
  .object({
    title: storableText(1, 40),
    items: z.array(statusBoardItemSchema).max(STATUS_BOARD_ITEMS_MAX),
    generated_at: z.iso.datetime(),
  })
  .strict();

export type StatusBoardPutRequest = z.infer<typeof statusBoardPutRequestSchema>;

/** 저장된 상태판. revision = 내용(title·items)이 바뀔 때만 +1(첫 PUT = 1), updated_at = 서버가 마지막으로 PUT을 받은 시각(내용 불변 PUT도 갱신 = 생존 신호). */
export const statusBoardSchema = statusBoardPutRequestSchema.extend({
  bot_user_id: z.uuid(),
  revision: z.number().int().nonnegative(),
  updated_at: z.iso.datetime(),
});

export type StatusBoard = z.infer<typeof statusBoardSchema>;

/** `GET /api/status-boards` 200: 요청자가 owner인 활성 봇의 상태판만(bot_user_id 오름차순). 없으면 `{boards: []}`. */
export const statusBoardListResponseSchema = z.object({ boards: z.array(statusBoardSchema) });

export type StatusBoardListResponse = z.infer<typeof statusBoardListResponseSchema>;

/** WS server→client(사람 연결, 그 봇 owner 본인 연결에만). 내용이 바뀐 PUT과 행이 있던 DELETE에만. board null = 삭제. */
export const statusBoardUpdatedFrameSchema = z.object({
  type: z.literal('status_board.updated'),
  bot_user_id: z.uuid(),
  board: statusBoardSchema.nullable(),
});

export type StatusBoardUpdatedFrame = z.infer<typeof statusBoardUpdatedFrameSchema>;
