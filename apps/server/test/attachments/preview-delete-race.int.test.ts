import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import type { Session } from '../auth/members-int-harness.js';
import { as, createChannel, req, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { expireBound } from '../../src/modules/attachments/repo.js';
import { png } from './att-harness.js';
import { fakeConverter, previewRows, readyPages, taggedPdf, uploadPdf } from './preview-harness.js';

/**
 * 변환 저장과 원본 삭제가 겹칠 때(review P2-2, TRD §6-1-2 (5) ②): 저장 트랜잭션 T1이 첨부 행을 FOR UPDATE로 잡고 미리보기를 넣는 동안
 * 삭제가 시작되면, 삭제의 UPDATE는 T1 커밋까지 기다린다. 그 뒤 미리보기 삭제는 **별도 문장**(새 스냅샷)이라 T1이 넣은 행을 본다 → 행 0.
 */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const DAY = 24 * 60 * 60 * 1000;

async function bindToMessage(c: ConvIntContext, who: Session, conversationId: string, attachmentId: string): Promise<string> {
  const res = await req(c.app, 'POST', `/api/conversations/${conversationId}/messages`, who, { client_message_id: randomUUID(), body: 'x', attachment_ids: [attachmentId] });
  if (res.statusCode !== 201) throw new Error(`메시지 생성 실패: ${res.statusCode} ${res.body}`);
  return res.json<{ message: { id: string } }>().message.id;
}

/** T1: 저장 경로와 같은 잠금(첨부 행 FOR UPDATE) + 미리보기·페이지 INSERT, 커밋은 호출자가. */
async function holdSave(pool: pg.Pool, attachmentId: string): Promise<{ client: pg.PoolClient; pid: number }> {
  const client = await pool.connect();
  await client.query('BEGIN');
  const pid = (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid ?? -1;
  await client.query('SELECT id FROM attachments WHERE id = $1 FOR UPDATE', [attachmentId]);
  await client.query("INSERT INTO attachment_previews (attachment_id, status, page_count, truncated, created_at) VALUES ($1, 'ready', 1, false, now())", [attachmentId]);
  const page = png(10, 10);
  await client.query('INSERT INTO attachment_preview_pages (attachment_id, page_no, png, width, height, byte_size) VALUES ($1, 1, $2, 10, 10, $3)', [attachmentId, page, page.length]);
  return { client, pid };
}

/** 다른 백엔드가 T1의 행 잠금을 기다리기 시작할 때까지(잠금 대기 관찰 — 시간 대기 아님). */
async function waitForLockWaiter(pool: pg.Pool, holderPid: number): Promise<void> {
  const until = Date.now() + 10_000;
  for (;;) {
    const res = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND $1 = ANY(pg_blocking_pids(pid))",
      [holderPid],
    );
    if ((res.rows[0]?.n ?? 0) > 0) return;
    if (Date.now() > until) throw new Error('삭제가 T1 잠금을 기다리지 않음');
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe('미리보기 저장·삭제 겹침(review P2-2)', () => {
  it('메시지 삭제가 저장 트랜잭션의 첨부 행 잠금을 기다렸다가 진행해도 그 트랜잭션이 넣은 미리보기 행이 남지 않는다', async () => {
    const conv = fakeConverter(() => readyPages(1), true);
    ctx = await setupConvInt({ preview: { converter: conv.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'race');
    const id = await uploadPdf(c.app, a, channel, taggedPdf('race'));
    const message = await bindToMessage(c, a, channel, id);
    const t1 = await holdSave(c.schema.pool, id);
    try {
      const deleting = req(c.app, 'DELETE', `/api/messages/${message}`, a);
      await waitForLockWaiter(c.schema.pool, t1.pid);
      await t1.client.query('COMMIT');
      expect((await deleting).statusCode).toBe(200);
    } finally {
      t1.client.release();
    }
    expect(await previewRows(c.schema)).toEqual({ previews: 0, pages: 0 });
  });

  // ③ 안전망(retain 끝의 고아 정리)이 ②의 누락을 덮지 않게 ② 단계만 실행한다(review2 P3-2) — 옛 CTE 한 문장으로 되돌리면 RED.
  it('보존 만료 삭제(retain ② 단독)도 저장 트랜잭션과 겹쳤을 때 미리보기 행이 남지 않는다', async () => {
    let now = Date.now();
    const conv = fakeConverter(() => readyPages(1), true);
    ctx = await setupConvInt({ clock: () => now, preview: { converter: conv.converter, available: true } });
    const c = ctx;
    const a = await as(c.app, 'a');
    const channel = await createChannel(c.app, a, 'race2');
    const id = await uploadPdf(c.app, a, channel, taggedPdf('race2'));
    await bindToMessage(c, a, channel, id);
    now += 91 * DAY;
    const t1 = await holdSave(c.schema.pool, id);
    try {
      const retaining = expireBound(c.schema.pool, new Date(now));
      await waitForLockWaiter(c.schema.pool, t1.pid);
      await t1.client.query('COMMIT');
      await retaining;
    } finally {
      t1.client.release();
    }
    expect(await previewRows(c.schema)).toEqual({ previews: 0, pages: 0 });
    const left = await c.schema.pool.query<{ gone: boolean; blobs: number }>(
      'SELECT a.deleted_at IS NOT NULL AS gone, (SELECT count(*)::int FROM attachment_blobs b WHERE b.attachment_id = a.id) AS blobs FROM attachments a WHERE a.id = $1',
      [id],
    );
    expect(left.rows[0]).toEqual({ gone: true, blobs: 0 });
  });
});
