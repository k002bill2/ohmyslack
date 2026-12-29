import { describe, expect, it } from 'vitest';
import type { AttachmentMeta } from '../../src/modules/attachments/repo.js';
import type { AttachmentsService } from '../../src/modules/attachments/service.js';
import { createPreviewGate } from '../../src/modules/attachments/preview-gate.js';
import type { PreviewStore, PreviewToSave } from '../../src/modules/attachments/preview-repo.js';
import { createPreviewService } from '../../src/modules/attachments/preview-service.js';
import { PREVIEW_HTML_MIME, PREVIEW_UNAVAILABLE_MEMO_MS } from '../../src/shared.js';
import { fakeConverter, readyPages } from './preview-harness.js';

/**
 * FR-OPS-10 가용성 재확인(preview-reprobe): 기동 때 Docker가 아직 없어 false로 판정됐어도, 캐시 없는 요청이 다시 확인해 스스로 복구한다.
 * docker 대신 가짜 probe와 가짜 시계를 쓴다.
 */
const START = Date.parse('2026-12-29T00:00:00Z');
const UNAVAILABLE = { statusCode: 503, code: 'preview_unavailable' };
const PENDING = { status: 202, body: { status: 'pending' } };

/** 마지막으로 만든 메타 — 가짜 resolveAccess가 재확인 뒤 돌려주는 「최신 첨부 정보」. */
const latest = new Map<string, AttachmentMeta>();

function meta(id: string, mime: AttachmentMeta['mime'] = 'application/pdf', expiresAt = START + 86_400_000): AttachmentMeta {
  const value: AttachmentMeta = {
    id,
    conversationId: 'c1',
    uploaderId: 'u1',
    messageId: null,
    mime,
    byteSize: 64,
    durationMs: null,
    width: null,
    height: null,
    filename: 'doc',
    hasMacros: false,
    createdAt: new Date(START),
    expiresAt: new Date(expiresAt),
    deletedAt: null,
  };
  latest.set(id, value);
  return value;
}

function memoryStore() {
  const previews = new Map<string, PreviewToSave>();
  const store: PreviewStore = {
    get: async (id) => {
      const p = previews.get(id);
      return p === undefined || p.status === 'failed' ? p : { status: 'ready', pageCount: p.pages.length, truncated: p.truncated, pages: p.pages };
    },
    saveIfAlive: async (id, preview) => {
      previews.set(id, preview);
      return true;
    },
    page: async () => undefined,
    getHtml: async () => ({ status: 'ready', byteSize: 1 }),
    html: async () => Buffer.from('<p>x</p>'),
    saveHtmlIfAlive: async () => true,
    getSnapshot: async () => undefined,
    snapshotPage: async () => undefined,
    saveSnapshotIfAlive: async () => true,
  };
  return { store, previews };
}

interface Options {
  readonly available?: boolean;
  readonly enabled?: boolean;
  readonly probe: () => Promise<boolean>;
}

function setup(options: Options) {
  let now = START;
  let probes = 0;
  const resolved: (readonly [string, string, string])[] = [];
  const logs: Readonly<Record<string, unknown>>[] = [];
  const { store, previews } = memoryStore();
  const fake = fakeConverter(() => readyPages(1));
  const clock = (): number => now;
  const attachments = {
    read: async (m: AttachmentMeta) => ({ meta: m, bytes: Buffer.from('%PDF-1.4\n%x\n') }),
    resolveAccess: async (userId: string, id: string, action: string) => {
      resolved.push([userId, id, action]);
      return latest.get(id);
    },
  } as unknown as AttachmentsService;
  const service = createPreviewService({
    attachments,
    store,
    gate: createPreviewGate({ now: clock }),
    converter: fake.converter,
    enabled: options.enabled ?? true,
    available: options.available ?? false,
    probe: () => {
      probes += 1;
      return options.probe();
    },
    clock,
    logger: { log: (fields) => void logs.push(fields) },
  });
  return {
    service,
    fake,
    previews,
    probes: () => probes,
    resolved,
    advance: (ms: number) => {
      now += ms;
    },
    availabilityLogs: () => logs.filter((l) => l['event'] === 'preview_availability'),
  };
}

