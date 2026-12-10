import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { createPgPreviewStore } from '../../src/modules/attachments/preview-repo.js';
import type { ConversionInput, ConversionResult, PreviewConverter } from '../../src/modules/attachments/preview-worker.js';
import type { Session } from '../auth/members-int-harness.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { PREVIEW_FAILED_JOB_COST_BYTES } from '../../src/shared.js';
import { png } from './att-harness.js';
import { getPreview, readyPages, settle, taggedPdf, uploadPdf } from './preview-harness.js';

/**
 * FR-OPS-10 좁은 화면 HTML 「전체 보기」 스냅샷(ADR-005 §7 D1-a, TRD §6-1-2 (8)). 변환기는 가짜 — 서버가 저장된 정화본만 `html-snap` 필터로 넘기고,
 * 결과를 `attachment_html_snapshots`에 저장하며, `rendered.snapshot`·POST·기존 `/preview/pages/{n}`이 계약대로 답하는지 본다.
 */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const SANITIZED = Buffer.from('<!doctype html><meta charset="utf-8"><p style="display:grid">정화된 본문</p>', 'utf8');

interface Scripted {
  readonly converter: PreviewConverter;
  readonly calls: ConversionInput[];
  /** html-snap 작업을 막아 둔다(풀 때까지 또는 마감 신호까지). */
  hold(): void;
  release(): void;
}

function scripted(snap: () => ConversionResult): Scripted {
  const calls: ConversionInput[] = [];
  let held = false;
  let waiters: (() => void)[] = [];
  const converter: PreviewConverter = async (input, signal) => {
    calls.push(input);
    if (input.filter === 'sanitize-html') return { kind: 'html', html: SANITIZED };
    if (input.filter !== 'html-snap') return readyPages(1);
    if (held) {
      const aborted = await new Promise<boolean>((resolve) => {
        waiters.push(() => resolve(false));
        signal.addEventListener('abort', () => resolve(true), { once: true });
      });
      if (aborted) return { kind: 'timeout' };
    }
    return snap();
  };
  return {
    converter,
    calls,
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      const w = waiters;
      waiters = [];
      w.forEach((f) => f());
    },
  };
}

const snapCalls = (s: Scripted): ConversionInput[] => s.calls.filter((call) => call.filter === 'html-snap');

function snapshot(app: FastifyInstance, session: Session | undefined, id: string): Promise<LightMyRequestResponse> {
  if (session !== undefined) return req(app, 'POST', `/api/attachments/${id}/preview/snapshot`, session);
  return app.inject({ method: 'POST', url: `/api/attachments/${id}/preview/snapshot`, headers: { host: HOST, origin: ORIGIN } });
}

const uploadHtml = (app: FastifyInstance, s: Session, channel: string): Promise<string> =>
  uploadPdf(app, s, channel, Buffer.from(`<!doctype html><p>원본 ${randomUUID()}</p><script>x()</script>`), 'page.html', 'application/octet-stream');

/** 정화까지 끝낸 HTML 첨부(rendered). */
async function renderedHtml(c: ConvIntContext, s: Session, channel: string): Promise<string> {
  const id = await uploadHtml(c.app, s, channel);
  await getPreview(c.app, s, id);
  const done = await settle(c.app, s, id);
  if (done.json<{ status: string }>().status !== 'rendered') throw new Error(`정화 실패: ${done.body}`);
  return id;
}

