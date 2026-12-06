import { z } from 'zod';

/**
 * 「스레드 알림 끄기」 계약(정본: TRD §2 `thread_mutes`, §3 thread mute routes, §5 상한, §6-2 푸시 대상 필터, PRD FR-MSG-15).
 * 끄기는 **사용자 개인 상태**다: 공유 집계·`conversation_changes`·sync·WS 프레임에 싣지 않는다.
 * 웹은 시작·재연결 복귀·스레드 패널 열 때 `GET /api/threads/muted`로 꺼짐 표시를 맞춘다.
 * 끄기 ≠ 팔로우: 스레드 대상 자격(`thread_unread_targets`)을 만들거나 지우지 않는다(PRD §7-7).
 */

/** 사용자별 끄기 상한(TRD §5, 전체 행 기준 — 탈퇴한 대화의 숨은 행 포함). 새 끄기가 이 수 이상이면 409 `thread_mute_limit`. */
export const THREAD_MUTE_MAX_PER_USER = 1000;

/** 사람 계정별 끄기 쓰기(끄기+켜기, 변화 없는 멱등 요청 포함) 상한(TRD §5, 메모리 60초 창, 버킷 `thread_mute` — 반응·저장과 분리). 초과 429 `rate_limited`. */
export const THREAD_MUTE_WRITES_PER_MINUTE = 60;

/** `PUT|DELETE /api/threads/{root_id}/mute` 200 응답. 켜진 상태면 muted_at null. */
export const threadMuteWriteResponseSchema = z.object({
  root_message_id: z.uuid(),
  muted: z.boolean(),
  muted_at: z.string().nullable(),
});

export type ThreadMuteWriteResponse = z.infer<typeof threadMuteWriteResponseSchema>;

/** `GET /api/threads/muted`: 현재 활성 멤버인 살아 있는 대화의 끈 원문 id, muted_at 내림차순, 최대 THREAD_MUTE_MAX_PER_USER개. */
export const threadMutedResponseSchema = z.object({
  root_message_ids: z.array(z.uuid()).max(THREAD_MUTE_MAX_PER_USER),
});

export type ThreadMutedResponse = z.infer<typeof threadMutedResponseSchema>;
