import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/modules/auth/password.js';
import { SESSION_COOKIE } from '../../src/modules/auth/guards.js';
import { loadSttConfig, type SttConfig } from '../../src/modules/stt/index.js';
import { SttRunError, transcribe } from '../../src/modules/stt/runner.js';
import { errorResponseSchema, meResponseSchema, STT_MAX_BYTES, sttStatusResponseSchema } from '../../src/shared.js';
import { createMemoryAuthStore, HOST, login, ORIGIN, sessionCookie, testApp } from '../support/auth-app.js';

/** stt 라우트·실행기 오류 경로(DB 없음, 가짜 #!/bin/sh 엔진). 상태 코드·임시 디렉터리 정리·로그 필드를 본다. */
const SECRET = randomBytes(18).toString('base64url');
const USER_ID = '33333333-3333-4333-8333-333333333333';
const EMAIL = 'stt-unit@ohmy.test';
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);

const SCRIPTS: Readonly<Record<string, string>> = {
  'ffmpeg-ok': 'for a in "$@"; do out="$a"; done\necho wav > "$out"\n',
  'ffmpeg-fail': 'exit 3\n',
  'whisper-ok': "echo '  안녕하세요.  '\n",
  'whisper-fail': 'echo detail >&2\nexit 1\n',
};

let binDir = '';
let pidDir = '';
let hash = '';
let tmpRoot = '';
let app: FastifyInstance | undefined;
let logs: Record<string, unknown>[] = [];

beforeAll(async () => {
  hash = await hashPassword(SECRET);
  binDir = await mkdtemp(join(tmpdir(), 'stt-unit-bin-'));
  for (const [name, body] of Object.entries(SCRIPTS)) {
    await writeFile(join(binDir, name), `#!/bin/sh\n${body}`);
    await chmod(join(binDir, name), 0o755);
  }
  // 실행 권한은 있으나 해석기가 없다 → spawn이 error 이벤트로 실패한다.
  await writeFile(join(binDir, 'whisper-noexec'), '#!/nonexistent/interpreter\n');
  await chmod(join(binDir, 'whisper-noexec'), 0o755);
  await writeFile(join(binDir, 'model.bin'), 'fake model');
  // 자기 PID를 서버 임시 디렉터리와 별개인 테스트 소유 경로에 적고 exec로 sleep이 된다(PID 유지).
  pidDir = await mkdtemp(join(tmpdir(), 'stt-unit-pid-'));
  await writeFile(join(binDir, 'ffmpeg-hang'), `#!/bin/sh\necho $$ > '${join(pidDir, 'hang.pid')}'\nexec sleep 10\n`);
  await chmod(join(binDir, 'ffmpeg-hang'), 0o755);
});

afterAll(async () => {
  await rm(binDir, { recursive: true, force: true });
  await rm(pidDir, { recursive: true, force: true });
});

/** 기록된 fixture PID가 살아 있으면 SIGKILL(단언이 실패해도 sleep을 남기지 않는다). */
async function reapFixture(): Promise<void> {
  const pid = Number((await readFile(join(pidDir, 'hang.pid'), 'utf8').catch(() => '')).trim());
  if (Number.isInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* 이미 종료됨 */
    }
  }
  await rm(join(pidDir, 'hang.pid'), { force: true });
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

afterEach(async () => {
  await reapFixture();
  await app?.close();
  app = undefined;
  if (tmpRoot !== '') await rm(tmpRoot, { recursive: true, force: true });
  tmpRoot = '';
});

async function config(overrides: Partial<SttConfig> & { whisper?: string; ffmpeg?: string } = {}): Promise<SttConfig> {
  tmpRoot = await mkdtemp(join(tmpdir(), 'stt-unit-root-'));
  const { whisper, ffmpeg, ...rest } = overrides;
  return {
    ...loadSttConfig({ STT_VAD_MODEL_PATH: '' }),
    whisperBin: join(binDir, whisper ?? 'whisper-ok'),
    ffmpegBin: join(binDir, ffmpeg ?? 'ffmpeg-ok'),
    modelPath: join(binDir, 'model.bin'),
    tmpRoot,
    ...rest,
  };
}

async function setup(overrides: Parameters<typeof config>[0] = {}): Promise<{ token: string; csrf: string }> {
  const store = createMemoryAuthStore();
  store.users.set(USER_ID, { id: USER_ID, emailNorm: EMAIL, displayName: 'S', kind: 'human', passwordHash: hash, status: 'active', role: 'member' });
  logs = [];
  app = testApp({ authStore: store, stt: await config(overrides), logger: { log: (entry) => void logs.push({ ...entry }) } });
  const res = await login(app, EMAIL, SECRET);
  expect(res.statusCode).toBe(200);
  return { token: sessionCookie(res) ?? '', csrf: meResponseSchema.parse(res.json()).csrf_token };
}

