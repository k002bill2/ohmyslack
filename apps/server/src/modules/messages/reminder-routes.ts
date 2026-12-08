import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../../http/errors.js';
import { reminderWriteRequestSchema, type ReminderItem, type ReminderListResponse, type ReminderWriteResponse } from '../../shared.js';
import { requireAuth } from '../auth/guards.js';
import type { ReminderOutcome, ReminderService } from './reminder-service.js';
import type { ReminderEntry } from './store.js';

export interface ReminderRouteDeps {
  readonly reminders: ReminderService;
  /** 계정 가드(쿠키 세션 — Origin·CSRF는 전역 요청 가드). */
  readonly account: preHandlerAsyncHookHandler;
  /** `message` 메타 가드(action read): 메시지 id로 assertAccess 단일 판정. */
  readonly readableMessage: readonly preHandlerAsyncHookHandler[];
}

const idParams = z.object({ id: z.uuid() });

function messageId(request: FastifyRequest): string {
  const parsed = idParams.safeParse(request.params);
  if (!parsed.success) throw new HttpError(404, 'not_found');
  return parsed.data.id.toLowerCase();
}

function remindAt(request: FastifyRequest): Date {
  const parsed = reminderWriteRequestSchema.safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, 'invalid_request');
  return new Date(parsed.data.remind_at);
}

const writeView = (o: ReminderOutcome): ReminderWriteResponse => ({
  message_id: o.messageId,
  remind_at: o.remindAt?.toISOString() ?? null,
  fired_at: o.firedAt?.toISOString() ?? null,
});

const itemView = (e: ReminderEntry): ReminderItem => ({
  message_id: e.messageId,
  conversation_id: e.conversationId,
  conversation: { kind: e.conversationKind, name: e.conversationName },
  root_id: e.rootId,
  author_id: e.authorId,
  body: e.body,
  created_at: e.createdAt.toISOString(),
  edited_at: e.editedAt?.toISOString() ?? null,
  attachment_count: e.attachmentCount,
  remind_at: e.remindAt.toISOString(),
  fired_at: e.firedAt?.toISOString() ?? null,
});

/** 나중에 알림 라우트(FR-MSG-16, TRD §3 R3.17). 사람 메인 리스너 전용(봇 리스너 미등록). */
export function registerReminderRoutes(app: FastifyInstance, deps: ReminderRouteDeps): void {
  const { reminders } = deps;
  const onMessage = [...deps.readableMessage];
  const path = '/api/messages/:id/reminder';
  app.put(path, { config: { access: 'message' }, preHandler: onMessage }, async (request) =>
    writeView(await reminders.write(requireAuth(request).user.id, messageId(request), remindAt(request))),
  );
  app.delete(path, { config: { access: 'message' }, preHandler: onMessage }, async (request) =>
    writeView(await reminders.write(requireAuth(request).user.id, messageId(request), null)),
  );
  app.get('/api/reminders', { config: { access: 'account' }, preHandler: deps.account }, async (request): Promise<ReminderListResponse> => ({
    items: (await reminders.list(requireAuth(request).user.id)).map(itemView),
  }));
}
