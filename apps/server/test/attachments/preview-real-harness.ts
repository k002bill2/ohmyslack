import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { PreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { createDockerConverter, dockerRunArgs, type ConversionResult, type PreviewFilter, type SpawnFn } from '../../src/modules/attachments/preview-worker.js';

/**
 * 실변환 실측(`PREVIEW_REAL=1`) 공용 도우미 — Office(S3)·HWP·HTML(S4) 실측 파일이 같은 운영 변환기·같은 `docker run` 플래그로 잰다.
 */
export function summary(result: ConversionResult): { status: string; pageCount: number | null; truncated: boolean | null } {
  if (result.kind === 'ready') return { status: 'ready', pageCount: result.pages.length, truncated: result.truncated };
  if (result.kind === 'failed') return { status: result.code, pageCount: null, truncated: null };
  if (result.kind === 'html') return { status: 'html', pageCount: null, truncated: result.truncated };
  return { status: result.kind, pageCount: null, truncated: null };
}

/** ustar 머리를 걸으며 p-*.png 항목 크기만 모은다(파서 상한과 무관한 실측용). */
export function tarPageSizes(tar: Buffer): number[] {
  const sizes: number[] = [];
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString('latin1').replace(/\0.*$/s, '');
    const size = Number.parseInt(header.subarray(124, 136).toString('latin1').replace(/\0.*$/s, '').trim(), 8);
    if (name.startsWith('p-')) sizes.push(size);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return sizes;
}

export interface Measured {
  readonly result: ConversionResult;
  readonly ms: number;
  readonly maxPageBytes: number;
}

/** 운영 변환기(createDockerConverter) 그대로 1건 — run stdout을 옆에서 받아 쪽당 PNG 크기도 잰다. */
export async function measure(config: PreviewConfig, bytes: Buffer, filter: PreviewFilter, signal: AbortSignal = new AbortController().signal): Promise<Measured> {
  const raw: Buffer[] = [];
  const tee = ((command, args, options) => {
    const child = nodeSpawn(command, [...args], options);
    if (args[0] === 'run') child.stdout?.on('data', (chunk: Buffer) => raw.push(chunk));
    return child;
  }) as SpawnFn;
  const started = performance.now();
  const result = await createDockerConverter(config, { spawn: tee })({ bytes, filter }, signal);
  return { result, ms: Math.round(performance.now() - started), maxPageBytes: Math.max(0, ...tarPageSizes(Buffer.concat(raw))) };
}

/**
 * 운영과 같은 `docker run` 플래그(dockerRunArgs 그대로)로 이미지 안에서 셸 한 줄을 돌린다 — 컨테이너 안 표식 파일·네트워크 장치처럼
 * 운영 출력(tar)에 실리지 않는 것을 보기 위한 실측 전용 경로. 입력 폴더에는 in.bin(+ 선택 파일)만 둔다.
 */
export async function inContainer(config: PreviewConfig, image: string, files: Readonly<Record<string, Buffer | string>>, script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ohmyslack-preview-'));
  try {
    const inDir = join(dir, 'in');
    await mkdir(inDir, { mode: 0o755 });
    for (const [name, data] of Object.entries(files)) {
      await mkdir(join(inDir, name, '..'), { recursive: true, mode: 0o755 });
      await writeFile(join(inDir, name), data, { mode: 0o644 });
    }
    await chmod(dir, 0o755);
    const name = `ohmyslack-preview-${randomBytes(16).toString('hex')}`;
    const base = dockerRunArgs({ name, inputDir: inDir, image, filter: 'docx' });
    // 진입점을 명시한다 — 대조 이미지(스파이크)는 ENTRYPOINT가 따로 있다(S3 이미지는 ENTRYPOINT [] 라 같은 동작).
    const at = base.indexOf(image);
    const args = [...base.slice(0, at), '--entrypoint', 'timeout', image, '-s', 'KILL', '60', 'sh', '-c', script];
    try {
      return execFileSync(config.dockerBin, args, { encoding: 'utf8', timeout: 90_000 }).trim();
    } catch (error) {
      const out = (error as { readonly stdout?: unknown }).stdout;
      return typeof out === 'string' ? out.trim() : '';
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function leftovers(config: PreviewConfig): string[] {
  return execFileSync(config.dockerBin, ['ps', '-a', '--filter', 'name=ohmyslack-preview-', '--format', '{{.Names}}'], { encoding: 'utf8' }).split('\n').filter(Boolean);
}
