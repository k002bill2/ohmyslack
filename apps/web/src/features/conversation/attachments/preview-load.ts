import { PREVIEW_TEXT_MAX_BYTES, isAttachmentTextMime, type AttachmentDocMime } from '../../../../../../packages/shared/src/index.js';
import { REQUEST_TIMEOUT_MS } from '../../../data/api.js';
import type { ActionFailure } from '../../../data/index.js';

/**
 * 서버가 PNG 페이지로 변환하는 웹 대상 형식(TRD §6-1-2 (1) 단계표). S2 PDF + S3 Word·Excel·PowerPoint(OOXML·매크로 OOXML·OLE) — HWP(S4)는 그 단계에서 더한다.
 * 형식 판정을 서버 `unsupported` 응답에 맡기지 않는 이유: 대상이 아닌 카드에 버튼을 두면 열자마자 「미리 볼 수 없습니다」만 보인다.
 */
export const PREVIEW_PAGE_MIMES: readonly AttachmentDocMime[] = Object.freeze([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-word.document.macroEnabled.12',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel.sheet.macroEnabled.12',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  'application/vnd.ms-powerpoint',
]);

/**
 * 첨부 미리보기 형식 판정(TRD §6-1-2 (1)): 텍스트 계열(`text/html` 포함 — 원문 텍스트, 렌더는 S2-b 정화 후 ADR-005 §7) → 고정폭 텍스트,
 * `text/csv` → 표, `PREVIEW_PAGE_MIMES` → 서버 PNG 페이지. 그 밖은 null — 카드에 미리보기 진입을 두지 않는다. 진입 여부는 이 함수 하나로만 정한다.
 */
export type PreviewKind = 'text' | 'csv' | 'pages';

export function previewKindOf(mime: string): PreviewKind | null {
  if ((PREVIEW_PAGE_MIMES as readonly string[]).includes(mime)) return 'pages';
  if (!isAttachmentTextMime(mime)) return null;
  return mime === 'text/csv' ? 'csv' : 'text';
}

/** 앞 바이트 받기 결과. `gone` = 404(만료·삭제·접근 상실, 존재 은폐). */
export type PreviewBytes =
  | { readonly kind: 'bytes'; readonly bytes: Uint8Array }
  | { readonly kind: 'gone' }
  | { readonly kind: 'failed'; readonly failure: ActionFailure };

type PreviewFetch = (url: string, init: RequestInit) => Promise<Response>;

export const TIMED_OUT = Symbol('timeout');

/** 요청 시간 상한 타이머(`REQUEST_TIMEOUT_MS`) — `Promise.race`로 응답과 겨룬다. */
export function timer(ms: number): { readonly done: Promise<typeof TIMED_OUT>; readonly clear: () => void } {
  let id: ReturnType<typeof setTimeout> | undefined;
  const done = new Promise<typeof TIMED_OUT>((resolve) => {
    id = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  return { done, clear: () => clearTimeout(id) };
}

/**
 * 응답 본문을 앞 `max`바이트까지만 읽는다: 넘으면 읽기를 멈추고 스트림을 취소하며, 결과는 상한 크기의 새 버퍼다(Security S1-02 —
 * 서버가 Range를 무시하고 200 전체를 줘도 메모리는 상한 안). 참고 출처: 일반 관념(Streams API).
 */
async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (res.body === null) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  if (size >= max) await reader.cancel();
  const out = new Uint8Array(Math.min(size, max));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, out.length - offset);
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * 같은 출처 다운로드를 `Range: bytes=0-<PREVIEW_TEXT_MAX_BYTES-1>`로 받는다(TRD §6-1-2 (6), 서버 단일 범위 206 지원 — routes.ts parseRange).
 * 서버가 Range를 무시하고 200 전체를 주면 앞 상한까지만 읽고 멈춘다(`readCapped`). 빈 파일은 416(시작 0 ≥ 크기 0)이라 빈 바이트로 본다.
 * 바이트는 호출자 메모리에만 둔다(B7). 중단(signal)은 그대로 던지고, 시간 상한(REQUEST_TIMEOUT_MS)은 결과 미확인 실패다.
 */
export async function fetchPreviewBytes(url: string, signal: AbortSignal, fetchFn: PreviewFetch = (u, i) => fetch(u, i)): Promise<PreviewBytes> {
  const limit = timer(REQUEST_TIMEOUT_MS);
  try {
    const request = fetchFn(url, {
      credentials: 'include',
      cache: 'no-store',
      headers: { range: `bytes=0-${PREVIEW_TEXT_MAX_BYTES - 1}` },
      signal,
    }).then(async (res) => ({ res, body: res.ok ? await readCapped(res, PREVIEW_TEXT_MAX_BYTES) : new Uint8Array(0) }));
    const outcome = await Promise.race([request, limit.done]);
    if (outcome === TIMED_OUT) return { kind: 'failed', failure: { status: 'network', timedOut: true } };
    const { res, body } = outcome;
    if (res.status === 404) return { kind: 'gone' };
    if (res.status === 416) return { kind: 'bytes', bytes: new Uint8Array(0) };
    if (!res.ok) return { kind: 'failed', failure: { status: res.status } };
    return { kind: 'bytes', bytes: body };
  } catch (err) {
    if (signal.aborted) throw err;
    return { kind: 'failed', failure: { status: 'network' } };
  } finally {
    limit.clear();
  }
}

/**
 * UTF-8 디코드(TRD §6-1-2 (6)): 선두 BOM 제거(TextDecoder 기본), 잘린 입력이면 끝의 불완전 다중 바이트를 버린다
 * (`stream: true`는 미완성 시퀀스를 내보내지 않고 다음 호출을 기다린다 — 다음 호출 없음).
 */
export function decodePreviewText(bytes: Uint8Array, truncated: boolean): string {
  return new TextDecoder('utf-8').decode(bytes, { stream: truncated });
}
