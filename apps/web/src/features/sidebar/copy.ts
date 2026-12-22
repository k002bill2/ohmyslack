import { SIDEBAR_FOLDER_ITEMS_LIMIT, SIDEBAR_FOLDER_LIMIT, SIDEBAR_FOLDER_NAME_MAX } from '../../../../../packages/shared/src/sidebar-folders.js';

/**
 * W-11a 시안(01·04·09) 반영으로 새로 필요한 사이드바 문구. `ui/copy.ts`는 병렬 레인 충돌 방지로 수정하지 않는다(BRIEF 원칙 4).
 * 정본 COPY 편입 여부는 Jarvis 결정(REPORT 「문구 차이 표」).
 */
export const SIDEBAR_SHELL_COPY = Object.freeze({
  /** nav 접근 이름이자 compact 공간 목록 화면 제목(시안 04 「공간」). 기존 `aria-label="공간"`과 같은 값. */
  spaces: '공간',
  /** compact 하단 바 nav 접근 이름(화면에 보이지 않음, UI_STATES §2-16-4). */
  go: '이동',
  /** 섹션 제목(시안 01·04·09). */
  sectionChannels: '채널',
  sectionDms: '대화',
});

/** 접힌 레일 묶음·플라이아웃(RAIL-FLY, UI_STATES §2-3-1) 문구 — COPY_GAPS G-238–G-244. 「채널」·「대화」 라벨은 SIDEBAR_SHELL_COPY 재사용. */
export const SIDEBAR_RAIL_COPY = Object.freeze({
  /** G-238 폴더 묶음 라벨·플라이아웃 머리 */
  folders: '폴더',
  /** G-239 패널 접근 이름 */
  panelLabel: (bundle: string): string => `${bundle} 목록`,
  /** G-240 패널 머리 개수 */
  count: (n: number): string => `${n}개`,
  /** G-241 빈 「대화」 묶음(행동 = 기존 「DM 시작」) */
  emptyDms: '대화가 없습니다',
  /** G-242 빈 「채널」 묶음(행동 = 기존 「채널 찾기」/「채널 만들기」) */
  emptyChannels: '채널이 없습니다',
  /** G-243 선택 항목이 든 묶음 트리거 접근 이름 꼬리 */
  current: '현재 대화 포함',
  /** G-244 안 읽음이 든 묶음 트리거 접근 이름 꼬리(채널·대화 공용 — 폴더 머리 G-213 「안 읽은 채널 있음」과 구분) */
  unread: '안 읽음 있음',
});

/** 사이드바 폴더(CMP-43, UI_STATES §2-22) 문구 — COPY_GAPS §24 G-205–G-219 키 그대로. 수치는 공유 계약 상수에서 넣는다. */
export const SIDEBAR_FOLDER_COPY = Object.freeze({
  /** G-205 */
  create: '새 폴더…',
  /** G-206 */
  createTitle: '새 폴더',
  nameLabel: '폴더 이름',
  nameHint: `${SIDEBAR_FOLDER_NAME_MAX}자까지`,
  createSubmit: '만들기',
  /** G-207 */
  renameTitle: '폴더 이름 바꾸기',
  renameSubmit: '저장',
  /** G-208 */
  errors: Object.freeze({
    empty: '폴더 이름을 입력해 주세요',
    tooLong: `폴더 이름은 ${SIDEBAR_FOLDER_NAME_MAX}자까지 쓸 수 있습니다`,
    invalidChars: '쓸 수 없는 문자가 들어 있습니다',
    nameTaken: '같은 이름의 폴더가 이미 있습니다',
    limit: `폴더는 ${SIDEBAR_FOLDER_LIMIT}개까지 만들 수 있습니다`,
    /** G-224: 새 배치 409 `sidebar_folder_items_limit`(TRD R3.37). */
    itemsLimit: `폴더에 넣을 수 있는 채널은 ${SIDEBAR_FOLDER_ITEMS_LIMIT}개까지입니다`,
  }),
  /** G-209 */
  deleteTitle: '폴더 삭제',
  deleteBody: (name: string, n: number): string =>
    n === 0 ? `「${name}」 폴더를 삭제합니다.` : `「${name}」 폴더를 삭제합니다. 안의 채널 ${n}개는 「채널」로 돌아가고 채널은 그대로 남습니다.`,
  deleteConfirm: '삭제',
  /** G-210 */
  menuLabel: (name: string): string => `${name} 폴더 메뉴`,
  rename: '이름 바꾸기…',
  moveUp: '위로 이동',
  moveDown: '아래로 이동',
  remove: '폴더 삭제…',
  /** G-211 */
  moveTo: '폴더로 이동',
  moveToMenu: '폴더로 이동…',
  removeFromFolder: '폴더에서 빼기',
  channelMenuLabel: (name: string): string => `${name} 채널 메뉴`,
  /** G-212 */
  empty: '비어 있음',
  /** G-213(멘션 n개는 기존 mentionLabel 재사용) */
  summaryUnread: '안 읽은 채널 있음',
  summaryThread: '새 답글 있음',
  /** G-214(「다시 시도」는 기존 RETRY_LABEL) */
  loadFailed: '폴더를 불러오지 못해 채널을 한 목록으로 표시합니다',
  /** G-215 */
  writeFailed: '폴더 변경을 저장하지 못했습니다',
  gone: '이미 삭제된 폴더입니다',
  /** G-216 */
  created: (name: string): string => `「${name}」 폴더를 만들었습니다`,
  renamed: (name: string): string => `폴더 이름을 바꿨습니다: ${name}`,
  deleted: (name: string): string => `「${name}」 폴더를 삭제했습니다`,
  moved: (channel: string, folder: string): string => `「${channel}」 채널을 「${folder}」 폴더로 옮겼습니다`,
  removed: (channel: string): string => `「${channel}」 채널을 폴더에서 뺐습니다`,
  /** G-218 */
  createFromChannel: (name: string): string => `만들면 「${name}」 채널을 이 폴더로 옮깁니다`,
  /** G-221 채널 메뉴(폴더 안 채널만) */
  channelMoveUp: '위로 이동',
  channelMoveDown: '아래로 이동',
  /** G-220·G-222·G-223 끌어서 옮기기 낭독(§2-22-16-7). */
  dnd: Object.freeze({
    start: (name: string): string => `「${name}」 옮기는 중. 놓을 곳으로 끌고, 취소하려면 Esc`,
    cancelled: '옮기기를 취소했습니다',
    folderMoved: (name: string, n: number): string => `「${name}」 폴더를 ${n}번째로 옮겼습니다`,
    channelMoved: (channel: string, n: number): string => `「${channel}」 채널을 ${n}번째로 옮겼습니다`,
    target: Object.freeze({
      at: (folder: string, n: number): string => `${folder} 폴더, ${n}번째`,
      end: (folder: string): string => `${folder} 폴더 끝`,
      top: '폴더 맨 위',
      after: (folder: string): string => `「${folder}」 폴더 다음`,
      unfile: '「채널」로 빼기',
      none: '놓을 수 없는 곳',
    }),
  }),
});
