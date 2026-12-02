import { z } from 'zod';

/**
 * 음성 입력(받아쓰기) 계약(정본: TRD §6-3, PRD FR-MSG-13). 오디오는 서버의 로컬 whisper.cpp로만 변환한다(외부 전송 0).
 * `POST /api/stt` 본문은 원시 오디오 바이트(JSON 아님)라 요청 스키마는 없다.
 */

/** 업로드 본문 상한(4 MiB). 초과 413 `stt_too_large`. */
export const STT_MAX_BYTES = 4 * 1024 * 1024;

/** 변환 길이 상한(초). 서버가 ffmpeg `-t`로 이 길이에서 자른다(422 없음). */
export const STT_MAX_SECONDS = 60;

/** `GET /api/stt/status` 200. available = 설정 활성 && 실행 파일·모델 존재(서버 시작 시 1회 판정). */
export const sttStatusResponseSchema = z.object({
  available: z.boolean(),
  max_seconds: z.number().int().positive(),
  max_bytes: z.number().int().positive(),
});

export type SttStatusResponse = z.infer<typeof sttStatusResponseSchema>;

/** `POST /api/stt` 200. 앞뒤 공백 제거, 무음·비발화 토큰만이면 빈 문자열. */
export const sttTranscriptResponseSchema = z.object({ text: z.string() });

export type SttTranscriptResponse = z.infer<typeof sttTranscriptResponseSchema>;

/** `POST /api/stt` 오류 code(TRD §3 오류 본문). 빈 본문은 공통 `invalid_request`. */
export const STT_ERROR_CODES = Object.freeze([
  'stt_too_large',
  'stt_unsupported_media',
  'stt_rate_limited',
  'stt_unavailable',
  'stt_busy',
  'stt_timeout',
  'stt_failed',
] as const);

export type SttErrorCode = (typeof STT_ERROR_CODES)[number];
