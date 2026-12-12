/**
 * 사이드바 폴더(FR-CONV-07, TRD R3.36, UI_STATES §2-22). 폴더·배치·접힘은 sync·change log에 없는 개인 상태라 버전이 없다:
 * 시작·재연결 복귀·410 뒤 `GET /api/sidebar-folders`로 통째로 맞추고, 그 사이에는 `sidebar_folders.changed` 프레임(전체 목록)으로
 * 통째로 바꾼다. 목록 원천은 전체 목록(GET·프레임)뿐 — 쓰기 응답 본문으로 부분 갱신하지 않는다(§2-22-3 「늦은 응답」).
 * 예외는 접기/펼치기 하나: 누르는 즉시 겹쳐 보이고(낙관), 마지막 요청이 2xx면 그 값으로 확정, 실패면 겹침만 지워 원래 값으로 돌아간다.
 * 두 번째 예외는 끌어 놓기(§2-22-16-4): 놓는 즉시 전체 목록 위에 덧씌우기를 얹고, 2xx면 다음 전체 목록이 올 때 걷는다(3초 안에 안 오면 GET 1회).
 * 실패면 모든 덧씌우기를 버리고 GET 1회. 끄는 동안 도착한 전체 목록은 보류했다가 놓거나 취소할 때 마지막 것만 적용한다.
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

/** 끌어 놓기 1건(§2-22-16-4) = 요청 1건. `before` = 앵커 앞(null = 폴더 끝). */
export type SidebarDrop =
  | { readonly kind: 'move'; readonly folderId: string; readonly position: number }
  | { readonly kind: 'place'; readonly folderId: string; readonly conversationId: string; readonly before: string | null }
  | { readonly kind: 'unplace'; readonly conversationId: string };

/** 성공한 놓기 덧씌우기를 걷어 낼 전체 목록이 이 시간(ms) 안에 안 오면 GET 1회(§2-22-16-4 「성공」). */
export const SIDEBAR_DROP_SETTLE_MS = 3000;

/** `id`를 빼고 `before` 앞에 넣는다. 앵커가 없거나 null이면 끝(서버 PUT 앵커 규칙과 같음). */
export function insertBefore(ids: readonly string[], id: string, before: string | null): readonly string[] {
  const rest = ids.filter((x) => x !== id);
  const at = before === null ? -1 : rest.indexOf(before);
  return at === -1 ? [...rest, id] : [...rest.slice(0, at), id, ...rest.slice(at)];
}

const dropFolderOf = (d: SidebarDrop): string | null => (d.kind === 'unplace' ? null : d.folderId);

/** 덧씌우기를 차례로 적용한 목록. 대상 폴더가 목록에 없는 덧씌우기는 건너뛴다. */
export function applyDropOverlays(folders: readonly SidebarFolderView[], drops: readonly SidebarDrop[]): readonly SidebarFolderView[] {
  return drops.reduce<readonly SidebarFolderView[]>((list, d) => {
    if (d.kind === 'move') {
      const moving = list.find((f) => f.id === d.folderId);
      if (moving === undefined) return list;
      const rest = list.filter((f) => f.id !== d.folderId);
      return [...rest.slice(0, d.position), moving, ...rest.slice(d.position)];
    }
    if (d.kind === 'place' && !list.some((f) => f.id === d.folderId)) return list;
    return list.map((f) => {
      const next = d.kind === 'place' && f.id === d.folderId ? insertBefore(f.conversationIds, d.conversationId, d.before) : f.conversationIds.filter((c) => c !== d.conversationId);
      return next.length === f.conversationIds.length && next.every((c, i) => c === f.conversationIds[i]) ? f : Object.freeze({ ...f, conversationIds: next });
    });
  }, folders);
}

