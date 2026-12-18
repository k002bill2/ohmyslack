import { formatRoute, parseRoute, parseThreadParam } from '../../app/route.js';
import { parseMessageAnchor } from './message-anchor.js';

/** 원문 문자열은 쓰지 않고 해석만 하는 기준 출처(같은 출처 판정용 — 실제 주소가 아니다). */
const BASE = 'https://open.invalid';
/** SW가 붙이는 1회 진입 표식(`&n=`) 형식. */
const NONCE = /^[a-z0-9]{8}$/;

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

/** 이동한 문서(`/c/:id?open_thread=…`)가 열 스레드. 대화·원문·답글 id만(본문 없음). */
export interface OpenThread {
  readonly conv: string;
  readonly thread: string;
  readonly message: string | null;
}

/** 목록 문서에서 실제 문서 이동할 대상(`url`로 assign). */
export interface OpenAssign {
  readonly url: string;
  readonly nonce: string;
}

/** 이동한 문서에 스레드를 넘기는 쿼리 이름(`?thread=`와 달리 라우트 해석이 무시한다). */
export const OPEN_THREAD_PARAM = 'open_thread';
/** 스레드 대상의 답글 id 쿼리 이름. 해시(`#message-`)로 두면 첫 항목에서 본문 앵커로 해석된다. */
export const OPEN_MESSAGE_PARAM = 'open_message';

const asId = (value: string | null): string | null => (value === null ? null : parseMessageAnchor(`#message-${value}`));

/** 쿼리에 `open` 이름이 있는지(값 검증 전). wide `/` T6 건너뛰기 판정용. */
export function hasOpenParam(search: string): boolean {
  return rawParam(search, 'open') !== null;
}

/**
 * UI_STATES §3-3 T7: SW가 종료된 앱을 `/?open=<경로>&n=<nonce>`로 열면 그 경로를 대화 대상으로만 해석한다.
 * 같은 출처의 `/c/:id(?thread=…)(#message-<uuid>)`만 받고, 원문을 쓰지 않고 `formatRoute`·형식 검증한 id로
 * 다시 만든다(열린 리디렉트·스킴 주입 방지). 본문이면 `/c/:id#message-<m>`, 스레드면 `/c/:id?open_thread=<root>(&open_message=<m>)`(해시 없음).
 * nonce가 없거나 형식이 다르면(구 SW·수동 입력) null(목록만).
 */
export function openAssignTarget(search: string): OpenAssign | null {
  const nonce = rawParam(search, 'n');
  if (nonce === null || !NONCE.test(nonce)) return null;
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
  if (route.kind !== 'conversation' || asId(route.conversationId) === null) return null;
  const messageId = url.hash === '' ? null : parseMessageAnchor(url.hash);
  if (url.hash !== '' && messageId === null) return null;
  const path = formatRoute(route);
  const threadParam = parseThreadParam(url.search);
  if (threadParam === null) return { url: `${path}${messageId === null ? '' : `#message-${messageId}`}`, nonce };
  const root = asId(threadParam);
  if (root === null) return null;
  const query = new URLSearchParams({ [OPEN_THREAD_PARAM]: root });
  if (messageId !== null) query.set(OPEN_MESSAGE_PARAM, messageId);
  return { url: `${path}?${query.toString()}`, nonce };
}

/** T7 문서 2: `/c/:id?open_thread=<root>(&open_message=<m>)` → 열 스레드. id 형식이 다르면 null(답글 id만 이상하면 답글 없이). */
export function openThreadTarget(pathname: string, search: string): OpenThread | null {
  const route = parseRoute(pathname);
  if (route.kind !== 'conversation') return null;
  const query = new URLSearchParams(search);
  const thread = asId(query.get(OPEN_THREAD_PARAM));
  if (thread === null) return null;
  return { conv: route.conversationId, thread, message: asId(query.get(OPEN_MESSAGE_PARAM)) };
}
