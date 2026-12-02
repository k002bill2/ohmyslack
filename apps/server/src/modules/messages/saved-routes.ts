import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../../http/errors.js';
import { savedListQuerySchema, type SavedIdsResponse, type SavedListResponse, type SavedWriteResponse } from '../../shared.js';
import { requireAuth } from '../auth/guards.js';
import { decodeSavedCursor, encodeSavedCursor } from './saved-cursor.js';
import type { SavedOutcome, SavedService } from './saved-service.js';

export interface SavedRouteDeps {
  readonly saved: SavedService;
  /** 계정 가드(쿠키 세션 — Origin·CSRF는 전역 요청 가드). */
  readonly account: preHandlerAsyncHookHandler;
  /** `message` 메타 가드(action read): 읽을 수 있는 메시지면 저장 가능(assertAccess 단일 판정). */
  readonly readableMessage: readonly preHandlerAsyncHookHandler[];
}

const idParams = z.object({ id: z.uuid() });

function messageId(request: FastifyRequest): string {
  const parsed = idParams.safeParse(request.params);
  if (!parsed.success) throw new HttpError(404, 'not_found');
  return parsed.data.id.toLowerCase();
}

const writeView = (o: SavedOutcome): SavedWriteResponse => ({ message_id: o.messageId, saved: o.saved, saved_at: o.savedAt?.toISOString() ?? null });

async function list(saved: SavedService, request: FastifyRequest): Promise<SavedListResponse> {
  const query = savedListQuerySchema.safeParse(request.query);
  if (!query.success) throw new HttpError(400, 'invalid_request');
  const after = query.data.cursor === undefined ? undefined : decodeSavedCursor(query.data.cursor);
  if (query.data.cursor !== undefined && after === undefined) throw new HttpError(400, 'invalid_request');
  const page = await saved.list(requireAuth(request).user.id, after, query.data.limit);
  return {
    items: page.items.map((e) => ({
      message_id: e.messageId,
      conversation_id: e.conversationId,
      conversation: { kind: e.conversationKind, name: e.conversationName },
      root_id: e.rootId,
      author_id: e.authorId,
      body: e.body,
      created_at: e.createdAt.toISOString(),
      edited_at: e.editedAt?.toISOString() ?? null,
      attachment_count: e.attachmentCount,
      saved_at: e.savedAt.toISOString(),
    })),
    next_cursor: page.last === undefined ? null : encodeSavedCursor({ savedAtMicros: page.last.savedAtMicros, messageId: page.last.messageId }),
  };
}

/** 저장된 항목 라우트(FR-MSG-12, TRD §3). 사람 메인 리스너 전용 — 봇 리스너에는 등록하지 않는다. */
export function registerSavedRoutes(app: FastifyInstance, deps: SavedRouteDeps): void {
  const { saved } = deps;
  const onMessage = [...deps.readableMessage];
  const path = '/api/messages/:id/saved';
  app.put(path, { config: { access: 'message' }, preHandler: onMessage }, async (request) =>
    writeView(await saved.write(requireAuth(request).user.id, messageId(request), 'save')),
  );
  app.delete(path, { config: { access: 'message' }, preHandler: onMessage }, async (request) =>
    writeView(await saved.write(requireAuth(request).user.id, messageId(request), 'unsave')),
  );
  app.get('/api/saved', { config: { access: 'account' }, preHandler: deps.account }, (request) => list(saved, request));
  app.get('/api/saved/ids', { config: { access: 'account' }, preHandler: deps.account }, async (request): Promise<SavedIdsResponse> => ({
    message_ids: [...(await saved.ids(requireAuth(request).user.id))],
  }));
}
