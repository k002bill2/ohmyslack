/**
 * FR-OPS-10 보조(Security S1-02): 서버가 Range를 무시하고 200 전체를 보내도 미리보기 받기는 앞 PREVIEW_TEXT_MAX_BYTES에서 읽기를 멈추고
 * 스트림을 취소하며, 돌려주는 바이트는 상한 크기의 새 버퍼다(큰 원 버퍼를 붙잡지 않음 — 메모리 상한).
 * 참고 출처: 일반 관념(Streams API).
 */
import { describe, expect, it } from 'vitest';
import { PREVIEW_TEXT_MAX_BYTES } from '../../../../../packages/shared/src/index.js';
import { fetchPreviewBytes } from '../../../src/features/conversation/attachments/preview-load.js';

const CHUNK = 64 * 1024;

function bigBody(totalBytes: number) {
  const seen = { pulled: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (seen.pulled >= totalBytes) {
        controller.close();
        return;
      }
      seen.pulled += CHUNK;
      controller.enqueue(new Uint8Array(CHUNK).fill(0x61));
    },
    cancel() {
      seen.cancelled = true;
    },
  }, { highWaterMark: 0 });
  return { stream, seen };
}

describe('FR-OPS-10 fetchPreviewBytes 메모리 상한', () => {
  it('FR-OPS-10 200 전체 응답(상한의 여러 배)이면 상한까지만 읽고 스트림을 취소하며 상한 크기 버퍼만 돌려준다', async () => {
    const { stream, seen } = bigBody(PREVIEW_TEXT_MAX_BYTES * 8);
    const result = await fetchPreviewBytes('/api/attachments/x', new AbortController().signal, async () => new Response(stream, { status: 200 }));
    expect(result.kind).toBe('bytes');
    if (result.kind !== 'bytes') return;
    expect(result.bytes.length).toBe(PREVIEW_TEXT_MAX_BYTES);
    expect(result.bytes.buffer.byteLength).toBe(PREVIEW_TEXT_MAX_BYTES);
    expect(seen.cancelled).toBe(true);
    expect(seen.pulled).toBeLessThanOrEqual(PREVIEW_TEXT_MAX_BYTES + CHUNK);
  });

  it('상한보다 짧은 206 응답은 끝까지 읽어 그대로 돌려준다', async () => {
    const result = await fetchPreviewBytes('/api/attachments/x', new AbortController().signal, async () => new Response('hello', { status: 206 }));
    expect(result.kind === 'bytes' && new TextDecoder().decode(result.bytes)).toBe('hello');
  });
});