export interface SidebarFolderState {
  snapshot(): SidebarFoldersSnapshot;
  /** GET — 마지막에 시작한 조회만 반영(늦은 이전 조회는 버림). 반영했으면 true. 실패는 조용히(이미 목록이 있으면 그대로). */
  refresh(): Promise<boolean>;
  /** 프레임의 전체 목록으로 통째로 교체 — 그보다 먼저 시작한 진행 중 GET 결과는 버린다(REVIEW 3.13). */
  replace(folders: readonly SidebarFolder[]): void;
  /** 접기/펼치기 낙관 반영. 이 폴더의 현재 요청 결과면 그 결과, 더 새 요청에 밀렸으면 null. */
  toggleCollapsed(id: string, collapsed: boolean, patch: () => Promise<ActionResult<null>>): Promise<ActionResult<null> | null>;
  /**
   * 끌어 놓기 낙관 반영: 덧씌우기를 바로 얹고 `send`를 보낸다. 놓기 전에 시작한 GET은 버린다(REVIEW 3.13).
   * 2xx면 다음 전체 목록이 올 때 걷고(3초 안에 없으면 GET), 실패면 모든 덧씌우기를 버리고 GET 1회.
   */
  drop(drop: SidebarDrop, send: () => Promise<ActionResult<null>>): Promise<ActionResult<null>>;
  /** 끄는 동안 전체 목록(프레임·GET) 보류(true). false면 보류한 마지막 목록을 적용하고 지금 보이는 폴더 목록을 돌려준다. */
  holdUpdates(on: boolean): readonly SidebarFolderView[];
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
  let drops: readonly { readonly drop: SidebarDrop; readonly done: boolean }[] = [];
  let held = false;
  let heldList: readonly SidebarFolderView[] | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  const gets = createLatestRequests<'get'>();
  const toggles = createLatestRequests<string>();
  const changed = () => {
    view = null;
    onChange();
  };
  const withoutOverride = (id: string) => new Map([...overrides].filter(([k]) => k !== id));
  /** 전체 목록 도착: 보류 중이면 마지막 것만 보관. 아니면 교체하고, 끝난 덧씌우기와 대상이 사라진 덧씌우기를 걷는다. */
  const accept = (next: readonly SidebarFolderView[]) => {
    status = 'ready';
    retrying = false;
    if (held) {
      heldList = next;
      return;
    }
    list = next;
    drops = drops.filter((e) => {
      const folderId = dropFolderOf(e.drop);
      return !e.done && (folderId === null || next.some((f) => f.id === folderId));
    });
    changed();
  };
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
        folders: applyDropOverlays(
          list,
          drops.map((e) => e.drop),
        ).map((f) => {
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
          applied = true;
          accept(toView(parsed.data.folders));
        });
      } catch {
        // 네트워크·HTTP 실패: 목록이 있으면 그대로 두고 다음 복귀에서 다시 맞춘다(B4).
        req.settle(failed);
      }
      return applied;
    },
    replace(folders) {
      gets.abort('get');
      accept(toView(folders));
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
    async drop(drop, send) {
      gets.abort('get');
      const entry = Object.freeze({ drop, done: false });
      drops = [...drops, entry];
      changed();
      const result = await send();
      if (!drops.includes(entry)) return result;
      if (!result.ok) {
        drops = [];
        changed();
        void this.refresh();
        return result;
      }
      // 2xx 전에 시작한 GET은 이 쓰기 전 DB를 읽었을 수 있다 — 도착하면 끝난 덧씌우기를 걷어 옛 순서로 되돌린다(REVIEW 3.13).
      gets.abort('get');
      drops = drops.map((e) => (e === entry ? Object.freeze({ drop, done: true }) : e));
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = null;
        if (drops.some((e) => e.done)) void this.refresh();
      }, SIDEBAR_DROP_SETTLE_MS);
      return result;
    },
    holdUpdates(on) {
      held = on;
      if (!on && heldList !== null) {
        const next = heldList;
        heldList = null;
        accept(next);
      }
      return this.snapshot().folders;
    },
    clear() {
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleTimer = null;
      drops = [];
      held = false;
      heldList = null;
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
