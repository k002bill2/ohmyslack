import { z } from 'zod';
import { SEARCH_TERMS_MAX, type SearchSort } from '../../shared.js';

/** 검색 키셋 위치. micros = created_at 에포크 마이크로초(10진 문자열), score는 relevance 정렬에서만. */
export type SearchCursorKey =
  | { readonly sort: 'relevance'; readonly score: number; readonly micros: string; readonly id: string }
  | { readonly sort: 'newest'; readonly micros: string; readonly id: string };

/** 9999-12-31T23:59:59.999999Z의 에포크 마이크로초 — bigint·timestamptz 연산이 넘치지 않는 상한(19자리 숫자는 400). */
const MICROS_MAX = 253402300799999999n;
const SCORE_MAX = SEARCH_TERMS_MAX + 2;
const micros = z.string().regex(/^\d{1,19}$/);
/** 질의 지문(filters.ts searchFingerprint). 1단계 커서에는 없다. */
const fingerprint = z.string().regex(/^[A-Za-z0-9_-]{22}$/).optional();

const payloadSchema = z.discriminatedUnion('s', [
  z.object({ s: z.literal('r'), sc: z.number().int().min(0).max(SCORE_MAX), t: micros, i: z.uuid(), f: fingerprint }).strict(),
  z.object({ s: z.literal('n'), t: micros, i: z.uuid(), f: fingerprint }).strict(),
]);

/** 커서를 받은 요청의 질의 묶음(R3.41). 지문 있는 커서는 같은 지문에서만, 지문 없는 옛 커서는 필터 없는 요청에서만 유효. */
export interface SearchCursorBinding {
  readonly fingerprint: string;
  readonly filtered: boolean;
}

/** 불투명 cursor(base64url JSON). 내용은 계약이 아니다 — 클라이언트는 받은 값을 그대로 돌려준다. */
export function encodeSearchCursor(key: SearchCursorKey, fingerprintOf?: string): string {
  const base = key.sort === 'relevance' ? { s: 'r', sc: key.score, t: key.micros, i: key.id } : { s: 'n', t: key.micros, i: key.id };
  const payload = fingerprintOf === undefined ? base : { ...base, f: fingerprintOf };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

const bound = (f: string | undefined, binding: SearchCursorBinding | undefined): boolean =>
  binding === undefined || (f === undefined ? !binding.filtered : f === binding.fingerprint);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** 형식 밖·범위 밖·요청 정렬과 다른 cursor, 질의 묶음(binding)과 다른 cursor면 undefined(→ 400 invalid_query). */
export function decodeSearchCursor(token: string, sort: SearchSort, binding?: SearchCursorBinding): SearchCursorKey | undefined {
  if (token.length === 0 || token.length > 500 || !/^[A-Za-z0-9_-]+$/.test(token)) return undefined;
  const parsed = payloadSchema.safeParse(parseJson(Buffer.from(token, 'base64url').toString('utf8')));
  if (!parsed.success || BigInt(parsed.data.t) > MICROS_MAX || !bound(parsed.data.f, binding)) return undefined;
  const p = parsed.data;
  const id = p.i.toLowerCase();
  if (p.s === 'r') return sort === 'relevance' ? { sort, score: p.sc, micros: p.t, id } : undefined;
  return sort === 'newest' ? { sort, micros: p.t, id } : undefined;
}
