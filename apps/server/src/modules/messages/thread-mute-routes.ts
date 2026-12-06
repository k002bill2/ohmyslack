import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../../http/errors.js';
import type { ThreadMutedResponse, ThreadMuteWriteResponse } from '../../shared.js';
import { requireAuth } from '../auth/guards.js';
import type { ThreadMuteOutcome, ThreadMuteService } from './thread-mute-service.js';

export interface ThreadMuteRouteDeps {
  readonly threadMutes: ThreadMuteService;
  /** 계정 가드(쿠키 세션 — Origin·CSRF는 전역 요청 가드). */
  readonly account: preHandlerAsyncHookHandler;
  /** `message` 메타 가드(action read): root_id로 assertAccess 단일 판정. */
  readonly readableMessage: readonly preHandlerAsyncHookHandler[];
}

const idParams = z.object({ id: z.uuid() });

function rootId(request: FastifyRequest): string {
  const parsed = idParams.safeParse(request.params);
  if (!parsed.success) throw new HttpError(404, 'not_found');
  return parsed.data.id.toLowerCase();
}

const writeView = (o: ThreadMuteOutcome): ThreadMuteWriteResponse => ({ root_message_id: o.rootId, muted: o.muted, muted_at: o.mutedAt?.toISOString() ?? null });

/** 스레드 알림 끄기 라우트(FR-MSG-15, TRD §3 R3.16). 경로 변수 `:id`는 TRD `{root_id}`(replies와 같은 규칙). 사람 메인 리스너 전용. */
export function registerThreadMuteRoutes(app: FastifyInstance, deps: ThreadMuteRouteDeps): void {
  const { threadMutes } = deps;
  const onRoot = [...deps.readableMessage];
  const path = '/api/threads/:id/mute';
  app.put(path, { config: { access: 'message' }, preHandler: onRoot }, async (request) =>
    writeView(await threadMutes.write(requireAuth(request).user.id, rootId(request), 'mute')),
  );
  app.delete(path, { config: { access: 'message' }, preHandler: onRoot }, async (request) =>
    writeView(await threadMutes.write(requireAuth(request).user.id, rootId(request), 'unmute')),
  );
  app.get('/api/threads/muted', { config: { access: 'account' }, preHandler: deps.account }, async (request): Promise<ThreadMutedResponse> => ({
    root_message_ids: [...(await threadMutes.mutedRootIds(requireAuth(request).user.id))],
  }));
}
