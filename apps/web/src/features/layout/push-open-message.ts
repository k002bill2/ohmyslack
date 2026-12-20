import { useEffect, useRef } from 'react';
import type { RouteHistory } from '../../app/route.js';
import { inAppOpenTarget } from './open-target.js';

/** SW가 떠 있는 창에 보내는 앱 안 이동 요청 type — `features/pwa/push-notify.ts` `OPEN_MESSAGE_TYPE`과 같아야 한다(테스트로 확인). */
export const PUSH_OPEN_MESSAGE_TYPE = 'oms:open';

/** SW 요청 만료(`expiresAt`) 여유(ms) — 만료 직전 도착분도 응답이 SW 타임아웃을 넘길 수 있어 이동하지 않는다(이중 이동 방지). */
export const OPEN_EXPIRY_MARGIN_MS = 200;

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
  /** 메시지 큐를 바로 연다(`ServiceWorkerContainer.startMessages`). 없으면 문서 로드 완료 시 자동으로 열린다. */
  startMessages?(): void;
}

export interface PushOpenMessageOptions {
  readonly history: RouteHistory | undefined;
  /** 로그인 확정(계정 있음). 아니면 `{ ok: false }` — SW가 문서 이동으로 폴백한다. */
  readonly signedIn: boolean;
  /** 없으면 `navigator.serviceWorker`(미지원이면 수신하지 않는다). */
  readonly source?: SwMessageSource;
  /** 앱 안 이동에 응답(`{ ok: true }`, 같은 주소 포함)한 뒤 호출 — 셸이 열린 오버레이를 닫는다. */
  readonly onOpen?: () => void;
}

function browserSource(): SwMessageSource | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
}

function isOpenMessage(data: unknown): data is { readonly type: string; readonly path?: unknown; readonly expiresAt?: unknown } {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === PUSH_OPEN_MESSAGE_TYPE;
}

/** SW가 응답을 더 기다리지 않는 시각(여유 포함)을 넘겼는지. `expiresAt`이 없으면(구 SW) 만료로 보지 않는다. */
function isExpired(expiresAt: unknown): boolean {
  return typeof expiresAt === 'number' && Date.now() > expiresAt - OPEN_EXPIRY_MARGIN_MS;
}

/** 앱 안 이동 계획: 이동할 주소(같은 주소면 null) 또는 실패. 검증 실패·로그인 전·`navigate` 없음이면 실패. */
function planInAppOpen(history: RouteHistory | undefined, signedIn: boolean, path: unknown): { readonly navigate: (() => void) | null } | null {
  if (history === undefined || !signedIn || history.navigate === undefined) return null;
  const href = inAppOpenTarget(path);
  if (href === null) return null;
  const current = `${history.pathname()}${history.search?.() ?? ''}${history.hash?.() ?? ''}`;
  const navigate = history.navigate.bind(history);
  return { navigate: current === href ? null : () => navigate(href) };
}

/**
 * UI_STATES §3-3 T7(앱이 떠 있을 때): SW 알림 탭 메시지 `{ type: 'oms:open', path }`를 받아 사용자가 대화를 탭한 것과
 * 같은 `history.navigate`로 앱 안 이동하고, 응답 포트에 `{ ok }`를 돌려준다. 다른 type·포트 없는 메시지는 무시(무응답).
 */
export function usePushOpenMessage({ history, signedIn, source = browserSource(), onOpen }: PushOpenMessageOptions): void {
  const signedInRef = useRef(signedIn);
  signedInRef.current = signedIn;
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    if (source === undefined) return undefined;
    const onMessage = (event: SwMessageEventLike) => {
      const port = event.ports[0];
      if (!isOpenMessage(event.data) || port === undefined) return;
      const plan = isExpired(event.data.expiresAt) ? null : planInAppOpen(history, signedInRef.current, event.data.path);
      // 응답을 먼저 보낸다 — 이동(렌더)이 길어져도 SW 타임아웃 폴백과 겹치지 않게.
      port.postMessage({ ok: plan !== null });
      if (plan === null) return;
      plan.navigate?.();
      onOpenRef.current?.();
    };
    source.addEventListener('message', onMessage);
    source.startMessages?.();
    return () => source.removeEventListener('message', onMessage);
  }, [history, source]);
}
