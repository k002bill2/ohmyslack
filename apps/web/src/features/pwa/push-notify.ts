/**
 * Web Push 서비스 워커 처리(순수 함수 + 주입 핸들러). 정본: TRD §6-2, UI_STATES §2-10 CMP-30.
 * payload는 식별자만 담는다(TR-SEC-15). 알림 본문은 수신 뒤 로그인 세션으로 서버 미리보기를 가져와 쓰고,
 * 실패(타임아웃·401/403/404·네트워크·null·형식 이상)하면 고정 문구로 폴백한다. 어느 쪽도 어디에도 저장하지 않는다.
 * iOS는 silent push 금지 — payload가 없거나 잘못돼도, 미리보기가 실패해도 일반 알림을 반드시 1회 띄운다.
 */
import type { PushPayload } from '../../../../../packages/shared/src/push.js';

/*
 * `sw.js`는 import 없는 단일 classic script여야 한다(vite.config.ts `swPlugin`). 앱 본체와 공유하는 모듈
 * (zod·`ui/copy.ts`·`app/route.ts`)을 값으로 import하면 공유 청크로 갈라져 빌드가 실패한다 — 그래서 이 모듈은
 * 타입만 import하고, 문구·검증·URL을 자체로 둔다. 일치는 테스트가 확인한다
 * (`PUSH_NOTIFICATION_COPY`(copy.ts)·`pushPayloadSchema`·`messagePreviewResponseSchema`(shared)·`withThread`(route.ts)).
 */

/** 고정 문구 — `ui/copy.ts` `PUSH_NOTIFICATION_COPY`와 같아야 한다(테스트로 확인). */
export const SW_PUSH_COPY = Object.freeze({
  title: 'ohmyslack',
  botTitle: 'Jarvis',
  body: '새 메시지가 있습니다',
} as const);

/** 나중에 알림(`kind:"reminder"`, TRD §6-2 R3.17) 고정 문구 — `ui/copy.ts` `REMINDER_COPY.pushTitle`·`pushFallback`(G-159·G-160)과 같아야 한다(테스트로 확인). */
export const SW_REMINDER_COPY = Object.freeze({
  title: '나중에 알림',
  body: '다시 볼 메시지가 있습니다',
} as const);

/** 알려진 payload 종류(shared `pushPayloadSchema` `kind`). 모르는 값은 null — 옛 SW가 새 종류를 일반 알림으로 보는 것과 같은 규칙. */
const PAYLOAD_KINDS: ReadonlySet<unknown> = new Set(['message', 'reminder']);

const PAYLOAD_KEYS: ReadonlySet<string> = new Set(['v', 'kind', 'conversation_id', 'message_id', 'thread_root_id', 'from_bot']);
/** zod `z.uuid()`와 같은 형식(RFC 9562 버전 1–8 + nil·max). */
const UUID = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** `pushPayloadSchema`(strict)와 같은 판정. 허용 키 밖 필드·형식 이상이면 null. */
export function toPushPayload(raw: unknown): PushPayload | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).some((k) => !PAYLOAD_KEYS.has(k))) return null;
  if (o.v !== 1 || !PAYLOAD_KINDS.has(o.kind) || !isUuid(o.conversation_id) || !isUuid(o.message_id) || typeof o.from_bot !== 'boolean') return null;
  if (o.thread_root_id !== undefined && !isUuid(o.thread_root_id)) return null;
  return {
    v: 1,
    kind: o.kind === 'reminder' ? 'reminder' : 'message',
    conversation_id: o.conversation_id,
    message_id: o.message_id,
    ...(o.thread_root_id === undefined ? {} : { thread_root_id: o.thread_root_id }),
    from_bot: o.from_bot,
  };
}

/** payload를 읽지 못했을 때의 알림 tag(같은 tag끼리 교체). */
export const GENERIC_PUSH_TAG = 'ohmyslack';

export interface NotificationSpec {
  readonly title: string;
  readonly options: {
    readonly body: string;
    readonly tag: string;
    readonly data: { readonly url: string };
  };
}

/** push 이벤트 데이터 → 검증된 payload. 없음·JSON 아님·계약 밖이면 null. */
export function parsePushData(data: { json(): unknown } | null | undefined): PushPayload | null {
  if (data === null || data === undefined) return null;
  let raw: unknown;
  try {
    raw = data.json();
  } catch {
    return null;
  }
  return toPushPayload(raw);
}

