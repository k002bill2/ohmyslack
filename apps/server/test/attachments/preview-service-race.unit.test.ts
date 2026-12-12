import { describe, expect, it } from 'vitest';
import type { AttachmentMeta } from '../../src/modules/attachments/repo.js';
import type { AttachmentsService } from '../../src/modules/attachments/service.js';
import { createPreviewGate, type PreviewGate } from '../../src/modules/attachments/preview-gate.js';
import type { CachedHtml, CachedPreview, PreviewStore, PreviewToSave } from '../../src/modules/attachments/preview-repo.js';
import { createPreviewService, type PreviewService } from '../../src/modules/attachments/preview-service.js';
import { PREVIEW_HTML_MIME } from '../../src/shared.js';
import { fakeConverter, readyPages, type FakeConverter } from './preview-harness.js';

/**
 * FR-OPS-10 캐시 확인 ↔ 작업 종료 경합(preview-dup-flake): 요청이 DB 캐시를 읽는 사이 같은 첨부 작업이 결과를 커밋하고 게이트에서 빠지면,
 * 읽은 「캐시 없음」은 이미 낡은 값이다. 그 값으로 새 작업을 내면 같은 첨부를 두 번 변환한다(변환 비용 2배, 일일 바이트 창 이중 기록).
 * 경합은 캐시 읽기를 배리어로 붙잡아 결정적으로 만든다.
 */
const NOW = Date.parse('2026-12-13T00:00:00Z');

function meta(id: string, mime: AttachmentMeta['mime']): AttachmentMeta {
  return {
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
    createdAt: new Date(NOW),
    expiresAt: new Date(NOW + 86_400_000),
    deletedAt: null,
  };
}

/** 메모리 캐시. hold()를 걸면 다음 캐시 읽기는 호출 시점 값을 들고 release()까지 기다린다(요청이 낡은 값을 쥔 채 멈춘 상태). */
function heldStore() {
  const previews = new Map<string, PreviewToSave>();
  const htmls = new Map<string, Buffer>();
  const snapshots = new Map<string, PreviewToSave>();
  let barrier: { skip: number; readonly wait: Promise<void>; readonly reached: () => void } | undefined;
  const read = async <T>(value: T): Promise<T> => {
    if (barrier !== undefined && barrier.skip > 0) {
      barrier.skip -= 1;
      return value;
    }
    const held = barrier;
    barrier = undefined;
    if (held !== undefined) {
      held.reached();
      await held.wait;
    }
    return value;
  };
  const toCached = (p: PreviewToSave | undefined): CachedPreview | undefined =>
    p === undefined ? undefined : p.status === 'failed' ? p : { status: 'ready', pageCount: p.pages.length, truncated: p.truncated, pages: p.pages };
  const store: PreviewStore = {
    get: (id) => read(toCached(previews.get(id))),
    getHtml: (id) => read<CachedHtml | undefined>(htmls.has(id) ? { status: 'ready', byteSize: htmls.get(id)?.length ?? 0 } : undefined),
    html: async (id) => htmls.get(id),
    saveHtmlIfAlive: async (id, render) => {
      if (render.status === 'ready' && !htmls.has(id)) htmls.set(id, render.html);
      return true;
    },
    page: async () => undefined,
    saveIfAlive: async (id, preview) => {
      if (!previews.has(id)) previews.set(id, preview);
      return true;
    },
    getSnapshot: (id) => read(toCached(snapshots.get(id))),
    snapshotPage: async () => undefined,
    saveSnapshotIfAlive: async (id, preview) => {
      if (!snapshots.has(id)) snapshots.set(id, preview);
      return true;
    },
  };
  return {
    store,
    htmls,
    /** skip개 다음의 캐시 읽기를 붙잡는다. reached = 그 읽기가 값을 쥔 시점, release = 놓아준다. */
    hold(skip = 0) {
      let release: () => void = () => undefined;
      let reachedResolve: () => void = () => undefined;
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reached = new Promise<void>((resolve) => {
        reachedResolve = resolve;
      });
      barrier = { skip, wait, reached: reachedResolve };
      return { reached, release };
    },
  };
}

