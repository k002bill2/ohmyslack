import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PREVIEW_INNER_TIMEOUT_MS,
  PREVIEW_KILL_GRACE_MS,
  PREVIEW_MAX_EDGE_PX,
  PREVIEW_OUTPUT_MAX_BYTES,
  PREVIEW_SNAPSHOT_MAX_EDGE_PX,
  PREVIEW_STDERR_MAX_BYTES,
} from '../../shared.js';
import { dockerBinUsable, PREVIEW_STALE_DIR_MS, type PreviewConfig } from './preview-config.js';
import { parseConverterOutput, parseSanitizerOutput, type PreviewPage } from './preview-output.js';

/**
 * 격리 변환 워커(정본: TRD §6-1-2 (3) R3.20, ADR-005 §2-2, DEV_DESIGN 6-8-1·B10). 서버에서 `docker`를 부르는 곳은 이 파일 하나뿐이다.
 * 사용자 입력(파일명·MIME 문자열·ID)은 인자·경로·컨테이너 이름에 들어가지 않는다 — 인자는 고정 배열 + 서버가 만든 임시 경로·CSPRNG 이름.
 */
export type ConversionResult =
  | { readonly kind: 'ready'; readonly pages: readonly PreviewPage[]; readonly truncated: boolean }
  /** `sanitize-html` 필터의 정화 HTML(UTF-8, ≤ PREVIEW_HTML_OUTPUT_MAX_BYTES). 서버는 내용을 파싱하지 않는다. */
  | { readonly kind: 'html'; readonly html: Buffer }
  | { readonly kind: 'failed'; readonly code: 'encrypted' | 'conversion_failed' }
  /** 실행 마감(호스트 타이머) 또는 컨테이너 안 보조 마감(rc 137 + 유효 tar 없음)으로 끝남 — 10분 메모리 기억 대상. */
  | { readonly kind: 'timeout' }
  /** docker를 띄우지 못함(실행 파일·데몬·이미지 없음). 캐시하지 않는다. */
  | { readonly kind: 'unavailable' };

/**
 * 서버가 판정 MIME에서 정한 고정 필터 이름(= docker/docconv/preview.sh 화이트리스트, TRD §6-1-2 (1)·(3)). S2 PDF + S3 Office(문서 9종 중 Office)
 * + S4 HWP·HWPX(H2Orestart) → PNG 페이지, `sanitize-html` → HTML 허용 목록 정화(ADR-005 §7 D1 원안 복귀), `html-snap` → 저장된 정화 HTML을
 * Chromium으로 인쇄한 PNG 페이지(좁은 화면 「전체 보기」 전용, ADR-005 §7 D1-a — 입력은 정화본만).
 * 이 목록 밖 이름은 컨테이너 인자로 만들지 않는다.
 */
export const PREVIEW_FILTERS = Object.freeze(['pdf', 'docx', 'docm', 'doc', 'xlsx', 'xlsm', 'xls', 'pptx', 'pptm', 'ppt', 'hwp', 'hwpx', 'sanitize-html', 'html-snap'] as const);
export type PreviewFilter = (typeof PREVIEW_FILTERS)[number];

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

/**
 * 자식 env allowlist(SEC F-04·R-2): PATH 고정값 + HOME·DOCKER_CONFIG = 서버가 만든 빈 0700 디렉터리. 서버 env(DATABASE_URL 등)와
 * 사용자 `~/.docker/config.json`(proxies → 컨테이너 env 주입, currentContext → 다른 데몬)을 물려주지 않는다 — CLI는 기본 컨텍스트
 * (`/var/run/docker.sock`)로 붙는다. 검사·실행·kill·rm·정리 모두 같은 형태의 env를 쓴다.
 */
export function childEnv(home: string): Readonly<Record<string, string>> {
  return Object.freeze({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, DOCKER_CONFIG: home });
}

/** bind 경로 허용 문자(`--mount` CSV 문법 보호). 통과하지 못하면 실행 0. */
const SAFE_BIND_PATH = /^[A-Za-z0-9/_.-]+$/;
/** 컨테이너 이름 = 고정 접두 + CSPRNG 16바이트 hex. 접두에 hex가 아닌 글자가 있어 컨테이너 ID 접두로 해석될 수 없다(SEC R-4). */
const CONTAINER_PREFIX = 'ohmyslack-preview-';
const CONTAINER_NAME = /^ohmyslack-preview-[0-9a-f]{32}$/;
const TEMP_PREFIX = 'ohmyslack-preview-';