/** 알림 탭 대상: `/c/{conversation_id}`(+ `?thread={root}`) + `#message-{message_id}`. payload 없으면 `/`. */
export function pushTargetUrl(payload: PushPayload | null): string {
  if (payload === null) return '/';
  const base = `/c/${encodeURIComponent(payload.conversation_id)}`;
  // route.ts `withThread`와 같은 형식(`?thread=`).
  const path = payload.thread_root_id === undefined ? base : `${base}?${new URLSearchParams({ thread: payload.thread_root_id }).toString()}`;
  return `${path}#message-${encodeURIComponent(payload.message_id)}`;
}

/** 제목은 고정(Q-H5 ★), 본문은 서버 미리보기가 있으면 그것, 없으면 고정 문구. 대화 이름·작성자 이름은 쓰지 않는다. */
export function notificationFor(payload: PushPayload | null, preview: string | null = null): NotificationSpec {
  // 나중에 알림(R3.17): 제목 G-159(봇 메시지여도 같음), tag는 대화 tag와 분리해 메시지 알림을 교체하거나 그것에 먹히지 않는다.
  if (payload?.kind === 'reminder') {
    return {
      title: SW_REMINDER_COPY.title,
      options: { body: preview ?? SW_REMINDER_COPY.body, tag: `reminder:${payload.message_id}`, data: { url: pushTargetUrl(payload) } },
    };
  }
  return {
    title: payload?.from_bot === true ? SW_PUSH_COPY.botTitle : SW_PUSH_COPY.title,
    options: {
      body: preview ?? SW_PUSH_COPY.body,
      tag: payload?.conversation_id ?? GENERIC_PUSH_TAG,
      data: { url: pushTargetUrl(payload) },
    },
  };
}

export interface PushEventLike {
  readonly data?: { json(): unknown } | null;
  waitUntil(promise: Promise<unknown>): void;
}

export interface NotificationLike {
  readonly data?: unknown;
  close(): void;
}

export interface NotificationClickEventLike {
  readonly notification: NotificationLike;
  waitUntil(promise: Promise<unknown>): void;
}

export interface WindowClientLike {
  readonly url: string;
  focus(): Promise<unknown>;
  navigate?(url: string): Promise<unknown>;
  /** 떠 있는 앱에 앱 안 이동을 요청할 때 쓴다(UI_STATES §3-3 T7). 없으면 `navigate`로 바로 간다. */
  postMessage?(message: unknown, transfer: Transferable[]): void;
}

/** 떠 있는 창에 보내는 앱 안 이동 요청 type — 앱 `features/layout/push-open-message.ts` `PUSH_OPEN_MESSAGE_TYPE`과 같아야 한다(테스트로 확인). */
export const OPEN_MESSAGE_TYPE = 'oms:open';

/** 앱 응답 상한(ms). 넘으면 문서 이동(`navigate`)으로 폴백한다 — 구 번들·로그인 화면·잠든 페이지 대비. */
export const OPEN_ACK_TIMEOUT_MS = 1500;

/** 응답 1건을 받는 채널(`MessageChannel` 감쌈). `port2`는 앱에 넘기고 `listen`으로 응답을 받는다. */
export interface OpenChannel {
  readonly port2: Transferable;
  listen(onReply: (data: unknown) => void): void;
  close(): void;
}

function browserOpenChannel(): OpenChannel {
  const channel = new MessageChannel();
  return {
    port2: channel.port2,
    listen(onReply) {
      channel.port1.onmessage = (event) => onReply(event.data);
    },
    close: () => channel.port1.close(),
  };
}

export interface ClientsLike {
  matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<readonly WindowClientLike[]>;
  openWindow(url: string): Promise<unknown>;
}

/** 미리보기 조회 상한(ms). 넘으면 abort하고 고정 문구로 폴백한다(TRD §6-2). */
export const PREVIEW_TIMEOUT_MS = 3000;

/** `messagePreviewResponseSchema`(strict, text: 비어 있지 않은 문자열 | null)와 같은 판정. 문자열이 아니면 null. */
export function parsePreviewResponse(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length !== 1 || keys[0] !== 'text') return null;
  const text = (raw as { text?: unknown }).text;
  return typeof text === 'string' && text.length > 0 ? text : null;
}

/** SW `fetch` 중 미리보기 조회에 쓰는 부분. */
export type PreviewFetchLike = (
  url: string,
  init: { readonly credentials: 'same-origin'; readonly cache: 'no-store'; readonly signal: AbortSignal },
) => Promise<{ readonly status: number; json(): Promise<unknown> }>;

