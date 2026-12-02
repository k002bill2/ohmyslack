/** 음성 입력 웹 상수(U §2-17-5, 엔진 B 확정). 서버 계약이 아니라 웹 동작 값이다. */

/** 한 번에 듣는 최대 시간 — 서버 `max_seconds`(60)와 같다. 도달하면 정상 정지 후 변환(G-120). */
export const VOICE_MAX_LISTEN_MS = 60_000;

/** 변환 업로드 시간 상한 — 서버 변환 상한 30초 + 여유 5초. 넘으면 「오류 — 타임아웃」(G-115), 늦은 결과는 버린다. */
export const VOICE_TRANSCRIBE_TIMEOUT_MS = 35_000;

/** 녹음 형식 선택 순서(`MediaRecorder.isTypeSupported`). 모두 안 되면 브라우저 기본. iOS Safari는 보통 `audio/mp4`. */
export const VOICE_MIME_PREFERENCE = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'] as const;
