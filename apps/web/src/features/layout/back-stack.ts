import { formatRoute, parseRoute, parseThreadParam, type RouteHistory } from '../../app/route.js';
import type { Breakpoint } from './viewport.js';

/**
 * UI_STATES §3-3 T7: compact에서 알림 탭·딥링크로 히스토리 1칸 상태로 `/c/:id`에 들어오면
 * 아래에 `/`(스레드면 `/c/:id`까지)를 깔아 시스템 뒤로가 스레드 닫힘 → 공간 목록으로 가게 한다.
 * push/replace만 쓰므로 popstate가 나지 않아 화면 상태는 그대로다. 마지막 항목은 쿼리·해시(`#message-…`)를 보존한다.
 * 깔았으면 true. 깐 뒤에는 길이가 2 이상이라 다시 깔지 않는다(세션당 1회).
 */
export function seedBackStack(history: RouteHistory, breakpoint: Breakpoint): boolean {
  if (breakpoint !== 'compact' || history.length?.() !== 1) return false;
  const route = parseRoute(history.pathname());
  if (route.kind !== 'conversation') return false;
  const search = history.search?.() ?? '';
  const current = `${history.pathname()}${search}${history.hash?.() ?? ''}`;
  history.replace(formatRoute({ kind: 'root' }));
  if (parseThreadParam(search) !== null) history.push(formatRoute(route));
  history.push(current);
  return true;
}