/** snapshot이 pending이 아니게 될 때까지 GET /preview 재조회. */
async function settleSnapshot(app: FastifyInstance, s: Session, id: string): Promise<unknown> {
  const until = Date.now() + 5000;
  for (;;) {
    const body = (await getPreview(app, s, id)).json<{ snapshot?: { status: string } }>();
    if (body.snapshot?.status !== 'pending' || Date.now() > until) return body;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const count = async (c: ConvIntContext, table: string, id: string): Promise<number> =>
  Number((await c.schema.pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table} WHERE attachment_id = $1`, [id])).rows[0]?.n);

const errorCode = (res: LightMyRequestResponse): string | undefined => res.json<{ error?: { code?: string } }>().error?.code;

describe('좁은 화면 HTML 스냅샷(FR-OPS-10, ADR-005 §7 D1-a)', () => {
  it('FR-OPS-10 정화 뒤 POST 1회로 html-snap 작업(입력 = 저장된 정화본) → rendered.snapshot ready, 재요청은 멱등, 쪽은 기존 /preview/pages/{n}', async () => {
    const fake = scripted(() => readyPages(2, true));
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'snap');
    const id = await uploadHtml(c.app, a, channel);
    // 정화 전 요청은 409(정화본이 없으면 작업을 만들지 않는다).
    const early = await snapshot(c.app, a, id);
    expect(early.statusCode).toBe(409);
    expect(errorCode(early)).toBe('preview_not_ready');
    await getPreview(c.app, a, id);
    expect((await settle(c.app, a, id)).json()).toEqual({ status: 'rendered', snapshot: { status: 'none' } });
    expect(snapCalls(fake)).toHaveLength(0);

    const first = await snapshot(c.app, a, id);
    expect(first.statusCode).toBe(202);
    expect(first.json()).toEqual({ status: 'pending' });
    expect(first.headers['retry-after']).toBe('1');
    const ready = { status: 'ready', page_count: 2, truncated: true, pages: [1, 2].map((n) => ({ page_no: n, width: 1131, height: 1600 })) };
    expect(await settleSnapshot(c.app, a, id)).toEqual({ status: 'rendered', snapshot: ready });
    expect(snapCalls(fake)).toHaveLength(1);
    expect(snapCalls(fake)[0]?.bytes.equals(SANITIZED)).toBe(true);
    // 멱등: 이미 있으면 그대로(새 작업 0).
    const again = await snapshot(c.app, a, id);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(ready);
    expect(snapCalls(fake)).toHaveLength(1);
    expect([await count(c, 'attachment_html_snapshots', id), await count(c, 'attachment_html_snapshot_pages', id), await count(c, 'attachment_previews', id)]).toEqual([1, 2, 0]);
    const page = await getPreview(c.app, a, id, '/pages/2');
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toBe('image/png');
    expect(page.headers['cache-control']).toBe('no-store');
    expect((await getPreview(c.app, a, id, '/pages/3')).statusCode).toBe(404);
  });

  it('FR-OPS-10 진행 중 재요청은 합류(작업 1개), 권한: 미인증 401·비참여자 404·HTML 아닌 첨부 404·만료 404, 메시지 삭제 때 스냅샷도 함께 지운다', async () => {
    const fake = scripted(() => readyPages(1));
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const d = await as(c.app, 'd');
    const channel = await createChannel(c.app, a, 'snap-access');
    const id = await renderedHtml(c, a, channel);
    fake.hold();
    expect((await snapshot(c.app, a, id)).statusCode).toBe(202);
    expect((await snapshot(c.app, a, id)).statusCode).toBe(202);
    expect((await getPreview(c.app, a, id)).json()).toEqual({ status: 'rendered', snapshot: { status: 'pending' } });
    expect(snapCalls(fake)).toHaveLength(1);
    fake.release();
    expect(await settleSnapshot(c.app, a, id)).toMatchObject({ snapshot: { status: 'ready' } });

    expect((await snapshot(c.app, undefined, id)).statusCode).toBe(401);
    // 상태 변경 요청이라 세션 CSRF 필수(다른 POST와 같은 accountGuard) — 쿠키만 있고 X-CSRF-Token이 없으면 403.
    const noCsrf = await c.app.inject({ method: 'POST', url: `/api/attachments/${id}/preview/snapshot`, headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${a.token}` } });
    expect([noCsrf.statusCode, errorCode(noCsrf)]).toEqual([403, 'csrf_rejected']);
    expect((await snapshot(c.app, d, id)).statusCode).toBe(404);
    expect((await getPreview(c.app, d, id, '/pages/1')).statusCode).toBe(404);
    expect((await snapshot(c.app, a, randomUUID())).statusCode).toBe(404);
    const pdf = await uploadPdf(c.app, a, channel, taggedPdf('p'));
    expect((await snapshot(c.app, a, pdf)).statusCode).toBe(404);

    const expiring = await renderedHtml(c, a, channel);
    await c.schema.pool.query("UPDATE attachments SET expires_at = now() - interval '1 second' WHERE id = $1", [expiring]);
    expect((await snapshot(c.app, a, expiring)).statusCode).toBe(404);
    expect(snapCalls(fake)).toHaveLength(1);

    const posted = await req(c.app, 'POST', `/api/conversations/${channel}/messages`, a, { client_message_id: randomUUID(), body: 'x', attachment_ids: [id] });
    expect(posted.statusCode).toBe(201);
    const messageId = posted.json<{ message: { id: string } }>().message.id;
    expect((await req(c.app, 'DELETE', `/api/messages/${messageId}`, a)).statusCode).toBe(200);
    expect([await count(c, 'attachment_html_snapshots', id), await count(c, 'attachment_html_snapshot_pages', id)]).toEqual([0, 0]);
    expect((await getPreview(c.app, a, id, '/pages/1')).statusCode).toBe(404);
    // 삭제된 첨부 요청도 거절(존재 은닉 404), 새 작업 0.
    expect((await snapshot(c.app, a, id)).statusCode).toBe(404);
    expect(snapCalls(fake)).toHaveLength(1);
  });

  it('FR-OPS-10 실패는 conversion_failed로 캐시, 실행 마감은 저장 없이 timeout 기억, S4가 남긴 HTML PNG 행은 스냅샷을 막지 않는다', async () => {
    let result: ConversionResult = { kind: 'failed', code: 'conversion_failed' };
    const fake = scripted(() => result);
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'snap-fail');
    const broken = await renderedHtml(c, a, channel);
    expect((await snapshot(c.app, a, broken)).statusCode).toBe(202);
    expect(await settleSnapshot(c.app, a, broken)).toEqual({ status: 'rendered', snapshot: { status: 'unavailable', code: 'conversion_failed' } });
    const cached = await snapshot(c.app, a, broken);
    expect([cached.statusCode, cached.json()]).toEqual([200, { status: 'unavailable', code: 'conversion_failed' }]);
    expect(snapCalls(fake)).toHaveLength(1);
    expect((await getPreview(c.app, a, broken, '/pages/1')).statusCode).toBe(404);

    result = { kind: 'timeout' };
    const slow = await renderedHtml(c, a, channel);
    expect((await snapshot(c.app, a, slow)).statusCode).toBe(202);
    expect(await settleSnapshot(c.app, a, slow)).toEqual({ status: 'rendered', snapshot: { status: 'unavailable', code: 'timeout' } });
    const memo = await snapshot(c.app, a, slow);
    expect([memo.statusCode, memo.json()]).toEqual([200, { status: 'unavailable', code: 'timeout' }]);
    expect(await count(c, 'attachment_html_snapshots', slow)).toBe(0);

    result = readyPages(1);
    const legacy = await renderedHtml(c, a, channel);
    expect(await createPgPreviewStore(c.schema.pool).saveIfAlive(legacy, { status: 'ready', truncated: false, pages: [{ pageNo: 1, width: 10, height: 10, png: png(10, 10) }] }, new Date())).toBe(true);
    expect((await snapshot(c.app, a, legacy)).statusCode).toBe(202);
    expect(await settleSnapshot(c.app, a, legacy)).toMatchObject({ snapshot: { status: 'ready', pages: [{ page_no: 1, width: 1131, height: 1600 }] } });
    const page = await getPreview(c.app, a, legacy, '/pages/1');
    expect(page.rawPayload.equals(png(1131, 1600, 8))).toBe(true);
  });

  it('FR-OPS-10 플래그: PREVIEW_HTML_SNAPSHOT_ENABLED=false면 snapshot 필드 없음·POST 503·HTML 쪽 503(실제 크기는 그대로), PREVIEW_ENABLED=false면 POST 503', async () => {
    const fake = scripted(() => readyPages(1));
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true, snapshotEnabled: false } });
    let c = ctx;
    let a = await as(c.app, 'a');
    let channel = await createChannel(c.app, a, 'snap-off');
    const id = await uploadHtml(c.app, a, channel);
    await getPreview(c.app, a, id);
    expect((await settle(c.app, a, id)).json()).toEqual({ status: 'rendered' });
    const off = await snapshot(c.app, a, id);
    expect([off.statusCode, errorCode(off)]).toEqual([503, 'preview_unavailable']);
    const page = await getPreview(c.app, a, id, '/pages/1');
    expect([page.statusCode, errorCode(page)]).toEqual([503, 'preview_unavailable']);
    expect(snapCalls(fake)).toHaveLength(0);
    await teardownConvInt(ctx);

    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true, enabled: false } });
    c = ctx;
    a = await as(c.app, 'a');
    channel = await createChannel(c.app, a, 'snap-kill');
    const killed = await uploadHtml(c.app, a, channel);
    const res = await snapshot(c.app, a, killed);
    expect([res.statusCode, errorCode(res)]).toEqual([503, 'preview_unavailable']);
    expect(snapCalls(fake)).toHaveLength(0);
  });

  it('FR-OPS-10 일일 생성 바이트 상한은 미리보기와 공유 — 스냅샷 저장 바이트가 기록되고 넘으면 POST 429 + Retry-After', async () => {
    const fake = scripted(() => readyPages(1));
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true, dailyBytesPerUser: 1 } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'snap-quota');
    const first = await renderedHtml(c, a, channel);
    const second = await uploadHtml(c.app, a, channel);
    // 정화 저장 바이트가 상한(1 B)을 넘겨 두 번째 정화부터 막힌다 — 스냅샷도 같은 창을 본다.
    expect((await getPreview(c.app, a, second)).statusCode).toBe(429);
    const res = await snapshot(c.app, a, first);
    expect(res.statusCode).toBe(429);
    expect(errorCode(res)).toBe('preview_quota_exceeded');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(snapCalls(fake)).toHaveLength(0);
  });

  it('SNAP-SEC-01 고정 비용 PREVIEW_FAILED_JOB_COST_BYTES는 실행 마감 timeout에만 기록(다음 새 작업 429) — 빠른 실패(conversion_failed)는 비용 0(다음 새 작업 202)', async () => {
    const outcomes: readonly [ConversionResult, number][] = [[{ kind: 'timeout' }, 429], [{ kind: 'failed', code: 'conversion_failed' }, 202]];
    for (const [outcome, next] of outcomes) {
      const fake = scripted(() => outcome);
      ctx = await setupConvInt({ preview: { converter: fake.converter, available: true, dailyBytesPerUser: PREVIEW_FAILED_JOB_COST_BYTES } });
      const c = ctx;
      const a = await as(c.app, 'a');
      const channel = await createChannel(c.app, a, 'snap-cost');
      const first = await renderedHtml(c, a, channel);
      const second = await renderedHtml(c, a, channel);
      expect((await snapshot(c.app, a, first)).statusCode, outcome.kind).toBe(202);
      expect(await settleSnapshot(c.app, a, first), outcome.kind).toMatchObject({ snapshot: { status: 'unavailable' } });
      const over = await snapshot(c.app, a, second);
      expect(over.statusCode, outcome.kind).toBe(next);
      if (next === 429) expect(errorCode(over), outcome.kind).toBe('preview_quota_exceeded');
      await teardownConvInt(ctx);
      ctx = undefined;
    }
  });

  it('FR-OPS-10 스냅샷 작업 도중 메시지를 지우면 결과를 버린다(스냅샷·쪽 0행) — 버린 결과는 일일 상한에 비용을 기록하지 않는다', async () => {
    const fake = scripted(() => readyPages(2));
    ctx = await setupConvInt({ preview: { converter: fake.converter, available: true, dailyBytesPerUser: PREVIEW_FAILED_JOB_COST_BYTES } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'snap-race');
    const id = await renderedHtml(c, a, channel);
    const posted = await req(c.app, 'POST', `/api/conversations/${channel}/messages`, a, { client_message_id: randomUUID(), body: 'x', attachment_ids: [id] });
    expect(posted.statusCode).toBe(201);
    fake.hold();
    expect((await snapshot(c.app, a, id)).statusCode).toBe(202);
    // 작업이 변환기 안에 들어갈 때까지(시간 대기 아님 — 호출 기록 관찰).
    while (snapCalls(fake).length === 0) await new Promise((resolve) => setImmediate(resolve));
    expect((await req(c.app, 'DELETE', `/api/messages/${posted.json<{ message: { id: string } }>().message.id}`, a)).statusCode).toBe(200);
    fake.release();
    // 장벽: 전역 슬롯 1(FIFO) — 뒤에 넣은 정화 작업이 끝났으면 앞선 스냅샷 작업(저장 시도 포함)도 끝났다.
    const next = await renderedHtml(c, a, channel);
    expect([await count(c, 'attachment_html_snapshots', id), await count(c, 'attachment_html_snapshot_pages', id)]).toEqual([0, 0]);
    expect((await snapshot(c.app, a, next)).statusCode).toBe(202);
  });
});
