import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREVIEW_MAX_EDGE_PX, PREVIEW_MAX_PAGES, PREVIEW_OUTPUT_MAX_BYTES, PREVIEW_PAGE_MAX_BYTES, PREVIEW_SNAPSHOT_MAX_EDGE_PX } from '../../src/shared.js';
import { loadPreviewConfig, PREVIEW_DOCKER_BIN_DEFAULT, PREVIEW_IMAGE_DIGEST, PREVIEW_STALE_DIR_MS, PREVIEW_SWEEP_INTERVAL_MS, type PreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { parseConverterOutput } from '../../src/modules/attachments/preview-output.js';
import {
  childEnv,
  createDockerConverter,
  dockerRunArgs,
  isPreviewContainerName,
  PREVIEW_FILTERS,
  PreviewArgsError,
  type PreviewFilter,
  probePreviewAvailable,
  startPreviewSweeper,
  sweepPreviewContainers,
  sweepPreviewTempDirs,
  type SpawnFn,
} from '../../src/modules/attachments/preview-worker.js';
import { png } from './att-harness.js';
import { converterOutput, infoOf, tarOf } from './preview-fixtures.js';

/** 가짜 docker: spawn 호출을 기록하고, `run`에는 각본대로 stdout·종료 코드를, `kill`에는 즉시(또는 무응답) close를 돌려준다. */
interface Call {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Record<string, string>;
}

interface FakeChild extends EventEmitter {
  stdout: PassThrough;
  stderr: PassThrough;
  killed: string[];
  kill(signal: string): boolean;
}

function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = [];
  child.kill = (signal: string) => {
    child.killed.push(signal);
    return true;
  };
  return child;
}

type RunScript = (child: FakeChild, call: Call) => void;

function fakeDocker(run: RunScript, opts: { readonly killHangs?: boolean; readonly psOut?: string } = {}): { spawn: SpawnFn; calls: Call[]; children: FakeChild[]; snapshots: { dirMode?: number; fileMode?: number; homeEntries?: number }[] } {
  const calls: Call[] = [];
  const children: FakeChild[] = [];
  const snapshots: { dirMode?: number; fileMode?: number; homeEntries?: number }[] = [];
  const spawn = ((command: string, args: readonly string[], options: { env?: Record<string, string> }) => {
    const call = { command, args: [...args], env: { ...(options.env ?? {}) } };
    calls.push(call);
    const child = fakeChild();
    children.push(child);
    if (args[0] === 'kill' || args[0] === 'rm') {
      if (opts.killHangs !== true) setImmediate(() => child.emit('close', 0));
      return child;
    }
    if (args[0] === 'ps') {
      setImmediate(() => {
        child.stdout.end(opts.psOut ?? '');
        setImmediate(() => child.emit('close', 0));
      });
      return child;
    }
    if (args[0] === 'run') {
      const mount = args[args.indexOf('--mount') + 1] ?? '';
      const src = /src=([^,]+)/.exec(mount)?.[1] ?? '';
      const home = call.env['HOME'] ?? '';
      void Promise.all([stat(dirname(src)), stat(join(src, 'in.bin')), readdir(home).catch(() => ['missing'])]).then(([d, f, h]) =>
        snapshots.push({ dirMode: d.mode & 0o777, fileMode: f.mode & 0o777, homeEntries: h.length }),
      );
      setImmediate(() => run(child, call));
    }
    return child;
  }) as unknown as SpawnFn;
  return { spawn, calls, children, snapshots };
}

const finish = (stdout: Buffer, code = 0): RunScript => (child) => {
  setTimeout(() => {
    child.stdout.end(stdout);
    child.stderr.end('poppler warning: secret-ish stderr\n');
    setImmediate(() => child.emit('close', code));
  }, 5);
};

let root: string;
let config: PreviewConfig;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pvw-'));
  config = { ...loadPreviewConfig({}), tmpRoot: root };
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const NEVER = new AbortController().signal;
const pdf = { bytes: Buffer.from('%PDF-1.4\n,dst=/ --privileged $(touch /tmp/x) ../../etc'), filter: 'pdf' as const };

