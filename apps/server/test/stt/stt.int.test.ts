import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LOG_CANARIES } from '../../../../tools/log-canaries.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { SESSION_COOKIE } from '../../src/modules/auth/guards.js';
import { createOpsLogger } from '../../src/modules/ops/logger.js';
import { loadSttConfig, type SttConfig } from '../../src/modules/stt/index.js';
import { errorResponseSchema, meResponseSchema, STT_MAX_BYTES, sttStatusResponseSchema, sttTranscriptResponseSchema } from '../../src/shared.js';
import { createMemoryAuthStore, HOST, login, ORIGIN, sessionCookie, testApp } from '../support/auth-app.js';

/**
 * FR-MSG-13 서버(TRD §6-3): 가짜 whisper/ffmpeg(`#!/bin/sh` fixture, 테스트마다 임시 생성)로 상태 코드·정리·로그를 고정한다.
 * DB를 쓰지 않는다(메모리 인증 저장소). 실제 whisper는 stt-real.int.test.ts(STT_REAL=1).
 */
const SECRET = randomBytes(18).toString('base64url');
const USER_ID = '22222222-2222-4222-8222-222222222222';
const EMAIL = 'stt@ohmy.test';
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(8)]);
const M4A = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(8)]);

const SCRIPTS: Readonly<Record<string, string>> = {
  // 마지막 인자(wav 경로)에 임시 디렉터리 권한·입력 파일(-i 다음 인자) 권한·이름·바이트 수를 쓴다 → whisper-echo가 그대로 읽어 응답에 싣는다.
  'ffmpeg-ok':
    'prev=""; for a in "$@"; do [ "$prev" = "-i" ] && in="$a"; prev="$a"; out="$a"; done\n' +
    'printf "%s %s %s %s" "$(ls -ld "$(dirname "$out")" | cut -c1-10)" "$(ls -l "$in" | cut -c1-10)" "$(basename "$in")" "$(wc -c < "$in" | tr -d " ")" > "$out"\n',
  'ffmpeg-hang': 'exec sleep 10\n',
  // SIGKILL은 본 프로세스만 죽인다: stdout을 쥔 손자가 0.3초 뒤 임시 디렉터리에 파일을 만든다(정리 경합 재현).
  'ffmpeg-grandchild': 'for a in "$@"; do out="$a"; done\nd="$(dirname "$out")"\n(sleep 0.3; mkdir -p "$d/late"; : > "$d/late/x") &\nexec sleep 10\n',
  // ffmpeg-ok와 같되 기동할 때마다 스크립트 옆 spawns.log에 한 줄을 남긴다(자식 미기동 확인용).
  'ffmpeg-count': 'echo x >> "$(dirname "$0")/spawns.log"\nfor a in "$@"; do out="$a"; done\ncat > /dev/null\necho ok > "$out"\n',
  'whisper-echo': `for a in "$@"; do wav="$a"; done\nprintf ' 안녕 %s ${LOG_CANARIES['body']}\\n' "$(cat "$wav")"\n`,
  'whisper-blank': "echo ' [BLANK_AUDIO]'\n",
  'whisper-slow': 'sleep 1\necho slow\n',
  'whisper-3s': 'sleep 3\necho slow\n',
  'whisper-hang': 'exec sleep 10\n',
  // pid를 남기고, 스크립트 옆 hang 표식이 있으면 멈춘다(연결 종료 중단 확인용).
  'whisper-pid': 'echo $$ > "$(dirname "$0")/whisper.pid"\nif [ -e "$(dirname "$0")/hang" ]; then exec sleep 10; fi\necho ok\n',
  // 결과는 정상으로 내되 임시 디렉터리를 쓰기 금지(0500)로 바꿔 정리(rm)가 실패하게 한다.
  'whisper-lock': 'for a in "$@"; do wav="$a"; done\nchmod 500 "$(dirname "$wav")"\necho locked\n',
  'whisper-fail': `echo '${LOG_CANARIES['credential']} stderr detail' >&2\nexit 1\n`,
};