function post(s: { token: string; csrf: string }, body: Buffer, headers: Record<string, string> = {}) {
  return (app as FastifyInstance).inject({
    method: 'POST',
    url: '/api/stt',
    headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${s.token}`, 'x-csrf-token': s.csrf, 'content-type': 'audio/webm', ...headers },
    payload: body,
  });
}

const code = (res: { json: () => unknown }): string => errorResponseSchema.parse(res.json()).error.code;
const results = (): unknown[] => logs.filter((l) => l['event'] === 'stt_result').map((l) => [l['status_code'], l['error_code'], l['byte_size']]);

describe('stt 라우트 — 가용성·인증·오류 매핑', () => {
  it('엔진 파일이 없으면 status는 available=false, 변환 요청은 본문과 무관하게 503 stt_unavailable', async () => {
    const s = await setup({ modelPath: join(binDir, 'missing-model.bin') });
    const st = await (app as FastifyInstance).inject({ method: 'GET', url: '/api/stt/status', headers: { host: HOST, cookie: `${SESSION_COOKIE}=${s.token}` } });
    expect(sttStatusResponseSchema.parse(st.json())).toEqual({ available: false, max_seconds: 60, max_bytes: STT_MAX_BYTES });
    const res = await post(s, WEBM);
    expect([res.statusCode, code(res)]).toEqual([503, 'stt_unavailable']);
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('세션 쿠키가 없으면 status·변환 모두 401 — 엔진을 띄우지 않는다', async () => {
    await setup();
    const st = await (app as FastifyInstance).inject({ method: 'GET', url: '/api/stt/status', headers: { host: HOST } });
    expect(st.statusCode).toBe(401);
    const res = await post({ token: 'not-a-session', csrf: 'x' }, WEBM);
    expect(res.statusCode).toBe(401);
    expect(results()).toEqual([]);
  });

  it('정상 변환은 정규화된 텍스트(앞뒤 공백 정리)를 돌려주고 결과 로그는 바이트 수·코드만 남긴다', async () => {
    const s = await setup();
    const res = await post(s, WEBM);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: '안녕하세요.' });
    expect(results()).toEqual([[200, 'ok', WEBM.length]]);
    expect(JSON.stringify(logs)).not.toContain('안녕');
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it.each([
    ['ffmpeg 비정상 종료', { ffmpeg: 'ffmpeg-fail' }],
    ['whisper 비정상 종료', { whisper: 'whisper-fail' }],
    ['인터프리터 없는 실행 파일(spawn 오류)', { whisper: 'whisper-noexec' }],
  ])('%s → 500 stt_failed, stderr는 응답·로그에 없고 임시 디렉터리는 지워진다', async (_name, overrides) => {
    const s = await setup(overrides);
    const res = await post(s, WEBM);
    expect([res.statusCode, code(res)]).toEqual([500, 'stt_failed']);
    expect(res.body).not.toContain('detail');
    expect(JSON.stringify(logs)).not.toContain('detail');
    expect(results()).toEqual([[500, 'stt_failed', WEBM.length]]);
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('기한 안에 끝나지 않으면 자식을 죽이고 504 stt_timeout', async () => {
    const s = await setup({ ffmpeg: 'ffmpeg-hang', timeoutMs: 300 });
    const res = await post(s, WEBM);
    expect([res.statusCode, code(res)]).toEqual([504, 'stt_timeout']);
    expect(results()).toEqual([[504, 'stt_timeout', WEBM.length]]);
    expect(await readdir(tmpRoot)).toEqual([]);
    // 자식이 실제로 죽었는지: PID 기록 → 짧은 폴링 상한(2초) 안에 ESRCH.
    const pid = Number((await readFile(join(pidDir, 'hang.pid'), 'utf8')).trim());
    expect(pid).toBeGreaterThan(1);
    const deadline = Date.now() + 2_000;
    while (isAlive(pid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    expect(isAlive(pid)).toBe(false);
  });

  it('본문 상한 초과는 413 stt_too_large, 허용 밖 형식은 415 — 엔진 미기동', async () => {
    const s = await setup();
    const big = await post(s, Buffer.concat([WEBM, Buffer.alloc(STT_MAX_BYTES)]));
    expect([big.statusCode, code(big)]).toEqual([413, 'stt_too_large']);
    const text = await post(s, Buffer.from('hello'), { 'content-type': 'text/plain' });
    expect([text.statusCode, code(text)]).toEqual([415, 'stt_unsupported_media']);
    expect(results()).toEqual([]);
  });

  it('계정별 분당 상한을 넘으면 429 stt_rate_limited와 retry-after', async () => {
    const s = await setup();
    for (let i = 0; i < 20; i += 1) expect((await post(s, WEBM)).statusCode).toBe(200);
    const res = await post(s, WEBM);
    expect([res.statusCode, code(res)]).toEqual([429, 'stt_rate_limited']);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('stt 실행기 transcribe', () => {
  it('이미 기한이 지난 신호면 임시 디렉터리도 자식도 만들지 않고 timeout', async () => {
    const c = await config();
    const controller = new AbortController();
    controller.abort();
    await expect(transcribe(c, 'matroska', WEBM, false, controller.signal)).rejects.toEqual(new SttRunError('timeout'));
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('정리(rm) 실패는 결과를 덮지 않고 고정 콜백으로만 알린다', async () => {
    const c = await config({ whisper: 'whisper-ok' });
    // tmpRoot 자체를 지워 둔 상태에서는 mkdtemp가 실패한다 → 정리 콜백이 아니라 실행 실패로 끝나야 한다.
    await rm(tmpRoot, { recursive: true, force: true });
    let cleanup = 0;
    await expect(transcribe(c, 'matroska', WEBM, false, new AbortController().signal, () => (cleanup += 1))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(cleanup).toBe(0);
  });
});
