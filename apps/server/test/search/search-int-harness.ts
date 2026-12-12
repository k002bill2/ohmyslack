import type { LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import { searchResponseSchema, type SearchResponse } from '../../src/shared.js';
import type { Session } from '../auth/members-int-harness.js';
import { req, type ConvIntContext } from '../conversations/conv-int-harness.js';

/** 검색 int 테스트 공통 호출. setupConvInt가 searchStore를 함께 연결한다(운영 main.ts와 같은 조립). */
export function searchRaw(ctx: ConvIntContext, who: Session | undefined, query: Readonly<Record<string, string>>): Promise<LightMyRequestResponse> {
  return req(ctx.app, 'GET', `/api/search?${new URLSearchParams(query).toString()}`, who);
}

export async function search(ctx: ConvIntContext, who: Session, query: Readonly<Record<string, string>>): Promise<SearchResponse> {
  const res = await searchRaw(ctx, who, query);
  expect(res.statusCode, res.body).toBe(200);
  return searchResponseSchema.parse(res.json());
}

export async function hitIds(ctx: ConvIntContext, who: Session, q: string): Promise<string[]> {
  return (await search(ctx, who, { q })).results.map((h) => h.message_id);
}

/** 한 정렬의 전 페이지를 cursor로 따라가며 id를 모은다. */
export async function allPages(ctx: ConvIntContext, who: Session, q: string, sort: 'relevance' | 'newest', limit: number): Promise<string[]> {
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 100; page += 1) {
    const res: SearchResponse = await search(ctx, who, { q, sort, limit: String(limit), ...(cursor === null ? {} : { cursor }) });
    seen.push(...res.results.map((h) => h.message_id));
    cursor = res.next_cursor;
    if (cursor === null) return seen;
  }
  throw new Error('페이지가 끝나지 않음');
}

export const errorCode = (res: LightMyRequestResponse): string => res.json<{ error: { code: string } }>().error.code;
