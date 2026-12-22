import { useEffect, useReducer, useRef, useState, type RefObject } from 'react';
import { parseRoute, parseThreadParam, withThread, type RouteHistory } from '../../app/route.js';
import { HISTORY_REACH_MAX_RESTARTS, type Message, type OlderHistory, type ReachOutcome } from '../../data';
import { pinToBottom } from '../conversation';
import { MESSAGE_ANCHOR_COPY } from '../../ui/copy.js';
import { COLD_PARAM, COLD_VALUE, hasColdMark } from './cold-mark.js';

/**
 * 알림 탭 위치 복원(W-23 Codex P2-3, TRD §6-2 / UI_STATES §2-10): `/c/:id(?thread=:root)#message-:id`로 열리면
 * 이미 라우팅된 대화(또는 스레드 패널) 안에서만 그 메시지를 찾아 가운데로 스크롤·잠깐 강조한다.
 * 해시는 DOM 조회에만 쓴다 — 다른 대화로 이동하거나 주소를 해시로 만들지 않는다. 저장은 메모리뿐(B7).
 */

/** 강조 유지 시간(ms). */
export const ANCHOR_HIGHLIGHT_MS = 3000;
/** 「메시지를 찾을 수 없습니다」 안내 유지 시간(ms). */
export const ANCHOR_NOTICE_MS = 5000;
/** 이력·스레드 답글이 늦게 와도 기다리는 여유(ms). 렌더가 바뀔 때마다 다시 센다. */
export const ANCHOR_GRACE_MS = 1500;
/** 스레드 답글 조회가 끝나지 않을 때(실패·지연) 포기까지 기다리는 상한(ms) — Codex r1 P2. */
export const ANCHOR_REPLIES_TIMEOUT_MS = 10_000;

/**
 * 이번 재실행에서 기다릴 시간. 상한은 앵커별로 처음 기다리기 시작한 시각에 고정한다 — 실시간 메시지가 계속 와서
 * effect가 다시 돌아도 상한이 밀리지 않게(Codex 확인 라운드 P2). 유예(1.5초)는 렌더마다 다시 세되 상한을 넘지 않는다.
 */
function waitDelay(startedAt: number, waitReplies: boolean): number {
  const left = Math.max(0, startedAt + ANCHOR_REPLIES_TIMEOUT_MS - Date.now());
  return waitReplies ? left : Math.min(ANCHOR_GRACE_MS, left);
}

/** 보일 안내 — 스레드 대상이면 스레드 패널에, 아니면 대화 화면에 그린다(compact는 한 화면만 보임, Codex r1 P2). */
export interface AnchorNotice {
  readonly text: string;
  readonly inThread: boolean;
}

/** 메시지 id는 UUID(서버 `uuid` 열, push payload `z.uuid()`와 같은 형식). */
const ANCHOR = /^#message-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

/** `#message-<uuid>` → id. 형식이 다르면 null(디코딩하지 않는다 — UUID는 인코딩이 필요 없다). */
export function parseMessageAnchor(hash: string): string | null {
  return ANCHOR.exec(hash)?.[1] ?? null;
}

interface Anchor {
  readonly messageId: string;
  /** 해시를 읽은 시점의 대화 — 다른 대화로 옮기면 버린다. */
  readonly conversationId: string;
  /** `?thread=`가 있으면 스레드 패널 안에서 찾는다. */
  readonly inThread: boolean;
  /** 해시를 읽은 시점의 스레드 원문 id — 스레드를 닫거나 바꾸면 버린다(Codex r3 P2). */
  readonly threadRootId: string | null;
}

function readAnchor(history: RouteHistory | undefined): Anchor | null {
  if (history?.hash === undefined) return null;
  const messageId = parseMessageAnchor(history.hash());
  const route = parseRoute(history.pathname());
  if (messageId === null || route.kind !== 'conversation') return null;
  const threadRootId = parseThreadParam(history.search?.() ?? '');
  return { messageId, conversationId: route.conversationId, inThread: threadRootId !== null, threadRootId };
}

/** 스크롤 컨테이너: 스레드 패널 또는 본문 메시지 목록. */
function scopeOf(shell: HTMLElement | null, anchor: Anchor): HTMLElement | null {
  return shell?.querySelector<HTMLElement>(anchor.inThread ? '.thread-panel' : '.conversation-pane .message-list') ?? null;
}