describe('preview-worker 인자·env(T-01·T-02)', () => {
  it('T-01 docker run 인자는 격리 플래그 전부·무작위 이름·in/ 읽기 전용 bind 하나·digest 이미지이고 금지 플래그는 0이다', async () => {
    const docker = fakeDocker(finish(converterOutput(1)));
    const result = await createDockerConverter(config, { spawn: docker.spawn })(pdf, NEVER);
    expect(result.kind).toBe('ready');
    const run = docker.calls.find((c) => c.args[0] === 'run');
    expect(run?.command).toBe(PREVIEW_DOCKER_BIN_DEFAULT);
    const args = run?.args ?? [];
    const name = args[args.indexOf('--name') + 1] ?? '';
    expect(name).toMatch(/^ohmyslack-preview-[0-9a-f]{32}$/);
    const src = /^type=bind,src=(.+),dst=\/in,readonly$/.exec(args[args.indexOf('--mount') + 1] ?? '')?.[1] ?? '';
    expect(src.startsWith(join(root, 'ohmyslack-preview-'))).toBe(true);
    expect(src.endsWith('/in')).toBe(true);
    // 정확한 스냅샷(이름·임시 경로만 자리표시).
    expect(args.map((a) => a.replace(name, '<name>').replace(src, '<in>'))).toEqual([
      'run', '--rm', '--pull', 'never', '--network', 'none', '--read-only', '--log-driver', 'none',
      '--tmpfs', '/work:rw,noexec,nosuid,nodev,size=512m,mode=1777', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '256',
      '--memory', '1g', '--memory-swap', '1g', '--cpus', '2', '--user', '10001:10001',
      '--name', '<name>', '--mount', 'type=bind,src=<in>,dst=/in,readonly',
      `ohmyslack-docconv@${PREVIEW_IMAGE_DIGEST}`, 'timeout', '-s', 'KILL', '30', '/opt/docconv/preview.sh', 'pdf',
    ]);
    expect(PREVIEW_IMAGE_DIGEST).toMatch(/^sha256:[0-9a-f]{64}$/);
    for (const banned of ['--privileged', '-v', '--volume', '-e', '--env', '--env-file', '--device', '--cap-add', 'seccomp=unconfined']) expect(args).not.toContain(banned);
    expect(args.join(' ')).not.toMatch(/docker\.sock|--env|--volume|--privileged|seccomp=unconfined/);
    expect(args.filter((a) => a === '--mount')).toHaveLength(1);
    // 입력 바이트 안의 인자 흉내(,dst=/·--privileged·$(…))는 인자에 들어가지 않는다 — 인자는 고정 배열이다.
    expect(args.some((a) => a.includes('touch') || a.includes(',dst=/ ') || a.includes('../'))).toBe(false);
    // 두 번 부르면 이름이 다르다(CSPRNG).
    await createDockerConverter(config, { spawn: docker.spawn })(pdf, NEVER);
    const names = docker.calls.filter((c) => c.args[0] === 'run').map((c) => c.args[c.args.indexOf('--name') + 1]);
    expect(new Set(names).size).toBe(2);
  });

  it('T-02 자식 env는 PATH·HOME·DOCKER_CONFIG allowlist뿐이라 DATABASE_URL 카나리아가 없고 docker는 절대 경로 상수로만 부른다', async () => {
    const saved = process.env['DATABASE_URL'];
    process.env['DATABASE_URL'] = 'postgres://canary-preview-worker';
    try {
      const docker = fakeDocker(finish(converterOutput(1)));
      await createDockerConverter(config, { spawn: docker.spawn })(pdf, NEVER);
      for (const call of docker.calls) {
        expect(Object.keys(call.env).sort()).toEqual(['DOCKER_CONFIG', 'HOME', 'PATH']);
        // 사용자 ~/.docker/config.json(proxies·currentContext)을 읽지 않게 HOME·DOCKER_CONFIG는 작업 임시 디렉터리 안의 빈 디렉터리(SEC R-2).
        expect(call.env['HOME']).not.toBe(homedir());
        expect(call.env['DOCKER_CONFIG']).toBe(call.env['HOME']);
        expect(call.env['HOME']?.startsWith(join(root, 'ohmyslack-preview-'))).toBe(true);
        expect(JSON.stringify(call.env)).not.toContain('canary');
        expect(call.command).toBe(PREVIEW_DOCKER_BIN_DEFAULT);
      }
      expect(childEnv('/h')).toEqual({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: '/h', DOCKER_CONFIG: '/h' });
    } finally {
      if (saved === undefined) delete process.env['DATABASE_URL'];
      else process.env['DATABASE_URL'] = saved;
    }
    // 상대 경로 docker(PATH 탐색이 필요한 값)는 사용 불가 — spawn 0.
    const relative = fakeDocker(finish(converterOutput(1)));
    const r = await createDockerConverter({ ...config, dockerBin: 'docker' }, { spawn: relative.spawn })(pdf, NEVER);
    expect(r).toEqual({ kind: 'unavailable' });
    expect(relative.calls).toHaveLength(0);
    expect(loadPreviewConfig({ PREVIEW_DOCKER_BIN: '/nonexistent/docker' }).dockerBin).toBe('/nonexistent/docker');
  });

  it('T-02 bind 경로가 허용 문자 검사를 통과하지 못하면 docker를 실행하지 않고 임시 디렉터리도 남지 않는다', async () => {
    const bad = await mkdtemp(join(root, 'x,dst=y '));
    const docker = fakeDocker(finish(converterOutput(1)));
    const r = await createDockerConverter({ ...config, tmpRoot: bad }, { spawn: docker.spawn })(pdf, NEVER);
    expect(r).toEqual({ kind: 'unavailable' });
    expect(docker.calls.filter((c) => c.args[0] === 'run')).toHaveLength(0);
    const { readdir } = await import('node:fs/promises');
    expect(await readdir(bad)).toEqual([]);
    expect(() => dockerRunArgs({ name: 'a'.repeat(32), inputDir: '/tmp/a b', image: 'x', filter: 'pdf' })).toThrow();
    expect(() => dockerRunArgs({ name: 'NOT-HEX', inputDir: '/tmp/ab', image: 'x', filter: 'pdf' })).toThrow();
  });

  it('S6 고정 필터: PDF + Office(9종 중 Office) + HWP·HWPX + sanitize-html + html-snap 이름만 컨테이너 인자 마지막에 그대로 넘기고, 목록 밖 이름(html 포함 — PNG 렌더 폐기)은 실행 0(preview.sh 화이트리스트와 같은 목록)', () => {
    const name = 'ohmyslack-preview-' + 'a'.repeat(32);
    for (const filter of PREVIEW_FILTERS) {
      const args = dockerRunArgs({ name, inputDir: '/tmp/ab/in', image: 'x', filter });
      expect(args.slice(-2)).toEqual(['/opt/docconv/preview.sh', filter]);
    }
    expect([...PREVIEW_FILTERS]).toEqual(['pdf', 'docx', 'docm', 'doc', 'xlsx', 'xlsm', 'xls', 'pptx', 'pptm', 'ppt', 'hwp', 'hwpx', 'sanitize-html', 'html-snap']);
    for (const bad of ['html', 'htm', 'odt', '', 'pdf ', '../pdf', '--help']) {
      expect(() => dockerRunArgs({ name, inputDir: '/tmp/ab/in', image: 'x', filter: bad as PreviewFilter }), bad).toThrow(PreviewArgsError);
    }
  });

  it('preview.sh case 화이트리스트 = PREVIEW_FILTERS(같은 이름·같은 순서 — 한쪽만 늘면 실패)', async () => {
    const { readFile } = await import('node:fs/promises');
    const script = await readFile(new URL('../../../../docker/docconv/preview.sh', import.meta.url), 'utf8');
    const line = script.split('\n').find((l) => /^\s+pdf \|/.test(l)) ?? '';
    const names = line.replace(/\).*$/, '').split('|').map((s) => s.trim());
    expect(names).toEqual([...PREVIEW_FILTERS]);
  });

  it('입력 준비(쓰기)가 실패해도 임시 디렉터리가 남지 않고 docker를 실행하지 않는다(review P3-3)', async () => {
    const docker = fakeDocker(finish(converterOutput(1)));
    const broken = { bytes: 42 as unknown as Buffer, filter: 'pdf' as const };
    await expect(createDockerConverter(config, { spawn: docker.spawn })(broken, NEVER)).rejects.toThrow();
    expect(docker.calls.filter((c) => c.args[0] === 'run')).toHaveLength(0);
    const { readdir } = await import('node:fs/promises');
    expect(await readdir(root)).toEqual([]);
  });

  it('임시 디렉터리 0700·in.bin 0600으로 만들고 끝나면 지운다', async () => {
    const docker = fakeDocker(finish(converterOutput(2)));
    const r = await createDockerConverter(config, { spawn: docker.spawn })(pdf, NEVER);
    expect(r.kind).toBe('ready');
    expect(docker.snapshots).toEqual([{ dirMode: 0o700, fileMode: 0o600, homeEntries: 0 }]);
    const { readdir } = await import('node:fs/promises');
    expect(await readdir(root)).toEqual([]);
  });
});

