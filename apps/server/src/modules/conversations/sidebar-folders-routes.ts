import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../../http/errors.js';
import {
  sidebarFolderCreateRequestSchema,
  sidebarFolderPatchRequestSchema,
  sidebarFolderPlaceRequestSchema,
  type SidebarFolder,
  type SidebarFoldersResponse,
} from '../../shared.js';
import { requireAuth } from '../auth/guards.js';
import type { SidebarFolderService } from './sidebar-folders-service.js';

export interface SidebarFolderRouteDeps {
  readonly folders: SidebarFolderService;
  /** 계정 가드(쿠키 세션 — Origin·CSRF는 전역 요청 가드). */
  readonly account: preHandlerAsyncHookHandler;
  /** `conversation` 메타 가드(action read): 경로 {id}로 assertAccess 단일 판정. */
  readonly readableConversation: readonly preHandlerAsyncHookHandler[];
}

const folderParams = z.object({ id: z.uuid() });
const placeParams = z.object({ id: z.uuid(), conversation_id: z.uuid() });

/** 형식이 틀린 ID도 「없는 폴더·대화」와 같은 404(존재 은폐). */
function params<T>(schema: z.ZodType<T>, request: FastifyRequest): T {
  const parsed = schema.safeParse(request.params);
  if (!parsed.success) throw new HttpError(404, 'not_found');
  return parsed.data;
}

function body<T>(schema: z.ZodType<T>, request: FastifyRequest): T {
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, 'invalid_request');
  return parsed.data;
}

const userOf = (request: FastifyRequest): string => requireAuth(request).user.id;

/** 사이드바 폴더 라우트(FR-CONV-07, TRD §3). 사람 메인 리스너 전용(봇 리스너 등록 0). */
export function registerSidebarFolderRoutes(app: FastifyInstance, deps: SidebarFolderRouteDeps): void {
  const { folders, account } = deps;
  app.get('/api/sidebar-folders', { config: { access: 'account' }, preHandler: account }, async (request): Promise<SidebarFoldersResponse> => ({
    folders: [...(await folders.list(userOf(request)))],
  }));
  app.post('/api/sidebar-folders', { config: { access: 'account' }, preHandler: account }, async (request, reply): Promise<SidebarFolder> => {
    const { name } = body(sidebarFolderCreateRequestSchema, request);
    const created = await folders.create(userOf(request), name);
    reply.code(201);
    return created;
  });
  app.patch('/api/sidebar-folders/:id', { config: { access: 'account' }, preHandler: account }, async (request): Promise<SidebarFolder> => {
    const { id } = params(folderParams, request);
    return folders.update(userOf(request), id.toLowerCase(), body(sidebarFolderPatchRequestSchema, request));
  });
  app.delete('/api/sidebar-folders/:id', { config: { access: 'account' }, preHandler: account }, async (request, reply) => {
    const { id } = params(folderParams, request);
    await folders.remove(userOf(request), id.toLowerCase());
    return reply.code(204).send();
  });
  // 대화 접근 판정은 서비스가 assertAccess로(경로 변수가 폴더·대화 둘이라 conversation 가드의 {id} 규칙을 쓰지 않는다).
  app.put('/api/sidebar-folders/:id/conversations/:conversation_id', { config: { access: 'account' }, preHandler: account }, async (request, reply) => {
    const p = params(placeParams, request);
    // 본문은 선택(R3.38): 없으면 끝에 넣기(이전 웹과 같은 요청).
    const anchor = request.body === undefined ? undefined : body(sidebarFolderPlaceRequestSchema, request).before_conversation_id;
    await folders.place(userOf(request), p.id.toLowerCase(), p.conversation_id.toLowerCase(), anchor?.toLowerCase() ?? anchor);
    return reply.code(204).send();
  });
  app.delete(
    '/api/conversations/:id/sidebar-folder',
    { config: { access: 'conversation' }, preHandler: [...deps.readableConversation] },
    async (request, reply) => {
      await folders.unplace(userOf(request), params(folderParams, request).id.toLowerCase());
      return reply.code(204).send();
    },
  );
}
