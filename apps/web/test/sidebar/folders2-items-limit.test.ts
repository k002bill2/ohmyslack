/** 사이드바 폴더 배치 총수 상한(TRD R3.37) 웹 매핑. 참고 출처: 일반 관념(사이드바 사용자 정의 섹션). */
import { describe, expect, it } from 'vitest';
import { SIDEBAR_FOLDER_ERROR_CODES, SIDEBAR_FOLDER_ITEMS_LIMIT } from '../../../../packages/shared/src/sidebar-folders.js';
import { SIDEBAR_FOLDER_COPY } from '../../src/features/sidebar/copy.js';
import { folderWriteFailedText } from '../../src/features/sidebar/SidebarFolders.js';

describe('FOLDER2-05 배치 상한 409 문구', () => {
  it('FOLDER2-05 409 sidebar_folder_items_limit는 G-224 상한 문구 하나만 낭독한다', () => {
    const text = folderWriteFailedText({ status: 409, code: SIDEBAR_FOLDER_ERROR_CODES.itemsLimit });
    expect(text).toBe(SIDEBAR_FOLDER_COPY.errors.itemsLimit);
    expect(text).toContain(String(SIDEBAR_FOLDER_ITEMS_LIMIT));
  });
  it('FOLDER2-05 다른 409 코드는 기존 G-215 저장 실패 문구', () => {
    expect(folderWriteFailedText({ status: 409, code: 'other' })).toContain(SIDEBAR_FOLDER_COPY.writeFailed);
  });
});