describe('preview-worker 성공 판정·출력 불신(T-03·T-04)', () => {
  const run = async (stdout: Buffer, code = 0) => createDockerConverter(config, { spawn: fakeDocker(finish(stdout, code)).spawn })(pdf, NEVER);

  it('성공 판정: 종료 코드 0이어도 PDF 없음·보고 Pages 0이면 conversion_failed, 암호 보고는 encrypted', async () => {
    expect(await run(tarOf([{ name: 'info', data: infoOf('2', 0, 0) }, { name: 'p-1.png', data: png(10, 10) }]))).toEqual({ kind: 'failed', code: 'conversion_failed' });
    expect(await run(tarOf([{ name: 'info', data: infoOf('0') }]))).toEqual({ kind: 'failed', code: 'conversion_failed' });
    expect(await run(tarOf([{ name: 'info', data: infoOf('', 1) }]))).toEqual({ kind: 'failed', code: 'encrypted' });
    expect(await run(tarOf([{ name: 'info', data: infoOf('3') }]))).toEqual({ kind: 'failed', code: 'conversion_failed' });
    // 컨테이너 안 보조 마감(rc 137)에 유효한 tar가 없으면 실행 마감과 같은 timeout(저장 0·10분 기억·504, review P2-1).
    expect(await run(Buffer.alloc(0), 137)).toEqual({ kind: 'timeout' });
    expect(await run(converterOutput(2).subarray(0, 700), 137)).toEqual({ kind: 'timeout' });
    // ★ 137이어도 끝까지 검증을 통과한 tar(끝 블록 포함)는 그 결과를 쓴다. 다른 비정상 종료 코드는 그대로 conversion_failed.
    expect((await run(converterOutput(2), 137)).kind).toBe('ready');
    expect(await run(converterOutput(2), 1)).toEqual({ kind: 'failed', code: 'conversion_failed' });
    expect(await run(Buffer.alloc(0))).toEqual({ kind: 'failed', code: 'conversion_failed' });
    // docker 자체 오류(데몬·이미지 없음 125)는 변환 실패로 캐시하지 않는 unavailable.
    expect(await run(Buffer.alloc(0), 125)).toEqual({ kind: 'unavailable' });
  });

  it('T-03 심볼릭 링크·FIFO·디렉터리·하드 링크·21개·4MiB+1·이름 위반 출력은 작업 전체 conversion_failed이고 FIFO도 1초 안에 끝난다', async () => {
    const info = { name: 'info', data: infoOf('1') };
    const page = { name: 'p-1.png', data: png(10, 10) };
    const cases: Buffer[] = [
      tarOf([info, page, { name: 'p-2.png', type: '2', linkname: '/etc/passwd' }]),
      tarOf([info, page, { name: 'p-2.png', type: '1', linkname: 'p-1.png' }]),
      tarOf([info, page, { name: 'p-2.png', type: '6' }]),
      tarOf([info, { name: 'p-1.png', type: '5' }]),
      tarOf([info, { name: './p-1.png', data: png(10, 10) }]),
      tarOf([info, { name: 'p-001.png', data: png(10, 10) }]),
      tarOf([info, { name: 'q-1.png', data: png(10, 10) }]),
      tarOf([info, { name: 'p-2.png', data: png(10, 10) }]),
      tarOf([info, page, { name: 'p-1.png', data: png(10, 10) }]),
      tarOf([info, { name: 'p-1.png', data: png(10, 10, PREVIEW_PAGE_MAX_BYTES + 1 - 33) }]),
      tarOf([info, ...Array.from({ length: PREVIEW_MAX_PAGES + 1 }, (_, i) => ({ name: `p-${i + 1}.png`, data: png(10, 10) }))]),
      tarOf([info, page]).subarray(0, 700),
      tarOf([{ name: 'p-1.png', data: png(10, 10) }]),
    ];
    for (const [index, tar] of cases.entries()) expect(parseConverterOutput(tar), `case ${index}`).toEqual({ kind: 'failed', code: 'conversion_failed' });
    const started = Date.now();
    expect(await run(cases[2] ?? Buffer.alloc(0))).toEqual({ kind: 'failed', code: 'conversion_failed' });
    expect(Date.now() - started).toBeLessThan(1000);
    // 경계: 정확히 4 MiB 페이지·20쪽은 통과.
    expect(parseConverterOutput(tarOf([info, { name: 'p-1.png', data: png(10, 10, PREVIEW_PAGE_MAX_BYTES - 33) }])).kind).toBe('ready');
    expect(parseConverterOutput(converterOutput(PREVIEW_MAX_PAGES)).kind).toBe('ready');
  });

  it('T-03 stdout 상한을 넘으면 즉시 docker kill·SIGKILL하고 conversion_failed', async () => {
    const docker = fakeDocker((child) => {
      child.stdout.write(Buffer.alloc(PREVIEW_OUTPUT_MAX_BYTES));
      child.stdout.write(Buffer.alloc(1));
      setTimeout(() => child.emit('close', null), 20);
    });
    const r = await createDockerConverter(config, { spawn: docker.spawn })(pdf, NEVER);
    expect(r).toEqual({ kind: 'failed', code: 'conversion_failed' });
    const runChild = docker.children[0];
    expect(runChild?.killed).toContain('SIGKILL');
    const name = docker.calls[0]?.args[docker.calls[0].args.indexOf('--name') + 1];
    expect(docker.calls.some((c) => c.args[0] === 'kill' && c.args[1] === name)).toBe(true);
    // kill 뒤 rm -f <이름>(생성만 되고 시작 전에 끊긴 Created 잔여 제거, SEC R-4).
    const kinds = docker.calls.map((c) => c.args.slice(0, 2).join(' '));
    expect(kinds.indexOf(`rm -f`)).toBeGreaterThan(kinds.indexOf(`kill ${name}`));
    expect(docker.calls.find((c) => c.args[0] === 'rm')?.args).toEqual(['rm', '-f', name]);
  });

  it('T-04 보고 Pages 0·음수·문자열은 실패, 32768은 받은 PNG 수로 자르고 truncated, IHDR 폭·높이는 1..1600', () => {
    for (const reported of ['0', '-1', 'abc', '1.5', ' 2', '02', '']) expect(parseConverterOutput(converterOutput(2, reported)), reported).toEqual({ kind: 'failed', code: 'conversion_failed' });
    const big = parseConverterOutput(converterOutput(2, '32768'));
    expect(big.kind === 'ready' && big.pages.length === 2 && big.truncated).toBe(true);
    const exact = parseConverterOutput(converterOutput(2, '2'));
    expect(exact.kind === 'ready' && !exact.truncated && exact.pages.map((p) => p.pageNo).join() === '1,2').toBe(true);
    for (const size of [{ width: PREVIEW_MAX_EDGE_PX + 1, height: 10 }, { width: 10, height: 0 }, { width: 0, height: 10 }]) {
      expect(parseConverterOutput(converterOutput(1, '1', size))).toEqual({ kind: 'failed', code: 'conversion_failed' });
    }
    const edge = parseConverterOutput(converterOutput(1, '1', { width: PREVIEW_MAX_EDGE_PX, height: PREVIEW_MAX_EDGE_PX }));
    expect(edge.kind === 'ready' && edge.pages[0]?.width === PREVIEW_MAX_EDGE_PX).toBe(true);
    // 서명만 맞고 IHDR이 없으면 통과하지 않는다.
    const fake = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
    expect(parseConverterOutput(tarOf([{ name: 'info', data: infoOf('1') }, { name: 'p-1.png', data: fake }]))).toEqual({ kind: 'failed', code: 'conversion_failed' });
  });
});

