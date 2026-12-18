import { describe, expect, it, vi } from 'vitest';
import { LOG_CANARIES } from '../../../../tools/log-canaries.js';
import type { AttachmentsStore } from '../../src/modules/attachments/repo.js';
import { createAttachmentsService } from '../../src/modules/attachments/service.js';
import type { ConversationsService } from '../../src/modules/conversations/service.js';
import { createOpsLogger } from '../../src/modules/ops/logger.js';
import { png } from './att-harness.js';
import { buildZip, docxEntries } from './fixtures/zip-builder.js';

/** 415 사유 ops 로그(B6): 판정에서 415로 끝나는 모든 경로가 `{ event: 'attachment_rejected', error_code: <사유> }` 한 줄을 남긴다. */
const FILENAME = LOG_CANARIES.filename ?? 'canary';
const OCTET = 'application/octet-stream';

function setup() {
  const lines: string[] = [];
  const insert = vi.fn().mockResolvedValue({});
  const service = createAttachmentsService({
    store: { insert } as unknown as AttachmentsStore,
    conversations: {} as ConversationsService,
    clock: () => 0,
    sniffClock: () => 0,
    logger: createOpsLogger((line) => lines.push(line)),
  });
  return { service, lines, insert };
}

const parsed = (lines: readonly string[]): unknown[] => lines.map((l) => JSON.parse(l) as unknown);

interface Case {
  readonly label: string;
  readonly bytes: Buffer;
  readonly declared: string;
  readonly name?: string;
  readonly code: string;
  readonly reason: string;
}

const CASES: readonly Case[] = [
  { label: 'ZIP 판정기 사유', bytes: buildZip(docxEntries(), { extraEocd: true }), declared: OCTET, name: 'a.docx', code: 'unsupported_media_type', reason: 'zip_eocd_multi' },
  {
    label: '겹친 엔트리 ZIP(후보 없음)',
    bytes: buildZip(docxEntries([{ name: 'word/a.xml', data: Buffer.from('<a/>') }, { name: 'word/b.xml', localHeaderOffset: 0, cdSize: 32 }])),
    declared: OCTET,
    name: 'a.docx',
    code: 'unsupported_media_type',
    reason: 'zip_overlap',
  },
  { label: '암호화 ZIP', bytes: buildZip(docxEntries([{ name: 'x.xml', flags: 1 }])), declared: OCTET, name: 'a.docx', code: 'encrypted_document', reason: 'zip_encrypted' },
  { label: '판정 0개(텍스트 아님)', bytes: Buffer.from([0x00, 0x01, 0x02]), declared: OCTET, name: 'a.txt', code: 'unsupported_media_type', reason: 'no_match' },
  { label: '미디어 선언 불일치', bytes: png(), declared: 'image/jpeg', code: 'unsupported_media_type', reason: 'media_mismatch' },
  { label: '미디어 값 저장 범위 밖', bytes: png(2 ** 31, 3), declared: 'image/png', code: 'unsupported_media_type', reason: 'column_range' },
  { label: '문서 선언 불일치', bytes: buildZip(docxEntries()), declared: 'application/pdf', name: 'a.docx', code: 'unsupported_media_type', reason: 'declared_mismatch' },
  { label: '확장자 불일치', bytes: buildZip(docxEntries()), declared: OCTET, name: 'a.pdf', code: 'extension_mismatch', reason: 'extension_mismatch' },
  {
    label: '매크로 확장자 불일치',
    bytes: buildZip(docxEntries([{ name: 'word/vbaProject.bin' }])),
    declared: OCTET,
    name: 'a.docx',
    code: 'macro_extension_mismatch',
    reason: 'macro_extension_mismatch',
  },
];

describe('attachment_rejected 로그', () => {
  it.each(CASES)('$label → 415 $code, 로그 error_code=$reason 한 줄(파일명 없음)', async (c) => {
    const { service, lines, insert } = setup();
    const name = c.name === undefined ? undefined : encodeURIComponent(`${FILENAME}-${c.name}`);
    await expect(service.upload('u1', 'c1', c.declared, c.bytes, name)).rejects.toMatchObject({ statusCode: 415, code: c.code });
    expect(insert).not.toHaveBeenCalled();
    expect(parsed(lines)).toEqual([{ event: 'attachment_rejected', error_code: c.reason }]);
    expect(lines.join('\n')).not.toContain(FILENAME);
  });

  it('400·413·저장 성공은 attachment_rejected를 남기지 않는다', async () => {
    const { service, lines } = setup();
    await expect(service.upload('u1', 'c1', OCTET, Buffer.alloc(0), 'a.docx')).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.upload('u1', 'c1', 'image/png', png(2, 3, 11 * 1024 * 1024))).rejects.toMatchObject({ statusCode: 413 });
    await service.upload('u1', 'c1', OCTET, buildZip(docxEntries()), 'a.docx');
    expect(lines).toEqual([]);
  });
});
