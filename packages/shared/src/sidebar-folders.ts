import { z } from 'zod';

/**
 * 「사이드바 폴더」 계약(정본: TRD §2 `sidebar_folders`·`sidebar_folder_items`, §3 sidebar folder routes, §4 `sidebar_folders.changed`, §5 상한, PRD FR-CONV-07, ADR-006).
 * 폴더와 배치는 **사용자 개인 상태**다: 다른 사용자·봇 API·sync·`conversation_changes`에 싣지 않는다.
 * 웹은 시작·재연결 성공·410 리셋 때 `GET /api/sidebar-folders`로 맞추고, 실시간은 본인 연결의 `sidebar_folders.changed`(전체 목록)로 통째로 교체한다.
 */

/** 사용자당 폴더 상한(TRD §5). 새 폴더가 이 수 이상이면 409 `sidebar_folder_limit`. */
export const SIDEBAR_FOLDER_LIMIT = 30;

/** 사용자당 배치 행 상한(TRD §5, 나간 채널 행 포함). 새 배치가 이 수 이상이면 409 `sidebar_folder_items_limit` — 기존 배치 교체(이동)는 개수 불변이라 허용. 프레임 64 KiB 상한 근거. */
export const SIDEBAR_FOLDER_ITEMS_LIMIT = 500;

/** 폴더 이름 최대 길이(문자 수, trim 후). trim 후 1자 이상, 제어문자 거부. */
export const SIDEBAR_FOLDER_NAME_MAX = 40;

/** 사람 계정별 폴더 쓰기(만들기·바꾸기·삭제·배치·빼기, 멱등 요청 포함) 상한(TRD §5, 메모리 60초 창, 버킷 `sidebar_folder`). 초과 429 `rate_limited`. */
export const SIDEBAR_FOLDER_WRITES_PER_MINUTE = 60;

/** 오류 코드(TRD §3). limit·items_limit·name_taken = 409, target_invalid = 400(DM 등 channel이 아닌 대화). */
export const SIDEBAR_FOLDER_ERROR_CODES = Object.freeze({
  limit: 'sidebar_folder_limit',
  itemsLimit: 'sidebar_folder_items_limit',
  nameTaken: 'sidebar_folder_name_taken',
  targetInvalid: 'sidebar_folder_target_invalid',
} as const);

/** C0·DEL·C1 제어문자(줄바꿈·탭 포함). */
const isControl = (ch: string): boolean => {
  const code = ch.codePointAt(0) ?? 0;
  return code < 0x20 || (code >= 0x7f && code <= 0x9f);
};

/** 이름 정규화 단일 지점: trim 후 1..SIDEBAR_FOLDER_NAME_MAX자이고 제어문자가 없으면 trim된 이름, 아니면 undefined. 중복 판정은 서버가 trim+대소문자 무시로 한다. */
export function normalizeSidebarFolderName(raw: string): string | undefined {
  const chars = [...raw.trim()];
  if (chars.length < 1 || chars.length > SIDEBAR_FOLDER_NAME_MAX || chars.some(isControl)) return undefined;
  return chars.join('');
}

const folderName = z.string().refine((v) => normalizeSidebarFolderName(v) !== undefined);

/** 폴더 1개. conversation_ids = 본인이 현재 멤버인 살아 있는 채널만(나간·삭제된 채널 배치는 응답에서 제외, 행은 보존), 폴더 안 순서(position 오름차순, 동률은 대화 id 오름차순 — TRD R3.38). 웹은 이 배열 순서 그대로 그린다. */
export const sidebarFolderSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  position: z.number().int().min(0),
  collapsed: z.boolean(),
  conversation_ids: z.array(z.uuid()),
});

export type SidebarFolder = z.infer<typeof sidebarFolderSchema>;

/** `GET /api/sidebar-folders` 200: position 오름차순, 최대 SIDEBAR_FOLDER_LIMIT개. */
export const sidebarFoldersResponseSchema = z.object({
  folders: z.array(sidebarFolderSchema).max(SIDEBAR_FOLDER_LIMIT),
});

export type SidebarFoldersResponse = z.infer<typeof sidebarFoldersResponseSchema>;

/** `POST /api/sidebar-folders` 본문. 201 = 새 폴더(맨 끝 position, collapsed=false). */
export const sidebarFolderCreateRequestSchema = z.object({ name: folderName });

export type SidebarFolderCreateRequest = z.infer<typeof sidebarFolderCreateRequestSchema>;

/** `PATCH /api/sidebar-folders/{id}` 본문(1개 이상). position = 0-based 목표 인덱스(범위 밖은 끝으로 맞춤), 서버가 0..n-1로 재번호. */
export const sidebarFolderPatchRequestSchema = z
  .object({
    name: folderName.optional(),
    collapsed: z.boolean().optional(),
    position: z.number().int().min(0).optional(),
  })
  .refine((v) => v.name !== undefined || v.collapsed !== undefined || v.position !== undefined);

export type SidebarFolderPatchRequest = z.infer<typeof sidebarFolderPatchRequestSchema>;

/**
 * `PUT /api/sidebar-folders/{id}/conversations/{conversation_id}` 선택 본문(TRD R3.38). 본문 없음·`{}`·`before_conversation_id: null` = 그 폴더 끝.
 * before_conversation_id = 이 채널 **바로 앞**에 넣는다. 그 폴더의 보이는 채널이 아니면(나간·삭제된 채널, 다른 기기에서 옮김) 끝. 자기 자신이면 같은 폴더에서 변화 0.
 * 숫자 인덱스가 아닌 앵커인 이유: 응답에서 빠진 나간 채널 행도 순서 자리를 차지해 웹 인덱스와 서버 인덱스가 다르다.
 */
export const sidebarFolderPlaceRequestSchema = z.object({ before_conversation_id: z.uuid().nullable() }).partial();

export type SidebarFolderPlaceRequest = z.infer<typeof sidebarFolderPlaceRequestSchema>;

/** WS server→client(사람 연결, 그 사용자 본인 연결에만). 폴더 쓰기 커밋 후 최대 1회(더 새 프레임이 이미 나갔으면 생략 — 마지막 프레임은 항상 최신 목록, TRD R3.37). payload = 전체 목록 — 클라이언트는 통째로 교체한다. */
export const sidebarFoldersChangedFrameSchema = z.object({
  type: z.literal('sidebar_folders.changed'),
  folders: z.array(sidebarFolderSchema).max(SIDEBAR_FOLDER_LIMIT),
});

export type SidebarFoldersChangedFrame = z.infer<typeof sidebarFoldersChangedFrameSchema>;
