import { useEffect, useRef } from 'react';
import type { RouteHistory } from '../../app/route.js';
import { inAppOpenTarget } from './open-target.js';

/** SW가 떠 있는 창에 보내는 앱 안 이동 요청 type — `features/pwa/push-notify.ts` `OPEN_MESSAGE_TYPE`과 같아야 한다(테스트로 확인). */
export const PUSH_OPEN_MESSAGE_TYPE = 'oms:open';

interface ReplyPort {
  postMessage(message: unknown): void;
}

interface SwMessageEventLike {
  readonly data: unknown;
  readonly ports: readonly ReplyPort[];
}

/** `navigator.serviceWorker` 중 메시지 수신에 쓰는 부분(테스트 주입). */
export interface SwMessageSource {
  addEventListener(type: 'message', listener: (event: SwMessageEventLike) => void): void;
  removeEventListener(type: 'message', listener: (event: SwMessageEventLike) => void): void;
}

export interface PushOpenMessageOptions {
  readonly history: RouteHistory | undefined;
  /** 로그인 확정(계정 있음). 아니면 `{ ok: false }` — SW가 문서 이동으로 폴백한다. */
  readonly signedIn: boolean;
  /** 없으면 `navigator.serviceWorker`(미지원이면 수신하지 않는다). */
  readonly source?: SwMessageSource;
}

function browserSource(): SwMessageSource | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
}

function isOpenMessage(data: unknown): data is { readonly type: string; readonly path?: unknown } {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === PUSH_OPEN_MESSAGE_TYPE;
}

/** 앱 안 이동을 했거나(같은 주소 포함) 할 필요가 없으면 true. 검증 실패·로그인 전·`navigate` 없음이면 false. */
function openInApp(history: RouteHistory | undefined, signedIn: boolean, path: unknown): boolean {
  if (history === undefined || !signedIn || history.navigate === undefined) return false;
  const href = inAppOpenTarget(path);
  if (href === null) return false;
  const current = `${history.pathname()}${history.search?.() ?? ''}${history.hash?.() ?? ''}`;
  if (current !== href) history.navigate(href);
  return true;
}

/**
 * UI_STATES §3-3 T7(앱이 떠 있을 때): SW 알림 탭 메시지 `{ type: 'oms:open', path }`를 받아 사용자가 대화를 탭한 것과
 * 같은 `history.navigate`로 앱 안 이동하고, 응답 포트에 `{ ok }`를 돌려준다. 다른 type·포트 없는 메시지는 무시(무응답).
 */
export function usePushOpenMessage({ history, signedIn, source = browserSource() }: PushOpenMessageOptions): void {
  const signedInRef = useRef(signedIn);
  signedInRef.current = signedIn;
  useEffect(() => {
    if (source === undefined) return undefined;
    const onMessage = (event: SwMessageEventLike) => {
      const port = event.ports[0];
      if (!isOpenMessage(event.data) || port === undefined) return;
      port.postMessage({ ok: openInApp(history, signedInRef.current, event.data.path) });
    };
    source.addEventListener('message', onMessage);
    return () => source.removeEventListener('message', onMessage);
  }, [history, source]);
}