/**
 * 로그인 세션(같은 출처 쿠키)으로 `GET /api/messages/{id}/preview`를 부른다. 200 + 문자열만 성공이고,
 * 그 외 상태·네트워크 오류·형식 이상·`timeoutMs` 초과는 null. fetch가 abort를 무시해도 타임아웃에 끝난다.
 * 응답 평문은 알림 본문으로만 쓴다(HTML로 해석하거나 다른 곳에 넣지 않는다).
 */
export function createPreviewFetcher(fetchFn: PreviewFetchLike, timeoutMs: number = PREVIEW_TIMEOUT_MS): (messageId: string) => Promise<string | null> {
  return async (messageId) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(null);
      }, timeoutMs);
    });
    const attempt = (async (): Promise<string | null> => {
      try {
        const res = await fetchFn(`/api/messages/${encodeURIComponent(messageId)}/preview`, {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        });
        return res.status === 200 ? parsePreviewResponse(await res.json()) : null;
      } catch {
        return null;
      }
    })();
    try {
      return await Promise.race([attempt, timeout]);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** 미리보기 조회 실패(동기 throw 포함)는 모두 null — 알림 표시를 막지 않는다. */
async function safePreview(fetchPreview: (messageId: string) => Promise<string | null>, payload: PushPayload | null): Promise<string | null> {
  if (payload === null) return null;
  try {
    return await fetchPreview(payload.message_id);
  } catch {
    return null;
  }
}

export interface PushHandlerDeps {
  readonly showNotification: (title: string, options: NotificationSpec['options']) => Promise<void>;
  /** 메시지 ID → 서버 평문 미리보기(없으면 null). SW는 `createPreviewFetcher(fetch)`를 넣는다. */
  readonly fetchPreview: (messageId: string) => Promise<string | null>;
  readonly clients: ClientsLike;
  readonly origin: string;
  /** 종료된 앱을 열 때 붙이는 1회 진입 표식(8자 [a-z0-9]). 없으면 무작위(UI_STATES §3-3 T7). */
  readonly nonce?: () => string;
  /** 떠 있는 창과의 응답 채널. 없으면 전역 `MessageChannel`. */
  readonly messageChannel?: () => OpenChannel;
}

/** 알림 data의 url을 같은 출처 경로로만 받아들인다(다른 출처·형식 이상이면 `/`). */
function sameOriginPath(data: unknown, origin: string): string {
  const url = typeof data === 'object' && data !== null ? (data as { url?: unknown }).url : undefined;
  if (typeof url !== 'string') return '/';
  try {
    const parsed = new URL(url, origin);
    return parsed.origin === origin ? `${parsed.pathname}${parsed.search}${parsed.hash}` : '/';
  } catch {
    return '/';
  }
}

const NONCE_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => NONCE_CHARS[b % NONCE_CHARS.length]).join('');
}

/**
 * 창이 없을 때(종료된 앱) 여는 주소: 목록 `/`에 대상을 `?open=`·1회 표식 `&n=`으로 실어 연다(UI_STATES §3-3 T7) —
 * 앱이 목록을 그린 뒤 대상 대화로 실제 문서 이동해 시스템 뒤로가 목록 문서로 간다.
 */
function coldOpenPath(path: string, nonce: () => string): string {
  return path === '/' ? '/' : `/?open=${encodeURIComponent(path)}&n=${nonce()}`;
}

/** 앱 응답이 정확히 `{ ok: true }`인지(그 밖의 값·형식은 실패). */
function isOpenAck(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { ok?: unknown }).ok === true;
}

/**
 * 떠 있는 창에 앱 안 이동을 요청하고 응답을 기다린다. `{ ok: true }`면 true, `{ ok: false }`·형식 이상·전송 실패·
 * `OPEN_ACK_TIMEOUT_MS` 안에 무응답이면 false(호출자가 문서 이동으로 폴백).
 */