describe('preview-worker 마감·가용성', () => {
  it('실행 마감 신호면 docker kill 후 timeout, kill이 무응답이어도 grace 뒤 끝나고 임시 디렉터리는 지운다', async () => {
    const docker = fakeDocker(() => undefined, { killHangs: true });
    const abort = new AbortController();
    const pending = createDockerConverter(config, { spawn: docker.spawn, killGraceMs: 30 })(pdf, abort.signal);
    await new Promise((resolve) => setTimeout(resolve, 20));
    abort.abort();
    expect(await pending).toEqual({ kind: 'timeout' });
    expect(docker.children[0]?.killed).toContain('SIGKILL');
    expect(docker.calls.filter((c) => c.args[0] === 'kill')).toHaveLength(1);
    expect(docker.calls.filter((c) => c.args[0] === 'rm' && c.args[1] === '-f')).toHaveLength(1);
    expect(await readdir(root)).toEqual([]);
  });

  it('이미 지난 마감·spawn 실패·꺼진 설정', async () => {
    const aborted = new AbortController();
    aborted.abort();
    const docker = fakeDocker(finish(converterOutput(1)));
    expect(await createDockerConverter(config, { spawn: docker.spawn })(pdf, aborted.signal)).toEqual({ kind: 'timeout' });
    const throwing = (() => {
      throw new Error('ENOENT');
    }) as unknown as SpawnFn;
    expect(await createDockerConverter(config, { spawn: throwing })(pdf, NEVER)).toEqual({ kind: 'unavailable' });
    const erroring = ((...args: Parameters<SpawnFn>) => {
      const child = fakeChild();
      if (args[1][0] === 'run') setImmediate(() => child.emit('error', new Error('ENOENT')));
      else setImmediate(() => child.emit('close', 0));
      return child;
    }) as unknown as SpawnFn;
    expect(await createDockerConverter(config, { spawn: erroring })(pdf, NEVER)).toEqual({ kind: 'unavailable' });
    expect(await createDockerConverter({ ...config, enabled: false }, { spawn: docker.spawn })(pdf, NEVER)).toEqual({ kind: 'unavailable' });
  });

  it('가용성: 존재하지 않는 docker 경로·꺼진 설정·image inspect 실패는 false, 성공만 true', async () => {
    const ok = fakeDocker(() => undefined);
    const inspectOk = ((...args: Parameters<SpawnFn>) => {
      const child = fakeChild();
      setImmediate(() => child.emit('close', args[1][0] === 'image' ? 0 : 1));
      return child;
    }) as unknown as SpawnFn;
    const inspectFail = ((..._args: Parameters<SpawnFn>) => {
      const child = fakeChild();
      setImmediate(() => child.emit('close', 1));
      return child;
    }) as unknown as SpawnFn;
    expect(await probePreviewAvailable({ ...config, dockerBin: '/nonexistent/docker' })).toBe(false);
    expect(await probePreviewAvailable({ ...config, enabled: false }, { spawn: ok.spawn, canExecute: () => true })).toBe(false);
    expect(await probePreviewAvailable(config, { spawn: inspectFail, canExecute: () => true })).toBe(false);
    expect(await probePreviewAvailable(config, { spawn: inspectOk, canExecute: () => true })).toBe(true);
    expect(await probePreviewAvailable(config, { spawn: fakeDocker(() => undefined).spawn, canExecute: () => true, timeoutMs: 20 })).toBe(false);
  });

  it('가용성: 응답 없는 docker CLI는 시간 초과 때 끝낸다(재확인이 되풀이돼도 프로세스가 쌓이지 않게)', async () => {
    const hung = fakeDocker(() => undefined);
    expect(await probePreviewAvailable(config, { spawn: hung.spawn, canExecute: () => true, timeoutMs: 20 })).toBe(false);
    expect(hung.children.map((child) => child.killed)).toEqual([['SIGKILL']]);
  });

  it('시작 시 잔여 정리: 오래된 0700 ohmyslack-preview-* 만 지운다', async () => {
    const { mkdir, chmod, utimes, readdir } = await import('node:fs/promises');
    const old = join(root, 'ohmyslack-preview-old');
    const fresh = join(root, 'ohmyslack-preview-new');
    const other = join(root, 'other-dir');
    for (const d of [old, fresh, other]) {
      await mkdir(d);
      await chmod(d, 0o700);
    }
    const past = new Date(Date.now() - 10 * 60 * 1000);
    await utimes(old, past, past);
    await utimes(other, past, past);
    await sweepPreviewTempDirs(root);
    expect((await readdir(root)).sort()).toEqual(['ohmyslack-preview-new', 'other-dir']);
  });
});

