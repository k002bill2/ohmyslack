import { describe, expect, it } from 'vitest';
import { wsServerFrameSchema } from '../src/realtime.js';
import {
  normalizeSidebarFolderName,
  SIDEBAR_FOLDER_ERROR_CODES,
  SIDEBAR_FOLDER_ITEMS_LIMIT,
  SIDEBAR_FOLDER_LIMIT,
  SIDEBAR_FOLDER_NAME_MAX,
  sidebarFolderCreateRequestSchema,
  sidebarFolderPatchRequestSchema,
  sidebarFolderPlaceRequestSchema,
  sidebarFoldersChangedFrameSchema,
  sidebarFoldersResponseSchema,
} from '../src/sidebar-folders.js';

const ID = '11111111-1111-4111-8111-111111111111';
const folder = { id: ID, name: '업무', position: 0, collapsed: false, conversation_ids: [ID] };

describe('사이드바 폴더 계약', () => {
  it('FR-CONV-07 이름 정규화: trim 후 1..최대 길이, 제어문자 거부', () => {
    expect(normalizeSidebarFolderName('  업무  ')).toBe('업무');
    expect(normalizeSidebarFolderName('   ')).toBeUndefined();
    expect(normalizeSidebarFolderName('가'.repeat(SIDEBAR_FOLDER_NAME_MAX))).toBe('가'.repeat(SIDEBAR_FOLDER_NAME_MAX));
    expect(normalizeSidebarFolderName('가'.repeat(SIDEBAR_FOLDER_NAME_MAX + 1))).toBeUndefined();
    expect(normalizeSidebarFolderName('a\nb')).toBeUndefined();
    expect(normalizeSidebarFolderName('a\tb')).toBeUndefined();
    expect(normalizeSidebarFolderName(`a${String.fromCodePoint(0x85)}b`)).toBeUndefined();
  });

  it('FR-CONV-07 요청·응답·WS sidebar_folders.changed 프레임 검증', () => {
    expect(sidebarFolderCreateRequestSchema.safeParse({ name: '업무' }).success).toBe(true);
    expect(sidebarFolderCreateRequestSchema.safeParse({ name: ' ' }).success).toBe(false);
    expect(sidebarFolderPatchRequestSchema.safeParse({}).success).toBe(false);
    expect(sidebarFolderPatchRequestSchema.safeParse({ position: -1 }).success).toBe(false);
    expect(sidebarFolderPatchRequestSchema.safeParse({ collapsed: true }).success).toBe(true);
    expect(sidebarFoldersResponseSchema.parse({ folders: [folder] }).folders).toHaveLength(1);
    expect(sidebarFoldersResponseSchema.safeParse({ folders: Array.from({ length: SIDEBAR_FOLDER_LIMIT + 1 }, () => folder) }).success).toBe(false);
    const frame = { type: 'sidebar_folders.changed', folders: [folder] };
    expect(sidebarFoldersChangedFrameSchema.parse(frame)).toEqual(frame);
    expect(wsServerFrameSchema.parse(frame)).toEqual(frame);
  });

  it('FR-CONV-07 넣기 본문(선택): before_conversation_id = uuid·null·생략, 그 밖 형식은 거부', () => {
    expect(sidebarFolderPlaceRequestSchema.parse({})).toEqual({});
    expect(sidebarFolderPlaceRequestSchema.parse({ before_conversation_id: null })).toEqual({ before_conversation_id: null });
    expect(sidebarFolderPlaceRequestSchema.parse({ before_conversation_id: ID })).toEqual({ before_conversation_id: ID });
    expect(sidebarFolderPlaceRequestSchema.safeParse({ before_conversation_id: 'nope' }).success).toBe(false);
    expect(sidebarFolderPlaceRequestSchema.safeParse({ before_conversation_id: 1 }).success).toBe(false);
    expect(sidebarFolderPlaceRequestSchema.safeParse(null).success).toBe(false);
  });

  it('FR-CONV-07 배치 총수 상한 프레임이 64 KiB 안: 상한 배치 + 상한 폴더(최대 이름) 직렬화 크기', () => {
    expect(SIDEBAR_FOLDER_ERROR_CODES.itemsLimit).toBe('sidebar_folder_items_limit');
    const perFolder = Math.ceil(SIDEBAR_FOLDER_ITEMS_LIMIT / SIDEBAR_FOLDER_LIMIT);
    const folders = Array.from({ length: SIDEBAR_FOLDER_LIMIT }, () => ({
      ...folder,
      name: '가'.repeat(SIDEBAR_FOLDER_NAME_MAX),
      conversation_ids: Array.from({ length: perFolder }, () => ID),
    }));
    const frame = sidebarFoldersChangedFrameSchema.parse({ type: 'sidebar_folders.changed', folders });
    expect(new TextEncoder().encode(JSON.stringify(frame)).length).toBeLessThan(64 * 1024);
  });
});
