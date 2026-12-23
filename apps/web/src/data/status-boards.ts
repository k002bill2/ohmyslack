/**
 * 봇 상태판(진행 현황, TRD R3.40 · UI_STATES §2-24-1·§2-24-4). 개인 상태 — sync·change log에 없다.
 * 시작·화면의 확인 GET 때 `GET /api/status-boards` 1회(진행 중 요청 공유), 재연결 복귀·410 재초기화 때는 새 요청 1회(이전 요청 무효화), WS `status_board.updated`로 상태판별 통째 교체.
 * 메모리만(B7). 규칙:
 * - 프레임끼리는 기억한 revision보다 클 때만 적용, `board: null`은 revision과 무관하게 제거 + 기억 revision 폐기(재생성 revision 1 수용).
 * - GET 응답은 DB 스냅샷이라 revision과 무관하게 채택한다. 단 요청 시작 뒤 그 봇의 프레임이 왔으면 그 봇 항목만 버린다(늦은 GET 무효화, AC-13).
 */
import { statusBoardListResponseSchema, type StatusBoard as WireBoard, type StatusBoardItem as WireItem, type StatusBoardItemState } from '../../../../packages/shared/src/status-board.js';
import { createLatestRequests } from './latest-request.js';
import type { ActionFailure } from './index.js';

export interface StatusBoardItemView {
  readonly id: string;
  readonly state: StatusBoardItemState;
  readonly group: string;
  readonly label: string;
  readonly detail?: string;
  readonly startedAt?: string;
  readonly endedAt?: string;
  readonly link?: { readonly conversationId: string; readonly messageId?: string };
  /** 사람이 복사해 쓰는 짧은 식별 문자열(TRD R3.43). 없으면 번호 칩 없음. */
  readonly copy?: string;
  /** 소유자가 「확인」으로 닫을 수 있는 항목(TRD R3.50 · UI_STATES §2-24-22). 없으면 버튼 없음. */
  readonly dismiss?: true;
  /** 소유자가 작업 탭을 Mac에서 열어 달라고 할 수 있는 항목(TRD R3.51 · UI_STATES §2-24-24). 버튼은 진행 중 레인에만. */
  readonly focus?: true;
}

export interface StatusBoardView {
  readonly botUserId: string;
  readonly title: string;
  readonly revision: number;
  readonly updatedAt: string;
  readonly generatedAt: string;
  readonly items: readonly StatusBoardItemView[];
}

/** 마지막 GET 실패(성공하면 null). contract = 2xx인데 응답 스키마 위반(응답 전체 버림). */
export type StatusBoardError = { readonly kind: 'failure'; readonly failure: ActionFailure } | { readonly kind: 'contract' };

/** 스냅샷 값. boards undefined = 첫 GET 성공 전(사이드바 행 0). */
export interface StatusBoardsSnapshot {
  readonly boards: readonly StatusBoardView[] | undefined;
  readonly error: StatusBoardError | null;
}

export interface StatusBoardState {
  snapshot(): StatusBoardsSnapshot;
  /** GET 1회. 진행 중이면 그 요청을 공유한다. */
  refresh(): Promise<void>;
  /** 재연결·410 복귀: 진행 중 요청을 공유하지 않고 새 요청 1회, 이전 요청은 무효화(늦은 응답 settle 무시, REVIEW 3.13). */
  resync(): Promise<void>;
  /** WS `status_board.updated`(shared 스키마로 검증된 값). */
  applyFrame(botUserId: string, board: WireBoard | null): void;
  /**
   * 「확인」(dismiss) 204 뒤 그 항목을 뺀다(프레임이 늦어도 행이 사라지게). 프레임처럼 그 봇의 프레임 순번을 올려
   * 이 시점 전에 시작된 GET(제거 전 스냅샷)이 그 봇 항목을 되살리지 못하게 한다(REVIEW 3.13). 기억 revision은 그대로 —
   * 서버 프레임(revision + 1)이 이어서 적용된다.
   */
  removeItem(botUserId: string, itemId: string): void;
  /** 401·로그아웃: 메모리 폐기 + 진행 중 GET 무효화. */
  clear(): void;
}

function toItem(item: WireItem): StatusBoardItemView {
  return Object.freeze({
    id: item.id,
    state: item.state,
    group: item.group,
    label: item.label,
    ...(item.detail === undefined ? {} : { detail: item.detail }),
    ...(item.started_at === undefined ? {} : { startedAt: item.started_at }),
    ...(item.ended_at === undefined ? {} : { endedAt: item.ended_at }),
    ...(item.link === undefined
      ? {}
      : { link: Object.freeze({ conversationId: item.link.conversation_id, ...(item.link.message_id === undefined ? {} : { messageId: item.link.message_id }) }) }),
    ...(item.copy === undefined ? {} : { copy: item.copy }),
    ...(item.dismiss === true ? { dismiss: true as const } : {}),
    ...(item.focus === true ? { focus: true as const } : {}),
  });
}

