import { STT_MAX_SECONDS } from '../../shared.js';
import type { SttConfig } from './config.js';
import type { SttDemuxer } from './sniff.js';

/**
 * 자식 프로세스 인자 배열(정본: TRD §6-3). 사용자 입력은 들어가지 않는다: demuxer는 서버 판정값(고정 집합),
 * 경로는 서버가 만든 임시 디렉터리 안 고정 이름, 나머지는 설정 상수다. 입력 오디오는 stdin(pipe:0)으로만 넘긴다.
 */
export function ffmpegArgs(demuxer: SttDemuxer, wavPath: string): readonly string[] {
  return Object.freeze([
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-protocol_whitelist',
    'pipe,file',
    '-f',
    demuxer,
    '-i',
    'pipe:0',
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

export function whisperArgs(config: SttConfig, wavPath: string): readonly string[] {
  return Object.freeze(['-m', config.modelPath, '-l', config.language, '-t', String(config.threads), '-nt', '-np', '-f', wavPath]);
}