let binDir = '';
let hash = '';
let tmpRoot = '';
let app: FastifyInstance | undefined;
let logs: string[] = [];
let store: ReturnType<typeof createMemoryAuthStore> | undefined;

beforeAll(async () => {
  hash = await hashPassword(SECRET);
  binDir = await mkdtemp(join(tmpdir(), 'stt-fake-bin-'));
  for (const [name, body] of Object.entries(SCRIPTS)) {
    await writeFile(join(binDir, name), `#!/bin/sh\n${body}`);
    await chmod(join(binDir, name), 0o755);
  }
  await writeFile(join(binDir, 'model.bin'), 'fake model');
});

afterAll(async () => {
  await rm(binDir, { recursive: true, force: true });
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  if (tmpRoot !== '') await rm(tmpRoot, { recursive: true, force: true });
  tmpRoot = '';
});

async function setup(overrides: { whisper?: string; ffmpeg?: string; timeoutMs?: number; modelPath?: string } = {}): Promise<{ token: string; csrf: string }> {
  tmpRoot = await mkdtemp(join(tmpdir(), 'stt-int-root-'));
  const base = loadSttConfig({});
  const config: SttConfig = {
    ...base,
    whisperBin: join(binDir, overrides.whisper ?? 'whisper-echo'),
    ffmpegBin: join(binDir, overrides.ffmpeg ?? 'ffmpeg-ok'),
    modelPath: overrides.modelPath ?? join(binDir, 'model.bin'),
    timeoutMs: overrides.timeoutMs ?? base.timeoutMs,
    tmpRoot,
  };
  store = createMemoryAuthStore();
  store.users.set(USER_ID, { id: USER_ID, emailNorm: EMAIL, displayName: 'S', kind: 'human', passwordHash: hash, status: 'active', role: 'member' });
  logs = [];
  app = testApp({ authStore: store, stt: config, logger: createOpsLogger((line) => logs.push(line)) });
  const res = await login(app, EMAIL, SECRET);
  expect(res.statusCode).toBe(200);
  return { token: sessionCookie(res) ?? '', csrf: meResponseSchema.parse(res.json()).csrf_token };
}

/** 같은 앱에 다른 사람 계정을 만들어 로그인한다(계정별 동시 1 상한과 무관한 동시성 시험용). */
async function otherAccount(n: number): Promise<{ token: string; csrf: string }> {
  const id = `22222222-2222-4222-8222-00000000000${n}`;
  const email = `stt${n}@ohmy.test`;
  store?.users.set(id, { id, emailNorm: email, displayName: 'S', kind: 'human', passwordHash: hash, status: 'active', role: 'member' });
  const res = await login(app as FastifyInstance, email, SECRET);
  expect(res.statusCode).toBe(200);
  return { token: sessionCookie(res) ?? '', csrf: meResponseSchema.parse(res.json()).csrf_token };
}