function setup(wrap: (gate: PreviewGate) => PreviewGate = (gate) => gate): { service: PreviewService; fake: FakeConverter; cache: ReturnType<typeof heldStore>; gate: ReturnType<typeof createPreviewGate> } {
  const cache = heldStore();
  const fake = fakeConverter(() => readyPages(2));
  const gate = createPreviewGate({ now: () => NOW });
  const attachments = { read: async (m: AttachmentMeta) => ({ meta: m, bytes: Buffer.from('%PDF-1.4\n%two\n') }) } as unknown as AttachmentsService;
  const service = createPreviewService({ attachments, store: cache.store, gate: wrap(gate), converter: fake.converter, enabled: true, available: true, clock: () => NOW });
  return { service, fake, cache, gate };
}

/** 캐시를 읽을 때마다 어느 첨부든 작업 하나가 끝난 것처럼 보이는 게이트 — 읽기가 끝내 안정되지 않는다. */
function neverStable(gate: PreviewGate): PreviewGate {
  let settled = 0;
  return { state: (key) => gate.state(key), submit: (key, userId, job) => gate.submit(key, userId, job), settledCount: () => (settled += 1), close: () => gate.close() };
}

/**
 * 캐시 읽기(get)와 결과 저장(saveIfAlive)을 각각 붙잡는 저장소. 두 I/O가 같은 틱 근처에 끝나는 상황을 만든다:
 * 한쪽을 풀고 offset 마이크로태스크 뒤 다른 쪽을 푼다(QA P3-1 탐침 방식).
 */
async function gapTrial(offset: number, saveFirst: boolean): Promise<{ readonly status: number; readonly calls: number }> {
  const previews = new Map<string, PreviewToSave>();
  let releaseGet: (() => void) | undefined;
  let releaseSave: (() => void) | undefined;
  let holdGet = false;
  let holdSave = false;
  const hold = (set: (release: () => void) => void): Promise<void> => new Promise<void>((resolve) => set(resolve));
  const store: PreviewStore = {
    get: async (id) => {
      const p = previews.get(id);
      if (holdGet) {
        holdGet = false;
        await hold((r) => (releaseGet = r));
      }
      return p === undefined ? undefined : p.status === 'failed' ? p : { status: 'ready', pageCount: p.pages.length, truncated: p.truncated, pages: p.pages };
    },
    saveIfAlive: async (id, preview) => {
      if (!previews.has(id)) previews.set(id, preview);
      if (holdSave) {
        holdSave = false;
        await hold((r) => (releaseSave = r));
      }
      return true;
    },
    getHtml: async () => undefined,
    html: async () => undefined,
    saveHtmlIfAlive: async () => true,
    page: async () => undefined,
    getSnapshot: async () => undefined,
    snapshotPage: async () => undefined,
    saveSnapshotIfAlive: async () => true,
  };
  const fake = fakeConverter(() => readyPages(2));
  const gate = createPreviewGate({ now: () => NOW });
  const attachments = { read: async (m: AttachmentMeta) => ({ meta: m, bytes: Buffer.from('%PDF-1.4\n%gap\n') }) } as unknown as AttachmentsService;
  const service = createPreviewService({ attachments, store, gate, converter: fake.converter, enabled: true, available: true, clock: () => NOW });
  const doc = meta('pdf-gap', 'application/pdf');
  expect((await service.preview(doc, 'u1')).status).toBe(202);

  holdGet = true;
  holdSave = true;
  const poll = service.preview(doc, 'u1');
  fake.open();
  for (let i = 0; i < 200 && (releaseGet === undefined || releaseSave === undefined); i += 1) await new Promise((resolve) => setImmediate(resolve));
  const [first, second] = saveFirst ? [releaseSave, releaseGet] : [releaseGet, releaseSave];
  if (first === undefined || second === undefined) throw new Error('캐시 읽기와 결과 저장이 둘 다 붙잡히지 않았다');
  first();
  for (let k = 0; k < offset; k += 1) await Promise.resolve();
  second();

  const reply = await poll;
  await untilSettled(gate, doc.id);
  const calls = fake.calls.length;
  await service.close();
  return { status: reply.status, calls };
}