describe('preview-worker 잔여 컨테이너 정리(SEC R-4)', () => {
  const INFRA = ['shared-postgres', 'shared-redis', 'open-webui', 'image-maker-backend', 'image-maker-frontend', 'youtube-maker-n8n-1'];
  const hex = 'a'.repeat(32);

  it('이름 판정은 고정 접두 + 32hex 전체 일치만 — 공용 인프라·변형 이름은 절대 매치되지 않는다', () => {
    expect(isPreviewContainerName(`ohmyslack-preview-${hex}`)).toBe(true);
    for (const name of [...INFRA, `x-ohmyslack-preview-${hex}`, `ohmyslack-preview-${hex.slice(1)}`, `ohmyslack-preview-${hex.toUpperCase()}`, `ohmyslack-preview-${hex}-x`, `ohmyslack-preview-${hex}\n`, 'ohmyslack-preview-', hex, '']) {
      expect(isPreviewContainerName(name), JSON.stringify(name)).toBe(false);
    }
  });

  /** docker ps `{{.CreatedAt}}` 형식(실측: `2026-12-01 21:42:16 +0900 KST`). */
  const NOW = Date.parse('2026-12-09T20:20:13+09:00');
  const OLD_AT = '2026-12-09 20:10:13 +0900 KST';

  it('시작 시 정리: 실행 중이 아닌(created·exited·dead) 미리보기 컨테이너만 rm -f, 목록에 섞인 다른 이름은 건드리지 않는다', async () => {
    const mine = `ohmyslack-preview-${'0123456789abcdef'.repeat(2)}`;
    const docker = fakeDocker(() => undefined, { psOut: [...INFRA, mine, `x-${mine}`, `${mine}-copy`].map((n) => `${n}\t${OLD_AT}`).join('\n') + '\n' });
    await sweepPreviewContainers(config, { spawn: docker.spawn, now: NOW });
    const ps = docker.calls.find((c) => c.args[0] === 'ps');
    expect(ps?.args).toEqual(['ps', '-a', '--no-trunc', '--filter', 'name=ohmyslack-preview-', '--filter', 'status=created', '--filter', 'status=exited', '--filter', 'status=dead', '--format', '{{.Names}}\t{{.CreatedAt}}']);
    expect(docker.calls.filter((c) => c.args[0] === 'rm').map((c) => c.args)).toEqual([['rm', '-f', mine]]);
    for (const call of docker.calls) expect(Object.keys(call.env).sort()).toEqual(['DOCKER_CONFIG', 'HOME', 'PATH']);
    expect(await readdir(root)).toEqual([]);
    // 꺼진 설정이면 docker를 부르지 않는다.
    const off = fakeDocker(() => undefined, { psOut: mine });
    await sweepPreviewContainers({ ...config, enabled: false }, { spawn: off.spawn });
    expect(off.calls).toHaveLength(0);
  });

  it('sec2-01: 생성 후 PREVIEW_STALE_DIR_MS 이상 지난 것만 지운다 — 방금 created된 것(다른 인스턴스의 create~start 사이)·시각을 못 읽은 것은 남긴다', async () => {
    const name = (c: string) => `ohmyslack-preview-${c.repeat(32)}`;
    const at = (ms: number) => {
      const d = new Date(ms + 9 * 60 * 60 * 1000).toISOString();
      return `${d.slice(0, 10)} ${d.slice(11, 19)} +0900 KST`;
    };
    const lines = [
      `${name('1')}\t${at(NOW - 1000)}`,
      `${name('2')}\t${at(NOW - PREVIEW_STALE_DIR_MS + 1000)}`,
      `${name('3')}\t${at(NOW - PREVIEW_STALE_DIR_MS - 1000)}`,
      `${name('4')}\t${at(NOW - 60 * 60 * 1000)}`,
      `${name('5')}\tnot-a-time`,
      `${name('6')}`,
      `${name('7')}\t2026-12-09 11:10:13 +0000 UTC`,
    ];
    const docker = fakeDocker(() => undefined, { psOut: lines.join('\n') + '\n' });
    await sweepPreviewContainers(config, { spawn: docker.spawn, now: NOW });
    expect(docker.calls.filter((c) => c.args[0] === 'rm').map((c) => c.args[2])).toEqual([name('3'), name('4'), name('7')]);
  });
});

