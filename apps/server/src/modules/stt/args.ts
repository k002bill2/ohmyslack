import { STT_MAX_SECONDS } from '../../shared.js';
import type { SttConfig } from './config.js';
import type { SttDemuxer } from './sniff.js';

/**
 * 자식 프로세스 인자 배열(정본: TRD §6-3). 사용자 입력은 들어가지 않는다: demuxer는 서버 판정값(고정 집합),
 * 경로는 서버가 만든 임시 디렉터리(0700) 안 고정 이름(입력 `in.bin` 0600, 출력 `in.wav`), 나머지는 설정 상수다.
 * 입력은 파이프가 아니라 파일로 넘긴다: moov가 파일 끝인 MP4(iOS Safari 녹음)는 탐색(seek)이 가능해야 해석된다.
 */
/**
 * 입력 디코더 화이트리스트(실측: brew ffmpeg `-decoders`). demuxer별 기본 디코더만: webm·ogg → opus(·vorbis), mp4·adts → aac,
 * mp3 → mp3float(·mp3), wav → pcm_s16le·pcm_s24le·pcm_f32le. 나머지 디코더는 열리지 않는다(공격면 축소).
 */
export const FFMPEG_CODEC_WHITELIST = 'opus,vorbis,aac,mp3float,mp3,pcm_s16le,pcm_s24le,pcm_f32le';

export function ffmpegArgs(demuxer: SttDemuxer, inputPath: string, wavPath: string): readonly string[] {
  return Object.freeze([
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-protocol_whitelist',
    'file',
    '-codec_whitelist',
    FFMPEG_CODEC_WHITELIST,
    // mov demuxer 전용 옵션(다른 demuxer에 주면 ffmpeg가 거부): 외부 데이터 참조(dref)를 따라가지 않는다(기본 false를 고정).
    ...(demuxer === 'mov' ? ['-enable_drefs', '0'] : []),
    '-f',
    demuxer,
    '-i',
    inputPath,
    '-t',
    String(STT_MAX_SECONDS),
    '-vn',
    '-ar',
    '16000',
    '-ac',
    '1',
    '-c:a',
    'pcm_s16le',
    '-f',
    'wav',
    wavPath,
  ]);
}

/** vad = 서버 시작 시 판정한 VAD 사용 여부. 켜지면 설정의 VAD 모델로 비발화 구간을 잘라 환각(무음 → 「감사합니다.」 등)을 막는다. */
export function whisperArgs(config: SttConfig, wavPath: string, vad: boolean): readonly string[] {
  const vadArgs = vad ? ['--vad', '-vm', config.vadModelPath] : [];
  return Object.freeze(['-m', config.modelPath, '-l', config.language, '-t', String(config.threads), '-nt', '-np', ...vadArgs, '-f', wavPath]);
}
