/** 사이드바 폴더 저장소 경계(FR-CONV-07, TRD §2 sidebar_folders·sidebar_folder_items). 개인 상태라 conversation_changes·sync에 쓰지 않는다. */

export interface SidebarFolderRow {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly collapsed: boolean;
  /** 본인이 현재 멤버인 살아 있는 채널만(폴더 안 position 오름차순, 동률은 대화 id 오름차순 — TRD R3.38). 나간·삭제된 채널의 배치 행은 보존하되 여기서 제외. */
  readonly conversationIds: readonly string[];
}

/**
 * 쓰기 공통 입력. at = 서비스 시계. admit = 존재·대상 판정을 통과한 뒤에만 부르는 쓰기 상한 검사(검사·기록 동기).
 * seq = 사용자 잠금 안에서 커밋 직전 목록을 읽을 때 부르는 단조 증가 번호 — 잠금(=커밋) 순서를 서비스에 알려 늦게 재개된 오래된 프레임을 버리게 한다.
 */
export interface SidebarFolderWrite {
  readonly userId: string;
  readonly at: Date;
  readonly admit: () => boolean;
  readonly seq: () => number;
}

export interface SidebarFolderPatch {
  readonly name?: string | undefined;
  readonly collapsed?: boolean | undefined;
  readonly position?: number | undefined;
}

export type SidebarFolderResult =
  /** 변화 없는 멱등 쓰기(프레임 0). folderId = 대상 폴더. */
  | { readonly kind: 'ok'; readonly changed: false; readonly folderId: string | undefined }
  /** 커밋한 변경 있음. folders = 같은 트랜잭션·잠금 안에서 커밋 직전에 읽은 전체 목록, seq = 그 시점의 write.seq(). */
  | {
      readonly kind: 'ok';
      readonly changed: true;
      readonly folderId: string | undefined;
      readonly folders: readonly SidebarFolderRow[];
      readonly seq: number;
    }
  /** 없는·남의 폴더, 접근 못 하는 대화(존재 은폐). */
  | { readonly kind: 'not_found' }
  /** channel이 아닌 대화(DM). */
  | { readonly kind: 'target_invalid' }
  | { readonly kind: 'rate_limited' }
  /** 사용자당 폴더 상한(SIDEBAR_FOLDER_LIMIT) 이상에서의 새 폴더. */
  | { readonly kind: 'limit' }
  /** 사용자 안에서 trim+대소문자 무시 이름 중복. */
  | { readonly kind: 'name_taken' }
  /** 사용자당 배치 행 상한(SIDEBAR_FOLDER_ITEMS_LIMIT, 나간 채널 행 포함) 이상에서의 새 배치(기존 배치 교체는 제외). */
  | { readonly kind: 'items_limit' };

/**
 * 모든 쓰기는 사용자 advisory 잠금으로 직렬화한다(상한·이름 중복·position 재번호 경합 방지).
 * 판정 순서: 404(존재 은폐) → 400(대상) → 429(쓰기 상한) → 409(상한·중복).
 */
export interface SidebarFolderStore {
  list(userId: string): Promise<readonly SidebarFolderRow[]>;
  create(write: SidebarFolderWrite, folder: { readonly id: string; readonly name: string }): Promise<SidebarFolderResult>;
  update(write: SidebarFolderWrite, folderId: string, patch: SidebarFolderPatch): Promise<SidebarFolderResult>;
  remove(write: SidebarFolderWrite, folderId: string): Promise<SidebarFolderResult>;
  /**
   * 넣기·옮기기·폴더 안 재배치. before = 이 대화 바로 앞(그 폴더의 보이는 채널이 아니면·null·undefined = 끝). 대상 폴더를 0..n-1로 재번호(옮기면 원래 폴더도).
   * 멱등: 같은 폴더에서 결과 순서가 지금과 같으면 changed false. 다른 폴더에 있으면 교체.
   */
  place(write: SidebarFolderWrite, folderId: string, conversationId: string, before?: string | null): Promise<SidebarFolderResult>;
  /** 멱등: 배치가 없으면 changed false. */
  unplace(write: SidebarFolderWrite, conversationId: string): Promise<SidebarFolderResult>;
}
