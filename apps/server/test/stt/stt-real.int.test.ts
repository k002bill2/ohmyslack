import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/modules/auth/password.js';
import { SESSION_COOKIE } from '../../src/modules/auth/guards.js';
import { loadSttConfig } from '../../src/modules/stt/index.js';
import { meResponseSchema, sttTranscriptResponseSchema } from '../../src/shared.js';
import { createMemoryAuthStore, HOST, login, ORIGIN, sessionCookie, testApp } from '../support/auth-app.js';

/** 실제 로컬 whisper.cpp·ffmpeg(코드 기본 경로) 1회 실행. STT_REAL=1일 때만(CI 제외). */
describe.skipIf(process.env['STT_REAL'] !== '1')('FR-MSG-13 real local whisper (STT_REAL=1)', () => {
  it('생성한 2초 사인파 m4a → 200 + 빈 문자열(VAD가 비발화 환각을 막는다)', async () => {
    const config = loadSttConfig(process.env);
    const dir = await mkdtemp(join(tmpdir(), 'stt-real-'));
    try {
      const m4a = join(dir, 'in.m4a');
      await promisify(execFile)(config.ffmpegBin, ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', m4a]);
      const secret = randomBytes(18).toString('base64url');
      const store = createMemoryAuthStore();
      const id = '33333333-3333-4333-8333-333333333333';
      store.users.set(id, { id, emailNorm: 'real@ohmy.test', displayName: 'R', kind: 'human', passwordHash: await hashPassword(secret), status: 'active', role: 'member' });
      const app = testApp({ authStore: store, stt: config });
      const res = await login(app, 'real@ohmy.test', secret);
      const csrf = meResponseSchema.parse(res.json()).csrf_token;
      const started = Date.now();
      const out = await app.inject({
        method: 'POST',
        url: '/api/stt',
        headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${sessionCookie(res) ?? ''}`, 'x-csrf-token': csrf, 'content-type': 'audio/mp4' },
        payload: await readFile(m4a),
      });
      const elapsed = Date.now() - started;
      expect(out.statusCode).toBe(200);
      const { text } = sttTranscriptResponseSchema.parse(out.json());
      process.stdout.write(`STT_REAL result: status=${out.statusCode} chars=${text.length} elapsed_ms=${elapsed}\n`);
      expect(text).toBe('');
      await app.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