describe('preview-worker 주기 정리(QA2 P3)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('주기마다 잔여 정리를 1회씩 돌리고, 앞 실행이 끝나지 않았으면 건너뛰며, 정지 뒤에는 돌리지 않는다', async () => {
    vi.useFakeTimers();
    const config = loadPreviewConfig({});
    const seen: Array<{ config: PreviewConfig; now: number }> = [];
    let finish: () => void = () => undefined;
    const sweep = (c: PreviewConfig, now: number) => {
      seen.push({ config: c, now });
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    };
    const stop = startPreviewSweeper(config, PREVIEW_SWEEP_INTERVAL_MS, sweep);
    await vi.advanceTimersByTimeAsync(PREVIEW_SWEEP_INTERVAL_MS - 1);
    expect(seen).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.config).toBe(config);
    await vi.advanceTimersByTimeAsync(PREVIEW_SWEEP_INTERVAL_MS);
    expect(seen).toHaveLength(1);
    finish();
    await vi.advanceTimersByTimeAsync(PREVIEW_SWEEP_INTERVAL_MS);
    expect(seen).toHaveLength(2);
    finish();
    stop();
    await vi.advanceTimersByTimeAsync(3 * PREVIEW_SWEEP_INTERVAL_MS);
    expect(seen).toHaveLength(2);
  });

  it('주기는 보존 스위퍼와 같은 5분이다', () => {
    expect(PREVIEW_SWEEP_INTERVAL_MS).toBe(5 * 60 * 1000);
  });
});

