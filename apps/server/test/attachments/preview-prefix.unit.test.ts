import { describe, expect, it, vi } from 'vitest';
import { createPgAttachmentsStore, type AttachmentMeta, type AttachmentsStore } from '../../src/modules/attachments/repo.js';
import { createAttachmentsService } from '../../src/modules/attachments/service.js';
import type { ConversationsService } from '../../src/modules/conversations/service.js';
import { PREVIEW_TEXT_MAX_BYTES } from '../../src/shared.js';

/**
 * 미리보기 앞부분 읽기(Security S1-01): `readPrefix`·`bytesPrefix`는 blob 앞 `length`바이트만 읽는다.
 * S1 사용처 0 — S2 `/render`(정화 경로, ADR-005 §7)가 재사용한다. 참고 출처: 일반 관념(파일 미리보기 뷰어).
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

describe('미리보기 앞부분 읽기', () => {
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
