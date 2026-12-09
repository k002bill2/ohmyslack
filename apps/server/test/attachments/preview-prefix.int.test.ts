import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createPgAttachmentsStore } from '../../src/modules/attachments/repo.js';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import { ATTACHMENT_FILENAME_HEADER } from '../../src/shared.js';
import type { Session } from '../auth/members-int-harness.js';
import { as, createChannel, setupConvInt, teardownConvInt, type ConvIntContext } from '../conversations/conv-int-harness.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import { HTML } from './att-harness.js';

/**
 * 저장소 앞부분 읽기(Security S1-01): 실DB `bytesPrefix`. S1 사용처 0 — S2 `/render`(정화 경로, ADR-005 §7)가 재사용한다.
 * 참고 출처: 일반 관념(파일 미리보기 뷰어).
 */
let ctx: ConvIntContext | undefined;

afterEach(async () => {
  await teardownConvInt(ctx);
  ctx = undefined;
});

const OCTET = 'application/octet-stream';

function docUpload(app: FastifyInstance, session: Session, conversationId: string, bytes: Buffer, name: string): Promise<LightMyRequestResponse> {
  return app.inject({
    method: 'POST',
    url: `/api/attachments?conversation_id=${conversationId}`,
    headers: {
      host: HOST,
      origin: ORIGIN,
      cookie: `${SESSION_COOKIE}=${session.token}`,
      'x-csrf-token': session.csrf,
      'content-type': OCTET,
      [ATTACHMENT_FILENAME_HEADER]: encodeURIComponent(name),
    },
    payload: bytes,
  });
}

/** 업로드 후 첨부 ID. `mime`을 주면 저장(판정) MIME이 그 값인지 함께 확인한다. */
async function docId(app: FastifyInstance, session: Session, conversationId: string, bytes: Buffer, name: string, mime?: string): Promise<string> {
  const res = await docUpload(app, session, conversationId, bytes, name);
  expect(res.statusCode, `${name} ${res.body}`).toBe(201);
  const body = res.json<{ attachment_id: string; attachment: { mime: string } }>();
  if (mime !== undefined) expect(body.attachment.mime, name).toBe(mime);
  return body.attachment_id;
}

describe('저장소 앞부분 읽기', () => {
  it('FR-OPS-10 저장소 bytesPrefix는 실DB에서 요청 길이만 돌려주고 파일보다 길면 전체, 없는 blob은 undefined다(S1-01)', async () => {
    ctx = await setupConvInt();
    const a = await as(ctx.app, 'a');
    const channel = await createChannel(ctx.app, a, 'render-prefix');
    const original = Buffer.concat([HTML, Buffer.from('가'.repeat(1000))]);
    const id = await docId(ctx.app, a, channel, original, 'p.html', 'text/html');
    const store = createPgAttachmentsStore(ctx.schema.pool);
    const cut = await store.bytesPrefix(id, 10);
    expect(cut?.length).toBe(10);
    expect(cut?.equals(original.subarray(0, 10))).toBe(true);
    expect((await store.bytesPrefix(id, original.length + 100))?.equals(original)).toBe(true);
    expect(await store.bytesPrefix(randomUUID(), 10)).toBeUndefined();
  });
});