/** 이 워커가 만든 컨테이너 이름인지(전체 일치). 정리는 이 판정을 통과한 이름만 지운다 — 공용 인프라 컨테이너는 매치되지 않는다. */
export function isPreviewContainerName(name: string): boolean {
  return CONTAINER_NAME.test(name);
}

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
  if (!(PREVIEW_FILTERS as readonly string[]).includes(input.filter)) throw new PreviewArgsError('filter');
  return Object.freeze([
    'run', '--rm', '--pull', 'never',
    '--network', 'none',
    '--read-only',
    // 렌더 결과(stdout tar)·stderr를 데몬 로그(VM 디스크)에 남기지 않는다(SEC-03). attach stdout은 로그 드라이버와 별개다.
    '--log-driver', 'none',
    // tmpfs 옵션 명시(R-5): 실행·setuid·장치 파일 0. mode 1777 = 컨테이너 uid 10001이 쓸 수 있게.
    '--tmpfs', '/work:rw,noexec,nosuid,nodev,size=512m,mode=1777',
    '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777',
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

const randomName = (): string => CONTAINER_PREFIX + randomBytes(16).toString('hex');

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

/** 짧은 docker 명령(`kill`·`rm -f`). 끝나거나 grace가 지나면 resolve(실패·무응답이어도 슬롯을 묶지 않는다). */
function dockerQuick(spawn: SpawnFn, config: PreviewConfig, env: Readonly<Record<string, string>>, args: readonly string[], graceMs: number): Promise<void> {
  const done = new Promise<void>((resolve) => {
    try {
      const child = spawn(config.dockerBin, [...args], { shell: false, env, stdio: 'ignore' });
      child.once('error', () => resolve());
      child.once('close', () => resolve());
    } catch {
      resolve();
    }
  });
  return Promise.race([done, delay(graceMs)]);
}

function runDocker(
  spawn: SpawnFn,
  config: PreviewConfig,
  env: Readonly<Record<string, string>>,
  args: readonly string[],
  onOverflow: () => void,
): { child?: ChildProcess; done: Promise<RunOutcome> } {
  let child: ChildProcess;
  try {
    child = spawn(config.dockerBin, [...args], { shell: false, env, stdio: ['ignore', 'pipe', 'pipe'] });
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

/** 필터별 stdout tar 판정: `sanitize-html`은 info + index.html, 그 밖(`html-snap` 포함)은 info + p-<n>.png. 쪽 긴 변 상한은 `html-snap`만 스냅샷 값. */
function parseOutput(filter: PreviewFilter, stdout: Buffer): ConversionResult {
  if (filter === 'sanitize-html') return parseSanitizerOutput(stdout);
  return parseConverterOutput(stdout, filter === 'html-snap' ? PREVIEW_SNAPSHOT_MAX_EDGE_PX : PREVIEW_MAX_EDGE_PX);
}

function toResult(run: RunOutcome, filter: PreviewFilter): ConversionResult {
  if (run.spawnFailed || (run.code !== null && DOCKER_UNAVAILABLE_CODES.has(run.code))) return { kind: 'unavailable' };
  if (run.overflow) return { kind: 'failed', code: 'conversion_failed' };
  if (run.code === INNER_TIMEOUT_CODE) {
    // 보조 마감으로 끝났는데 유효한 tar가 없으면 실행 마감과 같은 일시 상태(저장 0·10분 기억·504, TRD §6-1-2 (3)·(5)).
    const parsed = parseOutput(filter, run.stdout);
    return parsed.kind === 'failed' && parsed.code === 'conversion_failed' ? { kind: 'timeout' } : parsed;
  }
  if (run.code !== 0) return { kind: 'failed', code: 'conversion_failed' };
  return parseOutput(filter, run.stdout);
}

/** 실패하면(ENOSPC 등) 만든 디렉터리를 지우고 다시 던진다 — 원본 일부 사본이 기동 시 정리까지 남지 않게(review P3-3). */
async function prepareInput(root: string, bytes: Buffer): Promise<string> {
  const dir = await mkdtemp(join(root, TEMP_PREFIX));
  try {
    await chmod(dir, 0o700);
    await mkdir(join(dir, 'in'), { mode: 0o700 });
    await mkdir(join(dir, 'home'), { mode: 0o700 });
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
 * 마감·상한 초과는 kill 뒤 `docker rm -f <이름>`(create 뒤 start 전에 끊겨 `--rm`이 듣지 않는 Created 잔여 제거, SEC R-4).
 * 성공·실패·마감 모두 finally에서 컨테이너 kill(이미 끝났으면 무해) → 임시 디렉터리 재귀 삭제. docker CLI env의 HOME은 `<임시>/home`(빈 디렉터리).
 */
export function createDockerConverter(config: PreviewConfig, deps: WorkerDeps = {}): PreviewConverter {
  const spawn = deps.spawn ?? (nodeSpawn as SpawnFn);
  const graceMs = deps.killGraceMs ?? PREVIEW_KILL_GRACE_MS;
  return async (input, signal) => {
    if (!dockerBinUsable(config)) return { kind: 'unavailable' };
    if (signal.aborted) return { kind: 'timeout' };
    const name = (deps.name ?? randomName)();
    const dir = await prepareInput(config.tmpRoot, input.bytes);
    const env = childEnv(join(dir, 'home'));
    let killed: Promise<void> | undefined;
    let removed: Promise<void> | undefined;
    const kill = (): Promise<void> => (killed ??= dockerQuick(spawn, config, env, ['kill', name], graceMs));
    const killAndRemove = (): Promise<void> => (removed ??= kill().then(() => dockerQuick(spawn, config, env, ['rm', '-f', name], graceMs)));
    let onAbort: () => void = () => undefined;
    try {
      const args = dockerRunArgs({ name, inputDir: join(dir, 'in'), image: config.image, filter: input.filter });
      const run = runDocker(spawn, config, env, args, () => {
        void killAndRemove();
        run.child?.kill('SIGKILL');
      });
      const timedOut = new Promise<ConversionResult>((resolve) => {
        onAbort = () => {
          run.child?.kill('SIGKILL');
          void killAndRemove();
          void kill().then(() => resolve({ kind: 'timeout' }));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      });
      return await Promise.race([run.done.then((outcome) => (signal.aborted ? timedOut : toResult(outcome, input.filter))), timedOut]);
    } catch (error) {
      if (error instanceof PreviewArgsError) return { kind: 'unavailable' };
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
      await (removed ?? kill());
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
 * 가용성(서버 시작 시 1회 + false인 동안 요청이 재확인, 간격·합류는 preview-availability.ts — TRD §6-1-2 (3)): 설정 활성 && docker 절대 경로
 * 실행 가능 && `docker image inspect <digest>` 성공. 실패면 `/preview`는 503 `preview_unavailable`(서버 기동은 계속).
 * 시간 초과면 CLI를 SIGKILL로 끝낸다 — 응답 없는 데몬에서 재확인이 되풀이돼도 프로세스가 쌓이지 않는다.
 */
export async function probePreviewAvailable(config: PreviewConfig, deps: { readonly spawn?: SpawnFn; readonly canExecute?: ExecCheck; readonly timeoutMs?: number } = {}): Promise<boolean> {
  if (!dockerBinUsable(config) || !(deps.canExecute ?? canExecute)(config.dockerBin)) return false;
  const spawn = deps.spawn ?? (nodeSpawn as SpawnFn);
  return withScratchHome(config.tmpRoot, false, (env) => {
    let child: ChildProcess | undefined;
    const inspected = new Promise<boolean>((resolve) => {
      try {
        child = spawn(config.dockerBin, ['image', 'inspect', '--format', '{{.Id}}', config.image], { shell: false, env, stdio: 'ignore' });
        child.once('error', () => resolve(false));
        child.once('close', (code) => resolve(code === 0));
      } catch {
        resolve(false);
      }
    });
    const timedOut = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        child?.kill('SIGKILL');
        resolve(false);
      }, deps.timeoutMs ?? PROBE_TIMEOUT_MS);
      timer.unref();
      void inspected.then(() => clearTimeout(timer));
    });
    return Promise.race([inspected, timedOut]);
  });
}

const PROBE_TIMEOUT_MS = 10_000;
const LIST_MAX_BYTES = 64 * 1024;

/** 빈 0700 임시 디렉터리를 HOME·DOCKER_CONFIG로 쓰는 docker 호출(작업 밖: 가용성 검사·시작 시 정리). 끝나면 지운다. 준비 실패면 fallback. */
async function withScratchHome<T>(root: string, fallback: T, work: (env: Readonly<Record<string, string>>) => Promise<T>): Promise<T> {
  let dir: string;
  try {
    dir = await mkdtemp(join(root, TEMP_PREFIX));
    await chmod(dir, 0o700);
  } catch {
    return fallback;
  }
  try {
    return await work(childEnv(dir));
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}

/** `docker ps` 출력(줄 단위)을 상한까지만 읽는다. 실패·무응답이면 빈 목록. */
function listNames(spawn: SpawnFn, config: PreviewConfig, env: Readonly<Record<string, string>>, args: readonly string[], timeoutMs: number): Promise<string[]> {
  const listed = new Promise<string[]>((resolve) => {
    try {
      const child = spawn(config.dockerBin, [...args], { shell: false, env, stdio: ['ignore', 'pipe', 'ignore'] });
      let out = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        if (out.length < LIST_MAX_BYTES) out += chunk.toString('utf8');
      });
      child.once('error', () => resolve([]));
      child.once('close', (code) => resolve(code === 0 ? out.split('\n') : []));
    } catch {
      resolve([]);
    }
  });
  return Promise.race([listed, delay(timeoutMs).then(() => [] as string[])]);
}

/** `docker ps` `{{.CreatedAt}}`(예: `2026-12-09 20:20:13 +0900 KST`) → epoch ms. 형식이 다르면 undefined — 그 컨테이너는 지우지 않는다. */
const CREATED_AT = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.\d+)? ([+-]\d{2})(\d{2})(?: [A-Za-z0-9+-]+)?$/;

function parseCreatedAt(text: string): number | undefined {
  const m = CREATED_AT.exec(text.trim());
  if (m === null) return undefined;
  const ms = Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`);
  return Number.isFinite(ms) ? ms : undefined;
}

/** 목록 한 줄(`이름\t생성 시각`)이 지울 대상인지: 이름 전체 일치 + 생성 후 PREVIEW_STALE_DIR_MS 이상 경과(sec2-01). */
function staleContainerName(line: string, now: number): string | undefined {
  const tab = line.indexOf('\t');
  if (tab < 0) return undefined;
  const name = line.slice(0, tab);
  const created = parseCreatedAt(line.slice(tab + 1));
  if (!isPreviewContainerName(name) || created === undefined || now - created < PREVIEW_STALE_DIR_MS) return undefined;
  return name;
}

/**
 * 남은 미리보기 컨테이너 정리(SEC R-4·sec2-01): 이름 접두 필터 + **실행 중이 아닌 상태만**(created·exited·dead) 목록을 받고, 이름 전체 일치
 * (isPreviewContainerName)이면서 **생성 후 PREVIEW_STALE_DIR_MS 이상 지난 것만** `rm -f` — 같은 데몬을 쓰는 다른 인스턴스(운영 포함)의 create~start
 * 사이·`--rm` 제거 전 컨테이너는 그 나이에 이르지 않는다(임시 디렉터리 정리와 같은 규칙). 생성 시각을 못 읽으면 남긴다. 실패해도 기동은 계속.
 */
export async function sweepPreviewContainers(
  config: PreviewConfig,
  deps: { readonly spawn?: SpawnFn; readonly timeoutMs?: number; readonly graceMs?: number; readonly now?: number } = {},
): Promise<void> {
  if (!dockerBinUsable(config)) return;
  const spawn = deps.spawn ?? (nodeSpawn as SpawnFn);
  const now = deps.now ?? Date.now();
  const args = ['ps', '-a', '--no-trunc', '--filter', `name=${CONTAINER_PREFIX}`, '--filter', 'status=created', '--filter', 'status=exited', '--filter', 'status=dead', '--format', '{{.Names}}\t{{.CreatedAt}}'];
  await withScratchHome(config.tmpRoot, undefined, async (env) => {
    const lines = await listNames(spawn, config, env, args, deps.timeoutMs ?? PROBE_TIMEOUT_MS);
    const names = lines.map((line) => staleContainerName(line, now)).filter((name): name is string => name !== undefined);
    for (const name of names) await dockerQuick(spawn, config, env, ['rm', '-f', name], deps.graceMs ?? PREVIEW_KILL_GRACE_MS);
    return undefined;
  }).catch(() => undefined);
}

/** 잔여 임시 디렉터리 + 잔여 컨테이너 정리(둘 다 PREVIEW_STALE_DIR_MS 나이 규칙). 기동 시 1회 + startPreviewSweeper 주기마다. */
export async function sweepPreviewLeftovers(config: PreviewConfig, now: number = Date.now()): Promise<void> {
  await sweepPreviewTempDirs(config.tmpRoot, now);
  await sweepPreviewContainers(config, { now });
}

/**
 * 주기 정리(QA2 P3): 비정상 종료가 남긴 임시 디렉터리(원본 사본)·컨테이너를 다음 재기동까지 두지 않는다. startRetentionTimer와 같은 모양 —
 * 앞 실행이 끝나지 않았으면 건너뛰고, 타이머는 unref, 반환한 함수로 멈춘다(shutdown).
 */
export function startPreviewSweeper(
  config: PreviewConfig,
  intervalMs: number,
  sweep: (config: PreviewConfig, now: number) => Promise<void> = sweepPreviewLeftovers,
): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    sweep(config, Date.now())
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

/** 남은 `ohmyslack-preview-*`를 지운다(STT sweepSttTempDirs와 같은 조건: 본인 소유·0700·링크 아님·오래된 것만). 기동 시·주기 정리에서 부른다. */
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