/** 작업이 결과를 저장하고 게이트에서 빠질 때까지(= 키가 pending이 아니게 될 때까지) 마이크로태스크를 돈다. */
async function untilSettled(gate: ReturnType<typeof createPreviewGate>, key: string): Promise<void> {
  for (let i = 0; i < 1000 && gate.state(key) === 'pending'; i += 1) await new Promise((resolve) => setImmediate(resolve));
  expect(gate.state(key)).toBeUndefined();
}

describe('미리보기 캐시 확인 ↔ 작업 종료 경합(FR-OPS-10)', () => {
  it('FR-OPS-10 폴링 요청이 캐시를 읽는 사이 같은 첨부 작업이 끝나도 두 번째 변환을 만들지 않는다', async () => {
    const { service, fake, cache, gate } = setup();
    const doc = meta('pdf-1', 'application/pdf');
    expect((await service.preview(doc, 'u1')).status).toBe(202);
    expect(fake.calls).toHaveLength(1);

    const held = cache.hold();
    const poll = service.preview(doc, 'u1');
    await held.reached;
    fake.open();
    await untilSettled(gate, doc.id);
    held.release();

    // 읽는 사이 작업이 끝났으므로 캐시를 다시 읽어 방금 커밋된 결과를 돌려준다(새 작업 0).
    expect(await poll).toMatchObject({ status: 200, body: { status: 'ready', page_count: 2 } });
    expect(fake.calls).toHaveLength(1);
    expect(await service.preview(doc, 'u1')).toMatchObject({ status: 200, body: { status: 'ready', page_count: 2 } });
    expect(fake.calls).toHaveLength(1);
    await service.close();
  });

  it('FR-OPS-10 캐시를 읽는 사이 다른 요청이 낸 작업이 시작·종료돼도 두 번째 변환을 만들지 않는다', async () => {
    const { service, fake, cache, gate } = setup();
    const doc = meta('pdf-2', 'application/pdf');
    const held = cache.hold();
    const slow = service.preview(doc, 'u1');
    await held.reached;
    expect((await service.preview(doc, 'u2')).status).toBe(202);
    fake.open();
    await untilSettled(gate, doc.id);
    held.release();

    expect(await slow).toMatchObject({ status: 200, body: { status: 'ready' } });
    expect(fake.calls).toHaveLength(1);
    expect(await service.preview(doc, 'u1')).toMatchObject({ status: 200, body: { status: 'ready' } });
    expect(fake.calls).toHaveLength(1);
    await service.close();
  });

  it('FR-OPS-10 스냅샷 요청이 스냅샷 캐시를 읽는 사이 스냅샷 작업이 끝나도 두 번째 html-snap 변환을 만들지 않는다', async () => {
    const { service, fake, cache, gate } = setup();
    const doc = meta('html-1', PREVIEW_HTML_MIME);
    cache.htmls.set(doc.id, Buffer.from('<!doctype html><p>x</p>'));
    expect((await service.snapshot(doc, 'u1')).status).toBe(202);
    expect(fake.calls.map((c) => c.filter)).toEqual(['html-snap']);

    // snapshot()은 정화본 상태(getHtml) → 스냅샷 캐시(getSnapshot) 순으로 읽는다. 정화본 읽기는 통과시키고 스냅샷 캐시 읽기를 붙잡는다.
    const held = cache.hold(1);
    const poll = service.snapshot(doc, 'u1');
    await held.reached;
    fake.open();
    await untilSettled(gate, `${doc.id}:snap`);
    held.release();

    expect(await poll).toMatchObject({ status: 200, body: { status: 'ready', page_count: 2 } });
    expect(fake.calls).toHaveLength(1);
    expect(await service.snapshot(doc, 'u1')).toMatchObject({ status: 200, body: { status: 'ready', page_count: 2 } });
    expect(fake.calls).toHaveLength(1);
    await service.close();
  });

  it('FR-OPS-10 스냅샷 캐시를 읽는 사이 다른 첨부 작업이 끝나도 스냅샷 작업을 제출한다(오판 실패 없음)', async () => {
    const { service, fake, cache, gate } = setup();
    const other = meta('pdf-3', 'application/pdf');
    const doc = meta('html-2', PREVIEW_HTML_MIME);
    cache.htmls.set(doc.id, Buffer.from('<!doctype html><p>y</p>'));
    expect((await service.preview(other, 'u2')).status).toBe(202);

    const held = cache.hold(1);
    const post = service.snapshot(doc, 'u1');
    await held.reached;
    fake.open();
    await untilSettled(gate, other.id);
    held.release();

    expect(await post).toEqual({ status: 202, body: { status: 'pending' } });
    // 웹은 POST를 한 번만 보내고 GET /preview의 rendered.snapshot만 본다 — 'none'이면 스냅샷 실패로 표시된다.
    const polled = await service.preview(doc, 'u1');
    expect(polled.status).toBe(200);
    const snapshot = polled.body.status === 'rendered' ? polled.body.snapshot?.status : undefined;
    expect(['pending', 'ready']).toContain(snapshot);
    await untilSettled(gate, `${doc.id}:snap`);
    expect(fake.calls.map((c) => c.filter)).toEqual(['pdf', 'html-snap']);
    await service.close();
  });

  it('FR-OPS-10 미리보기 캐시를 읽는 사이 다른 첨부 작업이 끝나면 다시 읽고 바로 작업을 제출한다', async () => {
    const { service, fake, cache, gate } = setup();
    const other = meta('pdf-4', 'application/pdf');
    const doc = meta('pdf-5', 'application/pdf');
    expect((await service.preview(other, 'u2')).status).toBe(202);

    const held = cache.hold();
    const poll = service.preview(doc, 'u1');
    await held.reached;
    fake.open();
    await untilSettled(gate, other.id);
    held.release();

    expect((await poll).status).toBe(202);
    await untilSettled(gate, doc.id);
    expect(fake.calls).toHaveLength(2);
    expect(await service.preview(doc, 'u1')).toMatchObject({ status: 200, body: { status: 'ready', page_count: 2 } });
    expect(fake.calls).toHaveLength(2);
    await service.close();
  });

  it('FR-OPS-10 캐시 읽기가 끝난 직후 호출부가 재개하기 전에 같은 첨부 작업이 끝나도 두 번째 변환을 만들지 않는다', async () => {
    const trials: { readonly offset: number; readonly saveFirst: boolean; readonly status: number; readonly calls: number }[] = [];
    for (const saveFirst of [true, false]) {
      for (let offset = 0; offset <= 8; offset += 1) trials.push({ offset, saveFirst, ...(await gapTrial(offset, saveFirst)) });
    }
    expect(trials.filter((t) => t.calls !== 1)).toEqual([]);
  });

  it('FR-OPS-10 캐시 읽기가 끝내 안정되지 않으면 GET은 작업을 제출하지 않고 202를 준다', async () => {
    const { service, fake, gate } = setup(neverStable);
    const doc = meta('pdf-6', 'application/pdf');
    expect(await service.preview(doc, 'u1')).toEqual({ status: 202, body: { status: 'pending' } });
    expect(gate.state(doc.id)).toBeUndefined();
    expect(fake.calls).toHaveLength(0);
    await service.close();
  });

  it('FR-OPS-10 스냅샷 캐시 읽기가 끝내 안정되지 않아도 스냅샷 POST는 작업을 제출한다(작업 없는 202 없음)', async () => {
    const { service, fake, cache, gate } = setup(neverStable);
    const doc = meta('html-3', PREVIEW_HTML_MIME);
    cache.htmls.set(doc.id, Buffer.from('<!doctype html><p>z</p>'));
    expect(await service.snapshot(doc, 'u1')).toEqual({ status: 202, body: { status: 'pending' } });
    expect(gate.state(`${doc.id}:snap`)).toBe('pending');
    fake.open();
    await untilSettled(gate, `${doc.id}:snap`);
    expect(fake.calls.map((c) => c.filter)).toEqual(['html-snap']);
    await service.close();
  });
});