export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 처리 끝: 뒤로·새로고침이 다시 일으키지 않게 해시만 뗀다(경로·`?thread=`·T7 콜드 표식 `cold=1`은 유지). */
function stripHash(history: RouteHistory | undefined): void {
  if (history?.hash === undefined || history.hash() === '') return;
  const search = history.search?.() ?? '';
  const path = withThread(history.pathname(), parseThreadParam(search));
  if (!hasColdMark(search)) history.replace(path);
  else history.replace(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams({ [COLD_PARAM]: COLD_VALUE }).toString()}`);
}

export interface MessageAnchorInput {
  readonly history: RouteHistory | undefined;
  readonly shell: RefObject<HTMLElement | null>;
  /** 현재 선택된 대화(셸 상태). */
  readonly conversationId: string | null;
  /** 현재 열린 스레드 원문 id(셸 상태). */
  readonly threadRootId: string | null;
  /** 스냅샷 메시지(바뀔 때마다 다시 찾는다). */
  readonly messages: readonly Message[];
  /** 현재 대화 이력 조회가 끝났는가. */
  readonly historyReady: boolean;
  /** 열린 스레드의 기존 답글 조회가 끝났는가(스레드 대상은 이것까지 기다린 뒤 부재를 판정). */
  readonly repliesReady: boolean;
  readonly threadOpen: boolean;
  /** 현재 대화의 이전 페이지 상태 — `done`이면 더 받을 것이 없어 이어 받지 않는다. */
  readonly olderState?: OlderHistory['state'];
  /** 현재 대화에서 조건까지 이전 페이지 이어 받기(UI_STATES §2-10). 없으면(메모리 구현) 지금처럼 유예 뒤 「찾을 수 없음」. */
  readonly reachOlder?: (until: (roots: readonly Message[]) => boolean) => Promise<ReachOutcome>;
}

/** 이어 받을 대상: 본문 대상은 그 메시지, 스레드 대상은 원문(root)이 목록에 없을 때 그 원문. 이미 받았으면 null. */
function reachGoal(anchor: Anchor, messages: readonly Message[]): string | null {
  const goal = anchor.inThread ? anchor.threadRootId : anchor.messageId;
  if (goal === null) return null;
  return messages.some((m) => m.id === goal && m.conversationId === anchor.conversationId && m.rootId === undefined) ? null : goal;
}

/** 직접 스크롤 후보 입력(스크롤바 드래그 = pointerdown, agy r2 #4) — 실제 판정은 `isUserScrollInput`. */
const USER_SCROLL = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
/** 누르기가 이 안에서 시작되면 스크롤 의도가 아니다(작성기·버튼·링크·메뉴, agy r3 #1). */
const INTERACTIVE = '.composer, textarea, input, select, button, a, [role="button"], [role="menu"], [role="menuitem"]';
/** 키 입력이 이 안이면 글 입력이다 — 스크롤 키(Space·방향키)도 커서·문자 입력에 쓰인다. */
const EDITABLE = 'textarea, input, [contenteditable]:not([contenteditable="false"])';
const SCROLL_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

/**
 * 이 입력이 스크롤 영역(`scope`)의 위치를 직접 바꾸려는 것인가 — 맞으면 강조·hold를 끝내고 사용자 위치를 따른다.
 * 휠은 항상, 누르기(pointerdown·touchstart)는 영역 자체(스크롤바·빈 영역)나 상호작용 요소 밖일 때,
 * 키는 스크롤 키이면서 편집 가능 요소 밖일 때만. 스레드 패널 안 작성기 입력은 스크롤 의도가 아니다(agy r3 #1).
 */
export function isUserScrollInput(event: Event, scope: HTMLElement): boolean {
  if (event.type === 'wheel') return true;
  const target = event.target instanceof Element ? event.target : null;
  if (event.type === 'keydown') {
    return SCROLL_KEYS.has((event as KeyboardEvent).key) && (target?.closest(EDITABLE) ?? null) === null;
  }
  if (target === scope || target === null) return true;
  return target.closest(INTERACTIVE) === null;
}

/**
 * sticky 작성기 도크가 스크롤 영역 안에 있으면(스레드 패널 [data-composer='thread']) 그 높이만큼 scroll-padding-bottom을 둬 가운데·끝 정렬이
 * 작성기 뒤로 가지 않게 한다(QA D-1). 작성기가 바깥에 있으면(본문 목록) 비운다. 값은 실측 높이 — 고정 px가 아니다.
 */
function padForComposer(scope: HTMLElement): void {
  const dock = scope.querySelector<HTMLElement>(":scope > [data-composer='thread']");
  scope.style.scrollPaddingBottom = dock === null ? '' : `${dock.offsetHeight}px`;
}

/**
 * 강조 동안 내용·상자 크기가 바뀌면(이미지 첨부 레이아웃·배너 등, QA D-1) 대상으로 다시 맞춘다 — 부드러운 스크롤 목적지가
 * 옛 최대 스크롤에 클램프된 채 끝나지 않게. 사용자가 직접 스크롤하면 그만두고 `onUserScroll`(강조 종료)을 부른다.
 * 반환값은 관찰 해제.
 */
function watchReveal(scope: HTMLElement, again: () => void, onUserScroll: () => void): () => void {
  let size = `${scope.scrollHeight}x${scope.clientHeight}`;
  const ro =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          const next = `${scope.scrollHeight}x${scope.clientHeight}`;
          if (next === size) return;
          size = next;
          again();
        });
  const stop = () => {
    ro?.disconnect();
    for (const type of USER_SCROLL) scope.removeEventListener(type, user);
  };
  const user = (event: Event) => {
    if (!isUserScrollInput(event, scope)) return;
    stop();
    onUserScroll();
  };
  ro?.observe(scope);
  for (const child of Array.from(scope.children)) ro?.observe(child);
  for (const type of USER_SCROLL) scope.addEventListener(type, user, { passive: true });
  return stop;
}

/**
 * 대상 위쪽 끝이 마지막 화면(맨 아래로 내렸을 때 보이는 범위) 안인가. 레이아웃이 없으면(보이는 높이 0) 아니다.
 * 위쪽 scroll-padding(스레드 패널의 고정 머리 높이)은 보이는 범위에서 뺀다 — 맨 아래 착지(scrollTop 직접 대입)는 scroll-padding을
 * 따르지 않아 그 띠의 대상이 고정 머리 밑에 가려진다(thread-header-sticky-fix1). 그 대상은 가운데 정렬로 보낸다.
 */
function inLastScreen(scope: HTMLElement, el: HTMLElement): boolean {
  if (scope.clientHeight <= 0) return false;
  const padTop = Number.parseFloat(getComputedStyle(scope).scrollPaddingTop) || 0;
  const top = el.getBoundingClientRect().top - scope.getBoundingClientRect().top + scope.scrollTop;
  return top >= scope.scrollHeight - scope.clientHeight + padTop;
}

/** 강조를 건 자리 — 대화를 옮기거나 그 스레드를 닫거나 바꾸면 강조를 끝낸다. 본문 대상은 `threadRootId`가 null. */
interface RevealPlace {
  readonly conversationId: string;
  readonly threadRootId: string | null;
}

interface Highlight {
  readonly el: HTMLElement;
  readonly scope: HTMLElement | null;
  readonly place: RevealPlace;
  /** 대상으로 위치를 맞춘다(강조 때와 같은 규칙). */
  readonly align: () => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly unwatch: () => void;
}

/** 강조 하나를 끝낸다: 타이머·크기 관찰 해제, 강조 표시와 작성기 높이 여백 제거. */
function endHighlight(h: Highlight): void {
  clearTimeout(h.timer);
  h.unwatch();
  h.el.removeAttribute('data-highlighted');
  h.el.removeAttribute('data-anchor-bottom');
  // 작성기 높이로 둔 값은 강조 동안만 — 남기면 작성기 높이가 바뀌거나 다른 스레드에서도 옛 값이 남는다(agy r2 #5).
  if (h.scope !== null) h.scope.style.scrollPaddingBottom = '';
}

/**
 * 강조 타이머·안내 상태. `revealing`은 강조 중인 스레드 대상의 원문 id — 강조가 끝날 때(3초·직접 스크롤·다른 reveal·
 * 이동) null로 바꿔 렌더를 일으킨다. 그 렌더에서 하단 고정·읽음 보고가 그때 위치로 다시 정해진다(agy r2 #2).
 */
function useAnchorFeedback() {
  const [notice, setNotice] = useState<AnchorNotice | null>(null);
  const [revealing, setRevealing] = useState<string | null>(null);
  const highlight = useRef<Highlight | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHighlight = () => {
    if (highlight.current === null) return;
    endHighlight(highlight.current);
    highlight.current = null;
    setRevealing(null);
  };
  /**
   * 강조를 건 대화를 떠났거나 그 스레드가 더 이상 열려 있지 않으면 끝낸다 — 원문 삭제·채널 나가기처럼 스레드 id는 그대로인 채
   * 패널만 내려가도(`threadOpen` false) 떨어진 요소에 강조·관찰·hold를 남기지 않는다(agy r3 #3).
   */
  const releaseIfMoved = (conversationId: string | null, threadRootId: string | null, threadOpen: boolean) => {
    const place = highlight.current?.place;
    if (place === undefined) return;
    const threadGone = place.threadRootId !== null && (!threadOpen || place.threadRootId !== threadRootId);
    if (place.conversationId !== conversationId || threadGone) clearHighlight();
  };
  useEffect(
    () => () => {
      clearHighlight();
      if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
    },
    [],
  );
  const reveal = (el: HTMLElement, scope: HTMLElement | null, place: RevealPlace) => {
    clearHighlight();
    // 대상이 마지막 화면 안이면 가운데 대신 맨 아래 — 하단 고정이 유지돼 이후 새 메시지를 따라간다(FR-MSG-14 새 글 링크 착지).
    const bottom = scope !== null && inLastScreen(scope, el);
    const scroll = () => {
      if (scope !== null) padForComposer(scope);
      // 맨 아래 착지는 하단 고정의 단일 경로로 — 직전에 위로 올려 둔(고정 해제) 상태여도 고정이 선다(QA6 P2).
      if (bottom && scope !== null) pinToBottom(scope);
      else el.scrollIntoView?.({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    };
    scroll();
    // 키보드 사용자가 이어서 그 메시지를 조작할 수 있게 항목에 포커스(UI_STATES §2-16-9 「그 메시지 항목에 포커스」). 스크롤은 위 규칙이 맡는다.
    el.focus({ preventScroll: true });
    el.setAttribute('data-highlighted', 'true');
    if (bottom) el.setAttribute('data-anchor-bottom', 'true');
    const unwatch = scope === null ? () => undefined : watchReveal(scope, scroll, clearHighlight);
    highlight.current = { el, scope, place, align: scroll, timer: setTimeout(clearHighlight, ANCHOR_HIGHLIGHT_MS), unwatch };
    // 앵커 상태를 지우는 같은 effect·타이머 안에서 정한다 — 한 렌더라도 hold가 비면 t=0 해제가 되살아난다.
    setRevealing(place.threadRootId);
  };
  /** `place`의 강조가 남아 있으면 그 대상에 위치와 포커스를 다시 둔다. 다른 링크의 강조면 건드리지 않고 false. */
  const refocus = (place: RevealPlace): boolean => {
    const h = highlight.current;
    if (h === null || h.place !== place || !h.el.isConnected) return false;
    h.align();
    h.el.focus({ preventScroll: true });
    return true;
  };
  /** 안내 하나를 띄운다 — `ms`가 null이면 지울 때까지 유지(이어 받는 중). */
  const show = (text: string, inThread: boolean, ms: number | null) => {
    setNotice({ text, inThread });
    if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
    noticeTimer.current = ms === null ? null : setTimeout(() => setNotice(null), ms);
  };
  const missing = (scope: HTMLElement | null, inThread: boolean) => {
    // 대상 없음 → 맨 아래: 남은 강조(hold)도 즉시 끝내 고정·읽음을 정상 재개한다.
    clearHighlight();
    if (scope !== null) pinToBottom(scope);
    show(MESSAGE_ANCHOR_COPY.notFound, inThread, ANCHOR_NOTICE_MS);
  };
  /** 이전 페이지를 이어 받는 동안 「메시지 위치로 이동하는 중…」(UI_STATES §2-10). */
  const progress = (inThread: boolean) => show(MESSAGE_ANCHOR_COPY.reaching, inThread, null);
  /** 상한까지 이어 받아도 못 찾음 — 위치는 그대로 두고 안내만(사용자가 위로 스크롤해 이어 받는다). */
  const tooOld = (inThread: boolean) => show(MESSAGE_ANCHOR_COPY.tooOld, inThread, ANCHOR_NOTICE_MS);
  /** 이어 받는 중 안내만 지운다(다른 안내는 그대로). */
  const endProgress = () => setNotice((n) => (n?.text === MESSAGE_ANCHOR_COPY.reaching ? null : n));
  return { notice, revealing, reveal, refocus, missing, releaseIfMoved, progress, tooOld, endProgress };
}

/** `useMessageAnchor` 결과: 보일 안내와, 아직 처리 중인 스레드 앵커의 원문 id(없으면 null). */
export interface MessageAnchorState {
  readonly notice: AnchorNotice | null;
  /**
   * 이 스레드 패널은 앵커 처리와 대상 강조가 끝날 때까지 맨 아래 이동·읽음 보고를 멈춘다(FR-SYNC-03 실제 열람, 교차 검토 P2,
   * agy r2 #2). 직접 스크롤하면 강조와 함께 바로 풀린다.
   */
  readonly pendingThreadRoot: string | null;
  /** 이 대화의 본문 메시지 링크를 아직 처리 중인가(대상 찾기 전). 강조가 시작되면 false — 그 뒤는 `data-highlighted`가 말한다. */
  readonly pendingBody: boolean;
  /**
   * 직전 이동(popstate)이 본문 메시지 링크였는지 꺼내고 비운다. 스레드 선택이 바뀔 때마다 부른다 — 그래야 링크 뒤에 따로 연 스레드를
   * 닫는 것이 그 이동으로 보이지 않는다. 돌려준 함수는 그 이동의 대상이 강조돼 있으면 위치와 포커스를 거기 두고 true.
   */
  readonly takeLinkMove: () => () => boolean;
}

/** 이어 받기 하나(앵커당 한 번). `done`이면 결과를 받았다 — 다시 시작하지 않는다. */
interface Reach {
  readonly anchor: Anchor;
  done: boolean;
}

/**
 * 알림 탭 대상 메시지로 스크롤·강조. 받은 목록에 없고 이전 이력이 남았으면 이전 페이지를 이어 받으며 찾는다(UI_STATES §2-10) —
 * 그동안은 유예·상한을 멈춘다. 끝까지 없으면 맨 아래 + 「찾을 수 없음」, 상한이면 「오래된 메시지라…」, 오류면 목록 오류 행에 맡긴다.
 */
export function useMessageAnchor({
  history,
  shell,
  conversationId,
  threadRootId,
  messages,
  historyReady,
  repliesReady,
  threadOpen,
  olderState,
  reachOlder,
}: MessageAnchorInput): MessageAnchorState {
  const [anchor, setAnchor] = useState<Anchor | null>(() => readAnchor(history));
  const { notice, revealing, reveal, refocus, missing, releaseIfMoved, progress, tooOld, endProgress } = useAnchorFeedback();
  const waitStart = useRef<{ readonly anchor: Anchor; readonly at: number } | null>(null);
  const reaching = useRef<Reach | null>(null);
  /** 앵커별 `cancelled` 뒤 재시작 횟수(fix1 F1 안전망). */
  const restarts = useRef<{ readonly anchor: Anchor; n: number } | null>(null);
  const [reachTick, reachSettled] = useReducer((n: number) => n + 1, 0);
  // 부모 인라인 함수가 매 렌더 바뀌어도 effect가 다시 돌지 않게 최신 값만 ref로 읽는다.
  const reachRef = useRef(reachOlder);
  reachRef.current = reachOlder;
  const live = useRef(anchor);
  live.current = anchor;
  /** 직전 popstate가 읽은 본문 앵커. 강조의 `place`와 같은 객체라 이번 이동의 대상인지 가른다. */
  const linkMove = useRef<Anchor | null>(null);

  // SW `client.navigate`가 같은 문서의 해시만 바꾸면 `popstate`로 온다.
  useEffect(
    () =>
      history?.listen(() => {
        const next = readAnchor(history);
        linkMove.current = next?.inThread === false ? next : null;
        setAnchor(next);
      }),
    [history],
  );

  // 대화 이동·스레드 닫기/전환·패널 내려감: 남은 강조·크기 관찰·hold를 끝낸다(아래 앵커 effect보다 먼저 — 새 reveal을 지우지 않게).
  // releaseIfMoved는 매 렌더 새 함수지만 ref·setState만 쓴다.
  useEffect(() => releaseIfMoved(conversationId, threadRootId, threadOpen), [conversationId, threadRootId, threadOpen]);

  // 해시가 바뀌거나 대상을 버리면(대화 이동 등) 진행 중 이어 받기의 안내를 바로 지운다 — 요청은 다음 페이지 전에 멈춘다(until).
  useEffect(() => {
    const r = reaching.current;
    if (r !== null && !r.done && r.anchor !== anchor) {
      r.done = true;
      endProgress();
    }
  }, [anchor]);

  /** 이어 받기 시작. 결과는 그 앵커가 그대로일 때만 반영한다. */
  const startReach = (target: Anchor, goal: string, reach: NonNullable<MessageAnchorInput['reachOlder']>) => {
    const entry: Reach = { anchor: target, done: false };
    reaching.current = entry;
    progress(target.inThread);
    void reach((roots) => live.current !== target || roots.some((m) => m.id === goal)).then((outcome) => {
      const stale = entry.done || live.current !== target;
      entry.done = true;
      if (stale) return;
      endProgress();
      // 상한은 연쇄가 끝난 시점부터 다시 센다 — 긴 연쇄 뒤 바로 「찾을 수 없음」이 뜨지 않게.
      waitStart.current = { anchor: target, at: Date.now() };
      // 같은 대상인데 취소(snapshot 재구성 등 같은 대화의 세대 교체) — 다음 렌더에서 처음부터 다시 이어 받는다.
      // 재시작은 이 대화가 여전히 현재 대화일 때만(아래 effect가 olderState 있음을 요구 — 나가면 없다), 앵커당 상한까지.
      // 상한을 넘으면 entry를 남겨 다시 시작하지 않고 유예 뒤 「찾을 수 없음」으로 끝낸다(fix1 F1).
      if (outcome === 'cancelled') {
        const count = restarts.current?.anchor === target ? restarts.current : (restarts.current = { anchor: target, n: 0 });
        if (count.n < HISTORY_REACH_MAX_RESTARTS && reaching.current === entry) {
          count.n += 1;
          reaching.current = null;
        }
        reachSettled();
        return;
      }
      // 받았으면(또는 스레드 대상) 기존 탐색으로 — 다음 렌더에서 DOM의 대상을 찾는다.
      if (outcome === 'reached' || target.inThread) {
        reachSettled();
        return;
      }
      if (outcome === 'done') missing(scopeOf(shell.current, target), target.inThread);
      else if (outcome === 'limit') tooOld(target.inThread);
      setAnchor(null);
      stripHash(history);
    });
  };

  useEffect(() => {
    if (anchor === null) return;
    if (anchor.conversationId !== conversationId || (anchor.inThread && anchor.threadRootId !== threadRootId)) {
      setAnchor(null);
      return;
    }
    if (!historyReady) return;
    const finish = () => {
      setAnchor(null);
      stripHash(history);
    };
    const find = () => {
      const scope = scopeOf(shell.current, anchor);
      return { scope, target: scope?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(anchor.messageId)}"]`) ?? null };
    };
    const waitReplies = anchor.inThread && !repliesReady;
    const now = find();
    // 스레드 대상은 답글 조회가 끝난 뒤에 맞춘다 — 그 전에 맞추면 뒤이어 그려지는 답글에 밀린다(QA D-1).
    const place: RevealPlace = anchor;
    if (now.target !== null && !waitReplies) {
      reveal(now.target, now.scope, place);
      finish();
      return;
    }
    // 이어 받는 중: 유예·상한을 멈춘다(결과가 오면 다시 센다).
    if (reaching.current?.anchor === anchor && !reaching.current.done) return;
    const goal = reachGoal(anchor, messages);
    const reach = reachRef.current;
    // 스레드 대상은 답글 조회(원문을 함께 준다)가 끝난 뒤에만 — 그 전에 원문이 없다고 이어 받지 않는다.
    if (reaching.current?.anchor !== anchor && goal !== null && reach !== undefined && olderState !== undefined && olderState !== 'done' && (!anchor.inThread || repliesReady)) {
      startReach(anchor, goal, reach);
      return;
    }
    if (waitStart.current?.anchor !== anchor) waitStart.current = { anchor, at: Date.now() };
    const timer = setTimeout(
      () => {
        // 조회가 끝나지 않은 채 상한에 닿아도 이미 그려진 대상이면 그것을 보인다.
        const late = find();
        if (late.target !== null) reveal(late.target, late.scope, place);
        else missing(late.scope, anchor.inThread);
        finish();
      },
      waitDelay(waitStart.current.at, waitReplies),
    );
    return () => clearTimeout(timer);
    // reveal·missing·startReach는 매 렌더 새 함수지만 ref·setState만 쓴다 — 데이터 변화에만 다시 찾는다.
  }, [anchor, conversationId, threadRootId, messages, historyReady, repliesReady, threadOpen, history, shell, olderState, reachTick]);

  const takeLinkMove = () => {
    const move = linkMove.current;
    linkMove.current = null;
    return () => move !== null && refocus(move);
  };

  return {
    notice,
    takeLinkMove,
    pendingThreadRoot: anchor?.inThread === true ? anchor.threadRootId : revealing,
    pendingBody: anchor !== null && !anchor.inThread && anchor.conversationId === conversationId,
  };
}
