import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { PREVIEW_DEADLINE_MS } from '../../src/shared.js';
import type { Session } from '../auth/members-int-harness.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { download } from './att-harness.js';
import { fakeConverter, getPreview, previewRows, readyPages, settle, taggedPdf, uploadPdf } from './preview-harness.js';

/** FR-OPS-10 S2 지정 테스트(DEV_DESIGN 6-8-3 lifecycle 행, 정본: TRD §6-1-2 (2)·(3)·(5), §5-1 S6). */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const DAY = 24 * 60 * 60 * 1000;
const ATTACHMENT_CSP = "sandbox; default-src 'none'; frame-ancestors 'none'";

async function bindToMessage(c: ConvIntContext, who: Session, conversationId: string, attachmentId: string): Promise<string> {
  const res = await req(c.app, 'POST', `/api/conversations/${conversationId}/messages`, who, { client_message_id: randomUUID(), body: 'x', attachment_ids: [attachmentId] });
  if (res.statusCode !== 201) throw new Error(`메시지 생성 실패: ${res.statusCode} ${res.body}`);
  return res.json<{ message: { id: string } }>().message.id;
}

const rowsFor = async (c: ConvIntContext, id: string): Promise<number> =>
  Number((await c.schema.pool.query<{ n: string }>('SELECT count(*)::text AS n FROM attachment_previews WHERE attachment_id = $1', [id])).rows[0]?.n);

