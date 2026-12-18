import { formatRoute, parseRoute, parseThreadParam, withThread, type RouteHistory } from '../../app/route.js';
import { parseMessageAnchor } from './message-anchor.js';

/** 원문 문자열은 쓰지 않고 해석만 하는 기준 출처(같은 출처 판정용 — 실제 주소가 아니다). */
const BASE = 'https://open.invalid';

/** 쿼리에서 이름이 같은 첫 값(퍼센트 디코딩 전 원문). 없으면 null. */
function rawParam(search: string, name: string): string | null {
  for (const part of search.replace(/^\?/, '').split('&')) {
    const at = part.indexOf('=');
    if ((at < 0 ? part : part.slice(0, at)) === name) return at < 0 ? '' : part.slice(at + 1);
  }
  return null;
}

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

/**
 * UI_STATES §3-3 T7: SW가 종료된 앱을 `/?open=<경로>`로 열면 그 경로를 대화 대상으로만 해석해 쌓을 경로를 만든다.
 * 같은 출처의 `/c/:id(?thread=…)(#message-<uuid>)`만 받고, 원문을 쓰지 않고 `formatRoute`·`withThread`·형식 검증한 앵커로
 * 다시 만든다(열린 리디렉트·스킴 주입 방지). 스레드면 `[/c/:id, /c/:id?thread=…#…]`, 본문이면 `[/c/:id#…]`. 그 밖은 null(목록만).
 */
export function openTargetPaths(search: string): readonly string[] | null {
  const raw = rawParam(search, 'open');
  const value = raw === null ? null : decode(raw);
  if (value === null || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  const route = parseRoute(url.pathname);
  if (route.kind !== 'conversation') return null;
  const messageId = url.hash === '' ? null : parseMessageAnchor(url.hash);
  if (url.hash !== '' && messageId === null) return null;
  const path = formatRoute(route);
  const anchor = messageId === null ? '' : `#message-${messageId}`;
  const thread = parseThreadParam(url.search);
  return thread === null ? [`${path}${anchor}`] : [path, `${withThread(path, thread)}${anchor}`];
}

/** 첫 1칸 `/?open=…` 진입일 때만 대상 경로(아니면 null). 새로고침으로 entry 0에서 다시 부팅하면 길이가 2 이상이라 null. */
export function readOpenTarget(history: RouteHistory | undefined): readonly string[] | null {
  if (history === undefined || history.pathname() !== '/' || history.length?.() !== 1) return null;
  return openTargetPaths(history.search?.() ?? '');
}

/** 대상 쌓기: 앞 경로는 push, 마지막은 navigate(push + popstate 알림 — 기존 뒤로가기 경로가 화면·스레드·앵커를 맞춘다). */
export function stackOpenTarget(history: RouteHistory, paths: readonly string[]): void {
  const last = paths.at(-1);
  if (last === undefined) return;
  paths.slice(0, -1).forEach((path) => history.push(path));
  if (history.navigate !== undefined) history.navigate(last);
  else history.push(last);
}
