import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { PREVIEW_INNER_TIMEOUT_MS, PREVIEW_KILL_GRACE_MS, PREVIEW_OUTPUT_MAX_BYTES, PREVIEW_STDERR_MAX_BYTES } from '../../shared.js';
import { dockerBinUsable, PREVIEW_STALE_DIR_MS, type PreviewConfig } from './preview-config.js';
import { parseConverterOutput, type PreviewPage } from './preview-output.js';

/**
 * 격리 변환 워커(정본: TRD §6-1-2 (3) R3.20, ADR-005 §2-2, DEV_DESIGN 6-8-1·B10). 서버에서 `docker`를 부르는 곳은 이 파일 하나뿐이다.
 * 사용자 입력(파일명·MIME 문자열·ID)은 인자·경로·컨테이너 이름에 들어가지 않는다 — 인자는 고정 배열 + 서버가 만든 임시 경로·CSPRNG 이름.
 */
export type ConversionResult =
  | { readonly kind: 'ready'; readonly pages: readonly PreviewPage[]; readonly truncated: boolean }
  | { readonly kind: 'failed'; readonly code: 'encrypted' | 'conversion_failed' }
  /** 실행 마감(호스트 타이머) 또는 컨테이너 안 보조 마감(rc 137 + 유효 tar 없음)으로 끝남 — 10분 메모리 기억 대상. */
  | { readonly kind: 'timeout' }
  /** docker를 띄우지 못함(실행 파일·데몬·이미지 없음). 캐시하지 않는다. */
  | { readonly kind: 'unavailable' };

/** 서버가 판정 MIME에서 정한 고정 필터 이름(S2 = PDF만). */
export type PreviewFilter = 'pdf';

export interface ConversionInput {
  readonly bytes: Buffer;
  readonly filter: PreviewFilter;
}

/** `signal` = 실행 마감(슬롯 획득부터 PREVIEW_DEADLINE_MS). 중단되면 `docker kill` 후 timeout. */
export type PreviewConverter = (input: ConversionInput, signal: AbortSignal) => Promise<ConversionResult>;

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

export interface WorkerDeps {
  readonly spawn?: SpawnFn;
  /** 컨테이너 이름(테스트 고정용). 기본 CSPRNG 16바이트 hex. */
  readonly name?: () => string;
  /** `docker kill` 무응답 대기 상한(기본 PREVIEW_KILL_GRACE_MS). */
  readonly killGraceMs?: number;
}

/** 자식 env allowlist(SEC F-04): PATH 고정값 + HOME(Docker CLI 컨텍스트)만. 서버 env(DATABASE_URL 등)를 물려주지 않는다. */
export function childEnv(home: string = homedir()): Readonly<Record<string, string>> {
  return Object.freeze({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home });
}

/** bind 경로 허용 문자(`--mount` CSV 문법 보호). 통과하지 못하면 실행 0. */
const SAFE_BIND_PATH = /^[A-Za-z0-9/_.-]+$/;
const CONTAINER_NAME = /^[0-9a-f]{32}$/;
const TEMP_PREFIX = 'ohmyslack-preview-';

export class PreviewArgsError extends Error {
  override readonly name = 'PreviewArgsError';
}

/**
 * `docker run` 고정 인자(TRD §6-1-2 (3) 실행 줄 + `--pull never`: 이미지가 없을 때 레지스트리 조회 0).
 * 금지 플래그(`-e`/`--env*`/`--privileged`/`-v`/`--volume`/`--device`/`--cap-add`/seccomp 해제·docker.sock bind)는 만들지 않는다.
 */
export function dockerRunArgs(input: { readonly name: string; readonly inputDir: string; readonly image: string; readonly filter: PreviewFilter }): readonly string[] {
  if (!SAFE_BIND_PATH.test(input.inputDir) || input.inputDir.includes('..')) throw new PreviewArgsError('bind_path');
  if (!CONTAINER_NAME.test(input.name)) throw new PreviewArgsError('name');
  return Object.freeze([
    'run', '--rm', '--pull', 'never',
    '--network', 'none',
    '--read-only',
    '--tmpfs', '/work:rw,size=512m,mode=1777',
    '--tmpfs', '/tmp:rw,size=64m,mode=1777',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', '256',
    '--memory', '1g', '--memory-swap', '1g',
    '--cpus', '2',
    '--user', '10001:10001',
    '--name', input.name,
    '--mount', `type=bind,src=${input.inputDir},dst=/in,readonly`,
    input.image,
    'timeout', '-s', 'KILL', String(PREVIEW_INNER_TIMEOUT_MS / 1000),
    '/opt/docconv/preview.sh', input.filter,
  ]);
}