/** shared(snake_case) → 화면 값(camelCase). 변환은 이 경계에서만. */
export function toStatusBoardView(board: WireBoard): StatusBoardView {
  return Object.freeze({
    botUserId: board.bot_user_id,
    title: board.title,
    revision: board.revision,
    updatedAt: board.updated_at,
    generatedAt: board.generated_at,
    items: Object.freeze(board.items.map(toItem)),
  });
}

export function createStatusBoardState(deps: {
  readonly fetchList: () => Promise<unknown>;
  readonly failureOf: (e: unknown) => ActionFailure;
  readonly onChange: () => void;
}): StatusBoardState {
  let boards: ReadonlyMap<string, StatusBoardView> = new Map();
  let known = false;
  let error: StatusBoardError | null = null;
  /** 봇별 기억 revision(프레임 비교용). */
  let revisions: ReadonlyMap<string, number> = new Map();
  /** 봇별 마지막 프레임 순번 — GET 시작 순번보다 크면 그 봇 응답 항목을 버린다. */
  let frameSeq = 0;
  let lastFrame: ReadonlyMap<string, number> = new Map();
  let flight: Promise<void> | null = null;
  let cached: StatusBoardsSnapshot = Object.freeze({ boards: undefined, error: null });
  const requests = createLatestRequests<'list'>();

  const publish = () => {
    cached = Object.freeze({ boards: known ? Object.freeze([...boards.values()]) : undefined, error });
    deps.onChange();
  };

  const adopt = (list: readonly WireBoard[], startSeq: number) => {
    const fromFrames = (id: string) => (lastFrame.get(id) ?? 0) > startSeq;
    const next = new Map([...boards].filter(([id]) => fromFrames(id)));
    const nextRevisions = new Map([...revisions].filter(([id]) => fromFrames(id)));
    for (const wire of list) {
      if (fromFrames(wire.bot_user_id)) continue;
      next.set(wire.bot_user_id, toStatusBoardView(wire));
      nextRevisions.set(wire.bot_user_id, wire.revision);
    }
    boards = next;
    revisions = nextRevisions;
    known = true;
    error = null;
  };

  const run = async (): Promise<void> => {
    const req = requests.start('list');
    const startSeq = frameSeq;
    let raw: unknown;
    try {
      raw = await deps.fetchList();
    } catch (e) {
      const failure = deps.failureOf(e);
      req.settle(() => {
        error = Object.freeze({ kind: 'failure', failure });
        publish();
      });
      return;
    }
    const parsed = statusBoardListResponseSchema.safeParse(raw);
    req.settle(() => {
      if (parsed.success) adopt(parsed.data.boards, startSeq);
      else error = Object.freeze({ kind: 'contract' });
      publish();
    });
  };

  /** 새 요청을 시작하고 flight로 삼는다 — run()의 requests.start가 이전 요청을 끊는다. */
  const startFlight = (): Promise<void> => {
    const current = run().finally(() => {
      if (flight === current) flight = null;
    });
    flight = current;
    return current;
  };

  return {
    snapshot: () => cached,
    refresh: () => flight ?? startFlight(),
    resync: startFlight,
    applyFrame(botUserId, board) {
      frameSeq += 1;
      lastFrame = new Map(lastFrame).set(botUserId, frameSeq);
      if (board === null) {
        boards = new Map([...boards].filter(([id]) => id !== botUserId));
        revisions = new Map([...revisions].filter(([id]) => id !== botUserId));
        publish();
        return;
      }
      const remembered = revisions.get(botUserId);
      if (remembered !== undefined && board.revision <= remembered) return;
      boards = new Map(boards).set(botUserId, toStatusBoardView(board));
      revisions = new Map(revisions).set(botUserId, board.revision);
      publish();
    },
    removeItem(botUserId, itemId) {
      const current = boards.get(botUserId);
      if (current === undefined) return;
      frameSeq += 1;
      lastFrame = new Map(lastFrame).set(botUserId, frameSeq);
      if (!current.items.some((i) => i.id === itemId)) return;
      boards = new Map(boards).set(botUserId, Object.freeze({ ...current, items: Object.freeze(current.items.filter((i) => i.id !== itemId)) }));
      publish();
    },
    clear() {
      requests.abortAll();
      flight = null;
      boards = new Map();
      revisions = new Map();
      lastFrame = new Map();
      known = false;
      error = null;
      cached = Object.freeze({ boards: undefined, error: null });
    },
  };
}