describe('preview-worker 스냅샷 쪽 크기 상한(docprev-sharp — html-snap만 PREVIEW_SNAPSHOT_MAX_EDGE_PX)', () => {
  const html = { bytes: Buffer.from('<meta charset="utf-8"><p>x</p>'), filter: 'html-snap' as const };
  const run = async (input: typeof html | typeof pdf, size: { width: number; height: number }) =>
    createDockerConverter(config, { spawn: fakeDocker(finish(converterOutput(1, '1', size))).spawn })(input, NEVER);

  it('html-snap은 1920×2700(DPR 1.5) 쪽을 받고 긴 변 2701은 거절, PDF 경로는 같은 1920×2700을 여전히 거절(1600 유지)', async () => {
    const snap = await run(html, { width: 1920, height: PREVIEW_SNAPSHOT_MAX_EDGE_PX });
    expect(snap.kind === 'ready' && snap.pages[0]?.width === 1920 && snap.pages[0]?.height === PREVIEW_SNAPSHOT_MAX_EDGE_PX).toBe(true);
    expect(await run(html, { width: 1920, height: PREVIEW_SNAPSHOT_MAX_EDGE_PX + 1 })).toEqual({ kind: 'failed', code: 'conversion_failed' });
    expect(await run(pdf, { width: 1920, height: PREVIEW_SNAPSHOT_MAX_EDGE_PX })).toEqual({ kind: 'failed', code: 'conversion_failed' });
    expect(await run(pdf, { width: PREVIEW_MAX_EDGE_PX + 1, height: 10 })).toEqual({ kind: 'failed', code: 'conversion_failed' });
    expect((await run(pdf, { width: 1131, height: PREVIEW_MAX_EDGE_PX })).kind).toBe('ready');
  });

  it('parseConverterOutput 기본 상한은 PREVIEW_MAX_EDGE_PX(1600), 스냅샷 상한은 인자로만 넓힌다', () => {
    const big = converterOutput(1, '1', { width: 1920, height: 2700 });
    expect(parseConverterOutput(big)).toEqual({ kind: 'failed', code: 'conversion_failed' });
    expect(parseConverterOutput(big, PREVIEW_SNAPSHOT_MAX_EDGE_PX).kind).toBe('ready');
  });
});