const randomName = (): string => randomBytes(16).toString('hex');

interface RunOutcome {
  readonly code: number | null;
  readonly stdout: Buffer;
  readonly overflow: boolean;
  readonly spawnFailed: boolean;
}

/** docker CLI 종료 코드 중 「docker 자체를 쓸 수 없음」(데몬·이미지·실행 실패). 변환 실패로 캐시하지 않는다. */
const DOCKER_UNAVAILABLE_CODES: ReadonlySet<number> = new Set([125, 126, 127]);
/** 컨테이너 안 보조 마감(`timeout -s KILL`)이 끝낸 종료 코드(128 + SIGKILL). */
const INNER_TIMEOUT_CODE = 137;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });
}

/** `docker kill <이름>`. 끝나거나 grace가 지나면 resolve(실패·무응답이어도 슬롯을 묶지 않는다). */
function killContainer(spawn: SpawnFn, config: PreviewConfig, name: string, graceMs: number): Promise<void> {
  const done = new Promise<void>((resolve) => {
    try {
      const child = spawn(config.dockerBin, ['kill', name], { shell: false, env: childEnv(), stdio: 'ignore' });
      child.once('error', () => resolve());
      child.once('close', () => resolve());
    } catch {
      resolve();
    }
  });
  return Promise.race([done, delay(graceMs)]);
}

