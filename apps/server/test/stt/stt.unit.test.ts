import { constants, readFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FFMPEG_CODEC_WHITELIST, ffmpegArgs, whisperArgs } from '../../src/modules/stt/args.js';
import { loadSttConfig, probeAvailable, probeVad, STT_DEFAULTS, STT_THREADS, STT_TIMEOUT_MS } from '../../src/modules/stt/config.js';
import { createSttGate } from '../../src/modules/stt/gate.js';
import { normalizeTranscript } from '../../src/modules/stt/normalize.js';
import { createSttRateLimiter } from '../../src/modules/stt/rate-limit.js';
import { sweepSttTempDirs } from '../../src/modules/stt/runner.js';
import { essenceType, judgeMedia, sniffAudio } from '../../src/modules/stt/sniff.js';
import { STT_MAX_BYTES, STT_MAX_SECONDS, sttStatusResponseSchema } from '../../src/shared.js';

const bytes = (...parts: (number[] | string)[]): Buffer =>
  Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));

const WEBM = bytes([0x1a, 0x45, 0xdf, 0xa3], [0x9f, 0x42, 0x86, 0x81]);
const MP4 = bytes([0, 0, 0, 0x20], 'ftypM4A ', [0, 0, 0, 0]);
const OGG = bytes('OggS', [0, 2, 0, 0]);
const WAV = bytes('RIFF', [0x24, 0, 0, 0], 'WAVEfmt ');
const MP3_ID3 = bytes('ID3', [4, 0, 0, 0, 0, 0, 0]);
const MP3_SYNC = bytes([0xff, 0xfb, 0x90, 0x64]);
const AAC_ADTS = bytes([0xff, 0xf1, 0x50, 0x80]);

describe('stt sniff (TRD §6-3)', () => {
  it.each([
    ['webm EBML', WEBM, 'matroska'],
    ['mp4/m4a ftyp', MP4, 'mov'],
    ['ogg', OGG, 'ogg'],
    ['wav RIFF/WAVE', WAV, 'wav'],
    ['mp3 ID3', MP3_ID3, 'mp3'],
    ['mp3 frame sync', MP3_SYNC, 'mp3'],
    ['aac ADTS', AAC_ADTS, 'aac'],
  ])('%s → %s', (_name, body, demuxer) => {
    expect(sniffAudio(body)).toBe(demuxer);
  });

  it.each([
    ['empty', Buffer.alloc(0)],
    ['text', bytes('hello world')],
    ['RIFF without WAVE (AVI)', bytes('RIFF', [0, 0, 0, 0], 'AVI ')],
    ['png', bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a])],
    ['MPEG reserved layer', bytes([0xff, 0xe0, 0, 0])],
    ['single 0xff', bytes([0xff])],
  ])('unknown: %s', (_name, body) => {
    expect(sniffAudio(body)).toBeUndefined();
  });

  it('essence type drops parameters and case', () => {
    expect(essenceType('Audio/WebM; codecs=opus')).toBe('audio/webm');
    expect(essenceType(' ')).toBeUndefined();
    expect(essenceType(undefined)).toBeUndefined();
  });

  it('judgeMedia: empty 400, family mismatch / unknown type / disguised file 415, allowed pairs ok', () => {
    expect(judgeMedia('audio/webm', Buffer.alloc(0))).toEqual({ ok: false, status: 400, code: 'invalid_request' });
    expect(judgeMedia('audio/webm;codecs=opus', WEBM)).toEqual({ ok: true, demuxer: 'matroska' });
    expect(judgeMedia('video/webm', WEBM)).toEqual({ ok: true, demuxer: 'matroska' });
    expect(judgeMedia('audio/mp4', MP4)).toEqual({ ok: true, demuxer: 'mov' });
    expect(judgeMedia('video/mp4', MP4)).toEqual({ ok: true, demuxer: 'mov' });
    expect(judgeMedia('audio/ogg; codecs=opus', OGG)).toEqual({ ok: true, demuxer: 'ogg' });
    expect(judgeMedia('audio/x-wav', WAV)).toEqual({ ok: true, demuxer: 'wav' });
    expect(judgeMedia('audio/wav', WAV)).toEqual({ ok: true, demuxer: 'wav' });
    expect(judgeMedia('audio/mpeg', MP3_ID3)).toEqual({ ok: true, demuxer: 'mp3' });
    expect(judgeMedia('audio/aac', AAC_ADTS)).toEqual({ ok: true, demuxer: 'aac' });
    const unsupported = { ok: false, status: 415, code: 'stt_unsupported_media' };
    expect(judgeMedia('audio/webm', OGG)).toEqual(unsupported); // 위장: 선언 webm, 실제 ogg
    expect(judgeMedia('audio/mp4', bytes('#!/bin/sh\nrm -rf /\n'))).toEqual(unsupported);
    expect(judgeMedia('text/plain', WAV)).toEqual(unsupported);
    expect(judgeMedia(undefined, WAV)).toEqual(unsupported);
  });

  it('judgeMedia: application/octet-stream (Blob type empty) → magic bytes alone pick the demuxer, unknown bytes 415', () => {
    expect(judgeMedia('application/octet-stream', MP4)).toEqual({ ok: true, demuxer: 'mov' });
    expect(judgeMedia('application/octet-stream', WEBM)).toEqual({ ok: true, demuxer: 'matroska' });
    expect(judgeMedia('Application/Octet-Stream; x=1', OGG)).toEqual({ ok: true, demuxer: 'ogg' });
    expect(judgeMedia('application/octet-stream', bytes('#!/bin/sh\nrm -rf /\n'))).toEqual({ ok: false, status: 415, code: 'stt_unsupported_media' });
    expect(judgeMedia('application/octet-stream', Buffer.alloc(0))).toEqual({ ok: false, status: 400, code: 'invalid_request' });
  });
});

