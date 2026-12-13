import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { HttpError } from '../../http/errors.js';
import {
  SEARCH_ERROR_INVALID_QUERY,
  SEARCH_ERROR_RATE_LIMITED,
  SEARCH_ERROR_TIMEOUT,
  searchQueryErrorCode,
  searchQuerySchema,
  splitSearchTerms,
  type SearchResponse,
} from '../../shared.js';
import { requireAuth } from '../auth/guards.js';
import { decodeSearchCursor } from './cursor.js';
import { hasSearchFilters, searchFingerprint, toSearchFilters } from './filters.js';
import type { SearchInput, SearchOutcome, SearchService } from './service.js';
import { SearchTimeoutError } from './store.js';

export interface SearchRouteDeps {
  readonly search: SearchService;
  /** 계정 가드(쿠키 세션, markAccountGuard 표식). GET이라 CSRF 없음. */
  readonly account: preHandlerAsyncHookHandler;
}

/**
 * 입력 검증(400). 레이트리밋보다 먼저라 400은 버킷을 소비하지 않는다. q·sort·limit·알 수 없는 키 오류 → `invalid_query`,
 * 필터만의 오류(형식·순서·반복) → `invalid_filter`, 그다음 커서(형식·정렬·질의 지문 불일치) → `invalid_query`(R3.41).
 */
function parseInput(request: FastifyRequest): SearchInput {
  const parsed = searchQuerySchema.safeParse(request.query);
  if (!parsed.success) throw new HttpError(400, searchQueryErrorCode(parsed.error));
  const { q, sort, cursor, limit } = parsed.data;
  const terms = splitSearchTerms(q);
  const phrase = terms.join(' ');
  const filters = toSearchFilters(parsed.data);
  const fingerprint = searchFingerprint(phrase, sort, filters);
  const after = cursor === undefined ? undefined : decodeSearchCursor(cursor, sort, { fingerprint, filtered: hasSearchFilters(filters) });
  if (cursor !== undefined && after === undefined) throw new HttpError(400, SEARCH_ERROR_INVALID_QUERY);
  return { terms, phrase, sort, limit, filters, fingerprint, ...(after === undefined ? {} : { after }) };
}

async function handle(search: SearchService, request: FastifyRequest, reply: FastifyReply): Promise<SearchResponse> {
  const userId = requireAuth(request).user.id;
  const input = parseInput(request);
  let outcome: SearchOutcome;
  try {
    outcome = await search.search(userId, input, (listener) => {
      // 인증·입력 검증 중에 이미 끊겼으면 'close'가 지나갔으므로 곧바로 알린다(r2 P3-2).
      if (reply.raw.destroyed || request.raw.destroyed || request.raw.socket?.destroyed === true) {
        listener();
        return;
      }
      // 응답을 다 쓰기 전에 연결이 닫힘 = 클라이언트 끊김(웹의 최신 요청 우선 취소 등).
      reply.raw.once('close', () => {
        if (!reply.raw.writableFinished) listener();
      });
    });
  } catch (e) {
    if (e instanceof SearchTimeoutError) throw new HttpError(503, SEARCH_ERROR_TIMEOUT);
    throw e;
  }
  if (outcome.kind === 'rate_limited') {
    reply.header('retry-after', String(outcome.retryAfterSeconds));
    throw new HttpError(429, SEARCH_ERROR_RATE_LIMITED);
  }
  return outcome.response;
}

/**
 * 메시지 검색 라우트(TRD R3.39, FR-OPS-06 1단계). 사람 메인 리스너 전용 — 봇 리스너에는 등록하지 않는다.
 * 검사 순서: 인증 401(가드) → 입력 400(`invalid_query` → `invalid_filter` → 커서 `invalid_query`, R3.41) → 상한 429(계정당 실행 1 + 대기 1 → 분당 버킷, R3.40) → 조회. 로그에는 라우트 패턴만 남고 쿼리스트링(검색어)은 남지 않는다.
 */
export function registerSearchRoutes(app: FastifyInstance, deps: SearchRouteDeps): void {
  app.get('/api/search', { config: { access: 'account' }, preHandler: deps.account }, (request, reply) => handle(deps.search, request, reply));
}