function requestInAppOpen(
  send: (message: unknown, transfer: Transferable[]) => void,
  path: string,
  makeChannel: () => OpenChannel,
  onPending: (cancel: () => void) => void,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let channel: OpenChannel | undefined;
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      channel?.close();
      resolve(ok);
    };
    onPending(() => finish(false));
    // 채널 생성·등록·전송 중 예외(MessageChannel 미지원 등)는 실패 — 호출자가 문서 이동으로 폴백한다.
    try {
      channel = makeChannel();
      channel.listen((data) => finish(isOpenAck(data)));
      if (settled) return;
      timer = setTimeout(() => finish(false), OPEN_ACK_TIMEOUT_MS);
      // expiresAt: 앱이 이 시각 뒤에 받으면(잠든 페이지가 늦게 깸) 이동하지 않는다 — SW는 이미 문서 이동으로 폴백했다.
      send({ type: OPEN_MESSAGE_TYPE, path, expiresAt: Date.now() + OPEN_ACK_TIMEOUT_MS }, [channel.port2]);
    } catch {
      finish(false);
    }
  });
}

interface OpenDeps {
  readonly clients: ClientsLike;
  readonly origin: string;
  readonly nonce: () => string;
  readonly messageChannel: () => OpenChannel;
  /** 이 클릭이 아직 마지막 클릭인지. 아니면 await 뒤 아무 것도(창 열기·메시지·문서 이동) 하지 않는다. */
  readonly isLatest: () => boolean;
  /** 응답 대기를 시작할 때 취소 함수를 넘긴다 — 새 클릭이 오면 이전 대기를 바로 닫는다(폴백 없음). */
  readonly onPending: (cancel: () => void) => void;
}

async function openOrFocus({ clients, origin, nonce, messageChannel, isLatest, onPending }: OpenDeps, path: string): Promise<void> {
  const target = new URL(path, origin).href;
  const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (!isLatest()) return;
  const existing = windows.find((c) => {
    try {
      return new URL(c.url).origin === origin;
    } catch {
      return false;
    }
  });
  if (existing === undefined) {
    await clients.openWindow(new URL(coldOpenPath(path, nonce), origin).href);
    return;
  }
  await existing.focus();
  if (!isLatest()) return;
  // 떠 있는 앱은 문서 재로드 대신 앱 안 이동(사용자가 대화를 탭한 것과 같은 히스토리) — 응답이 없을 때만 문서 이동.
  if (existing.postMessage !== undefined) {
    const opened = await requestInAppOpen(existing.postMessage.bind(existing), path, messageChannel, onPending);
    if (opened || !isLatest()) return;
  }
  if (existing.navigate !== undefined) await existing.navigate(target);
}

/** push·notificationclick 핸들러. 저장소 API는 받지 않는다(B7 — 알림 표시만). */
export function createPushHandlers(deps: PushHandlerDeps) {
  /** tag(대화)별 표시 순서 — 조회 완료 순서가 뒤집혀도 늦게 받은 push가 마지막에 표시된다(같은 tag는 교체). */
  const lastShown = new Map<string, Promise<void>>();
  /** 알림 클릭 순번 — 연속 탭이면 마지막 클릭만 이동한다(앞선 클릭의 늦은 폴백이 최신 이동을 덮지 않게). */
  let clickSeq = 0;
  let cancelPending: (() => void) | undefined;
  return {
    onPush(event: PushEventLike): void {
      const payload = parsePushData(event.data);
      // 조회는 바로 시작하고, 표시는 같은 tag의 앞선 표시가 끝난 뒤에 한다. 조회와 표시를 한 promise로 묶어
      // waitUntil에 넘긴다 — 조회가 실패해도 showNotification은 정확히 1회(앞선 표시 실패와도 무관).
      const preview = safePreview(deps.fetchPreview, payload);
      const tag = notificationFor(payload).options.tag;
      const shown = (lastShown.get(tag) ?? Promise.resolve()).then(async () => {
        const spec = notificationFor(payload, await preview);
        await deps.showNotification(spec.title, spec.options);
      });
      const settled = shown.catch(() => undefined);
      lastShown.set(tag, settled);
      void settled.then(() => {
        if (lastShown.get(tag) === settled) lastShown.delete(tag);
      });
      event.waitUntil(shown);
    },
    onNotificationClick(event: NotificationClickEventLike): void {
      event.notification.close();
      const path = sameOriginPath(event.notification.data, deps.origin);
      clickSeq += 1;
      const seq = clickSeq;
      const isLatest = () => seq === clickSeq;
      cancelPending?.();
      cancelPending = undefined;
      const onPending = (cancel: () => void) => {
        if (isLatest()) cancelPending = cancel;
      };
      event.waitUntil(
        openOrFocus(
          { clients: deps.clients, origin: deps.origin, nonce: deps.nonce ?? randomNonce, messageChannel: deps.messageChannel ?? browserOpenChannel, isLatest, onPending },
          path,
        ),
      );
    },
  };
}