describe('stt child args (no user input)', () => {
  const config = loadSttConfig({});

  it('ffmpeg: fixed flags, server-chosen demuxer, fixed input file, 60s cut, fixed wav path', () => {
    expect(ffmpegArgs('matroska', '/tmp/ohmyslack-stt-x/in.bin', '/tmp/ohmyslack-stt-x/in.wav')).toEqual([
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-codec_whitelist', 'opus,vorbis,aac,mp3float,mp3,pcm_s16le,pcm_s24le,pcm_f32le',
      '-f', 'matroska', '-i', '/tmp/ohmyslack-stt-x/in.bin', '-t', String(STT_MAX_SECONDS), '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav',
      '/tmp/ohmyslack-stt-x/in.wav',
    ]);
  });

  it('ffmpeg: mov input pins -enable_drefs 0 before -f (mov demuxer option only)', () => {
    const args = ffmpegArgs('mov', '/t/in.bin', '/t/in.wav');
    expect(args.slice(0, 12)).toEqual(['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-codec_whitelist', FFMPEG_CODEC_WHITELIST, '-enable_drefs', '0', '-f', 'mov']);
    for (const demuxer of ['matroska', 'ogg', 'wav', 'mp3', 'aac'] as const) expect(ffmpegArgs(demuxer, '/t/in.bin', '/t/in.wav')).not.toContain('-enable_drefs');
    expect(args).not.toContain('pipe:0');
  });

  it('whisper: model/lang/threads from config only (VAD off)', () => {
    expect(whisperArgs(config, '/tmp/d/in.wav', false)).toEqual(['-m', STT_DEFAULTS.modelPath, '-l', 'ko', '-t', String(STT_THREADS), '-nt', '-np', '-f', '/tmp/d/in.wav']);
  });

  it('whisper: VAD on adds --vad -vm <config vad model> (no user input)', () => {
    expect(whisperArgs(config, '/tmp/d/in.wav', true)).toEqual([
      '-m', STT_DEFAULTS.modelPath, '-l', 'ko', '-t', String(STT_THREADS), '-nt', '-np', '--vad', '-vm', STT_DEFAULTS.vadModelPath, '-f', '/tmp/d/in.wav',
    ]);
  });
});

describe('stt transcript normalization', () => {
  it.each([
    [' [BLANK_AUDIO]\n', ''],
    ['(음악)', ''],
    ['[음악] (박수) *웃음* ♪', ''],
    ['', ''],
    ['  안녕하세요.  \n  반갑습니다.\n', '안녕하세요. 반갑습니다.'],
    ['[BLANK_AUDIO] 안녕', '[BLANK_AUDIO] 안녕'],
  ])('%j → %j', (input, expected) => {
    expect(normalizeTranscript(input)).toBe(expected);
  });
});

