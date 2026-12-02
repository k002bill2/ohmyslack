import { spawn, type ChildProcess } from 'node:child_process';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ffmpegArgs, whisperArgs } from './args.js';
import { STT_STDOUT_MAX_BYTES, type SttConfig } from './config.js';
import { normalizeTranscript } from './normalize.js';
import type { SttDemuxer } from './sniff.js';

/** 변환 실패 종류. 원문 stderr·종료 코드는 싣지 않는다(응답·로그 금지). */
export class SttRunError extends Error {
  override readonly name = 'SttRunError';
  constructor(readonly kind: 'timeout' | 'failed') {
    super(kind);
  }
}

/** 자식 환경: 서버 env(DATABASE_URL 등)를 물려주지 않는다. */
const CHILD_ENV = Object.freeze({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C.UTF-8' });

interface RunState {
  readonly children: Set<ChildProcess>;
  timedOut: boolean;
}

function runChild(bin: string, args: readonly string[], input: Buffer | undefined, state: RunState): Promise<string> {
  if (state.timedOut) return Promise.reject(new SttRunError('timeout'));
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args], { shell: false, env: CHILD_ENV, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    state.children.add(child);
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout?.on('data', (chunk: Buffer) => {
      if (size >= STT_STDOUT_MAX_BYTES) return;
      chunks.push(chunk.subarray(0, STT_STDOUT_MAX_BYTES - size));
      size += chunk.length;
    });
    // stderr는 읽어서 버린다(파이프가 차서 자식이 멈추지 않게). 응답·로그에 싣지 않는다.
    child.stderr?.resume();
    child.once('error', () => {
      state.children.delete(child);
      reject(new SttRunError(state.timedOut ? 'timeout' : 'failed'));
    });
    child.once('close', (code) => {
      state.children.delete(child);
      if (state.timedOut) reject(new SttRunError('timeout'));
      else if (code !== 0) reject(new SttRunError('failed'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    if (input !== undefined && child.stdin !== null) {
      // 자식이 입력을 다 읽기 전에 끝나면 EPIPE — 결과는 종료 코드로 판정한다.
      child.stdin.on('error', () => undefined);
      child.stdin.end(input);
    }
  });
}

/**
 * 오디오 → 텍스트(정본: TRD §6-3). 임시 디렉터리(0700)에 고정 이름 `in.wav`만 만들고, 성공·실패·타임아웃 모두 finally에서 지운다.
 * deadline = 요청 도착 시점부터 config.timeoutMs로 잡은 전체 기한(대기열 대기 포함). 이미 지났으면 자식을 띄우지 않고,
 * 실행 중에 지나면 살아 있는 자식을 모두 SIGKILL하고 timeout으로 끝낸다.
 */
export async function transcribe(config: SttConfig, demuxer: SttDemuxer, audio: Buffer, vad: boolean, deadlineSignal: AbortSignal): Promise<string> {
  if (deadlineSignal.aborted) throw new SttRunError('timeout');
  const dir = await mkdtemp(join(config.tmpRoot, 'ohmyslack-stt-'));
  const state: RunState = { children: new Set(), timedOut: false };
  const killAll = (): void => {
    for (const child of state.children) child.kill('SIGKILL');
  };
  let onAbort: () => void = () => undefined;
  // 기한이 지나면 자식의 stdio가 닫히기를 기다리지 않고 즉시 timeout으로 끝낸다(손자 프로세스가 파이프를 쥐고 있어도 응답이 묶이지 않게).
  const deadline = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      state.timedOut = true;
      killAll();
      reject(new SttRunError('timeout'));
    };
    if (deadlineSignal.aborted) onAbort();
    else deadlineSignal.addEventListener('abort', onAbort, { once: true });
  });
  deadline.catch(() => undefined);
  const work = (async (): Promise<string> => {
    await chmod(dir, 0o700);
    const wav = join(dir, 'in.wav');
    await runChild(config.ffmpegBin, ffmpegArgs(demuxer, wav), audio, state);
    return normalizeTranscript(await runChild(config.whisperBin, whisperArgs(config, wav, vad), undefined, state));
  })();
  work.catch(() => undefined);
  try {
    return await Promise.race([work, deadline]);
  } finally {
    deadlineSignal.removeEventListener('abort', onAbort);
    killAll();
    await rm(dir, { recursive: true, force: true });
  }
}