describe('첨부 미리보기 수명(FR-OPS-10 S2)', () => {
  it('FR-OPS-10 미리보기는 대기열 초과 503 preview_busy·마감 504 preview_timeout을 캐시하지 않고 원본 만료·메시지 삭제 때 같은 문장·트랜잭션에서 지워지며 변환 중 삭제된 원본의 결과는 저장되지 않는다', async () => {
    // 1) 혼잡: 사용자당 2개 초과 503(다른 사용자는 202), 실행 1 + 대기열 5가 차면 503. Retry-After, DB 저장 0.
    const busy = fakeConverter(() => readyPages(1));
    ctx = await setupConvInt({ preview: { converter: busy.converter, available: true } });
    let c = ctx;
    const users: Record<string, Session> = {};
    for (const u of ['a', 'b', 'c', 'l']) users[u] = await as(c.app, u);
    const a = users['a'] as Session;
    const channel = await createChannel(c.app, a, 'busy');
    const docs: Record<string, string[]> = {};
    for (const [u, s] of Object.entries(users)) {
      if (u !== 'a') await req(c.app, 'POST', `/api/conversations/${channel}/join`, s);
      docs[u] = [];
      for (let i = 0; i < 3; i += 1) docs[u]?.push(await uploadPdf(c.app, s, channel, taggedPdf(`${u}${i}`)));
    }
    const doc = (u: string, i: number): string => docs[u]?.[i] ?? '';
    expect((await getPreview(c.app, a, doc('a', 0))).statusCode).toBe(202);
    expect((await getPreview(c.app, a, doc('a', 1))).statusCode).toBe(202);
    const over = await getPreview(c.app, a, doc('a', 2));
    expect(over.statusCode).toBe(503);
    expect(over.json<{ error: { code: string } }>().error.code).toBe('preview_busy');
    expect(over.headers['retry-after']).toBe(String(Math.ceil(PREVIEW_DEADLINE_MS / 1000)));
    // 같은 첨부 재조회는 합류(사용자당 상한에 세지 않음 — 202).
    expect((await getPreview(c.app, a, doc('a', 1))).statusCode).toBe(202);
    for (const u of ['b', 'c']) {
      expect((await getPreview(c.app, users[u] as Session, doc(u, 0))).statusCode, u).toBe(202);
      expect((await getPreview(c.app, users[u] as Session, doc(u, 1))).statusCode, u).toBe(202);
    }
    // 실행 1 + 대기 5 = 6 — L의 첫 작업은 대기열 초과 503.
    const full = await getPreview(c.app, users['l'] as Session, doc('l', 0));
    expect(full.statusCode).toBe(503);
    expect(full.json<{ error: { code: string } }>().error.code).toBe('preview_busy');
    expect(await previewRows(c.schema)).toEqual({ previews: 0, pages: 0 });
    busy.open();
    expect((await settle(c.app, a, doc('a', 0))).statusCode).toBe(200);
    // 혼잡은 기억하지 않는다: 자리가 나면 같은 첨부의 다음 조회는 새 작업(202).
    expect((await getPreview(c.app, a, doc('a', 2))).statusCode).toBe(202);
    await teardownConvInt(ctx);

    // 2) 실행 마감: 504 preview_timeout(메모리 기억 동안 재변환 0), DB 저장 0.
    const slow = fakeConverter(() => readyPages(1));
    ctx = await setupConvInt({ preview: { converter: slow.converter, available: true, gate: { deadlineMs: 50, killGraceMs: 50 } } });
    c = ctx;
    const a2 = await as(c.app, 'a');
    const ch2 = await createChannel(c.app, a2, 'slow');
    const stuck = await uploadPdf(c.app, a2, ch2, taggedPdf('stuck'));
    expect((await getPreview(c.app, a2, stuck)).statusCode).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const timedOut = await getPreview(c.app, a2, stuck);
    expect(timedOut.statusCode).toBe(504);
    expect(timedOut.json<{ error: { code: string } }>().error.code).toBe('preview_timeout');
    expect((await getPreview(c.app, a2, stuck)).statusCode).toBe(504);
    expect(slow.calls).toHaveLength(1);
    expect(await previewRows(c.schema)).toEqual({ previews: 0, pages: 0 });
    await teardownConvInt(ctx);

    // 3) 원본과 함께 삭제: 만료 CTE·메시지 삭제 트랜잭션·안전망, 변환 중 삭제 → 저장 0.
    let now = Date.now();
    const life = fakeConverter(() => readyPages(2), true);
    ctx = await setupConvInt({ clock: () => now, preview: { converter: life.converter, available: true } });
    c = ctx;
    const a3 = await as(c.app, 'a');
    const ch3 = await createChannel(c.app, a3, 'life');
    const ready = async (tag: string): Promise<{ id: string; message: string }> => {
      const id = await uploadPdf(c.app, a3, ch3, taggedPdf(tag));
      const message = await bindToMessage(c, a3, ch3, id);
      expect((await settle(c.app, a3, id)).statusCode).toBe(200);
      expect(await rowsFor(c, id)).toBe(1);
      return { id, message };
    };
    const deleted = await ready('deleted');
    expect((await req(c.app, 'DELETE', `/api/messages/${deleted.message}`, a3)).statusCode).toBe(200);
    expect(await rowsFor(c, deleted.id)).toBe(0);
    expect((await getPreview(c.app, a3, deleted.id)).json()).toEqual({ status: 'unavailable', code: 'expired' });
    expect((await getPreview(c.app, a3, deleted.id, '/pages/1')).statusCode).toBe(404);

    // 변환 중 원본 삭제: 작업이 바이트를 읽은 뒤 막혀 있는 동안 메시지 삭제 → 풀어도 결과 저장 0.
    life.close();
    const racing = await uploadPdf(c.app, a3, ch3, taggedPdf('racing'));
    const racingMsg = await bindToMessage(c, a3, ch3, racing);
    expect((await getPreview(c.app, a3, racing)).statusCode).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect((await req(c.app, 'DELETE', `/api/messages/${racingMsg}`, a3)).statusCode).toBe(200);
    life.open();
    expect((await settle(c.app, a3, racing)).json()).toEqual({ status: 'unavailable', code: 'expired' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await rowsFor(c, racing)).toBe(0);

    // 안전망: deleted_at이 있는데 남은 미리보기 행(경합 잔여)은 보존 삭제가 지운다.
    await c.schema.pool.query("INSERT INTO attachment_previews (attachment_id, status, failure_code, created_at) VALUES ($1, 'failed', 'conversion_failed', now())", [deleted.id]);
    const service = c.app.domainServices?.attachments;
    if (service === undefined) throw new Error('첨부 서비스 없음');
    await service.runRetention();
    expect(await rowsFor(c, deleted.id)).toBe(0);

    // 보존 만료: deleted_at을 찍고 바이트를 지우는 같은 CTE 문장에서 미리보기(+페이지 CASCADE)도 지운다.
    const expiring = await ready('expiring');
    const pagesBefore = await c.schema.pool.query('SELECT count(*)::int AS n FROM attachment_preview_pages WHERE attachment_id = $1', [expiring.id]);
    expect(pagesBefore.rows[0]).toEqual({ n: 2 });
    // 페이지 PNG·다운로드 응답 CSP(T-07): frame-ancestors 'none', 전역 HTML·API CSP도 'none' 유지.
    const page = await getPreview(c.app, a3, expiring.id, '/pages/1');
    expect(page.headers['content-security-policy']).toBe(ATTACHMENT_CSP);
    expect((await download(c.app, a3, expiring.id)).headers['content-security-policy']).toBe(ATTACHMENT_CSP);
    expect(String((await getPreview(c.app, a3, expiring.id)).headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    expect(String((await req(c.app, 'GET', '/api/healthz')).headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    // HTML 정화 렌더(ADR-005 §7 D1 원안 복귀): 메인 리스너에 /render 하나 — 그 응답 CSP만 frame-ancestors 'self'(preview-html.int).
    expect([...new Set(c.app.accessRoutes.filter((r) => r.url.endsWith('/render')).map((r) => r.url))]).toEqual(['/api/attachments/:id/render']);
    now += 91 * DAY;
    await service.runRetention();
    expect(await rowsFor(c, expiring.id)).toBe(0);
    expect(await previewRows(c.schema)).toEqual({ previews: 0, pages: 0 });
    expect((await c.schema.pool.query('SELECT deleted_at IS NOT NULL AS gone FROM attachments WHERE id = $1', [expiring.id])).rows[0]).toEqual({ gone: true });
  });
});
