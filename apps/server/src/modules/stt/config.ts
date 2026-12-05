import { accessSync, constants } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** 변환 1건 전체 상한(요청 도착부터: 본문 수신 + 대기열 대기 + ffmpeg·whisper 실행). 초과 시 대기 중이면 실행 없이 대기열에서 빼고, 실행 중이면 두 자식 모두 SIGKILL — 둘 다 504 `stt_timeout`. */
export const STT_TIMEOUT_MS = 30_000;
/** 시작 시 잔여 임시 디렉터리 정리 대상의 최소 경과 시간(진행 중 변환의 최대 수명 = 기한 + 자식 close 대기보다 넉넉히). */
export const STT_STALE_DIR_MS = 2 * STT_TIMEOUT_MS;
/** 전역 동시 실행 수(GPU 하나를 공유). */
export const STT_CONCURRENCY = 1;
/** 실행 대기열 최대 길이. 실행 중 + 대기열이 가득이면 즉시 503 `stt_busy`. */
export const STT_QUEUE_MAX = 2;
/** 사람 계정별 동시 변환 업로드 상한(본문 수신 전 onRequest에서 판정). 초과 429 `stt_rate_limited`. */
export const STT_ACCOUNT_CONCURRENCY = 1;
/** 사람 계정별 변환 요청 상한(60초 이동 창). 초과 429 `stt_rate_limited`. */
export const STT_RATE_PER_MINUTE = 20;
export const STT_RATE_WINDOW_MS = 60_000;
/** whisper-cli 스레드 수. */
export const STT_THREADS = 4;
/** whisper stdout 수집 상한(바이트). 넘는 몫은 버린다(60초 발화는 수 KB). */
export const STT_STDOUT_MAX_BYTES = 64 * 1024;

/** whisper.cpp 모델 디렉터리(서버 사용자 홈 기준 — 공개 저장소에 개인 절대경로를 두지 않는다). */
const MODEL_DIR = join(homedir(), '.local/share/whisper.cpp/models');

/** 코드 기본값 = 운영 호스트 실측 경로(brew whisper-cpp·ffmpeg, large-v3-turbo q5_0). 운영 .env 없이 켜진다. */
export const STT_DEFAULTS = Object.freeze({
  whisperBin: '/opt/homebrew/bin/whisper-cli',
  ffmpegBin: '/opt/homebrew/bin/ffmpeg',
  modelPath: join(MODEL_DIR, 'ggml-large-v3-turbo-q5_0.bin'),
  language: 'ko',
  /** Silero VAD 모델. 있으면 whisper에 `--vad -vm`을 붙여 무음·잡음 환각을 막는다(env `STT_VAD_MODEL_PATH=` 빈 값이면 끔). */
  vadModelPath: join(MODEL_DIR, 'ggml-silero-v5.1.2.bin'),
});

export interface SttConfig {
  readonly enabled: boolean;
  readonly whisperBin: string;
  readonly ffmpegBin: string;
  readonly modelPath: string;
  readonly language: string;
  /** 빈 문자열이면 VAD를 쓰지 않는다. */
  readonly vadModelPath: string;
  readonly threads: number;
  readonly timeoutMs: number;
  /** 임시 디렉터리를 만들 상위 디렉터리(기본 os.tmpdir()). 테스트가 정리 여부를 보려고 바꾼다. */
  readonly tmpRoot: string;
}

const LANGUAGE = /^(?:auto|[a-z]{2,3})$/;

function nonEmpty(value: string | undefined, fallback: string): string {
  return value === undefined || value.trim() === '' ? fallback : value.trim();
}

/**
 * env(STT_ENABLED·STT_WHISPER_BIN·STT_FFMPEG_BIN·STT_MODEL_PATH·STT_LANGUAGE·STT_VAD_MODEL_PATH)로 기본값을 덮는다. 형식이 틀린 언어는 기본값.
 * STT_VAD_MODEL_PATH만은 빈 값이 "끔"이다(미설정이면 기본값).
 */
export function loadSttConfig(env: Readonly<Record<string, string | undefined>>): SttConfig {
  const language = nonEmpty(env['STT_LANGUAGE'], STT_DEFAULTS.language).toLowerCase();
  return Object.freeze({
    enabled: (env['STT_ENABLED'] ?? 'true').trim().toLowerCase() !== 'false',
    whisperBin: nonEmpty(env['STT_WHISPER_BIN'], STT_DEFAULTS.whisperBin),
    ffmpegBin: nonEmpty(env['STT_FFMPEG_BIN'], STT_DEFAULTS.ffmpegBin),
    modelPath: nonEmpty(env['STT_MODEL_PATH'], STT_DEFAULTS.modelPath),
    language: LANGUAGE.test(language) ? language : STT_DEFAULTS.language,
    vadModelPath: (env['STT_VAD_MODEL_PATH'] ?? STT_DEFAULTS.vadModelPath).trim(),
    threads: STT_THREADS,
    timeoutMs: STT_TIMEOUT_MS,
    tmpRoot: tmpdir(),
  });
}

export type AccessCheck = (path: string, mode: number) => boolean;

const fsAccess: AccessCheck = (path, mode) => {
  try {
    accessSync(path, mode);
    return true;
  } catch {
    return false;
  }
};

/** 가용성 판정(서버 시작 시 1회, 호출자가 캐시): 설정 활성 && 두 실행 파일 실행 가능 && 모델 파일 읽기 가능. */
export function probeAvailable(config: SttConfig, canAccess: AccessCheck = fsAccess): boolean {
  if (!config.enabled) return false;
  return canAccess(config.whisperBin, constants.X_OK) && canAccess(config.ffmpegBin, constants.X_OK) && canAccess(config.modelPath, constants.R_OK);
}

/** VAD 사용 판정(서버 시작 시 1회, 호출자가 캐시): VAD 모델 경로가 설정됐고 읽기 가능. 가용성(available)에는 영향 없다. */
export function probeVad(config: SttConfig, canAccess: AccessCheck = fsAccess): boolean {
  return config.vadModelPath !== '' && canAccess(config.vadModelPath, constants.R_OK);
}
