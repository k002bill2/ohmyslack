import { z } from 'zod';

/**
 * 「저장된 항목」 계약(정본: TRD §2 `saved_messages`, §3 saved routes, §4 `saved.changed`, §5 상한, PRD FR-MSG-12).
 * 저장은 **사용자 개인 상태**다: 공유 집계·`conversation_changes`·sync에 싣지 않고, 메시지 projection에도 필드가 없다.
 * 웹은 시작·재연결 복귀 때 `GET /api/saved/ids`로 저장 표시를 맞추고, 실시간은 본인 연결의 `saved.changed`로 받는다.
 */

/** 사용자별 저장 상한(TRD §5). 새 저장이 이 수를 넘으면 409 `saved_limit`. 이미 저장한 메시지의 재저장은 200. */
export const SAVED_MAX_PER_USER = 1000;

/** `GET /api/saved` 페이지 크기 상한. 기본값은 SAVED_PAGE_LIMIT_DEFAULT. */
export const SAVED_PAGE_LIMIT_MAX = 50;
export const SAVED_PAGE_LIMIT_DEFAULT = 30;

/** 사람 계정별 저장 쓰기(저장+해제, 변화 없는 멱등 요청 포함) 상한(TRD §5, 메모리 60초 창, 버킷 `saved` — 반응과 분리). 초과 429 `rate_limited`. */
export const SAVED_WRITES_PER_MINUTE = 60;

/** `PUT|DELETE /api/messages/{id}/saved` 200 응답. 해제 상태면 saved_at null. */
export const savedWriteResponseSchema = z.object({
  message_id: z.uuid(),
  saved: z.boolean(),
  saved_at: z.string().nullable(),
});

export type SavedWriteResponse = z.infer<typeof savedWriteResponseSchema>;

/** 저장 목록 1항목. root_id = 답글이면 스레드 원문 id, 원문이면 null. DM의 conversation.name은 null(대화 목록과 같은 규칙). */
export const savedItemSchema = z.object({
  message_id: z.uuid(),
  conversation_id: z.uuid(),
  conversation: z.object({ kind: z.enum(['channel', 'dm']), name: z.string().nullable() }),
  root_id: z.uuid().nullable(),
  author_id: z.uuid(),
  body: z.string(),
  created_at: z.string(),
  edited_at: z.string().nullable(),
  attachment_count: z.number().int().min(0),
  saved_at: z.string(),
});

export type SavedItem = z.infer<typeof savedItemSchema>;

/** `GET /api/saved?cursor=&limit=` 쿼리. cursor는 불투명 문자열(서버가 검증, 잘못되면 400). */
export const savedListQuerySchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(SAVED_PAGE_LIMIT_MAX).optional(),
});

export type SavedListQuery = z.infer<typeof savedListQuerySchema>;

/** 최근 저장 순(saved_at 내림차순, 동률은 message_id 내림차순) 페이지. 다음 페이지가 없으면 next_cursor null. */
export const savedListResponseSchema = z.object({
  items: z.array(savedItemSchema),
  next_cursor: z.string().nullable(),
});

export type SavedListResponse = z.infer<typeof savedListResponseSchema>;

/** `GET /api/saved/ids`: 목록과 같은 필터, 최근 저장 순, 최대 SAVED_MAX_PER_USER개. */
export const savedIdsResponseSchema = z.object({
  message_ids: z.array(z.uuid()).max(SAVED_MAX_PER_USER),
});

export type SavedIdsResponse = z.infer<typeof savedIdsResponseSchema>;

/** WS server→client(사람 연결, 그 사용자 본인 연결에만). 저장 변경 커밋 후 1회. */
export const savedChangedFrameSchema = z.object({
  type: z.literal('saved.changed'),
  message_id: z.uuid(),
  saved: z.boolean(),
  saved_at: z.string().nullable(),
});

export type SavedChangedFrame = z.infer<typeof savedChangedFrameSchema>;