describe('stt config and availability', () => {
  it('defaults: measured local paths, ko, 4 threads, 30s, enabled', () => {
    const c = loadSttConfig({});
    expect(c).toMatchObject({ enabled: true, ...STT_DEFAULTS, threads: 4, timeoutMs: STT_TIMEOUT_MS });
    expect(STT_MAX_BYTES).toBe(4_194_304);
  });

  it('env overrides; invalid language falls back; STT_ENABLED=false disables', () => {
    const c = loadSttConfig({ STT_WHISPER_BIN: '/x/w', STT_FFMPEG_BIN: '/x/f', STT_MODEL_PATH: '/x/m.bin', STT_LANGUAGE: 'EN' });
    expect(c).toMatchObject({ whisperBin: '/x/w', ffmpegBin: '/x/f', modelPath: '/x/m.bin', language: 'en' });
    expect(loadSttConfig({ STT_LANGUAGE: 'ko; rm -rf /' }).language).toBe('ko');
    expect(loadSttConfig({ STT_ENABLED: 'false' }).enabled).toBe(false);
  });

  it('available only when enabled and both binaries executable and model readable', () => {
    const c = loadSttConfig({});
    const seen: [string, number][] = [];
    expect(probeAvailable(c, (p, m) => (seen.push([p, m]), true))).toBe(true);
    expect(seen).toEqual([[c.whisperBin, constants.X_OK], [c.ffmpegBin, constants.X_OK], [c.modelPath, constants.R_OK]]);
    expect(probeAvailable(c, (p) => p !== c.modelPath)).toBe(false);
    expect(probeAvailable(c, (p) => p !== c.ffmpegBin)).toBe(false);
    expect(probeAvailable({ ...c, enabled: false }, () => true)).toBe(false);
    expect(sttStatusResponseSchema.parse({ available: false, max_seconds: 60, max_bytes: STT_MAX_BYTES })).toBeTruthy();
  });

  it('VAD model: default measured path, env override, empty env turns it off', () => {
    expect(STT_DEFAULTS.vadModelPath).toBe(join(homedir(), '.local/share/whisper.cpp/models', 'ggml-silero-v5.1.2.bin'));
    expect(STT_DEFAULTS.modelPath).toBe(join(homedir(), '.local/share/whisper.cpp/models', 'ggml-large-v3-turbo-q5_0.bin'));
    // 공개 저장소에 개인 홈 절대경로를 두지 않는다(홈 기준으로 계산).
    expect(readFileSync(new URL('../../src/modules/stt/config.ts', import.meta.url), 'utf8')).not.toMatch(/\/Users\//u);
    expect(loadSttConfig({}).vadModelPath).toBe(STT_DEFAULTS.vadModelPath);
    expect(loadSttConfig({ STT_VAD_MODEL_PATH: ' /x/vad.bin ' }).vadModelPath).toBe('/x/vad.bin');
    expect(loadSttConfig({ STT_VAD_MODEL_PATH: '' }).vadModelPath).toBe('');
  });

  it('VAD on only when the model is readable; never affects availability', () => {
    const c = loadSttConfig({});
    const seen: [string, number][] = [];
    expect(probeVad(c, (p, m) => (seen.push([p, m]), true))).toBe(true);
    expect(seen).toEqual([[c.vadModelPath, constants.R_OK]]);
    expect(probeVad(c, (p) => p !== c.vadModelPath)).toBe(false);
    expect(probeVad({ ...c, vadModelPath: '' }, () => true)).toBe(false);
    expect(probeAvailable(c, (p) => p !== c.vadModelPath)).toBe(true);
  });
});

describe('stt gate and rate limit', () => {
  it('runs 1 at a time, queues 2, refuses the 4th', async () => {
    const gate = createSttGate(1, 2);
    const order: number[] = [];
    let release: () => void = () => undefined;
    const first = gate.run(() => new Promise<void>((r) => (release = r)).then(() => order.push(1)));
    const second = gate.run(async () => order.push(2));
    const third = gate.run(async () => order.push(3));
    expect(gate.run(async () => order.push(4))).toBeUndefined();
    expect(order).toEqual([]);
    release();
    await Promise.all([first, second, third]);
    expect(order).toEqual([1, 2, 3]);
    await expect(gate.run(async () => 'free again')).resolves.toBe('free again');
  });

  it('a waiting job whose deadline passes leaves the queue without running', async () => {
    const gate = createSttGate(1, 2);
    let release: () => void = () => undefined;
    const first = gate.run(() => new Promise<void>((r) => (release = r)));
    const controller = new AbortController();
    let ran = false;
    const waiting = gate.run(async () => (ran = true), controller.signal);
    controller.abort(new Error('deadline'));
    await expect(waiting).rejects.toThrow('deadline');
    release();
    await first;
    expect(ran).toBe(false);
    await expect(gate.run(async () => 'slot free')).resolves.toBe('slot free');
  });

  it('already-aborted signal on the queue path → rejects with reason, job not run, queue length unchanged', async () => {
    const gate = createSttGate(1, 1);
    let release: () => void = () => undefined;
    const first = gate.run(() => new Promise<void>((r) => (release = r)));
    const controller = new AbortController();
    controller.abort(new Error('deadline'));
    let ran = false;
    const late = gate.run(async () => (ran = true), controller.signal);
    expect(late).toBeDefined();
    await expect(late).rejects.toThrow('deadline');
    // 대기열 자리를 차지하지 않았다 — 한 자리가 그대로 남아 있다.
    const queued = gate.run(async () => 'queued');
    expect(queued).toBeDefined();
    expect(gate.run(async () => 'over')).toBeUndefined();
    release();
    await first;
    await expect(queued).resolves.toBe('queued');
    expect(ran).toBe(false);
  });

  it('already-aborted signal on the free-slot path → rejects with reason, job not run, slot not consumed', async () => {
    const gate = createSttGate(1, 0);
    const controller = new AbortController();
    controller.abort(new Error('deadline'));
    let ran = false;
    const late = gate.run(async () => (ran = true), controller.signal);
    expect(late).toBeDefined();
    await expect(late).rejects.toThrow('deadline');
    expect(ran).toBe(false);
    // 슬롯이 남아 있다(queueMax 0이라 슬롯을 소비했다면 undefined).
    await expect(gate.run(async () => 'slot free')).resolves.toBe('slot free');
  });

  it('20 per minute per account, other account independent, window slides', () => {
    let now = 1_000_000;
    const limiter = createSttRateLimiter(() => now);
    for (let i = 0; i < 20; i += 1) expect(limiter.take('a').ok).toBe(true);
    expect(limiter.take('a')).toEqual({ ok: false, retryAfterSeconds: 60 });
    expect(limiter.take('b').ok).toBe(true);
    now += 60_000;
    expect(limiter.take('a').ok).toBe(true);
  });
});

describe('stt startup sweep of leftover temp dirs', () => {
  it('removes only stale, own, 0700 ohmyslack-stt-* directories; ignores others and never throws', async () => {
    const root = await mkdtemp(join(tmpdir(), 'stt-sweep-'));
    try {
      const make = async (name: string, mode: number): Promise<void> => {
        await mkdir(join(root, name));
        await chmod(join(root, name), mode);
      };
      await make('ohmyslack-stt-old', 0o700);
      await mkdir(join(root, 'ohmyslack-stt-old', 'nested'));
      await make('ohmyslack-stt-open', 0o755);
      await make('other-dir', 0o700);
      await make('target', 0o700);
      await symlink(join(root, 'target'), join(root, 'ohmyslack-stt-link'));
      // 지금 기준 신선한 디렉터리(진행 중 변환)는 남긴다.
      await sweepSttTempDirs(root, Date.now());
      expect((await readdir(root)).sort()).toEqual(['ohmyslack-stt-link', 'ohmyslack-stt-old', 'ohmyslack-stt-open', 'other-dir', 'target']);
      // 기한의 두 배가 지난 시점이면 본인 소유 0700만 지운다(링크·권한 다름·다른 이름은 그대로).
      await sweepSttTempDirs(root, Date.now() + 2 * STT_TIMEOUT_MS + 1_000);
      expect((await readdir(root)).sort()).toEqual(['ohmyslack-stt-link', 'ohmyslack-stt-open', 'other-dir', 'target']);
      await expect(sweepSttTempDirs(join(root, 'missing'))).resolves.toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