function runDocker(spawn: SpawnFn, config: PreviewConfig, args: readonly string[], onOverflow: () => void): { child?: ChildProcess; done: Promise<RunOutcome> } {
  let child: ChildProcess;
  try {
    child = spawn(config.dockerBin, [...args], { shell: false, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    return { done: Promise.resolve({ code: null, stdout: Buffer.alloc(0), overflow: false, spawnFailed: true }) };
  }
  const done = new Promise<RunOutcome>((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let overflow = false;
    let errSize = 0;
    child.stdout?.on('data', (chunk: Buffer) => {
      if (overflow) return;
      size += chunk.length;
      if (size > PREVIEW_OUTPUT_MAX_BYTES) {
        overflow = true;
        chunks.length = 0;
        onOverflow();
        return;
      }
      chunks.push(chunk);
    });
    // stderr는 상한까지만 세고 버린다(원문을 응답·로그에 싣지 않는다, B6). 넘친 뒤에도 파이프가 막히지 않게 계속 읽는다.
    child.stderr?.on('data', (chunk: Buffer) => {
      errSize = Math.min(PREVIEW_STDERR_MAX_BYTES, errSize + chunk.length);
    });
    child.once('error', () => resolve({ code: null, stdout: Buffer.alloc(0), overflow, spawnFailed: true }));
    child.once('close', (code) => resolve({ code, stdout: Buffer.concat(chunks), overflow, spawnFailed: false }));
  });
  return { child, done };
}

function toResult(run: RunOutcome): ConversionResult {
  if (run.spawnFailed || (run.code !== null && DOCKER_UNAVAILABLE_CODES.has(run.code))) return { kind: 'unavailable' };
  if (run.overflow) return { kind: 'failed', code: 'conversion_failed' };
  if (run.code === INNER_TIMEOUT_CODE) {
    // 보조 마감으로 끝났는데 유효한 tar가 없으면 실행 마감과 같은 일시 상태(저장 0·10분 기억·504, TRD §6-1-2 (3)·(5)).
    const parsed = parseConverterOutput(run.stdout);
    return parsed.kind === 'failed' && parsed.code === 'conversion_failed' ? { kind: 'timeout' } : parsed;
  }
  if (run.code !== 0) return { kind: 'failed', code: 'conversion_failed' };
  return parseConverterOutput(run.stdout);
}

/** 실패하면(ENOSPC 등) 만든 디렉터리를 지우고 다시 던진다 — 원본 일부 사본이 기동 시 정리까지 남지 않게(review P3-3). */
async function prepareInput(root: string, bytes: Buffer): Promise<string> {
  const dir = await mkdtemp(join(root, TEMP_PREFIX));
  try {
    await chmod(dir, 0o700);
    await mkdir(join(dir, 'in'), { mode: 0o700 });
    await writeFile(join(dir, 'in', 'in.bin'), bytes, { mode: 0o600, flag: 'wx' });
    return dir;
  } catch (error) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    throw error;
  }
}

/**
 * 변환 1건. 임시 디렉터리(0700) 아래 `in/in.bin`(0600)만 두고 `in/`을 읽기 전용 bind로 넘긴다(호스트 쓰기 bind 0).
 * 실행 마감(signal)이면 `docker kill` → 최대 grace 대기 → timeout. stdout 상한 초과면 즉시 kill → conversion_failed.
 * 성공·실패·마감 모두 finally에서 컨테이너 kill(이미 끝났으면 무해) → 임시 디렉터리 재귀 삭제.
 */
export function createDockerConverter(config: PreviewConfig, deps: WorkerDeps = {}): PreviewConverter {
  const spawn = deps.spawn ?? (nodeSpawn as SpawnFn);
  const graceMs = deps.killGraceMs ?? PREVIEW_KILL_GRACE_MS;
  return async (input, signal) => {
    if (!dockerBinUsable(config)) return { kind: 'unavailable' };
    if (signal.aborted) return { kind: 'timeout' };
    const name = (deps.name ?? randomName)();
    const dir = await prepareInput(config.tmpRoot, input.bytes);
    let killed: Promise<void> | undefined;
    const kill = (): Promise<void> => (killed ??= killContainer(spawn, config, name, graceMs));
    let onAbort: () => void = () => undefined;
    try {
      const args = dockerRunArgs({ name, inputDir: join(dir, 'in'), image: config.image, filter: input.filter });
      const run = runDocker(spawn, config, args, () => {
        void kill();
        run.child?.kill('SIGKILL');
      });
      const timedOut = new Promise<ConversionResult>((resolve) => {
        onAbort = () => {
          run.child?.kill('SIGKILL');
          void kill().then(() => resolve({ kind: 'timeout' }));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      });
      return await Promise.race([run.done.then((outcome) => (signal.aborted ? timedOut : toResult(outcome))), timedOut]);
    } catch (error) {
      if (error instanceof PreviewArgsError) return { kind: 'unavailable' };
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
      await kill();
      await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
  };
}

export type ExecCheck = (path: string) => boolean;

const canExecute: ExecCheck = (path) => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * 가용성(서버 시작 시 1회, 호출자가 캐시 — TRD §6-1-2 (3)): 설정 활성 && docker 절대 경로 실행 가능 && `docker image inspect <digest>` 성공.
 * 실패면 `/preview`는 503 `preview_unavailable`(서버 기동은 계속).
 */
export async function probePreviewAvailable(config: PreviewConfig, deps: { readonly spawn?: SpawnFn; readonly canExecute?: ExecCheck; readonly timeoutMs?: number } = {}): Promise<boolean> {
  if (!dockerBinUsable(config) || !(deps.canExecute ?? canExecute)(config.dockerBin)) return false;
  const spawn = deps.spawn ?? (nodeSpawn as SpawnFn);
  const inspected = new Promise<boolean>((resolve) => {
    try {
      const child = spawn(config.dockerBin, ['image', 'inspect', '--format', '{{.Id}}', config.image], { shell: false, env: childEnv(), stdio: 'ignore' });
      child.once('error', () => resolve(false));
      child.once('close', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
  return Promise.race([inspected, delay(deps.timeoutMs ?? 10_000).then(() => false)]);
}

/** 서버 시작 시 남은 `ohmyslack-preview-*`를 지운다(STT sweepSttTempDirs와 같은 조건: 본인 소유·0700·링크 아님·오래된 것만). */
export async function sweepPreviewTempDirs(root: string = tmpdir(), now: number = Date.now()): Promise<void> {
  const uid = process.getuid?.();
  const names = await readdir(root).catch(() => [] as string[]);
  for (const name of names) {
    if (!name.startsWith(TEMP_PREFIX)) continue;
    const path = join(root, name);
    const info = await lstat(path).catch(() => undefined);
    if (info === undefined || !info.isDirectory() || info.isSymbolicLink()) continue;
    if (uid !== undefined && info.uid !== uid) continue;
    if ((info.mode & 0o777) !== 0o700 || now - info.mtimeMs < PREVIEW_STALE_DIR_MS) continue;
    await rm(path, { recursive: true, force: true }).catch(() => undefined);
  }
}