function post(s: { token: string; csrf: string }, body: Buffer, headers: Record<string, string> = {}) {
  return (app as FastifyInstance).inject({
    method: 'POST',
    url: '/api/stt',
    headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${s.token}`, 'x-csrf-token': s.csrf, 'content-type': 'audio/webm;codecs=opus', ...headers },
    payload: body,
  });
}

function status(s: { token: string }, cookie = `${SESSION_COOKIE}=${s.token}`) {
  return (app as FastifyInstance).inject({ method: 'GET', url: '/api/stt/status', headers: { host: HOST, cookie } });
}

function code(res: { json: () => unknown }): string {
  return errorResponseSchema.parse(res.json()).error.code;
}

async function leftovers(): Promise<string[]> {
  return readdir(tmpRoot);
}

describe('FR-MSG-13 POST /api/stt (fake local engine)', () => {
  it('FR-MSG-13 음성 변환 — 허용 형식만 받아 로컬 엔진 텍스트를 돌려준다', async () => {
    const s = await setup();
    const st = await status(s);
    expect(st.statusCode).toBe(200);
    expect(sttStatusResponseSchema.parse(st.json())).toEqual({ available: true, max_seconds: 60, max_bytes: STT_MAX_BYTES });

    const ok = await post(s, WEBM);
    expect(ok.statusCode).toBe(200);
    // 임시 디렉터리는 0700(drwx------), 본문은 그 안 고정 이름 in.bin(0600, -rw-------)으로 ffmpeg -i에 넘어가고, 텍스트는 앞뒤 공백이 제거돼 돌아온다.
    expect(sttTranscriptResponseSchema.parse(ok.json())).toEqual({ text: `안녕 drwx------ -rw------- in.bin ${WEBM.length} ${LOG_CANARIES['body']}` });
    expect(ok.headers['cache-control']).toBe('no-store');

    const disguised = await post(s, OGG); // 선언 webm, 실제 ogg
    expect([disguised.statusCode, code(disguised)]).toEqual([415, 'stt_unsupported_media']);
    const wrongType = await post(s, WEBM, { 'content-type': 'text/plain' });
    expect([wrongType.statusCode, code(wrongType)]).toEqual([415, 'stt_unsupported_media']);
    const script = await post(s, Buffer.from('#!/bin/sh\necho pwned\n'), { 'content-type': 'audio/mp4' });
    expect([script.statusCode, code(script)]).toEqual([415, 'stt_unsupported_media']);
    const empty = await post(s, Buffer.alloc(0));
    expect([empty.statusCode, code(empty)]).toEqual([400, 'invalid_request']);

    expect(await leftovers()).toEqual([]);
    const dump = logs.join('\n');
    expect(dump).not.toContain(LOG_CANARIES['body']);
    expect(dump).not.toContain('안녕');
    expect(logs.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l['event'] === 'stt_result')).toEqual([
      { event: 'stt_result', byte_size: WEBM.length, duration_ms: expect.any(Number), status_code: 200, error_code: 'ok' },
    ]);
  });

  it('application/octet-stream은 매직 바이트로만 판정 — m4a 200, 스크립트 415', async () => {
    const s = await setup();
    const ok = await post(s, M4A, { 'content-type': 'application/octet-stream' });
    expect(ok.statusCode).toBe(200);
    expect(sttTranscriptResponseSchema.parse(ok.json()).text).toContain('안녕');
    const script = await post(s, Buffer.from('#!/bin/sh\necho pwned\n'), { 'content-type': 'application/octet-stream' });
    expect([script.statusCode, code(script)]).toEqual([415, 'stt_unsupported_media']);
    expect(await leftovers()).toEqual([]);
  });

  it('비발화 토큰만 나오면 빈 문자열', async () => {
    const s = await setup({ whisper: 'whisper-blank' });
    const res = await post(s, WEBM, { 'content-type': 'video/webm' });
    expect([res.statusCode, res.json()]).toEqual([200, { text: '' }]);
  });

  it('미인증 401(상태·변환), 다른 Origin 403, CSRF 없음 403 — 엔진 실행 없음', async () => {
    const s = await setup();
    expect((await status(s, '')).statusCode).toBe(401);
    const unauth = await post(s, WEBM, { cookie: '' });
    expect([unauth.statusCode, code(unauth)]).toEqual([401, 'unauthenticated']);
    const unauthBig = await post(s, Buffer.alloc(STT_MAX_BYTES + 1), { cookie: '' });
    expect(unauthBig.statusCode).toBe(401); // 인증이 크기 판정보다 먼저
    const evil = await post(s, WEBM, { origin: 'https://evil.test' });
    expect([evil.statusCode, code(evil)]).toEqual([403, 'origin_rejected']);
    const noCsrf = await post(s, WEBM, { 'x-csrf-token': '' });
    expect([noCsrf.statusCode, code(noCsrf)]).toEqual([403, 'csrf_rejected']);
    expect(await leftovers()).toEqual([]);
  });

  it('4 MiB 초과 413 stt_too_large', async () => {
    const s = await setup();
    const big = Buffer.concat([WEBM, Buffer.alloc(STT_MAX_BYTES)]);
    const res = await post(s, big);
    expect([res.statusCode, code(res)]).toEqual([413, 'stt_too_large']);
    // 413 뒤 같은 계정의 계정 자리가 반환됐다: 다음 요청 200.
    expect((await post(s, WEBM)).statusCode).toBe(200);
  });

  it('415 직후 같은 계정 후속 요청 200 — 형식 거부도 계정 자리를 돌려준다', async () => {
    const s = await setup();
    const bad = await post(s, Buffer.from('not audio'), { 'content-type': 'audio/webm' });
    expect([bad.statusCode, code(bad)]).toEqual([415, 'stt_unsupported_media']);
    expect((await post(s, WEBM)).statusCode).toBe(200);
    expect(await leftovers()).toEqual([]);
  });

  it('비활성(모델 없음): status available=false, 변환 503 stt_unavailable(형식 판정보다 먼저)', async () => {
    const s = await setup({ modelPath: join(binDir, 'missing.bin') });
    expect((await status(s)).json()).toEqual({ available: false, max_seconds: 60, max_bytes: STT_MAX_BYTES });
    const res = await post(s, Buffer.from('not audio'), { 'content-type': 'text/plain' });
    expect([res.statusCode, code(res)]).toEqual([503, 'stt_unavailable']);
  });

  it('계정별 분당 20회 초과 429 stt_rate_limited + Retry-After', async () => {
    const s = await setup({ whisper: 'whisper-blank' });
    for (let i = 0; i < 20; i += 1) expect((await post(s, WEBM)).statusCode).toBe(200);
    const res = await post(s, WEBM);
    expect([res.statusCode, code(res)]).toEqual([429, 'stt_rate_limited']);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('동시 1 + 대기열 2 초과는 즉시 503 stt_busy', async () => {
    const s = await setup({ whisper: 'whisper-slow' });
    const sessions = [s, await otherAccount(1), await otherAccount(2), await otherAccount(3)];
    const results = await Promise.all(sessions.map((x) => post(x, WEBM)));
    const codes = results.map((r) => (r.statusCode === 200 ? 'ok' : code(r))).sort();
    expect(codes).toEqual(['ok', 'ok', 'ok', 'stt_busy']);
    expect(results.find((r) => r.statusCode !== 200)?.statusCode).toBe(503);
    expect(await leftovers()).toEqual([]);
  });

  it.each(['whisper', 'ffmpeg'] as const)('%s 시간 초과 504 stt_timeout, 자식 SIGKILL, 임시 디렉터리 삭제', async (stage) => {
    const s = await setup({ timeoutMs: 300, ...(stage === 'whisper' ? { whisper: 'whisper-hang' } : { ffmpeg: 'ffmpeg-hang' }) });
    const started = Date.now();
    const res = await post(s, WEBM);
    expect([res.statusCode, code(res)]).toEqual([504, 'stt_timeout']);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await leftovers()).toEqual([]);
  });

  it('시간 초과 정리는 자식 종료(close, 최대 1초)를 기다린 뒤 지운다 — 늦게 쓰는 손자가 있어도 임시 디렉터리 0개', async () => {
    const s = await setup({ timeoutMs: 300, ffmpeg: 'ffmpeg-grandchild' });
    const res = await post(s, WEBM);
    expect([res.statusCode, code(res)]).toEqual([504, 'stt_timeout']);
    await sleep(600);
    expect(await leftovers()).toEqual([]);
  });

  it('전체 기한은 요청 도착 기준(대기열 대기 포함) — 대기 중 기한이 지나면 504 stt_timeout, 자식 미기동', async () => {
    const s = await setup({ timeoutMs: 4000, ffmpeg: 'ffmpeg-count', whisper: 'whisper-3s' });
    const spawns = join(binDir, 'spawns.log');
    await rm(spawns, { force: true });
    // t=0 도착(본문은 아직 보내지 않음) → 기한 t=4000.
    const lateBody = new PassThrough();
    const waiting = post(s, lateBody as unknown as Buffer);
    await sleep(1500);
    // t=1500 도착, 바로 실행(3초+α) → t≈4500~4900에 끝나 자기 기한 t=5500 안이다.
    const first = post(await otherAccount(1), WEBM);
    await sleep(300);
    // 먼저 도착한 요청의 본문을 끝내 대기열에 넣는다 → 앞 요청이 끝나기 전에 기한 t=4000이 지난다.
    lateBody.end(WEBM);
    const [w, f] = await Promise.all([waiting, first]);
    expect(f.statusCode).toBe(200);
    expect([w.statusCode, code(w)]).toEqual([504, 'stt_timeout']);
    const started = (await readFile(spawns, 'utf8')).split('\n').filter((line) => line !== '');
    expect(started).toHaveLength(1);
    expect(await leftovers()).toEqual([]);
  }, 20_000);

  it('본문 수신 중에도 기한이 응답을 끝낸다 — 본문을 다 보내기 전에 504 stt_timeout, 자식 미기동, 다음 요청 정상', async () => {
    const s = await setup({ timeoutMs: 500, ffmpeg: 'ffmpeg-count' });
    const spawns = join(binDir, 'spawns.log');
    await rm(spawns, { force: true });
    const slowBody = new PassThrough();
    slowBody.write(WEBM.subarray(0, 4));
    const started = Date.now();
    const res = await post(s, slowBody as unknown as Buffer);
    expect([res.statusCode, code(res)]).toEqual([504, 'stt_timeout']);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(slowBody.writableEnded).toBe(false);
    // 기한 뒤 늦게 끝난 본문은 처리되지 않는다(엔진 미기동).
    slowBody.end(WEBM.subarray(4));
    await sleep(300);
    await expect(readFile(spawns, 'utf8')).rejects.toThrow();
    const next = await post(s, WEBM);
    expect(next.statusCode).toBe(200);
    expect((await readFile(spawns, 'utf8')).split('\n').filter((line) => line !== '')).toHaveLength(1);
    expect(await leftovers()).toEqual([]);
  }, 10_000);

  it('본문 수신 기한 504 — 실소켓(server.listen): 끊긴 연결만 닫히고 다른 연결의 요청은 정상', async () => {
    const s = await setup({ timeoutMs: 500, ffmpeg: 'ffmpeg-count' });
    const other = await otherAccount(2);
    const spawns = join(binDir, 'spawns.log');
    await rm(spawns, { force: true });
    const server = app as FastifyInstance;
    await server.listen({ port: 0, host: '127.0.0.1' });
    const { port } = server.server.address() as AddressInfo;
    const started = Date.now();
    const slow = await new Promise<{ status: number; body: string; closed: boolean }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/api/stt',
          headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${s.token}`, 'x-csrf-token': s.csrf, 'content-type': 'audio/webm', 'content-length': String(WEBM.length) },
        },
        (res) => {
          let body = '';
          res.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body, closed: res.headers['connection'] === 'close' }));
        },
      );
      req.on('error', reject);
      req.write(WEBM.subarray(0, 4)); // 나머지 본문은 보내지 않는다.
    });
    expect(slow.status).toBe(504);
    expect(errorResponseSchema.parse(JSON.parse(slow.body)).error.code).toBe('stt_timeout');
    expect(slow.closed).toBe(true);
    expect(Date.now() - started).toBeLessThan(3000);
    // 다른 계정의 실소켓 요청은 영향 없이 200.
    const okStatus = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/api/stt',
          headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${other.token}`, 'x-csrf-token': other.csrf, 'content-type': 'audio/webm', 'content-length': String(WEBM.length) },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end(WEBM);
    });
    expect(okStatus).toBe(200);
    expect((await readFile(spawns, 'utf8')).split('\n').filter((line) => line !== '')).toHaveLength(1);
    expect(await leftovers()).toEqual([]);
  }, 10_000);

  it('계정별 동시 1 — 같은 계정 두 번째 요청은 본문 수신 전 429 stt_rate_limited, 첫 요청이 끝나면 다시 가능', async () => {
    const s = await setup({ ffmpeg: 'ffmpeg-count' });
    const spawns = join(binDir, 'spawns.log');
    await rm(spawns, { force: true });
    const firstBody = new PassThrough();
    const first = post(s, firstBody as unknown as Buffer);
    await sleep(200);
    const secondBody = new PassThrough();
    secondBody.write(WEBM.subarray(0, 4));
    const second = await post(s, secondBody as unknown as Buffer);
    expect([second.statusCode, code(second)]).toEqual([429, 'stt_rate_limited']);
    expect(secondBody.writableEnded).toBe(false); // 본문을 다 받기 전에 거부
    // 다른 계정은 영향 없음.
    expect((await post(await otherAccount(1), WEBM)).statusCode).toBe(200);
    firstBody.end(WEBM);
    expect((await first).statusCode).toBe(200);
    expect((await post(s, WEBM)).statusCode).toBe(200);
    expect((await readFile(spawns, 'utf8')).split('\n').filter((line) => line !== '')).toHaveLength(3);
    expect(await leftovers()).toEqual([]);
  });

  it('클라이언트가 응답 전에 연결을 끊으면 자식 SIGKILL·임시 디렉터리 삭제·대기열 슬롯과 계정 자리 반환', async () => {
    const s = await setup({ whisper: 'whisper-pid', timeoutMs: 20_000 });
    const hang = join(binDir, 'hang');
    const pidFile = join(binDir, 'whisper.pid');
    await rm(pidFile, { force: true });
    await writeFile(hang, '');
    const server = app as FastifyInstance;
    await server.listen({ port: 0, host: '127.0.0.1' });
    const { port } = server.server.address() as AddressInfo;
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/api/stt',
      headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${s.token}`, 'x-csrf-token': s.csrf, 'content-type': 'audio/webm', 'content-length': String(WEBM.length) },
    });
    req.on('error', () => undefined);
    req.end(WEBM);
    let pid = 0;
    for (let i = 0; i < 50 && pid === 0; i += 1) {
      await sleep(100);
      pid = Number((await readFile(pidFile, 'utf8').catch(() => '0')).trim());
    }
    expect(pid).toBeGreaterThan(0);
    expect(await leftovers()).toHaveLength(1);
    req.destroy();
    await sleep(1500);
    expect(() => process.kill(pid, 0)).toThrow();
    expect(await leftovers()).toEqual([]);
    // 끊긴 연결은 결과 기록 1건(499)만 — 전역 오류 처리기의 http_error 5xx가 겹쳐 남지 않는다.
    const events = logs.map((line) => JSON.parse(line) as { event?: string; status_code?: number });
    expect(events.filter((e) => e.event === 'http_error')).toHaveLength(0);
    expect(events.filter((e) => e.event === 'stt_result' && e.status_code === 499)).toHaveLength(1);
    await rm(hang, { force: true });
    // 같은 계정·전역 슬롯이 반환됐다: 다음 요청이 바로 실행된다(기한 20초보다 훨씬 빨리).
    const started = Date.now();
    const next = await post(s, WEBM);
    expect(next.statusCode).toBe(200);
    expect(Date.now() - started).toBeLessThan(3000);
  }, 20_000);

  it('임시 디렉터리 정리가 실패해도 성공 결과는 200 그대로 — 고정 코드 로그 stt_cleanup_failed 1건(경로·텍스트 없음)', async () => {
    const s = await setup({ whisper: 'whisper-lock' });
    const res = await post(s, WEBM);
    const left = await leftovers();
    for (const name of left) await chmod(join(tmpRoot, name), 0o700);
    expect([res.statusCode, sttTranscriptResponseSchema.parse(res.json()).text]).toEqual([200, 'locked']);
    expect(left).toHaveLength(1);
    const cleanup = logs.filter((line) => line.includes('stt_cleanup_failed'));
    expect(cleanup).toHaveLength(1);
    expect(JSON.parse(cleanup[0] ?? '{}')).toEqual({ event: 'stt_cleanup_failed' });
    expect(logs.join('\n')).not.toContain('http_error');
  });

  it('엔진 실패 500 stt_failed — stderr 원문은 응답·로그에 없다', async () => {
    const s = await setup({ whisper: 'whisper-fail' });
    const res = await post(s, WEBM);
    expect([res.statusCode, code(res)]).toEqual([500, 'stt_failed']);
    const dump = logs.join('\n') + res.body;
    expect(dump).not.toContain(LOG_CANARIES['credential']);
    expect(dump).not.toContain('stderr detail');
    expect(await leftovers()).toEqual([]);
  });
});
