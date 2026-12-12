/**
 * 사이드바 폴더(FR-CONV-07, TRD R3.36, UI_STATES §2-22). 폴더·배치·접힘은 sync·change log에 없는 개인 상태라 버전이 없다:
 * 시작·재연결 복귀·410 뒤 `GET /api/sidebar-folders`로 통째로 맞추고, 그 사이에는 `sidebar_folders.changed` 프레임(전체 목록)으로
 * 통째로 바꾼다. 목록 원천은 전체 목록(GET·프레임)뿐 — 쓰기 응답 본문으로 부분 갱신하지 않는다(§2-22-3 「늦은 응답」).
 * 예외는 접기/펼치기 하나: 누르는 즉시 겹쳐 보이고(낙관), 마지막 요청이 2xx면 그 값으로 확정, 실패면 겹침만 지워 원래 값으로 돌아간다.
 */
import { sidebarFoldersResponseSchema, type SidebarFolder } from '../../../../packages/shared/src/sidebar-folders.js';
import { createLatestRequests } from './latest-request.js';
import type { ActionResult } from './index.js';

/** 화면용 폴더(camelCase — 변환은 이 경계에서만, REVIEW 3.7). */
export interface SidebarFolderView {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly collapsed: boolean;
  readonly conversationIds: readonly string[];
}

/** loading = 첫 조회 전, error = 첫 조회 실패(평면 목록 + G-214), ready = 목록 있음. */
export type SidebarFoldersStatus = 'loading' | 'ready' | 'error';

export interface SidebarFoldersSnapshot {
  readonly status: SidebarFoldersStatus;
  /** position 오름차순. */
  readonly folders: readonly SidebarFolderView[];
  /** 「다시 시도」 GET 진행 중(오류 상태에서만 의미 있음 — 버튼 aria-busy·비활성). */
  readonly retrying: boolean;
}

export interface SidebarFolderState {
  snapshot(): SidebarFoldersSnapshot;
  /** GET — 마지막에 시작한 조회만 반영(늦은 이전 조회는 버림). 반영했으면 true. 실패는 조용히(이미 목록이 있으면 그대로). */
  refresh(): Promise<boolean>;
  /** 프레임의 전체 목록으로 통째로 교체 — 그보다 먼저 시작한 진행 중 GET 결과는 버린다(REVIEW 3.13). */
  replace(folders: readonly SidebarFolder[]): void;
  /** 접기/펼치기 낙관 반영. 이 폴더의 현재 요청 결과면 그 결과, 더 새 요청에 밀렸으면 null. */
  toggleCollapsed(id: string, collapsed: boolean, patch: () => Promise<ActionResult<null>>): Promise<ActionResult<null> | null>;
  /** 세션 종료: 비우고 진행 중 조회·접기를 무효화한다. */
  clear(): void;
}

const toView = (folders: readonly SidebarFolder[]): readonly SidebarFolderView[] =>
  [...folders]
    .sort((a, b) => a.position - b.position)
    .map((f) => Object.freeze({ id: f.id, name: f.name, position: f.position, collapsed: f.collapsed, conversationIds: [...f.conversation_ids] }));

/** `api.get`: 응답은 unknown으로 받아 shared 스키마로 검증한다(REVIEW 3.7). */
export function createSidebarFolderState(api: { readonly get: (path: string) => Promise<unknown> }, onChange: () => void): SidebarFolderState {
  let list: readonly SidebarFolderView[] = [];
  let status: SidebarFoldersStatus = 'loading';
  let retrying = false;
  let overrides: ReadonlyMap<string, boolean> = new Map();
  let view: SidebarFoldersSnapshot | null = null;
  const gets = createLatestRequests<'get'>();
  const toggles = createLatestRequests<string>();
  const changed = () => {
    view = null;
    onChange();
  };
  const withoutOverride = (id: string) => new Map([...overrides].filter(([k]) => k !== id));
  const failed = () => {
    retrying = false;
    if (status !== 'ready') status = 'error';
    changed();
  };
  return {
    snapshot() {
      view ??= Object.freeze({
        status,
        retrying,
        folders: list.map((f) => {
          const o = overrides.get(f.id);
          return o === undefined || o === f.collapsed ? f : Object.freeze({ ...f, collapsed: o });
        }),
      });
      return view;
    },
    async refresh() {
      const req = gets.start('get');
      if (status === 'error' && !retrying) {
        retrying = true;
        changed();
      }
      let applied = false;
      try {
        const parsed = sidebarFoldersResponseSchema.safeParse(await api.get('/api/sidebar-folders'));
        req.settle(() => {
          if (!parsed.success) return failed();
          list = toView(parsed.data.folders);
          status = 'ready';
          retrying = false;
          applied = true;
          changed();
        });
      } catch {
        // 네트워크·HTTP 실패: 목록이 있으면 그대로 두고 다음 복귀에서 다시 맞춘다(B4).
        req.settle(failed);
      }
      return applied;
    },
    replace(folders) {
      gets.abort('get');
      list = toView(folders);
      status = 'ready';
      retrying = false;
      changed();
    },
    async toggleCollapsed(id, collapsed, patch) {
      const req = toggles.start(id);
      overrides = new Map(overrides).set(id, collapsed);
      changed();
      const result = await patch();
      let current = false;
      req.settle(() => {
        current = true;
        overrides = withoutOverride(id);
        // 2xx = 보낸 값이 서버 값이다(응답 본문이 아니라 확정된 낙관 값). 다음 전체 목록(프레임·GET)이 다시 덮는다.
        if (result.ok) list = list.map((f) => (f.id === id ? Object.freeze({ ...f, collapsed }) : f));
        changed();
      });
      return current ? result : null;
    },
    clear() {
      gets.abortAll();
      toggles.abortAll();
      list = [];
      overrides = new Map();
      status = 'loading';
      retrying = false;
      view = null;
    },
  };
}
