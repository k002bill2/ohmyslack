import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/modules/auth/password.js';
import { SESSION_COOKIE } from '../../src/modules/auth/guards.js';
import { loadSttConfig } from '../../src/modules/stt/index.js';
import { meResponseSchema, sttTranscriptResponseSchema } from '../../src/shared.js';
import { createMemoryAuthStore, HOST, login, ORIGIN, sessionCookie, testApp } from '../support/auth-app.js';

const run = promisify(execFile);

/** MP4 최상위 원자 순서(ftyp·mdat·moov …). non-faststart 확인용. */
function topAtoms(bytes: Buffer): string[] {
  const names: string[] = [];
  let at = 0;
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32BE(at);
    names.push(bytes.toString('latin1', at + 4, at + 8));
    if (size < 8) break;
    at += size;
  }
  return names;
}

/** 실제 로컬 whisper.cpp·ffmpeg(코드 기본 경로). STT_REAL=1일 때만(CI 제외). 입력 오디오는 테스트 안에서 ffmpeg로 생성한다. */
describe.skipIf(process.env['STT_REAL'] !== '1')('FR-MSG-13 real local whisper (STT_REAL=1)', () => {
  const config = loadSttConfig(process.env);
  let dir = '';
  let app: FastifyInstance;
  let headers: Record<string, string> = {};

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'stt-real-'));
    const secret = randomBytes(18).toString('base64url');
    const store = createMemoryAuthStore();
    const id = '33333333-3333-4333-8333-333333333333';
    store.users.set(id, { id, emailNorm: 'real@ohmy.test', displayName: 'R', kind: 'human', passwordHash: await hashPassword(secret), status: 'active', role: 'member' });
    app = testApp({ authStore: store, stt: config });
    const res = await login(app, 'real@ohmy.test', secret);
    const csrf = meResponseSchema.parse(res.json()).csrf_token;
    headers = { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${sessionCookie(res) ?? ''}`, 'x-csrf-token': csrf };
  });

  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function generate(name: string, seconds: number, codecArgs: readonly string[]): Promise<Buffer> {
    const out = join(dir, name);
    await run(config.ffmpegBin, ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, ...codecArgs, out]);
    return readFile(out);
  }

  async function transcribeAs(label: string, contentType: string, payload: Buffer): Promise<{ status: number; text: string | undefined }> {
    const started = Date.now();
    const out = await app.inject({ method: 'POST', url: '/api/stt', headers: { ...headers, 'content-type': contentType }, payload });
    const text = out.statusCode === 200 ? sttTranscriptResponseSchema.parse(out.json()).text : undefined;
    process.stdout.write(`STT_REAL ${label}: status=${out.statusCode} bytes=${payload.length} chars=${text?.length ?? '-'} elapsed_ms=${Date.now() - started}\n`);
    return { status: out.statusCode, text };
  }

  it('생성한 2초 사인파 m4a → 200 + 빈 문자열(VAD가 비발화 환각을 막는다)', async () => {
    const m4a = await generate('in.m4a', 2, ['-c:a', 'aac']);
    expect(await transcribeAs('m4a-2s', 'audio/mp4', m4a)).toEqual({ status: 200, text: '' });
  }, 60_000);

  it('moov가 파일 끝인 9초 이상 non-faststart m4a(iOS Safari 녹음 형태) → 200', async () => {
    const m4a = await generate('late-moov.m4a', 10, ['-c:a', 'aac', '-f', 'mp4']);
    const atoms = topAtoms(m4a);
    expect(atoms.indexOf('moov')).toBeGreaterThan(atoms.indexOf('mdat'));
    expect(atoms.indexOf('mdat')).toBeGreaterThan(-1);
    expect((await transcribeAs('m4a-10s-moov-last', 'audio/mp4', m4a)).status).toBe(200);
  }, 60_000);

  it.each([
    ['webm/opus', 'a.webm', 'audio/webm;codecs=opus', ['-c:a', 'libopus']],
    ['ogg/opus', 'a.ogg', 'audio/ogg', ['-c:a', 'libopus']],
    ['wav/pcm_s16le', 'a.wav', 'audio/wav', ['-c:a', 'pcm_s16le']],
    ['mp3', 'a.mp3', 'audio/mpeg', ['-c:a', 'libmp3lame']],
    ['aac/adts', 'a.aac', 'audio/aac', ['-c:a', 'aac', '-f', 'adts']],
  ] as const)('%s → 200 (코덱 화이트리스트 안)', async (label, name, contentType, codecArgs) => {
    const audio = await generate(name, 2, codecArgs);
    expect((await transcribeAs(label, contentType, audio)).status).toBe(200);
  }, 60_000);
});
