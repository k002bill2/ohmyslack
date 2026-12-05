/** 음성 입력 웹 상수(U §2-17-5, 엔진 B 확정). 서버 계약이 아니라 웹 동작 값이다. */

/** 한 번에 듣는 최대 시간 — 서버 `max_seconds`(60)와 같다. 도달하면 정상 정지 후 변환(G-120). */
export const VOICE_MAX_LISTEN_MS = 60_000;

/** 변환 업로드 시간 상한 — 서버 변환 상한 30초 + 여유 5초. 넘으면 「오류 — 타임아웃」(G-115), 늦은 결과는 버린다. */
export const VOICE_TRANSCRIBE_TIMEOUT_MS = 35_000;

/**
 * 「소리 없는 녹음」 판정 하한(바이트) — 녹음 Blob이 이보다 작으면 업로드하지 않고 「오류 — 마이크 소리 없음」(G-146).
 * 근거(실측 2026-12-05, iOS Safari 26.5 시뮬레이터·마이크 입력 0): 정지 시 Blob 5바이트(`audio/webm; codecs=`)만 나와 서버가 415를 냈다.
 * 정상 녹음은 Opus·AAC 저비트레이트(약 24–64kbps)에서도 1초에 약 3–8KB라, 1KB는 컨테이너 헤더만 있는 녹음과 0.3초 이상 실제 녹음 사이에 있다.
 * 1KB 미만 실제 녹음(시작 직후 정지)은 받아쓸 말이 없어 같은 안내로 끝내도 잃는 것이 없다 — 경과 시간은 따로 보지 않는다.
 */
export const VOICE_MIN_AUDIO_BYTES = 1024;

/** 녹음 형식 선택 순서(`MediaRecorder.isTypeSupported`). 모두 안 되면 브라우저 기본. iOS Safari는 보통 `audio/mp4`. */
export const VOICE_MIME_PREFERENCE = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'] as const;
