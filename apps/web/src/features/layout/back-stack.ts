import { formatRoute, parseRoute, parseThreadParam, type RouteHistory } from '../../app/route.js';
import type { Breakpoint } from './viewport.js';

export interface SeedOptions {
  /** 진입 때 연 대화. 깔기 전에 주소가 다른 곳(`/login`·다른 대화)으로 바뀌었으면 깔지 않는다. */
  readonly entryConversationId: string | null;
  /** 목록이 확정됐고 그 대화가 없거나 나간 채널이면 false — 스레드가 열리지 않으니 중간 `/c/:id`를 깔지 않는다(첫 뒤로 무반응 방지). */
  readonly threadReachable: boolean;
}

/**
 * UI_STATES §3-3 T7: compact에서 알림 탭·딥링크로 히스토리 1칸 상태로 `/c/:id`에 들어오면
 * 아래에 `/`(스레드면 `/c/:id`까지)를 깔아 시스템 뒤로가 스레드 닫힘 → 공간 목록으로 가게 한다.
 * push/replace만 쓰므로 popstate가 나지 않아 화면 상태는 그대로다. 마지막 항목은 쿼리·해시(`#message-…`)를 보존한다
 * (앵커 처리로 해시가 이미 지워졌으면 지워진 그대로).
 * 깔았으면 true. 깐 뒤에는 길이가 2 이상이라 다시 깔지 않는다(세션당 1회).
 */
export function seedBackStack(history: RouteHistory, breakpoint: Breakpoint, options: SeedOptions): boolean {
  if (breakpoint !== 'compact' || history.length?.() !== 1) return false;
  const route = parseRoute(history.pathname());
  if (route.kind !== 'conversation' || route.conversationId !== options.entryConversationId) return false;
  // 끝 슬래시·퍼센트 인코딩 같은 비정규 경로도 정규 경로로 깐다 — 주소 동기화가 다시 replace해 쿼리·해시를 지우지 않게.
  const canonical = formatRoute(route);
  const search = history.search?.() ?? '';
  const current = `${canonical}${search}${history.hash?.() ?? ''}`;
  history.replace(formatRoute({ kind: 'root' }));
  if (options.threadReachable && parseThreadParam(search) !== null) history.push(canonical);
  history.push(current);
  return true;
}
