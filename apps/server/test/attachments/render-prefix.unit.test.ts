import Fastify, { type FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { registerRenderRoute } from '../../src/modules/attachments/preview-routes.js';
import { createPgAttachmentsStore, type AttachmentMeta, type AttachmentsStore } from '../../src/modules/attachments/repo.js';
import { createAttachmentsService } from '../../src/modules/attachments/service.js';
import type { ConversationsService } from '../../src/modules/conversations/service.js';
import { PREVIEW_TEXT_MAX_BYTES } from '../../src/shared.js';

/**
 * FR-OPS-10 보조: `/render`는 blob 앞부분(PREVIEW_TEXT_MAX_BYTES + 1 — cutUtf8이 bytes[max]를 본다)만 저장소에서 읽는다(Security S1-01·S1-03).
 * 전체 바이트 메서드(다운로드 경로)는 쓰지 않고, 자동 HEAD도 같은 경로다. 참고 출처: 일반 관념(파일 미리보기 뷰어).
 */
const meta: AttachmentMeta = {
  id: '00000000-0000-4000-8000-000000000001',
  conversationId: 'c1',
  uploaderId: 'u1',
  messageId: 'm1',
  mime: 'text/html',
  byteSize: PREVIEW_TEXT_MAX_BYTES * 3,
  durationMs: null,
  width: null,
  height: null,
  filename: 'big.html',
  hasMacros: false,
  createdAt: new Date(0),
  expiresAt: new Date(10_000),
  deletedAt: null,
};

const BLOB = Buffer.concat([Buffer.alloc(PREVIEW_TEXT_MAX_BYTES - 1, 0x61), Buffer.from('가'.repeat(PREVIEW_TEXT_MAX_BYTES))]);

function prefixStore(): AttachmentsStore & { readonly lengths: number[] } {
  const lengths: number[] = [];
  return {
    lengths,
    insert: async () => meta,
    unboundUsage: async () => ({ count: 0, bytes: 0 }),
    get: async () => meta,
    bytes: async () => {
      throw new Error('전체 바이트를 읽으면 안 된다');
    },
    bytesPrefix: async (_id: string, length: number) => {
      lengths.push(length);
      return BLOB.subarray(0, length);
    },
    retain: async () => ({ unboundDeleted: 0, blobsDeleted: 0 }),
  };
}

const allow = { assertAccess: vi.fn(async () => undefined) } as unknown as ConversationsService;
const IFRAME = { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'same-origin' };

async function renderApp(store: AttachmentsStore) {
  const app = Fastify();
  const attachments = createAttachmentsService({ store, conversations: allow, clock: () => 0 });
  const access = async (request: FastifyRequest): Promise<void> => {
    request.attachmentAccess = meta;
  };
  registerRenderRoute(app, { attachments, preHandler: [access] });
  await app.ready();
  return app;
}

describe('FR-OPS-10 /render 앞부분 읽기', () => {
  it('FR-OPS-10 /render GET·HEAD는 저장소에서 PREVIEW_TEXT_MAX_BYTES + 1 바이트만 읽고 UTF-8 경계에서 자른 본문을 보낸다', async () => {
    const store = prefixStore();
    const app = await renderApp(store);
    const res = await app.inject({ method: 'GET', url: `/api/attachments/${meta.id}/render`, headers: IFRAME });
    expect(res.statusCode, res.body).toBe(200);
    expect(store.lengths).toEqual([PREVIEW_TEXT_MAX_BYTES + 1]);
    expect(res.rawPayload.length).toBe(PREVIEW_TEXT_MAX_BYTES - 1);
    expect(res.rawPayload.equals(BLOB.subarray(0, PREVIEW_TEXT_MAX_BYTES - 1))).toBe(true);

    const head = await app.inject({ method: 'HEAD', url: `/api/attachments/${meta.id}/render`, headers: IFRAME });
    expect(head.statusCode).toBe(200);
    expect(store.lengths).toEqual([PREVIEW_TEXT_MAX_BYTES + 1, PREVIEW_TEXT_MAX_BYTES + 1]);
    const headDenied = await app.inject({ method: 'HEAD', url: `/api/attachments/${meta.id}/render` });
    expect(headDenied.statusCode).toBe(404);
    expect(store.lengths).toHaveLength(2);
    await app.close();
  });

  it('readPrefix는 만료·blob 없음이면 404다', async () => {
    const expired = createAttachmentsService({ store: prefixStore(), conversations: allow, clock: () => 20_000 });
    await expect(expired.readPrefix(meta, 10)).rejects.toMatchObject({ statusCode: 404 });
    const missing = createAttachmentsService({ store: { ...prefixStore(), bytesPrefix: async () => undefined }, conversations: allow, clock: () => 0 });
    await expect(missing.readPrefix(meta, 10)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('pg 저장소 bytesPrefix는 substring으로 요청 길이만 읽는다(파라미터 바인딩)', async () => {
    const seen: { text: string; params: unknown[] }[] = [];
    const query = vi.fn(async (text: string, params: unknown[] = []) => {
      seen.push({ text, params });
      return { rows: [{ bytes: Buffer.from('abc') }], rowCount: 1 };
    });
    const store = createPgAttachmentsStore({ query } as never);
    expect((await store.bytesPrefix('a', 3))?.toString()).toBe('abc');
    expect(seen[0]?.text).toContain('substring(bytes from 1 for $2)');
    expect(seen[0]?.params).toEqual(['a', 3]);
  });
});
