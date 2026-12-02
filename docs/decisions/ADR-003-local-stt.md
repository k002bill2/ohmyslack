# ADR-003 음성 입력은 서버의 로컬 whisper.cpp로 변환한다

- 상태: 채택(2026-12-03, voice-input-server 레인) / 관련: PRD FR-MSG-13, TRD §3·§6-3 R3.15
- 리서치 원장: `dev/handoff/briefs/voice-input-research/newton.md`(작업 기록, 저장소 밖 추적)

## 결정
브라우저는 짧은 오디오만 녹음해 `POST /api/stt`로 보내고, 서버가 같은 맥의 `whisper-cli`(whisper.cpp, MIT)와 ffmpeg를 **요청마다 자식 프로세스로** 실행해 텍스트를 돌려준다. 외부 네트워크 전송 0, 유료 API 0, 새 포트·상주 데몬 0. 새 npm 의존성 없음 — 대신 **외부 실행 파일 의존**(brew `whisper-cpp`·`ffmpeg`, 모델 `ggml-large-v3-turbo-q5_0.bin`)이 생긴다. 파일이 없으면 `available:false`로 기능만 꺼진다.

## 근거(실측, Apple M1 Max)
- m4a → 16 kHz WAV → `whisper-cli -l ko`: 프로세스 기동 포함 약 1.4초(약 8초 문장), 한국어 정확. 첫 실행만 Metal 준비로 약 11초.
- 상주 서버(whisper.cpp server)는 README가 업로드·ffmpeg 처리를 위험 작업으로 경고하고 포트가 하나 늘어난다 → 요청마다 실행 + 인자 배열·stdin 입력·임시 디렉터리 0700·시간/동시성 상한으로 경계를 좁힌다(TRD §6-3).

## 기각한 대안
1. **Web Speech API(브라우저 내장 인식):** iOS 27 WebKit 회귀(버그 326069)로 홈 화면 PWA에서 신뢰할 수 없고, 엔진에 따라 오디오가 외부 서버로 간다(외부 전송 0 원칙 위반).
2. **브라우저 WASM whisper:** CSP에 `'wasm-unsafe-eval'`을 열어야 하고(TRD §5-1 S6 위반), 모델 수백 MB를 기기마다 내려받아야 한다.

## 결과
- 운영 맥에 brew 패키지·모델 파일이 있어야 한다(없으면 기능 비활성, 서버 기동은 계속).
- 무음·잡음에서 whisper가 「감사합니다.」·자막 문구 같은 환각을 낸다(실측, 2026-12-03). 그래서 Silero VAD 모델(`ggml-silero-v5.1.2.bin`)이 있으면 `--vad -vm`으로 비발화 구간을 자른다 — 무음·핑크 잡음·사인파는 빈 문자열, 한국어 문장은 그대로였다. VAD 모델이 없거나 `STT_VAD_MODEL_PATH=`(빈 값)이면 VAD 없이 동작한다(기능은 유지).
- 시간 상한 30초는 요청 도착부터 센다(대기열 대기 포함). 대기 중에 넘기면 엔진을 띄우지 않고 504로 끝낸다 — 웹 업로드 상한 35초 안에 서버가 먼저 답한다.
- 동시 실행 1·대기열 2라 여러 명이 동시에 쓰면 503 `stt_busy`가 날 수 있다(개인용 규모에서 허용).
- 입력은 서버 임시 디렉터리(0700)의 고정 파일 `in.bin`(0600)으로 ffmpeg에 넘긴다(2026-12-03 fix4). stdin 파이프는 moov가 파일 끝인 MP4(iOS Safari `audio/mp4` 녹음)를 해석하지 못했다(실측 500). ffmpeg 공격면은 `-protocol_whitelist file`·`-codec_whitelist`(demuxer별 기본 디코더만)·mov의 `-enable_drefs 0`으로 줄인다. 계정별 동시 업로드 1(본문 수신 전 429)과 클라이언트 연결 종료 시 작업 중단을 둔다.
- 모델·VAD 기본 경로는 서버 사용자 홈 기준(`~/.local/share/whisper.cpp/models/…`)으로 계산한다 — 공개 저장소에 개인 절대경로를 두지 않는다.

## 운영
- 주기적으로 `brew upgrade ffmpeg whisper-cpp`를 실행해 디코더·엔진 보안 수정을 받는다(업그레이드 뒤 `STT_REAL=1` 실엔진 테스트로 형식별 200 확인).
- 모델 파일(`ggml-large-v3-turbo-q5_0.bin`·`ggml-silero-v5.1.2.bin`)은 받을 때 `shasum -a 256` 값을 운영 기록에 남기고, 교체 시 다시 기록한다.