function deferred() {
  let resolve: (value: boolean) => void = () => undefined;
  const promise = new Promise<boolean>((r) => {
    resolve = r;
  });
  return { promise, resolve: (value: boolean) => resolve(value) };
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('미리보기 가용성 재확인(FR-OPS-10)', () => {
  it.each(['preview', 'snapshot'] as const)('FR-OPS-10 기동 판정이 false여도 재확인이 성공하면 그 요청부터 202이고 그 뒤로는 재확인하지 않는다: %s', async (method) => {
    const t = setup({ probe: async () => true });
    const mime = method === 'snapshot' ? PREVIEW_HTML_MIME : 'application/pdf';
    expect(await t.service[method](meta('a', mime), 'u1')).toEqual(PENDING);
    t.advance(PREVIEW_UNAVAILABLE_MEMO_MS * 2);
    expect(await t.service[method](meta('b', mime), 'u2')).toEqual(PENDING);
    expect(t.probes()).toBe(1);
    t.fake.open();
    await t.service.close();
  });

  it.each(['preview', 'snapshot'] as const)('FR-OPS-10 첨부 정보·권한은 재확인이 성공한 요청만 요청자로 1번 다시 읽고, 실패·평소 경로는 0번이다: %s', async (method) => {
    const mime = method === 'snapshot' ? PREVIEW_HTML_MIME : 'application/pdf';
    const down = setup({ probe: async () => false });
    await expect(down.service[method](meta('a', mime), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    await expect(down.service[method](meta('a', mime), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    expect(down.resolved).toEqual([]);
    const normal = setup({ available: true, probe: async () => true });
    expect(await normal.service[method](meta('a', mime), 'u1')).toEqual(PENDING);
    expect(normal.resolved).toEqual([]);
    const recovered = setup({ probe: async () => true });
    expect(await recovered.service[method](meta('a', mime), 'u1')).toEqual(PENDING);
    expect(await recovered.service[method](meta('b', mime), 'u2')).toEqual(PENDING);
    expect(recovered.resolved).toEqual([['u1', 'a', 'read']]);
    for (const t of [normal, recovered]) {
      t.fake.open();
      await t.service.close();
    }
  });

  it('FR-OPS-10 동시 요청(미리보기·스냅샷 섞임)은 재확인 1건에 합류한다', async () => {
    const gate = deferred();
    const t = setup({ probe: () => gate.promise });
    const requests = [
      ...Array.from({ length: 10 }, (_, i) => t.service.preview(meta('same'), `u${i}`)),
      ...Array.from({ length: 5 }, (_, i) => t.service.snapshot(meta('html', PREVIEW_HTML_MIME), `s${i}`)),
    ];
    await tick();
    expect(t.probes()).toBe(1);
    gate.resolve(true);
    for (const reply of await Promise.all(requests)) expect(reply).toEqual(PENDING);
    expect(t.probes()).toBe(1);
    // 첨부별 작업은 1건씩(실행 슬롯이 1개라 두 번째는 첫 작업 뒤에 시작).
    t.fake.open();
    await expect.poll(() => t.fake.calls.map((call) => call.filter)).toEqual(['pdf', 'html-snap']);
    await t.service.close();
  });

  it('FR-OPS-10 재확인 실패 뒤 PREVIEW_UNAVAILABLE_MEMO_MS 안에는 재확인 없이 503, 지나면 1회만 더 확인한다', async () => {
    const t = setup({ probe: async () => false });
    await expect(t.service.preview(meta('a'), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    t.advance(PREVIEW_UNAVAILABLE_MEMO_MS - 1);
    await expect(t.service.preview(meta('b'), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    await expect(t.service.snapshot(meta('h', PREVIEW_HTML_MIME), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    expect(t.probes()).toBe(1);
    t.advance(1);
    await Promise.all([1, 2, 3].map((i) => expect(t.service.preview(meta('a'), `u${i}`)).rejects.toMatchObject(UNAVAILABLE)));
    expect(t.probes()).toBe(2);
    expect(t.fake.calls).toHaveLength(0);
  });

  it('FR-OPS-10 간격은 재확인이 끝난 시각부터 세고, 시계가 뒤로 가면 기다리지 않고 다시 확인한다', async () => {
    const first = deferred();
    const answers = [first.promise, Promise.resolve(false), Promise.resolve(false)];
    const t = setup({ probe: () => answers.shift() ?? Promise.resolve(false) });
    const slow = expect(t.service.preview(meta('a'), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    await tick();
    t.advance(10_000);
    first.resolve(false);
    await slow;
    t.advance(PREVIEW_UNAVAILABLE_MEMO_MS - 1);
    await expect(t.service.preview(meta('a'), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    expect(t.probes()).toBe(1);
    t.advance(-3_600_000);
    await expect(t.service.preview(meta('a'), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    expect(t.probes()).toBe(2);
  });

  it('FR-OPS-10 probe가 예외를 던져도 503이고 다음 간격에 다시 확인한다', async () => {
    let broken = true;
    const t = setup({
      probe: () => {
        if (broken) throw new Error('probe');
        return Promise.resolve(true);
      },
    });
    await expect(t.service.preview(meta('a'), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    broken = false;
    t.advance(PREVIEW_UNAVAILABLE_MEMO_MS);
    expect(await t.service.preview(meta('a'), 'u1')).toEqual(PENDING);
    t.fake.open();
    await t.service.close();
  });

  it('FR-OPS-10 재확인을 기다리는 사이 결과가 저장되거나 원본이 만료되면 새 작업 없이 그 상태로 답한다', async () => {
    const gate = deferred();
    const t = setup({ probe: () => gate.promise });
    const cached = t.service.preview(meta('cached'), 'u1');
    const expired = t.service.preview(meta('expired', 'application/pdf', START + 1000), 'u1');
    const expiredSnapshot = expect(t.service.snapshot(meta('html', PREVIEW_HTML_MIME, START + 1000), 'u1')).rejects.toMatchObject({ statusCode: 404 });
    await tick();
    t.previews.set('cached', { status: 'failed', code: 'encrypted' });
    t.advance(1000);
    gate.resolve(true);
    expect(await cached).toEqual({ status: 200, body: { status: 'unavailable', code: 'encrypted' } });
    expect(await expired).toEqual({ status: 200, body: { status: 'unavailable', code: 'expired' } });
    await expiredSnapshot;
    expect(t.fake.calls).toHaveLength(0);
  });

  it('FR-OPS-10 킬 스위치(enabled=false)·미지원 형식·캐시 있음은 재확인하지 않는다', async () => {
    const off = setup({ enabled: false, probe: async () => true });
    await expect(off.service.preview(meta('a'), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    await expect(off.service.snapshot(meta('h', PREVIEW_HTML_MIME), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    expect(off.probes()).toBe(0);
    expect(off.availabilityLogs()).toEqual([]);
    const on = setup({ probe: async () => true });
    on.previews.set('a', { status: 'failed', code: 'encrypted' });
    expect((await on.service.preview(meta('a'), 'u1')).status).toBe(200);
    expect((await on.service.preview(meta('t', 'text/plain'), 'u1')).status).toBe(200);
    expect(on.probes()).toBe(0);
  });

  it('로그: 기동 판정 false 1줄·복구 1줄만(코드만), 기동 판정 true면 0줄', async () => {
    let up = false;
    const t = setup({ probe: async () => up });
    const down = { event: 'preview_availability', error_code: 'unavailable_at_startup' };
    expect(t.availabilityLogs()).toEqual([down]);
    await expect(t.service.preview(meta('a'), 'u1')).rejects.toMatchObject(UNAVAILABLE);
    expect(t.availabilityLogs()).toEqual([down]);
    up = true;
    t.advance(PREVIEW_UNAVAILABLE_MEMO_MS);
    await Promise.all([t.service.preview(meta('a'), 'u1'), t.service.preview(meta('b'), 'u2')]);
    expect(t.availabilityLogs()).toEqual([down, { event: 'preview_availability', error_code: 'recovered' }]);
    expect(setup({ available: true, probe: async () => true }).availabilityLogs()).toEqual([]);
    t.fake.open();
    await t.service.close();
  });
});
