import { spawn, type ChildProcess } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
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

/** SIGKILL 뒤 자식 close를 기다리는 상한. 그 뒤에는 기다리지 않고 지운다(손자가 stdio를 오래 쥐어도 응답이 묶이지 않게). */
const CHILD_CLOSE_WAIT_MS = 1_000;

/** 아직 close가 오지 않은 자식(runChild가 close·error에서 빼낸다)이 모두 닫히거나 상한이 지날 때까지 기다린다. */
function waitForChildren(children: ReadonlySet<ChildProcess>, limitMs: number): Promise<void> {
  if (children.size === 0) return Promise.resolve();
  const closed = [...children].map((child) => new Promise<void>((resolve) => child.once('close', () => resolve())));
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, limitMs);
  });
  return Promise.race([Promise.all(closed).then(() => undefined), limit]).finally(() => clearTimeout(timer));
}

interface RunState {
  readonly children: Set<ChildProcess>;
  timedOut: boolean;
}

function runChild(bin: string, args: readonly string[], state: RunState): Promise<string> {
  if (state.timedOut) return Promise.reject(new SttRunError('timeout'));
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args], { shell: false, env: CHILD_ENV, stdio: ['ignore', 'pipe', 'pipe'] });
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
  });
}

/**
 * 오디오 → 텍스트(정본: TRD §6-3). 임시 디렉터리(0700)에 고정 이름 `in.bin`(본문, 0600)·`in.wav`만 만들고, 성공·실패·타임아웃 모두 finally에서 지운다.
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
    const input = join(dir, 'in.bin');
    const wav = join(dir, 'in.wav');
    // 형식과 무관하게 본문을 파일로 쓴다(파이프 입력은 moov가 끝인 MP4를 해석하지 못한다). 'wx' = 이미 있으면 실패.
    await writeFile(input, audio, { mode: 0o600, flag: 'wx' });
    await runChild(config.ffmpegBin, ffmpegArgs(demuxer, input, wav), state);
    return normalizeTranscript(await runChild(config.whisperBin, whisperArgs(config, wav, vad), state));
  })();
  work.catch(() => undefined);
  try {
    return await Promise.race([work, deadline]);
  } finally {
    deadlineSignal.removeEventListener('abort', onAbort);
    killAll();
    // 자식이 SIGKILL 직후 아직 파일을 쓰고 있을 수 있다: close(최대 1초)를 기다린 뒤 지우고, 경합으로 남는 ENOTEMPTY는 재시도한다.
    await waitForChildren(state.children, CHILD_CLOSE_WAIT_MS);
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
