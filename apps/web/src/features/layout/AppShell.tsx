import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatRoute, parseRoute, parseThreadParam, withThread, type RouteHistory } from '../../app/route.js';
import type { DataSource, Message, OlderHistory, ReachOutcome, Space, UploadAttachmentOptions } from '../../data';
import { Composer, ComposerNotice, DateSeparator, bodyMentionsName, firstVisibleItem, isAtBottom, LOAD_OLDER_AUTO_GAP_MS, LOAD_OLDER_THRESHOLD_PX, MessageItem, useScrollAnchor, NewMessagesDivider, createDraftStore, lastServerSeq, useFocusOnLock, useMessageRoving, usePinBottom, withDiscardFocus, MAIN_DISCARD_FOCUS, createAttachmentDraftStore, DocumentPreviewHost, ImagePreviewHost, attachmentPresence, type AttachmentDraftStore, type DraftStore, type MessageItemData, type MessageItemProps, type UploadFn } from '../conversation';
import { BADGE_CAP, PanelRightIcon, Sidebar, TabBar, UsersIcon, cycleOrder, type NavLinksProps } from '../sidebar';
import { ConnectionBanner } from '../sync';
import { ErrorState } from '../../ui/ErrorState.js';
import { BellIcon, CloseIcon, UserIcon } from '../../ui/icons.js';
import { COMPOSER_COPY, DIALOG_CLOSE_LABEL, ERROR_COPY, HISTORY_COPY, MEMBER_ADMIN_COPY, PREFERENCES_COPY, SESSION_LIST_COPY, messageComposerLabel, messagePlaceholder } from '../../ui/copy.js';
import { isSplitName, NameParts } from '../../ui/NameParts.js';
import { MemberAdmin } from '../members';
import { SessionList, SmartphoneIcon } from '../sessions';
import { prefixedFailureText } from '../spaces';
import { SavedItems } from '../saved';
import { createSearchSession, SearchResults } from '../search';
import { createUnreadLoader, UnreadsScreen } from '../unreads';
import { Reminders } from '../reminders';
import { StatusBoardHeaderChip, StatusBoardLayer, StatusBoardScreen, summarize, useStatusBoardAnnouncer, useStatusLayerState, type StatusDisplay, type StatusFocusKey } from '../status-board';
import { ThreadPanel } from '../thread';
import { browserPushEnv, InstallCard, PushDialog, PushSettings, usePushResync, useInstallPrompt, type PushEnv } from '../pwa';
import { AccountPanel, PreferencesDialog, type PreferencesSection } from '../preferences';
import { canManageChannelBots, LeftChannelNotice, RejoinButton, useActiveBots, useBotChannelMenu, useConversationMembers, type BotChannelControlProps } from '../conversation-membership';
import type { MentionCandidate } from '../conversation';
import type { ActionResult } from '../../data';
import { SHELL_COPY } from './copy.js';
import { startsNewDay, useNewMessagesSeq } from './message-dividers.js';
import { prefersReducedMotion, useMessageAnchor } from './message-anchor.js';
import { ShortcutsDialog } from './ShortcutsDialog.js';
import { useGlobalShortcuts } from './shortcuts.js';
import { HeaderMenu, type HeaderDelete } from './HeaderMenu.js';
import { useHeaderFolderMenu, type HeaderFolderMove } from './header-folder-menu.js';
import { MissingConversation } from './MissingConversation.js';
import { prefersNoAutoKeyboard } from '../../ui/no-auto-keyboard.js';
import { useTouchActions } from '../../ui/touch-actions.js';
import { useFocusAfterLeave } from './focus-after-leave.js';
import { SpacePanel, type PanelKind } from './SpacePanel.js';
import { initialShellState, shellReducer, adjacentSpace, type ShellState } from './shell-state.js';
import { useSplit } from './useSplit.js';
import { hasOpenParam, openAssignTarget, openThreadTarget } from './open-target.js';
import { usePushOpenMessage } from './push-open-message.js';
import { useDragGuard } from './drag-guard.js';
import { edgeGuardOn, focusAfterSwipe, isStandalone, useEdgeSwipeBack, useEdgeSwipeGuard, type EdgeUnderlay } from './edge-swipe-guard.js';
import { isSidebarCollapsed, useViewport, type Breakpoint } from './viewport.js';
// R4 시안 덮어쓰기 — 다른 기능 CSS(conversation·thread·members)보다 나중에 평가되도록 마지막 import.
import { VoiceEngineContext, useVoiceSupport } from '../voice/index.js';
import './refresh.css';

export interface AppShellProps {
  readonly dataSource: DataSource;
  /** 작성기 초안 저장소(디자인 §7-3 초안 규칙). 로그아웃·401에서 소유자가 `clear()`로 폐기한다. 없으면 셸이 만든다. */
  readonly drafts?: DraftStore;
  /**
   * 주소 동기화(W-10g). 있으면 대화 선택 → `/c/:id` push, 새로고침 → `/c/:id` 복원, 뒤로가기(`popstate`) → 선택 복원.
   * 없으면 주소를 건드리지 않는다(메모리 개발 루트·기존 테스트).
   */
  readonly history?: RouteHistory;
  /** 브라우저 push 배선(테스트 주입). 없으면 `browserPushEnv()`. `dataSource.push`가 없으면 쓰지 않는다. */
  readonly pushEnv?: PushEnv;
}

/** 주소 ↔ 패널: `/discover`(채널 찾기)·`/dm/new`(DM 시작). 채널 만들기는 경로가 없다(D §4-2). */
const PANEL_ROUTES: Readonly<Partial<Record<PanelKind, '/discover' | '/dm/new'>>> = { browse: '/discover', dm: '/dm/new' };

function panelFrom(history: RouteHistory | undefined): PanelKind | null {
  const kind = history === undefined ? null : parseRoute(history.pathname()).kind;
  return kind === 'discover' ? 'browse' : kind === 'dm-new' ? 'dm' : null;
}

const noSystemBackChange = () => () => undefined;
const systemBackUnknown = () => true;

/** 하단 바·사이드바 이동 링크가 여는 다섯 화면. */
type TabKind = 'search' | 'saved' | 'unreads' | 'reminders' | 'status';

/** 설정 라우트 화면(`/settings/members`·`/settings/sessions`). */
type SettingsKind = 'members' | 'sessions' | TabKind;

/** 주소의 설정 화면(새로고침 복원·뒤로가기). 아니면 null. */
/** 검색 진입 출처(search2-back). 포커스 처리가 없는 화면(설정·공간 패널)은 기록하지 않는다(= 「공간」 폴백, BODY 낙하 방지). */
type SearchOrigin =
  | { readonly kind: 'conversation'; readonly conversationId: string; readonly threadRootId: string | null }
  | { readonly kind: 'saved' | 'unreads' | 'reminders' | 'status' };

function searchOriginOf(settings: SettingsKind | null, panelOpen: boolean, state: ShellState): SearchOrigin | null {
  if (panelOpen) return null;
  if (settings === 'saved' || settings === 'unreads' || settings === 'reminders' || settings === 'status') return { kind: settings };
  if (settings !== null || state.conversationId === null) return null;
  return { kind: 'conversation', conversationId: state.conversationId, threadRootId: state.threadRootId };
}

function isTab(settings: SettingsKind | null): settings is TabKind {
  return settings !== null && settings !== 'members' && settings !== 'sessions';
}

function settingsFrom(history: RouteHistory | undefined): SettingsKind | null {
  const kind = history === undefined ? null : parseRoute(history.pathname()).kind;
  return kind === 'members' || kind === 'sessions' || kind === 'saved' || kind === 'unreads' || kind === 'reminders' || kind === 'search' || kind === 'status' ? kind : null;
}

/** 첫 상태: 주소가 `/c/:id`면 그 대화(새로고침 복원). */
function initialFrom(history: RouteHistory | undefined) {
  const route = history === undefined ? null : parseRoute(history.pathname());
  return route?.kind === 'conversation' ? { conversationId: route.conversationId, threadRootId: threadFrom(history) } : initialShellState;
}

/** 주소의 `?thread=:rootMessageId`(W-10i). 쿼리를 못 읽는 history면 null. */
function threadFrom(history: RouteHistory | undefined): string | null {
  return parseThreadParam(history?.search?.() ?? '');
}

/** 메시지 항목 공통 props(W-10i): 본인 액션·스레드 요약. */
type ItemActions = Pick<MessageItemProps, 'selfId' | 'onEdit' | 'onDelete' | 'onOpenThread' | 'threadHolding' | 'messageLink' | 'onReact' | 'reactionNameOf' | 'reactDisabled' | 'announce' | 'savedIds' | 'onSave' | 'saveDisabled' | 'mutedThreadIds' | 'onThreadMute' | 'threadMuteDisabled' | 'threadMutePending' | 'reminders' | 'onSetReminder' | 'onClearReminder' | 'reminderDisabled' | 'reminderPending'>;

/** R4 메뉴 「메시지 링크 복사」 주소: `/c/:id(?thread=:root)#message-:id`(알림 탭 앵커와 같은 형식, message-anchor.ts). */
function messageLinkIn(conversationId: string, rootId: string | null): (id: string) => string {
  const path = withThread(formatRoute({ kind: 'conversation', conversationId }), rootId);
  return (id) => `${window.location.origin}${path}#message-${id}`;
}

/**
 * 채널 삭제 후 이동 대상(UI_STATES: 다음 채널, 없으면 이전, 없으면 빈 상태). `order`는 삭제 요청 전 사이드바 채널 순서,
 * `now`는 await 뒤 최신 목록 — 순서상 다음 → 이전 방향으로 **지금 남아 있는** 채널을 고른다.
 */
function nextChannelAfterDelete(order: readonly string[], id: string, now: readonly Space[]): Space | undefined {
  const at = order.indexOf(id);
  const alive = new Map(now.filter((s) => s.kind === 'channel' && s.id !== id).map((s) => [s.id, s] as const));
  const pick = (ids: readonly string[]) => ids.map((x) => alive.get(x)).find((s) => s !== undefined);
  if (at < 0) return pick(order) ?? [...alive.values()][0];
  return pick(order.slice(at + 1)) ?? pick([...order.slice(0, at)].reverse());
}

/** 포커스를 가진 요소가 사라져 BODY로 떨어졌나. */
function focusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/** F1: 스레드를 닫은 뒤 포커스를 받을 원문의 요소. */
function replyTargetIn(scope: HTMLElement | null, rootId: string): HTMLElement | null {
  const id = CSS.escape(rootId);
  return (
    scope?.querySelector<HTMLElement>(`[data-reply-for="${id}"]`) ??
    // 삭제된 원문은 「답글」이 없다(§2-5) → 연 버튼 CMP-14로(UI_STATES F1 「또는 연 버튼」).
    scope?.querySelector<HTMLElement>(`[data-thread-summary-for="${id}"]`) ??
    // compact는 인라인 「답글」이 없다(시안 08 액션 시트) — 원문 항목 자체로(W-11d).
    scope?.querySelector<HTMLElement>(`[data-message-id="${id}"]`) ??
    null
  );
}

function spaceTitle(space: Space): string {
  return space.kind === 'channel' ? `#${space.name}` : space.name;
}

/**
 * 대화 머리 H1. 비활성 DM 상대는 이름만 말줄임하고 「(비활성)」은 항상 보인다 — 전체 이름은 title(QA D3).
 * 시안 R5: 머리 제목은 「#」 없이 이름만 — 채널/대화 구분은 옆 보조 줄(「채널 · 멤버 N」)이 맡는다.
 */
function ConversationTitle({ space }: { readonly space: Space }) {
  const title = space.name;
  const inactive = space.kind === 'dm' ? space.peerInactiveName : undefined;
  const split = isSplitName(title, inactive);
  return (
    // tabIndex -1: 터치 기기 공간 전환 뒤 자동 포커스 대상(작성기 대신 — 가상 키보드를 띄우지 않게). Tab 순서에는 들지 않는다.
    <h1 className={split ? 'conversation-title name-split' : 'conversation-title'} title={split ? title : undefined} tabIndex={-1}>
      <NameParts label={title} inactiveName={inactive} />
    </h1>
  );
}

/** 메시지 객체(불변)별 판정 캐시 — 렌더마다 모든 본문을 다시 파싱하지 않게(F-1). */
const mentionCache = new WeakMap<MessageItemData, { readonly name: string; readonly names: readonly string[] | undefined; readonly hit: boolean }>();

/**
 * 「나를 멘션」 판정: 클라이언트 모델에 mention_user_ids가 없어(data 계층은 이 레인 밖) 본문의 `@내 이름` 토큰으로 본다(W-11d REPORT).
 */
function mentionsName(m: MessageItemData, name: string, names: readonly string[] | undefined): boolean {
  const cached = mentionCache.get(m);
  if (cached?.name === name && cached.names === names) return cached.hit;
  const hit = bodyMentionsName(m.body, name, names);
  mentionCache.set(m, { name, names, hit });
  return hit;
}

/** 「나를 멘션」(MessageItem `mentionsSelf`): 삭제·내가 쓴 메시지는 아니다. 본문 목록과 스레드가 같은 규칙(Codex r2 P2). */
function mentionsSelfOf(m: MessageItemData, selfName: string | undefined, selfId: string | undefined, names: readonly string[] | undefined): boolean {
  return selfName !== undefined && m.deleted !== true && (selfId === undefined || m.authorId !== selfId) && mentionsName(m, selfName, names);
}

/** F4 대화 진입 포커스 후보(앞에서부터 처음 있는 것). 터치는 입력란을 건너뛴다(가상 키보드). */
/** 대화를 찾을 수 없음(MissingConversation): 「채널 찾기」 → compact 「뒤로」. */
const MISSING_FOCUS = ['main.conversation-pane > .left-channel-notice button', 'main.conversation-pane > .conversation-header .conversation-back'] as const;
const ENTRY_FOCUS = ['[data-composer="main"] textarea', 'main.conversation-pane > .composer-notice', '.conversation-title', ...MISSING_FOCUS] as const;
const ENTRY_FOCUS_TOUCH = ['.conversation-title', ...MISSING_FOCUS] as const;

function focusFirst(root: HTMLElement, selectors: readonly string[]): void {
  const target = selectors.map((s) => root.querySelector<HTMLElement>(s)).find((el) => el !== null);
  target?.focus({ preventScroll: true });
}

/** G-52: 상대가 비활성화된 DM은 본문·답글 작성기 대신 안내를 둔다(서버는 이 DM 쓰기를 403으로 거절). */
function composerLocked(space: Space): boolean {
  return space.kind === 'dm' && space.peerInactiveName !== undefined;
}

/** CMP-05 ConversationHeader(골격) + CMP-06 MessageList + CMP-11 Composer. */
function ConversationPane(props: {
  readonly space: Space;
  readonly roots: readonly Message[];
  readonly breakpoint: Breakpoint;
  readonly inert: boolean;
  readonly drafts: DraftStore;
  /** 첨부 초안(칩·진행 중 업로드) — 글 초안과 같은 소유자·같은 키라 폭 구간 전환으로 작성기가 다시 마운트돼도 유지된다. */
  readonly attachmentDrafts: AttachmentDraftStore;
  readonly onBack: () => void;
  readonly onReply: (id: string) => void;
  readonly onSend: (body: string, mentionUserIds?: readonly string[], attachmentIds?: readonly string[]) => void;
  /** 이미지 첨부 업로드(W-22, 본문 작성기만). 없으면 첨부 UI를 렌더하지 않는다. */
  readonly onUpload?: UploadFn;
  readonly onRetry: (clientMessageId: string) => void;
  readonly onDiscard: (clientMessageId: string) => void;
  readonly itemActions?: ItemActions;
  /** W-10j: 채널 나가기·다시 참여·멘션 후보(없으면 렌더하지 않음). */
  readonly membership?: MembershipProps;
  /** FR-BOT-11: 채널 헤더 봇 추가·제거(owner·채널·참여 중일 때만 호출자가 넘긴다). */
  readonly botControl?: BotChannelControlProps;
  /** FR-SYNC-03: 목록이 맨 아래(마지막 원문이 보임)일 때 그 seq를 알린다. */
  readonly onSeen?: (seq: number) => void;
  /** wide에서 스레드가 열려 있으면 헤더 오른쪽 패널 토글(시안 01)로 닫는다. */
  readonly onCloseThread?: () => void;
  /** 지금 열린 스레드의 루트 ID(시안 01 칩 강조). 닫혀 있으면 없음. */
  readonly openThreadRootId?: string;
  /** catch-up 중 — 「여기부터 새 메시지」 위치 계산 보류(UI_STATES §2-4). */
  readonly holding: boolean;
  /** 이 대화의 이력 조회가 끝났는가 — 끝난 뒤에 구분선 위치를 고정한다(Codex r2 P2). */
  readonly historyReady: boolean;
  /** 이 대화의 이전 페이지 상태(CMP-06). 없으면 기능 꺼짐(메모리 구현). */
  readonly olderHistory?: OlderHistory;
  readonly onLoadOlder?: () => void;
  /** 조건까지 이전 페이지 이어 받기(CMP-09 미읽음 100개 초과). 없으면 기능 꺼짐(메모리 구현). */
  readonly onReachOlder?: (until: (roots: readonly Message[]) => boolean) => Promise<ReachOutcome>;
  readonly offline?: boolean;
  /** 본문 `@이름` 토큰 근거(대화 멤버 이름)와 내 표시 이름(「나를 멘션」 판정). */
  readonly mentionNames?: readonly string[];
  readonly selfName?: string;
  /** 헤더 아래 안내(메시지 링크 대상 안내 등). */
  readonly notice?: ReactNode;
  /** R4 헤더 더보기 「키보드 단축키」(compact는 없음). */
  readonly onShortcuts?: () => void;
  /** Jarvis DM 헤더 더보기 「알림 설정…」(G-74, 모든 구간). */
  readonly onNotifications?: () => void;
  /** FR-CONV-06 owner 채널 삭제(헤더 더보기 「채널 삭제…」). */
  readonly deletion?: HeaderDelete;
  /** FR-CONV-07 헤더 더보기 「폴더로 이동…」(폴더 조회 ready일 때만). 채널·참여 중일 때만 항목이 생긴다. */
  readonly folderMove?: HeaderFolderMove;
  /** 닫는(닫은) 스레드 원문 id — 첫 위치를 그 원문이 보이는 곳으로. 스와이프 하층(T7)과 모든 닫기의 착지 화면이 같은 규칙이라 바뀔 때 점프가 없다. */
  readonly landOnRoot?: string;
  /** 이 화면으로의 진입이 아직 끝나지 않았다(스레드가 곧 덮거나 본문 링크 대상을 찾는 중) — compact 읽음 보고 보류. */
  readonly entering?: boolean;
  /** compact 대화 머리 진행 현황 칩(UI_STATES §2-24-21) — 머리 오른쪽 끝(Tab 순서 마지막). 호출자가 표시 조건을 판정한다. */
  readonly statusChip?: ReactNode;
}) {
  const { space, roots, breakpoint, membership, onSeen } = props;
  // 터치 우선 기기는 폭과 무관하게 길게 누르기 → 액션 시트(UI_STATES §2-15-2). 시간 위치는 폭 기준 그대로.
  const touchActions = useTouchActions();
  const actionMode = touchActions || breakpoint === 'compact' ? 'sheet' : 'toolbar';
  const newMark = useNewMessagesSeq(space.id, space.unreadCount, roots, props.holding, props.historyReady, props.itemActions?.selfId, {
    state: props.olderHistory?.state,
    ...(props.onReachOlder === undefined ? {} : { run: props.onReachOlder }),
  });
  const { mentionNames, selfName } = props;
  const selfId = props.itemActions?.selfId;
  const mentionsSelf = (m: Message) => mentionsSelfOf(m, selfName, selfId, mentionNames);
  const memberCount = space.kind === 'channel' ? (membership?.mentions?.candidates.length ?? 0) : 0;
  const left = space.left === true;
  const locked = composerLocked(space);
  const list = useRef<HTMLUListElement>(null);
  const pane = useRef<HTMLElement>(null);
  // G-52 경합: 작성기가 안내로 바뀌면 사라진 입력란의 포커스를 안내로(스레드와 같은 규칙).
  useFocusOnLock(locked, pane, () => pane.current?.querySelector<HTMLElement>('.composer-notice'));
  // a11y-focus-order: 실패 항목을 지우면 포커스를 본문 작성기(없으면 안내)로 — body로 떨어지지 않게.
  const onDiscard = withDiscardFocus(pane, props.onDiscard, MAIN_DISCARD_FOCUS);
  const older = props.olderHistory?.state ?? 'idle';
  const onPinScroll = usePinBottom(list, space.id);
  // 위쪽 상태 행·이전 페이지가 앞에 붙거나 위쪽 이미지가 늦게 커져도 보던 메시지가 그대로(하단 고정 다음 — 고정이면 pin이 이긴다).
  const recordAnchor = useScrollAnchor(list, space.id);
  /** 아직 맞추지 않은 착지. 마운트 때 받아 첫 이력이 온 뒤 한 번 맞추고 비운다 — 이후 위치는 사용자 스크롤이 정한다. */
  const landing = useRef(props.landOnRoot === undefined ? null : { spaceId: space.id, rootId: props.landOnRoot });
  // 맨 아래 고정 다음에 — 스레드를 닫으면 받을 포커스(F1)가 화면 밖이면 브라우저처럼 가운데로 옮기고, 고정·앵커를 그 위치로 다시 정한다.
  // 이력이 붙는 렌더에서 고정이 먼저 맨 아래로 내린 뒤에 재야 최근 원문은 맨 아래 착지로 남는다.
  useLayoutEffect(() => {
    const land = landing.current;
    if (land === null || (land.spaceId === space.id && !props.historyReady)) return;
    landing.current = null;
    const el = list.current;
    if (el === null || land.spaceId !== space.id) return;
    const target = replyTargetIn(el, land.rootId)?.getBoundingClientRect();
    const view = el.getBoundingClientRect();
    if (target === undefined || (target.top >= view.top && target.bottom <= view.bottom)) return;
    el.scrollTop += (target.top + target.bottom - view.top - view.bottom) / 2;
    onPinScroll();
    recordAnchor();
  }, [space.id, props.historyReady]);
  // menu-bots-touch-focus: 봇 추가·제거는 머리 「대화 더보기」 메뉴 항목(머리 버튼 줄 없음 — 390도 한 줄).
  const botMenu = useBotChannelMenu(props.botControl, space.id);
  // focus-after-leave: 나가기 성공 뒤 사라진 「대화 더보기」 대신 머리 「다시 참여」로(BODY 유실 방지).
  const onLeave = useFocusAfterLeave(pane, space.id, left, membership?.onLeave);
  // §2-22-6: 헤더 「폴더로 이동…」(채널·참여 중만). 2단 화면은 「대화 더보기」 팝오버 안.
  const folderMenu = useHeaderFolderMenu(space.kind === 'channel' && !left ? props.folderMove : undefined, space);
  // UI_STATES §4-1 메시지 단위 roving tabindex(compact는 보이는 버튼이라 끈다).
  const roving = useMessageRoving(list, roots.map((m) => m.id));
  const rovingOn = breakpoint !== 'compact';
  const lastSeq = lastServerSeq(roots);
  /**
   * 화면 위치가 확정됐나(FR-SYNC-03) — 대화 읽음 보류의 유일한 판정. compact는 스레드·링크를 오가며 이 화면이 새로 그려져
   * 맨 아래에서 시작하므로, 진입·착지·링크 강조가 끝나기 전의 맨 아래는 열람이 아니다. wide·medium은 대화가 늘 보여 보류하지 않는다.
   */
  const positionSettled = (el: HTMLElement) =>
    breakpoint !== 'compact' ||
    (props.entering !== true && landing.current === null && el.querySelector('[data-highlighted="true"]:not([data-anchor-bottom])') === null);
  const reportSeen = () => {
    const el = list.current;
    if (el !== null && lastSeq !== undefined && positionSettled(el) && isAtBottom(el)) onSeen?.(lastSeq);
  };
  // 렌더 후(새 메시지·전환·전경 복귀 재렌더)와 스크롤 때 맨 아래면 본 위치를 알린다. 판정(전경·현재 대화·단조)은 DataSource.
  useEffect(reportSeen);
  const [olderNote, setOlderNote] = useState<{ readonly id: string; readonly text: string } | null>(null);
  // 부모의 인라인 화살표가 매 렌더 바뀌어도 재평가 effect가 다시 돌지 않게 최신 함수만 ref로 읽는다.
  const loadOlderRef = useRef(props.onLoadOlder);
  loadOlderRef.current = props.onLoadOlder;
  const spaceIdRef = useRef(space.id);
  spaceIdRef.current = space.id;
  // 알림·저장 링크 강조(data-highlighted, message-anchor.ts가 DOM에 직접 쓴다)가 끝나면 재평가 — 그 해제는 렌더를 만들지 않는다.
  const [highlightTick, bumpHighlight] = useReducer((n: number) => n + 1, 0);
  /** 빈 대화라도 첫 페이지 실패·재시도 중이면 상태 행만 있는 목록을 그린다(빈 상태 문구 대신, fix3 항목 5). */
  const statusOnly = older === 'error' || older === 'loading';
  const listShown = !(membership && left) && (roots.length > 0 || statusOnly);
  useEffect(() => {
    const el = list.current;
    if (el === null || typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(bumpHighlight);
    mo.observe(el, { subtree: true, attributes: true, attributeFilter: ['data-highlighted'] });
    return () => mo.disconnect();
  }, [space.id, listShown]);
  /** 이전 페이지를 불러도 되나: 첫 이력 뒤·idle·강조 중 아님(강조 대상이 밀려나지 않게 보류, fix3 P2). */
  const olderReady = (el: HTMLElement) => props.historyReady && older === 'idle' && el.querySelector('[data-highlighted="true"]') === null;
  const onListScroll = () => {
    onPinScroll();
    recordAnchor();
    reportSeen();
    const el = list.current;
    // 오류는 자동 재요청하지 않는다(「다시 시도」만). 첫 이력 전·조회 중·더 없음·강조 중도 멈춘다.
    // 앵커 보정이 바꾼 scrollTop도 scroll 이벤트를 낸다 — 사용자 스크롤과 구분할 수 없으니 같은 간격 진입점으로(QA4 D-3).
    if (el !== null && el.scrollTop <= LOAD_OLDER_THRESHOLD_PX && olderReady(el)) requestOlder('scroll');
  };
  /** 자동 재평가가 다음 페이지를 불러도 되나(맨 위 근처 또는 짧은 목록) — 예약 실행 시점에 최신 렌더 값으로 다시 검사한다. */
  const autoOlderDue = (el: HTMLElement) => olderReady(el) && (el.scrollTop <= LOAD_OLDER_THRESHOLD_PX || el.scrollHeight <= el.clientHeight + LOAD_OLDER_THRESHOLD_PX);
  const autoOlderDueRef = useRef(autoOlderDue);
  autoOlderDueRef.current = autoOlderDue;
  /** 직전 이전 페이지 응답(loading → 다른 상태) 시각 — 자동 연속 조회 간격의 기준(Codex r3 P2). */
  const olderSettledAt = useRef<{ readonly id: string; readonly at: number } | null>(null);
  const prevOlder = useRef<{ readonly id: string; readonly state: typeof older }>({ id: space.id, state: older });
  /** loading → 다른 상태 전환을 응답 시각으로 남긴다. 보정 scroll(layout effect 중)이 아래 effect보다 먼저 올 수 있어 진입점에서도 부른다. */
  const noteOlderSettled = () => {
    // 대화 키가 같을 때만 — 다른 대화로 전환한 첫 렌더의 idle은 그 대화의 응답이 아니다.
    const prev = prevOlder.current;
    if (prev.id === space.id && prev.state === 'loading' && older !== 'loading') olderSettledAt.current = { id: space.id, at: Date.now() };
    prevOlder.current = { id: space.id, state: older };
  };
  /** 예약된 이전 페이지 요청(대화당 하나). 대화 전환·언마운트면 취소한다. */
  const olderTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelOlderTimer = () => {
    if (olderTimer.current !== null) clearTimeout(olderTimer.current);
    olderTimer.current = null;
  };
  useEffect(() => cancelOlderTimer, [space.id]);
  /**
   * 이전 페이지 요청의 유일한 진입점(QA4 D-3). 「다시 시도」만 즉시. 스크롤·재평가는 직전 응답 뒤 LOAD_OLDER_AUTO_GAP_MS 전이면
   * 같은 예약 하나로 넘기고(중복 예약 없음), 실행 때 대화·상태·강조·위치(맨 위 근처 또는 짧은 목록)를 다시 검사한다.
   */
  const requestOlder = (source: 'scroll' | 'auto' | 'retry') => {
    if (source === 'retry') {
      cancelOlderTimer();
      loadOlderRef.current?.();
      return;
    }
    noteOlderSettled();
    if (olderTimer.current !== null) return;
    const since = olderSettledAt.current;
    const wait = since === null || since.id !== space.id ? 0 : since.at + LOAD_OLDER_AUTO_GAP_MS - Date.now();
    const key = space.id;
    const fire = () => {
      olderTimer.current = null;
      const now = list.current;
      if (now !== null && key === spaceIdRef.current && autoOlderDueRef.current(now)) loadOlderRef.current?.();
    };
    if (wait <= 0) fire();
    else olderTimer.current = setTimeout(fire, wait);
  };
  // 재평가: 맨 위 근처이거나 짧은 목록이면 한 페이지 더 — idle 전환(이미 가진 구간 재조회 포함)·강조 해제·첫 이력 완료 렌더마다.
  // done·error·loading이면 멈춘다(error는 「다시 시도」만). 위치 보정(useLayoutEffect) 뒤라 scrollTop은 보정된 값이다.
  // 간격·예약·실행 때 재검사는 requestOlder가 맡는다(스크롤과 같은 예약 하나).
  useEffect(() => {
    noteOlderSettled();
    const el = list.current;
    if (el === null || !autoOlderDue(el)) return;
    requestOlder('auto');
    // autoOlderDue는 아래 값(historyReady·older·DOM 강조·위치)만 읽는다.
  }, [space.id, older, roots.length, props.historyReady, highlightTick]);
  /** 다시 시도 직전 오류 행 높이 — 로딩 행이 그 높이를 유지해 맨 위 내용이 당겨지지 않게(QA O-1). idle 등으로 바뀌면 버린다. */
  const [retryHeight, setRetryHeight] = useState<{ readonly id: string; readonly px: number } | null>(null);
  useEffect(() => {
    if (older !== 'loading') setRetryHeight(null);
  }, [older]);
  /** 빈 대화 「다시 시도」 뒤 목록이 빈 상태 문구로 바뀌면 포커스를 받을 대화 키(포커스된 목록이 사라져 BODY로 빠지지 않게). */
  const focusEmptyFor = useRef<string | null>(null);
  const emptyNote = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (focusEmptyFor.current === null) return;
    if (focusEmptyFor.current !== space.id || roots.length > 0) {
      focusEmptyFor.current = null;
      return;
    }
    if (emptyNote.current === null) return;
    focusEmptyFor.current = null;
    emptyNote.current.focus({ preventScroll: true });
  });
  const retryOlder = () => {
    if (props.offline === true) {
      setOlderNote({ id: space.id, text: HISTORY_COPY.offline });
      return;
    }
    setOlderNote(null);
    const el = list.current;
    const row = el?.querySelector<HTMLElement>('.message-history-status');
    if (row != null) setRetryHeight({ id: space.id, px: row.getBoundingClientRect().height });
    // 버튼이 로딩 행으로 바뀌어 사라진다 — 포커스를 화면 맨 위에 보이는 메시지로(BODY 유실 방지, QA O-2).
    if (el !== null) {
      const first = firstVisibleItem(el);
      // 보이는 메시지가 없으면(빈 대화) 목록 자체로 — 성공 응답도 0개라 빈 상태 문구로 바뀌면 그 안내로 옮긴다(아래 effect, Codex r3 P3).
      if (first === undefined) focusEmptyFor.current = space.id;
      (first ?? el).focus({ preventScroll: true });
    }
    requestOlder('retry');
  };
  const olderFailure = props.olderHistory?.failure;
  const historyStatus =
    older === 'loading' ? (
      <li className="message-history-status" {...(retryHeight !== null && retryHeight.id === space.id ? { style: { minHeight: retryHeight.px } } : {})}>
        <p role="status">{HISTORY_COPY.loading}</p>
      </li>
    ) : older === 'error' ? (
      <li className="message-history-status">
        <ErrorState message={prefixedFailureText(HISTORY_COPY.loadFailedPrefix, ERROR_COPY.timeout, olderFailure ?? { status: 'network' })} onRetry={retryOlder} retryBlocked={props.offline === true} />
        {olderNote !== null && olderNote.id === space.id && <p role="status">{olderNote.text}</p>}
      </li>
    ) : older === 'done' && props.historyReady ? (
      // 이전 이력 끝(CMP-06): 비대화형 행 — data-message-id가 없어 roving·firstVisibleItem·위치 앵커가 메시지로 보지 않는다.
      // 생성일은 대화 데이터(Space)에 없어 생략한다(UI_STATES §2-4).
      <li className="message-history-start" role="listitem">
        <p className="message-history-start-title">{HISTORY_COPY.start}</p>
        <p className="message-history-start-name">{spaceTitle(space)}</p>
      </li>
    ) : null;
  return (
    <main ref={pane} className="conversation-pane" inert={props.inert}>
      <header className="conversation-header">
        {breakpoint === 'compact' && (
          // R4 모바일 시안: ‹ 아이콘(접근 이름 「뒤로」 그대로).
          <button type="button" className="icon-button conversation-back" aria-label="뒤로" title="뒤로" onClick={props.onBack}>
            <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" focusable="false">
              <path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        <div className="conversation-heading">
          <ConversationTitle space={space} />
          <span className="conversation-meta">
            {memberCount > 0 ? SHELL_COPY.channelMeta(memberCount) : SHELL_COPY.kind[space.kind]}
          </span>
        </div>
        <HeaderMenu
          {...(props.onNotifications === undefined ? {} : { onNotifications: props.onNotifications })}
          {...(props.onShortcuts === undefined ? {} : { onShortcuts: props.onShortcuts })}
          {...(onLeave !== undefined && space.kind === 'channel' && !left ? { onLeave } : {})}
          {...(props.deletion === undefined ? {} : { deletion: props.deletion })}
          bots={botMenu.items}
          {...(folderMenu.screen === undefined ? {} : { folderScreen: folderMenu.screen })}
        />
        {membership && left && <RejoinButton onRejoin={membership.onRejoin} />}
        {props.onCloseThread && (
          <button
            type="button"
            className="icon-button"
            aria-label={SHELL_COPY.closeThreadPanel}
            aria-pressed="true"
            title={SHELL_COPY.closeThreadPanel}
            onClick={props.onCloseThread}
          >
            <PanelRightIcon />
          </button>
        )}
        {props.statusChip}
      </header>
      {botMenu.failure}
      {botMenu.dialog}
      {/* compact는 하단 바가 이 화면 밖(셸)에 있다 — body로 옮겨 앱 전체를 inert로 막는다. */}
      {breakpoint === 'compact' && folderMenu.dialog !== null ? createPortal(folderMenu.dialog, document.body) : folderMenu.dialog}
      {props.notice}
      {membership && left ? (
        <LeftChannelNotice onRejoin={membership.onRejoin} />
      ) : roots.length === 0 && !statusOnly ? (
        // 빈 대화 다시 시도 성공 뒤 포커스 대상(Tab 순서에는 들지 않는다).
        <p ref={emptyNote} className="message-empty" tabIndex={-1}>
          첫 메시지를 남겨 보세요
        </p>
      ) : (
        <ul
          ref={list}
          className="message-list"
          // 터치 기기에서 실패 항목을 지운 뒤 포커스 대상(MAIN_DISCARD_FOCUS — 작성기 대신). Tab 순서에는 들지 않는다.
          tabIndex={-1}
          onScroll={onListScroll}
          {...(rovingOn ? { onFocus: roving.onFocus, onKeyDown: roving.onKeyDown } : {})}
        >
          {historyStatus}
          {roots.map((m, i) => (
            <Fragment key={m.id}>
              {startsNewDay(roots, i) && <DateSeparator at={m.createdAt} />}
              {newMark !== null && m.seq === newMark.seq && <NewMessagesDivider more={newMark.more} />}
              <MessageItem
                message={m}
                onReply={props.onReply}
                onRetry={props.onRetry}
                onDiscard={onDiscard}
                retryLocked={locked}
                {...props.itemActions}
                threadUnread={space.unreadThreadRoots?.includes(m.id) === true}
                threadActive={m.id === props.openThreadRootId}
                timePlacement={breakpoint === 'compact' ? 'below' : 'inline'}
                actionMode={actionMode}
                mentionsSelf={mentionsSelf(m)}
                {...(mentionNames === undefined ? {} : { mentionNames })}
                {...(rovingOn ? { rovingActive: m.id === roving.activeId } : {})}
              />
            </Fragment>
          ))}
        </ul>
      )}
      {!left && locked && <ComposerNotice text={COMPOSER_COPY.inactivePeer} />}
      {!left && !locked && (
        <div data-composer="main">
          <Composer
            key={space.id}
            label={messageComposerLabel(spaceTitle(space))}
            placeholder={breakpoint === 'compact' ? COMPOSER_COPY.compactPlaceholder : messagePlaceholder(space)}
            showHint={breakpoint !== 'compact'}
            {...(breakpoint === 'compact' ? { rows: 1 } : {})}
            mentionScope={space.kind}
            onSend={props.onSend}
            {...(props.onUpload === undefined ? {} : { onUpload: props.onUpload })}
            draft={{ store: props.drafts, key: space.id }}
            attachmentDraft={{ store: props.attachmentDrafts, key: space.id }}
            {...(membership?.mentions === undefined ? {} : { mentions: membership.mentions })}
          />
        </div>
      )}
    </main>
  );
}

interface MembershipProps {
  readonly onLeave?: () => Promise<ActionResult<null>>;
  readonly onRejoin: () => void;
  readonly mentions?: { readonly candidates: readonly MentionCandidate[]; readonly selfId?: string };
}

/** CMP-01 AppShell — 3/2/1단, §5-2 접힘 규칙, 포커스 관리(디자인 §5·§7-3, UI_STATES §2-2·§3·§4-2). */
export function AppShell({ dataSource, drafts: injectedDrafts, history, pushEnv: injectedPushEnv }: AppShellProps) {
  const [drafts] = useState(() => injectedDrafts ?? createDraftStore());
  const [attachmentDrafts] = useState(createAttachmentDraftStore);
  // 셸이 내려가면(로그아웃·401 — LiveApp이 셸 대신 로그인 화면을 그린다) 글 초안과 함께 첨부 초안도 버리고 진행 중 업로드를 끊는다.
  useEffect(() => () => attachmentDrafts.discardAll(), [attachmentDrafts]);
  const snap = useSyncExternalStore(dataSource.subscribe, dataSource.getSnapshot, dataSource.getSnapshot);
  const viewport = useViewport();
  // 설치 프롬프트는 셸이 계속 붙잡는다 — 카드가 목록 화면에서만 마운트돼도 이벤트를 놓치지 않게(Codex r1 P2).
  const installPrompt = useInstallPrompt();
  const [state, dispatch] = useReducer(shellReducer, history, initialFrom);
  const [panel, setPanelState] = useState<PanelKind | null>(() => panelFrom(history));
  const [settings, setSettings] = useState(() => settingsFrom(history));
  const members = settings !== null;
  /** MemberAdmin 요청 함수(안정 참조 — 렌더마다 목록을 다시 읽지 않게). 구현이 없으면 403과 같게 본다. */
  const memberApi = useMemo(() => {
    const denied = { ok: false, status: 403 } as const;
    return {
      load: () => dataSource.listMembers?.() ?? Promise.resolve(denied),
      createInvite: () => dataSource.createInvite?.() ?? Promise.resolve(denied),
      deactivate: (id: string) => dataSource.deactivateMember?.(id) ?? Promise.resolve(denied),
    };
  }, [dataSource]);
  /** SessionList 요청 함수(안정 참조). */
  const sessionApi = useMemo(() => {
    const failed = { ok: false, status: 'network' } as const;
    return {
      load: () => dataSource.listSessions?.() ?? Promise.resolve(failed),
      revoke: (id: string) => dataSource.revokeSession?.(id) ?? Promise.resolve(failed),
      logoutThisDevice: () => void dataSource.logout?.(),
    };
  }, [dataSource]);
  /** 저장 목록 요청 함수(안정 참조 — 목록이 렌더마다 다시 읽지 않게). */
  const savedApi = useMemo(() => {
    const save = dataSource.save;
    const unsave = dataSource.unsave;
    const listSaved = dataSource.listSaved;
    if (save === undefined || unsave === undefined || listSaved === undefined) return undefined;
    return {
      load: (cursor: string | null) => listSaved(cursor),
      unsave: (id: string) => unsave(id),
      toggle: (id: string, on: boolean) => (on ? save(id) : unsave(id)),
    };
  }, [dataSource]);
  /** 스레드 알림 토글(FR-MSG-15, 안정 참조 — memo된 MessageItem이 렌더마다 다시 그리지 않게). */
  const threadMute = useMemo(() => {
    const mute = dataSource.muteThread;
    const unmute = dataSource.unmuteThread;
    if (mute === undefined || unmute === undefined) return undefined;
    return (id: string, on: boolean) => (on ? mute(id) : unmute(id));
  }, [dataSource]);
  /** 나중에 알림 요청 함수(FR-MSG-16, 안정 참조 — memo된 MessageItem이 렌더마다 다시 그리지 않게). */
  const remindersApi = useMemo(() => {
    const setReminder = dataSource.setReminder;
    const clearReminder = dataSource.clearReminder;
    const refreshReminders = dataSource.refreshReminders;
    if (setReminder === undefined || clearReminder === undefined || refreshReminders === undefined) return undefined;
    return {
      set: (id: string, remindAt: string) => setReminder(id, remindAt),
      clear: (id: string) => clearReminder(id),
      refresh: () => refreshReminders(),
    };
  }, [dataSource]);
  /** 나중에 알림 목록에서 방금 연 메시지(뒤로 돌아오면 그 링크로). 메모리만. */
  const remindersOpened = useRef<string | null>(null);
  /** 새 글 요청 함수(FR-MSG-14, 안정 참조 — 그룹 큐가 렌더마다 새로 생기지 않게). */
  const unreadsApi = useMemo(() => {
    const listUnread = dataSource.listUnread;
    const markReadUpTo = dataSource.markReadUpTo;
    if (listUnread === undefined || markReadUpTo === undefined) return undefined;
    // 그룹 요청 큐는 데이터 소스 수명에 하나 — 화면을 다시 열어도 같은 큐(동시 ≤4·중복 0 전역, Codex r1 P2-5).
    return { loader: createUnreadLoader((id: string, after: number) => listUnread(id, after)), markRead: (id: string, seq: number) => markReadUpTo(id, seq) };
  }, [dataSource]);
  /** 새 글 목록에서 방금 연 메시지(§2-18-7). 메모리만. */
  const unreadsOpened = useRef<string | null>(null);
  const unreadsOpenedGroup = useRef<{ readonly id: string; readonly order: readonly string[] } | null>(null);
  /** `openedFromSaved`가 가리키는 목록 화면(저장 목록 또는 새 글) — 그 대화의 「뒤로」가 돌아갈 곳. */
  const openedFromScreen = useRef<'saved' | 'unreads' | 'reminders' | 'search' | 'status'>('saved');
  /** 진행 현황에서 방금 연 행(STF2). 메모리만. */
  const statusOpened = useRef<StatusFocusKey | null>(null);
  /** `/status` 보기(§2-24-23 G-282): 메모리만(저장소·URL 0) — 대화에 갔다 돌아와도 유지, 새로고침이면 기본 「단계」. */
  const [statusDisplay, setStatusDisplay] = useState<StatusDisplay>('stages');
  /** compact 대화 머리 칩으로 `/status`에 들어온 대화(§2-24-21) — `/status` 「뒤로」가 그 대화로 돌아간다. 다른 진입은 null. */
  const statusChipOrigin = useRef<string | null>(null);
  /** compact 검색 머리 「뒤로」가 돌아갈 곳(search2-back) — `/search`로 새로 진입할 때만 기록. null = 「공간」. 메모리만. */
  const searchEntryOrigin = useRef<SearchOrigin | null>(null);
  /** 저장 목록에서 방금 연 메시지 — 뒤로 돌아오면 그 링크에 포커스(§2-16-9). 메모리만. */
  const savedOpened = useRef<string | null>(null);
  const routed = useRef(false);
  /** T7: 이 문서가 새 이동(`navigate`)으로 로드됐을 때만 알림 진입을 처리한다 — 새로고침·뒤로 재로드·API 없음이면 목록·대화만. */
  const [freshDocument] = useState(() => history?.navigationType?.() === 'navigate');
  /** 알림으로 연 종료 앱의 목록 문서 `/?open=…&n=…`(UI_STATES §3-3 T7): 실제 문서 이동 대상. */
  const [openEntry] = useState(() => {
    if (!freshDocument || history === undefined || history.replaceDocument === undefined || history.pathname() !== '/') return null;
    const search = history.search?.() ?? '';
    const target = openAssignTarget(search);
    return target === null ? null : { target, search };
  });
  /** `open` 쿼리가 있으면 첫 주소 정규화(replace)를 하지 않는다 — 목록 문서는 히스토리 API 0(T7). */
  const [openParam] = useState(() => history !== undefined && history.pathname() === '/' && hasOpenParam(history.search?.() ?? ''));
  const opened = useRef(false);
  /** 이동한 대화 문서(`/c/:id?open_thread=…`)가 이어서 열 스레드(T7). 새 이동으로 로드된 문서에서만. */
  const [openThread] = useState(() =>
    !freshDocument || history === undefined ? null : openThreadTarget(history.pathname(), history.search?.() ?? ''),
  );
  const threadOpened = useRef(false);
  /** 위 스레드를 여는 이동이 아직인가 — 그동안 compact 대화 화면은 열람이 아니다(`enteringThread`). */
  const [threadEntryPending, setThreadEntryPending] = useState(openThread !== null);
  /** 홈 화면 앱으로 떠 있는가(문서 수명 동안 고정) — 가장자리 스와이프 가드 판정(T7). */
  const [standalone] = useState(isStandalone);
  /** 이 문서에 시스템 뒤로 항목이 있는가(콜드 창 히스토리 정책이 판정, 모르면 있다고 본다 — T7). */
  const canSystemBack = useSyncExternalStore(history?.subscribeSystemBack ?? noSystemBackChange, history?.canSystemBack ?? systemBackUnknown, systemBackUnknown);
  /** 뒤로·앞으로마다 다시 그려 주소 기반 판정(가드)을 새로 읽는다 — 셸 상태가 같아도(같은 대화 다른 항목). */
  const [, bumpRoute] = useReducer((n: number) => n + 1, 0);
  /** live 영역 낭독. 같은 문구가 연속이어도 `seq`가 바뀌어 span이 다시 만들어진다(DOM 변화 → 스크린리더 재낭독). */
  const [announcement, setAnnouncementState] = useState({ text: '', seq: 0 });
  const setAnnouncement = useCallback((text: string) => setAnnouncementState((prev) => ({ text, seq: prev.seq + 1 })), []);
  /** 저장 목록에서 연 대화(§2-16-10): 그 대화의 「뒤로」는 저장 목록으로. 메모리만, 다른 진입 경로에서 지운다. */
  const openedFromSaved = useRef<string | null>(null);
  /** compact 대화·저장 목록 「뒤로」로 사이드바에 돌아온 뒤 포커스할 행(방금 연 대화 id, 없으면 첫 대상). */
  const sidebarFocus = useRef<{ conversationId: string | null; search?: true; status?: true } | null>(null);
  const shell = useRef<HTMLDivElement>(null);
  /** T7 앱 안 스와이프 하층을 띄운 화면(스레드 원문 id 또는 대화 id). 그 화면이 아직 맨 위일 때만 그린다. */
  const [edgeUnderlayOf, setEdgeUnderlayOf] = useState<string | null>(null);
  /** 방금 스레드를 닫은 것이 앱 안 스와이프인가(모션 축소 포함) — 착지 포커스 effect가 읽고 비운다. */
  const closedBySwipe = useRef(false);
  const focusAfterDelete = useRef(false);
  const prevThread = useRef<string | null>(null);
  /** 직전 커밋에서 compact 화면을 차지한 스레드(없으면 null). `prevThread`와 달리 선택만 되고 보이지 않은 스레드는 아니다. */
  const shownThread = useRef<{ readonly conversationId: string; readonly rootId: string } | null>(null);
  const focusComposer = useRef(false);
  /** 같은 공간을 다시 골라도(전환기) 작성기 포커스 효과가 돌게 하는 카운터(F4). */
  const [focusTick, bumpFocus] = useReducer((n: number) => n + 1, 0);
  /** D §7-3 `Ctrl/⌘+/` 단축키 안내 등 오버레이. (`Ctrl/⌘+K`는 메시지 검색 — UI_STATES §2-23-7) */
  const [overlay, setOverlay] = useState<'shortcuts' | 'notifications' | 'preferences' | null>(null);
  /** CMP-44 검색 세션(메모리만, ★D1·D9). 데이터 소스 수명에 하나 — 결과 화면을 다시 열어도 같은 세션. */
  const searchSession = useMemo(
    () => (dataSource.search === undefined ? null : createSearchSession({ search: (q, sort, cursor, filters) => dataSource.search!(q, sort, cursor, filters), announce: setAnnouncement })),
    [dataSource, setAnnouncement],
  );
  /** 검색 입력 포커스 + 전체 선택 요청(SF1·SF9). */
  const [searchFocusTick, bumpSearchFocus] = useReducer((n: number) => n + 1, 0);
  // 로그아웃·계정 전환 = 검색 세션 폐기(§2-23-3).
  const searchAccount = useRef(snap.account?.id);
  useEffect(() => {
    if (searchAccount.current !== undefined && searchAccount.current !== snap.account?.id) {
      searchSession?.clear();
      // 이전 계정의 진입 출처로 돌아가지 않게(s2-fix P3-3·S2-01).
      searchEntryOrigin.current = null;
      statusChipOrigin.current = null;
    }
    searchAccount.current = snap.account?.id;
  }, [snap.account?.id, searchSession]);

  const space = snap.spaces.find((s) => s.id === state.conversationId);
  /** 비동기 참여 완료 시점의 선택 대화(렌더 당시 값이 아니라 최신). */
  const selectedId = useRef(state.conversationId);
  /** 최신 목록(await 뒤 판정용, 채널 삭제). */
  const spacesRef = useRef(snap.spaces);
  spacesRef.current = snap.spaces;
  /** 최신 메시지·열린 스레드(삭제 알림 시점 판정용 — 그 대화의 스레드 초안 키 = root id). */
  const messagesRef = useRef(snap.messages);
  messagesRef.current = snap.messages;
  // 이미지 뷰어: 카드가 화면에 없어도(compact 스레드) 데이터에 남은 첨부면 뷰어 유지(QA P3).
  const imagePresence = useCallback((messageId: string, attachmentId: string) => attachmentPresence(snap.messages, state.conversationId, messageId, attachmentId), [snap.messages, state.conversationId]);
  const threadRef = useRef({ conversationId: state.conversationId, rootId: state.threadRootId });
  threadRef.current = { conversationId: state.conversationId, rootId: state.threadRootId };
  useEffect(() => {
    selectedId.current = state.conversationId;
  }, [state.conversationId]);
  const pushEnv = useMemo(() => (dataSource.push ? (injectedPushEnv ?? browserPushEnv()) : null), [dataSource.push, injectedPushEnv]);
  // 앱 진입 시 기존 구독 조용히 재등록 — 환경설정 Dialog 열림·사이드바 접힘·compact와 무관(재로그인 기기 수신 끊김 방지).
  // account는 http-source가 `/api/me` 응답의 CSRF 토큰을 설정한 뒤에 생긴다 — 그 전에는 실행하지 않는다(Codex P1-1).
  usePushResync(pushEnv, dataSource.push, snap.account?.id);
  /**
   * 답글 조회가 실패한 스레드로 사용자가 다시 이동하면 한 번 더 조회한다 — 선택이 그대로라 아래 `openThread` effect는 돌지 않는다.
   * 렌더 전에 바로 불러 실패 표시를 비운다(그 사이 대화가 읽음으로 보고되지 않게, 이동·알림 양쪽에서 불려도 요청 1회).
   */
  const retryFailedThread = () => {
    const route = history === undefined ? null : parseRoute(history.pathname());
    const rootId = threadFrom(history);
    const open = threadRef.current;
    if (rootId === null || open.rootId !== rootId || route?.kind !== 'conversation' || route.conversationId !== open.conversationId) return;
    if (dataSource.getSnapshot().failedReplies?.includes(rootId) === true) dataSource.openThread?.(rootId);
  };
  const retryFailedThreadRef = useRef(retryFailedThread);
  retryFailedThreadRef.current = retryFailedThread;
  // T7(앱이 떠 있을 때): SW 알림 탭 메시지 → 앱 안 이동(사용자 탭과 같은 히스토리). 같은 주소면 이동(popstate)이 없어 재조회를 직접 부른다.
  usePushOpenMessage({ history, signedIn: snap.account !== undefined, onOpen: () => (setOverlay(null), retryFailedThread()) });
  // CMP-38 음성 입력 지원 판정(U §2-17-1): 계정 준비(CSRF) 뒤 1회 조회, 메모리에만.
  const voiceEngine = useVoiceSupport(dataSource, snap.account?.id);
  // 좁은 화면 HTML 「전체 보기」 스냅샷 요청(데이터 경계 — CSRF·shared 스키마, ADR-005 §7 D1-a). 메모리 구현이면 없음 → 그 기능 0.
  const requestSnapshot = useMemo(() => {
    const request = dataSource.requestHtmlSnapshot;
    return request === undefined ? undefined : (attachmentId: string) => request.call(dataSource, attachmentId);
  }, [dataSource]);
  // 환경설정 섹션은 여기서 조립한다 — 섹션 추가 = 항목 하나 추가. 0개(계정 미도착)면 설정 버튼을 숨긴다.
  // 순서(2026-12-13 영환님 지시): 내 계정 → 알림(push 가능) → 로그인한 기기(세션 API) → 멤버 관리(owner + 멤버 API).
  const account = snap.account;
  const preferenceSections = useMemo<readonly PreferencesSection[]>(() => {
    if (account === undefined) return [];
    const logout = dataSource.logout === undefined ? undefined : () => void dataSource.logout?.();
    const sections: PreferencesSection[] = [
      { id: 'account', label: PREFERENCES_COPY.sections.account, icon: <UserIcon />, content: <AccountPanel account={account} {...(logout ? { onLogout: logout } : {})} /> },
    ];
    if (pushEnv !== null && dataSource.push) {
      sections.push({ id: 'notifications', label: PREFERENCES_COPY.sections.notifications, icon: <BellIcon />, description: PREFERENCES_COPY.notificationsDescription, content: <PushSettings env={pushEnv} server={dataSource.push} /> });
    }
    if (dataSource.listSessions && dataSource.revokeSession) {
      sections.push({ id: 'sessions', label: SESSION_LIST_COPY.title, icon: <SmartphoneIcon />, hideTitle: true, content: <SessionList {...sessionApi} /> });
    }
    if (account.role === 'owner' && dataSource.listMembers && dataSource.createInvite && dataSource.deactivateMember) {
      sections.push({ id: 'members', label: MEMBER_ADMIN_COPY.title, icon: <UsersIcon />, hideTitle: true, content: <MemberAdmin account={account} {...memberApi} /> });
    }
    return sections;
  }, [account, dataSource, pushEnv, sessionApi, memberApi]);
  const root = snap.messages.find((m) => m.id === state.threadRootId && m.conversationId === state.conversationId);
  // 나간 채널은 스레드도 닫힌 것으로 본다 — 답글 작성기로 나간 채널에 보내지 않게(Codex r1 P2).
  const threadOpen = space !== undefined && root !== undefined && space.left !== true;
  const bp = viewport.breakpoint;
  const touchFirst = useTouchActions();
  useDragGuard(bp === 'compact' && touchFirst);
  const autoCollapsed = isSidebarCollapsed(viewport, threadOpen);
  // R4 분할선(wide): 사용자 폭·접기. §5-2 자동 접힘이 우선.
  const split = useSplit(shell, { enabled: bp === 'wide', threadOpen, autoCollapsed, onCloseThread: () => dispatch({ type: 'close-thread' }) });
  const collapsed = autoCollapsed || split.userCollapsed;
  // 문서 미리보기 분할(UI_STATES §2-21 A′): wide이면서 threadRoomy(≥ 1120)·스레드 열림이면 뷰어를 셸 안 슬롯(--thread-w 상속)에 비모달로 — 그 밖(1024–1119 포함)은 모달.
  const [previewSlot, setPreviewSlot] = useState<HTMLElement | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewSplitSlot = bp === 'wide' && viewport.threadRoomy && threadOpen && !members ? previewSlot : null;
  const previewSplit = previewOpen && previewSplitSlot !== null;
  // 분할 뷰어가 덮는 사이드바·분할선은 inert(본문은 ConversationPane inert prop) — 스레드·연결 배너·공용 live region은 그대로.
  useLayoutEffect(() => {
    const el = shell.current;
    if (!previewSplit || el === null) return undefined;
    const covered = [...el.querySelectorAll<HTMLElement>(':scope > .sidebar, :scope > .splitter')].filter((node) => !node.hasAttribute('inert'));
    covered.forEach((node) => node.toggleAttribute('inert', true));
    return () => covered.forEach((node) => node.toggleAttribute('inert', false));
  }, [previewSplit]);
  /** 진행 현황 파생 값(사이드바 행·레이어·단일 낭독기가 같은 값). */
  const statusSummary = summarize(snap.statusBoards?.boards ?? []);
  /** 2단계 레이어(§2-24-15): 펼친 사이드바 · compact 아님 · `/status` 아님. 접힘/펼침·세션 숨김은 메모리만. */
  const statusLayerAllowed = dataSource.refreshStatusBoards !== undefined && bp !== 'compact' && !collapsed && settings !== 'status';
  const statusLayer = useStatusLayerState(statusSummary, { allowed: statusLayerAllowed, sessionKey: snap.account?.id });
  // 진행 현황 단일 낭독기(§2-24-7): 「/status 보임 || 레이어 펼침」일 때만, 이 한 곳에서만.
  useStatusBoardAnnouncer(statusSummary, setAnnouncement, settings === 'status' || statusLayer.expanded);
  const historyReady = snap.loadedHistory === undefined || snap.loadedHistory === state.conversationId;
  // 알림 탭 `#message-:id` → 대상 메시지 스크롤·강조(W-23 Codex P2-3).
  const repliesReady = state.threadRootId === null || snap.loadedReplies === undefined || snap.loadedReplies.includes(state.threadRootId);
  /** 조건까지 이전 페이지 이어 받기(CMP-06·09, UI_STATES §2-10) — 구현이 없으면(메모리) undefined. */
  const reachFor = (conversationId: string, hold?: () => boolean) => (until: (roots: readonly Message[]) => boolean) =>
    // 분류 밖 예외(구현이 다시 던짐)도 화면에서는 오류로 끝낸다 — 「이동하는 중」·구분선 보류에 갇히지 않게.
    (dataSource.reachOlder?.(conversationId, until, undefined, hold) ?? Promise.resolve<ReachOutcome>('cancelled')).catch((): ReachOutcome => 'error');
  /**
   * 링크 강조 중(data-highlighted)이면 구분선 연쇄(CMP-09)도 다음 페이지를 보내지 않는다 — 링크 연쇄 뒤에 줄 선 구분선 연쇄가
   * 강조 중 대상을 밀어내지 않게(UI_STATES §2-10 「강조 중 이전 페이지 보류」, fix2 G3).
   */
  const highlighted = () => (shell.current?.querySelector('[data-highlighted="true"]') ?? null) !== null;
  const anchorOlder = snap.olderHistory?.conversationId === state.conversationId ? snap.olderHistory?.state : undefined;
  const anchorReach = state.conversationId === null || dataSource.reachOlder === undefined ? undefined : reachFor(state.conversationId);
  const { notice: anchorNotice, pendingThreadRoot, pendingBody, takeLinkMove } = useMessageAnchor({
    history,
    shell,
    conversationId: state.conversationId,
    threadRootId: state.threadRootId,
    messages: snap.messages,
    historyReady,
    repliesReady,
    threadOpen,
    ...(anchorOlder === undefined ? {} : { olderState: anchorOlder }),
    ...(anchorReach === undefined ? {} : { reachOlder: anchorReach }),
  });
  /**
   * 스레드를 열려는 진입이 끝나지 않았다(FR-SYNC-03): 자동 열기 전이거나, 원문을 아직 못 받아(답글 조회·앵커의 이전 이력 연쇄 중)
   * 스레드 대신 대화가 그려진 동안. compact는 곧 스레드가 덮으므로 이때의 대화 화면은 열람으로 보지 않는다.
   * 조회는 됐는데 원문이 없어 앵커가 포기하거나(상한 있음), 조회가 실패하고 첫 이력에도 원문이 없으면 풀린다. 이력 전의 실패는 끝이
   * 아니다 — 이력이 원문을 주면 스레드가 덮는다. 이력 조회는 실패해도 `historyReady`가 된다.
   */
  const repliesFailed = historyReady && state.threadRootId !== null && snap.failedReplies?.includes(state.threadRootId) === true;
  const enteringThread =
    (threadEntryPending && openThread?.conv === state.conversationId) ||
    (state.threadRootId !== null && root === undefined && space?.left !== true && !repliesFailed && (!repliesReady || pendingThreadRoot === state.threadRootId));
  /** compact에서 원문을 기다리는 스레드 — 원문이 오면 대화를 덮으므로 그동안의 대화 읽음은 거둘 수 있는 잠정 보고다. */
  const awaitingRoot = bp === 'compact' && root === undefined ? state.threadRootId : null;
  const anchorNoticeEl = (inThread: boolean) =>
    anchorNotice !== null && anchorNotice.inThread === inThread && (
      <p className="message-anchor-notice" role="status">
        {anchorNotice.text}
      </p>
    );

  // F1: 스레드가 닫히면 그 스레드를 연 원문의 「답글」 버튼으로 포커스 복귀.
  useEffect(() => {
    const prev = prevThread.current;
    prevThread.current = state.threadRootId;
    const bySwipe = closedBySwipe.current;
    closedBySwipe.current = false;
    const focusLinkTarget = takeLinkMove();
    const closed = prev !== null && state.threadRootId === null;
    const target = closed ? replyTargetIn(shell.current, prev) : null;
    if (target !== null && bySwipe) focusAfterSwipe(target);
    // 이 닫기를 일으킨 이동이 본문 링크고 대상이 이미 강조됐으면 원문이 아니라 그 대상으로. popstate 구독자마다 렌더가 확정되면 강조가
    // 닫기보다 앞 커밋이라, medium은 그때 본문이 inert여서 대상이 포커스를 받지 못했다 — 포커스가 어디 있는지로는 판정할 수 없다.
    else if (closed && focusLinkTarget()) return;
    // 대상을 아직 찾는 중이면 포커스가 BODY로 떨어졌을 때만 원문이 임시로 받는다.
    else if (!pendingBody || focusLost()) target?.focus({ preventScroll: pendingBody });
  }, [state.threadRootId]);

  useEffect(() => {
    shownThread.current = bp === 'compact' && threadOpen && settings === null && panel === null ? { conversationId: space.id, rootId: root.id } : null;
    // 원문이 늦게 와 이제야 덮었다 — 기다리는 동안 잠깐 그려진 대화의 읽음 중 아직 보내지 않은 것을 거둔다(FR-SYNC-03).
    if (shownThread.current !== null) dataSource.recallRead?.(shownThread.current.conversationId, shownThread.current.rootId);
  });

  // 주소 ← 선택 대화. 첫 실행은 replace(로그인 직후 `/login` 등 정규화), 이후 선택 변경은 push(UI_STATES §3-3 T1).
  useEffect(() => {
    if (history === undefined) return;
    const target = settings !== null
      ? formatRoute({ kind: settings })
      : formatRoute(state.conversationId === null ? { kind: 'root' } : { kind: 'conversation', conversationId: state.conversationId });
    const first = !routed.current;
    routed.current = true;
    if (first && openParam) return;
    // `/discover`·`/dm/new` 직접 진입은 패널 경로를 그대로 둔다.
    if (history.pathname() === target || (first && panelFrom(history) !== null)) return;
    if (first) history.replace(target);
    else history.push(target);
  }, [history, state.conversationId, settings]);

  // UI_STATES §3-3 T7 문서 1: 목록 확정 + 한 번 그려진 뒤(rAF 2단) 대상 대화로 실제 문서 교체(replace) 1회 — 창 기록 1칸. 히스토리 API는 쓰지 않는다.
  // 뒤로 재로드(back_forward)·새로고침은 freshDocument=false, bfcache 복원은 effect가 다시 돌지 않고 ref가 막는다. 그 사이 이동·로그인 화면이면 버린다.
  const openReady = (snap.listState ?? 'ready') === 'ready';
  useEffect(() => {
    const replaceDocument = history?.replaceDocument;
    if (history === undefined || replaceDocument === undefined || openEntry === null || opened.current || !openReady) return undefined;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        opened.current = true;
        const { target, search } = openEntry;
        if (history.pathname() !== '/' || (history.search?.() ?? '') !== search) return;
        replaceDocument(target.url);
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [history, openEntry, openReady]);

  // T7 문서 2: 대화가 그려진 뒤(rAF 2단) 같은 문서 안에서 스레드를 연다(navigate = push + popstate 경로 — 콜드 창 활성화 전에는 히스토리 정책이 replace로 바꾼다).
  // 대화가 목록에 없거나(삭제) 나간 채널이면 스레드가 열리지 않으므로 항목을 쌓지 않는다.
  useEffect(() => {
    if (history === undefined || openThread === null || threadOpened.current || !openReady) return undefined;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        threadOpened.current = true;
        setThreadEntryPending(false);
        const path = formatRoute({ kind: 'conversation', conversationId: openThread.conv });
        if (history.pathname() !== path || threadFrom(history) !== null) return;
        if (!spacesRef.current.some((s) => s.id === openThread.conv && s.left !== true)) return;
        const href = `${withThread(path, openThread.thread)}${openThread.message === null ? '' : `#message-${openThread.message}`}`;
        if (history.navigate !== undefined) history.navigate(href);
        else history.push(href);
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [history, openThread, openReady]);

  // T7 가장자리 스와이프 가드: 홈 화면 앱의 알림 콜드 창 목록 문서·콜드 표식 첫 항목에서만 켠다(그 밖 리스너 0).
  useEdgeSwipeGuard(
    history !== undefined &&
      edgeGuardOn({
        pathname: history.pathname(),
        search: history.search?.() ?? '',
        conversationId: state.conversationId,
        threadRootId: state.threadRootId,
        covered: settings !== null || panelFrom(history) !== null,
        standalone,
      }),
  );

  // 뒤로·앞으로 → 선택 복원. 열린 공간 Dialog·화면은 닫는다.
  useEffect(
    () =>
      history?.listen(() => {
        const route = parseRoute(history.pathname());
        setPanelState(panelFrom(history));
        setSettings(settingsFrom(history));
        // 저장 목록 출처는 그 대화로 가는 이동에서만 유지(알림·링크·다른 대화 이동은 지운다).
        if (route.kind !== 'conversation' || route.conversationId !== openedFromSaved.current) openedFromSaved.current = null;
        dispatch({ type: 'route', conversationId: route.kind === 'conversation' ? route.conversationId : null });
        // `?thread=` 복원·뒤로가기로 닫힘(W-10i).
        const thread = route.kind === 'conversation' ? threadFrom(history) : null;
        dispatch(thread === null ? { type: 'close-thread' } : { type: 'open-thread', rootId: thread });
        retryFailedThreadRef.current();
        bumpRoute();
      }),
    [history],
  );

  // 주소 ← 스레드(W-10i, D §4-2): 열기 → `?thread=` push, 닫기 → 쿼리 제거(replace). 주소와 같으면 그대로.
  useEffect(() => {
    if (history === undefined || members || state.conversationId === null) return;
    if (threadFrom(history) === state.threadRootId) return;
    const path = formatRoute({ kind: 'conversation', conversationId: state.conversationId });
    if (history.pathname() !== path) return;
    if (state.threadRootId === null) history.replace(path);
    else history.push(withThread(path, state.threadRootId));
  }, [history, members, state.conversationId, state.threadRootId]);

  // 현재 대화 구독·이력 로드(HTTP 구현). 메모리 구현은 open이 없다.
  // compact 탭·설정 화면은 대화를 덮는다 — 배경 구독으로 돌려 그 대화의 새 글도 하단 바의 unread 수에 반영한다(§2-18-4와 같은 이유).
  const openId = bp === 'compact' && members ? null : state.conversationId;
  useEffect(() => {
    dataSource.open?.(openId);
  }, [dataSource, openId]);

  // 스레드 기존 답글 조회(HTTP 구현, Codex r2 P1).
  useEffect(() => {
    dataSource.openThread?.(openId === null ? null : state.threadRootId);
    // 대화만 바뀌어도 다시 연다 — 위 `open`이 지난 대화의 답글 조회를 버린다.
  }, [dataSource, openId, state.threadRootId]);

  // F4: 공간 전환 후 새 공간의 작성기. menu-bots-touch-focus: 터치 기기는 가상 키보드가 화면을 가리므로 대화 제목으로.
  // 작성기가 없으면(G-52 locked DM·나간 채널) 안내 → 제목, 대화를 찾을 수 없으면 그 화면의 버튼 — BODY 낙하 방지(s2-fix P1-1).
  // 스레드 패널이 마운트 포커스를 이미 가져갔으면(자식 effect가 먼저 돈다) 그대로 둔다.
  useEffect(() => {
    if (!focusComposer.current) return;
    focusComposer.current = false;
    const root = shell.current;
    if (root === null || root.querySelector('.thread-panel')?.contains(document.activeElement) === true) return;
    focusFirst(root, prefersNoAutoKeyboard() ? ENTRY_FOCUS_TOUCH : ENTRY_FOCUS);
  }, [state.conversationId, focusTick]);

  // QA §4-2: 목록이 확정됐는데(로딩·catch-up 아님) 주소의 대화가 없으면 빈 화면 대신 안내(나간 채널 새로고침·삭제·오타).
  // 동작은 성공했지만 목록에서 아직 확인되지 않은 대화는 데이터 계층이 `pendingIds`로 알린다(Codex r1·r3 P2).
  const listSettled = (snap.listState ?? 'ready') === 'ready' && snap.connection !== 'catching-up';
  const unconfirmed = state.conversationId !== null && (snap.pendingIds ?? []).includes(state.conversationId);
  const missingShown = !members && space === undefined && state.conversationId !== null && listSettled && !unconfirmed;

  // 열린 대화가 목록에서 사라져(다른 기기 나가기·삭제) 「찾을 수 없음」으로 바뀌고 포커스가 사라진 작성기와 함께 BODY로 떨어졌으면 그 화면으로.
  // 사라진 순간(catch-up 중이면 화면이 아직 없다)에는 표시만 하고, 「찾을 수 없음」이 실제로 그려진 커밋에서 판정한다(r2 P3-3).
  const shownSpaceId = useRef<string | null>(null);
  const lostSpaceId = useRef<string | null>(null);
  useEffect(() => {
    const prev = shownSpaceId.current;
    shownSpaceId.current = space?.id ?? null;
    if (space !== undefined) lostSpaceId.current = null;
    else if (prev !== null && prev === state.conversationId) lostSpaceId.current = prev;
    if (!missingShown || lostSpaceId.current === null || lostSpaceId.current !== state.conversationId) return;
    lostSpaceId.current = null;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    if (shell.current !== null) focusFirst(shell.current, MISSING_FOCUS);
  }, [space, state.conversationId, missingShown]);

  // 채널 삭제 성공 뒤(FR-CONV-06): 다음 대화의 제목(비텍스트) → 없으면 사이드바 선택 항목·사이드바. 작성기는 터치 여부와 무관하게 건너뛴다.
  useEffect(() => {
    if (!focusAfterDelete.current) return;
    focusAfterDelete.current = false;
    const root = shell.current;
    const target =
      root?.querySelector<HTMLElement>('.conversation-title') ??
      // 마지막 채널 삭제(이동 대상 없음): 사이드바의 첫 항목으로(BODY 금지). compact 머리의 작업 버튼(.sidebar-tools)은 이동 링크 뒤 순위다.
      root?.querySelector<HTMLElement>('nav .sidebar-header > button, nav .sidebar-actions a') ??
      root?.querySelector<HTMLElement>('nav button, nav a');
    target?.focus({ preventScroll: true });
  }, [state.conversationId, focusTick]);

  // compact 「뒤로」로 사이드바에 돌아오면(대화·저장 목록이 사라짐) 방금 연 대화 행, 없으면 사이드바 첫 대상에 포커스(BODY 금지).
  // 사이드바 행은 버튼이라 터치 기기에서도 가상 키보드를 띄우지 않는다.
  useEffect(() => {
    const want = sidebarFocus.current;
    if (want === null || state.conversationId !== null || settings !== null) return;
    sidebarFocus.current = null;
    const root = shell.current;
    // 검색 화면 「뒤로」만 「검색」 내비 행(SF11). 다른 화면의 기본 대상은 검색 내비 이전과 같게 그 행을 건너뛴다.
    const target =
      (want.search === true ? root?.querySelector<HTMLElement>('nav .sidebar-search-nav') : null) ??
      // 진행 현황 「뒤로」(§2-24-9): 그 행, 상태판이 0개가 돼 행이 없으면 「새 글」 행(STF5).
      (want.status === true ? (root?.querySelector<HTMLElement>('nav .sidebar-status') ?? root?.querySelector<HTMLElement>('nav .sidebar-unreads')) : null) ??
      (want.conversationId === null ? null : root?.querySelector<HTMLElement>(`nav [data-space-id="${CSS.escape(want.conversationId)}"]`)) ??
      root?.querySelector<HTMLElement>('nav .sidebar-header > button, nav .sidebar-actions a:not(.sidebar-search-nav)') ??
      root?.querySelector<HTMLElement>('nav button, nav a:not(.sidebar-search-nav)');
    target?.focus({ preventScroll: true });
  }, [state.conversationId, settings]);

  // 폭이 640px 경계를 넘으면 이동 링크가 사이드바 ↔ 하단 바로 옮겨 그려진다 — 포커스가 있던 링크는 같은 주소의 링크로(BODY 금지).
  // 지워지기 전 포커스는 렌더에서만 읽을 수 있고, 새로 그린 화면의 진입 포커스보다 나중이어야 해 passive effect로 옮긴다.
  const compact = bp === 'compact';
  const shownCompact = useRef(compact);
  const heldLink = shownCompact.current === compact ? null : (document.activeElement?.closest('.sidebar-actions a')?.getAttribute('href') ?? null);
  const movedLink = useRef<string | null>(null);
  if (heldLink !== null) movedLink.current = heldLink;
  useEffect(() => {
    shownCompact.current = compact;
    const href = movedLink.current;
    movedLink.current = null;
    const root = shell.current;
    if (href === null || root === null) return;
    const target = root.querySelector<HTMLElement>(`.sidebar-actions a[href="${href}"]`) ?? root.querySelector<HTMLElement>('h1[tabindex]');
    target?.focus({ preventScroll: true });
  }, [compact]);

  useLayoutEffect(() => {
    if (searchFocusTick === 0) return;
    const input = shell.current?.querySelector<HTMLInputElement>('input.search-input');
    input?.focus();
    input?.select();
  }, [searchFocusTick]);

  /**
   * `Ctrl/⌘+K`·「검색」 내비·「검색 칸으로 이동」(SF1·SF9, page-spec): `/search`가 아니면 push(스레드·공간 패널 닫힘),
   * 이미 `/search`면 경로 변화 0. 어느 쪽이든 페이지 머리 입력 포커스 + 전체 선택.
   */
  const openSearch = () => {
    if (searchSession === null) return;
    if (settings !== 'search') {
      searchEntryOrigin.current = searchOriginOf(settings, panel !== null, state);
      openedFromSaved.current = null;
      setPanel(null);
      setSettings('search');
      dispatch({ type: 'route', conversationId: null });
    }
    bumpSearchFocus();
  };
  /** 옵션 0·Enter(§2-23-3): 세션 갱신 + `/search`(이미 `/search`면 주소 그대로). 포커스는 결과 화면 h1(SF3). */
  const runSearch = (q: string) => {
    setPanel(null);
    openedFromSaved.current = null;
    searchSession?.run(q);
    setSettings('search');
    dispatch({ type: 'route', conversationId: null });
  };

  // ★D4: compact에서도 `Ctrl/⌘+K`(검색)만 켠다. `Ctrl/⌘+/`는 compact에서 꺼 둔다.
  useGlobalShortcuts(true, {
    onSearch: openSearch,
    ...(bp === 'compact' ? {} : { onShortcuts: () => setOverlay('shortcuts') }),
  });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (bp === 'compact' || !e.ctrlKey || !e.altKey) return;
    // 모달(Dialog·전환기·단축키 안내) 안의 키는 배경 공간을 바꾸지 않는다(Codex F-1 r1 P2).
    if ((e.target as HTMLElement).closest('[role="dialog"][aria-modal="true"]') !== null) return;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const unread = new Set(snap.spaces.filter((s) => s.unreadCount > 0).map((s) => s.id));
    // D7(UI_STATES §2-22-9): 표시 순서. 접힌 폴더 안은 건너뛰고, 「읽지 않은 공간만」은 접힌 폴더 안도 포함.
    const folders = dataSource.sidebarFolders !== undefined && snap.sidebarFolders?.status === 'ready' ? snap.sidebarFolders.folders : [];
    const order = cycleOrder(snap.spaces, folders, state.conversationId);
    const next = adjacentSpace(
      e.shiftKey ? order.all : order.visible,
      state.conversationId,
      e.key === 'ArrowDown' ? 1 : -1,
      e.shiftKey ? (id) => unread.has(id) : undefined,
    );
    if (next === null) return;
    setSettings(null);
    focusComposer.current = true;
    dispatch({ type: 'select-space', conversationId: next });
  };

  const closeThread = () => dispatch({ type: 'close-thread' });
  /** 대화 화면 ‹(compact 「뒤로」) — 버튼과 앱 안 가장자리 스와이프(T7)가 같은 처리기. */
  const backFromConversation = () => {
    if (state.threadRootId === null && state.conversationId !== null) {
      if (openedFromSaved.current === state.conversationId) {
        // 저장 목록·새 글에서 연 대화 → 한 번 = 그 목록(방금 연 링크 포커스는 목록이 restoreFocusId로).
        openedFromSaved.current = null;
        setSettings(openedFromScreen.current);
        dispatch({ type: 'route', conversationId: null });
        return;
      }
      if (bp === 'compact') sidebarFocus.current = { conversationId: state.conversationId };
    }
    dispatch({ type: 'back' });
  };
  const messageActions = {
    ...(snap.account === undefined ? {} : { selfId: snap.account.id }),
    ...(dataSource.editMessage === undefined ? {} : { onEdit: (id: string, body: string) => dataSource.editMessage!(id, body) }),
    ...(dataSource.deleteMessage === undefined ? {} : { onDelete: (id: string) => dataSource.deleteMessage!(id) }),
    ...(dataSource.react === undefined ? {} : { onReact: (id: string, emoji: string, add: boolean) => dataSource.react!(id, emoji, add) }),
    reactionNameOf: (userId: string) => mentionCandidates?.find((c) => c.id === userId)?.displayName,
    reactDisabled: snap.connection === 'offline',
    announce: setAnnouncement,
    ...(savedApi === undefined ? {} : { onSave: savedApi.toggle, ...(snap.savedIds === undefined ? {} : { savedIds: snap.savedIds }) }),
    saveDisabled: snap.connection === 'offline',
    ...(threadMute === undefined ? {} : { onThreadMute: threadMute, ...(snap.mutedThreadIds === undefined ? {} : { mutedThreadIds: snap.mutedThreadIds }) }),
    threadMuteDisabled: snap.connection === 'offline',
    ...(snap.muteInFlight === undefined ? {} : { threadMutePending: snap.muteInFlight }),
    ...(remindersApi === undefined
      ? {}
      : { onSetReminder: remindersApi.set, onClearReminder: remindersApi.clear, ...(snap.reminders === undefined ? {} : { reminders: snap.reminders }) }),
    reminderDisabled: snap.connection === 'offline',
    ...(snap.reminderInFlight === undefined ? {} : { reminderPending: snap.reminderInFlight }),
  };
  // 전송 FSM 재사용(W-10a): 다시 시도는 같은 client_message_id로 1회 재전송, 삭제는 대기 항목 제거.
  const retry = (clientMessageId: string) => dataSource.retry?.(clientMessageId);
  const discard = (clientMessageId: string) => dataSource.discard?.(clientMessageId);
  /** 패널 열기·닫기 + compact 주소(UI_STATES §3-2: compact는 `/discover`·`/dm/new` 화면). 닫으면 대화 주소로 replace. */
  const setPanel = (next: PanelKind | null) => {
    setPanelState(next);
    if (history === undefined) return;
    const path = next === null ? undefined : PANEL_ROUTES[next];
    if (path !== undefined && bp === 'compact') history.push(path);
    else if (next === null && panelFrom(history) !== null) {
      history.replace(formatRoute(state.conversationId === null ? { kind: 'root' } : { kind: 'conversation', conversationId: state.conversationId }));
    }
  };
  /** 생성·참여·DM 성공: 목록은 DataSource가 갱신을 시도했다(실패면 `pendingIds`로 알린다) → 패널 닫기 → 그 대화로 이동(구독은 `open` 효과가 기존 규칙으로). */
  const goTo = (conversationId: string) => {
    openedFromSaved.current = null;
    setPanel(null);
    setSettings(null);
    focusComposer.current = true;
    // 같은 대화(다시 참여)여도 F4 effect가 돌게 — conversationId가 그대로면 deps가 바뀌지 않는다.
    bumpFocus();
    dispatch({ type: 'select-space', conversationId });
    // 선택 중인 대화면 `open` effect가 다시 돌지 않는다 → 이력·구독을 직접 다시 연다(W-10j 다시 참여·QA D1 채널 찾기 참여).
    if (conversationId === selectedId.current) dataSource.open?.(conversationId);
  };
  /** W-10j 다시 참여: join 2xx → 그 대화로 이동 + 이력·구독 재개(`goTo`가 선택 중이면 직접 연다). */
  const rejoin = (conversationId: string) => {
    void dataSource.joinChannel?.(conversationId).then((res) => {
      if (res.ok) goTo(res.value);
    });
  };
  // 링크 함수는 대화·스레드가 바뀔 때만 새로 — memo(MessageItem) 얕은 비교를 깨지 않게(F-1).
  const spaceId = space?.id;
  // 대화를 떠나면 그 대화의 첨부 초안은 지금처럼 남기지 않는다(진행 중 업로드는 끊는다). 폭 구간 전환은 대화가 같아 유지된다.
  useEffect(() => {
    if (spaceId === undefined) return undefined;
    return () => attachmentDrafts.discard(spaceId);
  }, [spaceId, attachmentDrafts]);
  // 스레드 답글 첨부 초안(키 = root id): 스레드를 닫거나 다른 root로 바꾸면 진행 중 업로드를 끊고 칩을 버린다(글 초안과 달리 남기지 않는다).
  // 대화 전환은 스레드를 닫으므로 같은 경로로 정리된다. 폭 구간 전환은 root가 같아 유지된다.
  const threadRootId = state.threadRootId;
  useEffect(() => {
    if (threadRootId === null) return undefined;
    return () => attachmentDrafts.discard(threadRootId);
  }, [threadRootId, attachmentDrafts]);
  // FR-CONV-06: 채널이 삭제되면(본인 동작·다른 기기 WS 공용) 그 대화의 메인·스레드 초안과 첨부 초안을 버린다.
  // 스레드 초안 키는 root id뿐이라 대화별로 열거할 수 없다 — 받아 둔 그 대화의 메시지 id 전부 + 열린 스레드 root로 지운다.
  const discardConversationDrafts = useCallback(
    (conversationId: string) => {
      const keys = new Set([conversationId, ...messagesRef.current.filter((m) => m.conversationId === conversationId).map((m) => m.id)]);
      const open = threadRef.current;
      if (open.conversationId === conversationId && open.rootId !== null) keys.add(open.rootId);
      keys.forEach((key) => {
        drafts.delete(key);
        attachmentDrafts.discard(key);
      });
    },
    [drafts, attachmentDrafts],
  );
  useEffect(() => dataSource.onConversationDeleted?.(discardConversationDrafts), [dataSource, discardConversationDrafts]);
  const mainLink = useMemo(() => (spaceId === undefined ? undefined : messageLinkIn(spaceId, null)), [spaceId]);
  const threadLink = useMemo(
    () => (spaceId === undefined || state.threadRootId === null ? undefined : messageLinkIn(spaceId, state.threadRootId)),
    [spaceId, state.threadRootId],
  );
  // FR-BOT-11: 봇 추가·제거 성공 → 멤버 재조회(멤버 수·멘션 후보·컨트롤 상태가 같은 목록을 쓴다).
  const [memberRevision, bumpMembers] = useReducer((n: number) => n + 1, 0);
  // QA D1: 세션 중 비활성화(활성 목록에서 사라짐)도 같은 대화의 멤버를 다시 읽는다 — 두 카운터 모두 단조 증가라 합이 곧 재조회 신호.
  const conversationMembers = useConversationMembers(
    dataSource,
    space?.id ?? null,
    space !== undefined && space.left !== true,
    memberRevision + (snap.activeRevision ?? 0),
  );
  const mentionCandidates = conversationMembers.candidates;
  const manageBots = canManageChannelBots(snap.account, space) && dataSource.addBotToChannel !== undefined && dataSource.removeBotFromChannel !== undefined;
  const activeBots = useActiveBots(dataSource, manageBots);
  const memberIds = useMemo(() => new Set((mentionCandidates ?? []).map((c) => c.id)), [mentionCandidates]);
  const botControl: BotChannelControlProps | undefined =
    // 멤버 조회 실패를 「봇 미참여」로 읽지 않는다 — 2xx로 확인한 목록일 때만 보인다(Codex L3 P2).
    !manageBots || space === undefined || !conversationMembers.confirmed
      ? undefined
      : {
          bots: activeBots,
          memberIds,
          onAdd: async (botId) => {
            const res = (await dataSource.addBotToChannel?.(space.id, botId)) ?? { ok: false, status: 403 };
            if (res.ok) bumpMembers();
            return res;
          },
          onRemove: async (botId) => {
            const res = (await dataSource.removeBotFromChannel?.(space.id, botId)) ?? { ok: false, status: 403 };
            if (res.ok) bumpMembers();
            return res;
          },
        };
  // 로딩 중 훅이 매번 새 []를 돌려줘도 같은 undefined가 되게 — memo(MessageItem)·MessageBody useMemo를 깨지 않는다.
  const mentionNames = useMemo(
    () => (mentionCandidates === undefined || mentionCandidates.length === 0 ? undefined : mentionCandidates.map((c) => c.displayName)),
    [mentionCandidates],
  );
  const membership: MembershipProps | undefined =
    space === undefined || !dataSource.joinChannel
      ? undefined
      : {
          ...(dataSource.leaveChannel ? { onLeave: () => dataSource.leaveChannel?.(space.id) ?? Promise.resolve({ ok: false, status: 403 } as const) } : {}),
          onRejoin: () => rejoin(space.id),
          ...(mentionCandidates === undefined
            ? {}
            : { mentions: { candidates: mentionCandidates, ...(snap.account === undefined ? {} : { selfId: snap.account.id }) } }),
        };
  // FR-CONV-06: owner·채널(나간 채널 포함)만 「채널 삭제…」. 성공 → 초안 폐기 → 사이드바 다음 채널(없으면 이전, 없으면 빈 상태).
  const deletion: HeaderDelete | undefined =
    space === undefined || space.kind !== 'channel' || snap.account?.role !== 'owner' || dataSource.deleteChannel === undefined
      ? undefined
      : {
          channelId: space.id,
          channelName: space.name,
          onDelete: async () => {
            const id = space.id;
            // 이동 순서는 요청 **전** 사이드바 채널 순서로 잡는다 — await 중 WS 삭제·forgetConversation이 id를 먼저 지울 수 있다(agy r2).
            const order = spacesRef.current.filter((s) => s.kind === 'channel').map((s) => s.id);
            const res = (await dataSource.deleteChannel?.(id)) ?? ({ ok: false, status: 403 } as const);
            if (!res.ok) return res;
            // 초안 폐기는 onConversationDeleted 알림이 한다(WS 경로와 같은 helper). 알림이 없는 구현이면 여기서 직접.
            if (dataSource.onConversationDeleted === undefined) discardConversationDrafts(id);
            // await 뒤에는 최신 선택·목록으로 판정한다 — 늦은 응답 중 다른 채널로 옮겼으면 이동하지 않는다(agy).
            if (selectedId.current === id) {
              const next = nextChannelAfterDelete(order, id, spacesRef.current);
              focusAfterDelete.current = true;
              bumpFocus();
              dispatch(next === undefined ? { type: 'route', conversationId: null } : { type: 'select-space', conversationId: next.id });
            }
            return res;
          },
        };
  /** 대화 제안 후보 = 사이드바 표시 순서(폴더 → 「채널」 → 「대화」, §2-22) — Ctrl+Alt+↑/↓와 같은 순서. */
  const searchSpaces = useMemo(() => {
    const folders = dataSource.sidebarFolders !== undefined && snap.sidebarFolders?.status === 'ready' ? snap.sidebarFolders.folders : [];
    const byId = new Map(snap.spaces.filter((s) => s.left !== true).map((s) => [s.id, s]));
    return cycleOrder(snap.spaces, folders, null).all.flatMap((id) => byId.get(id) ?? []);
  }, [dataSource.sidebarFolders, snap.spaces, snap.sidebarFolders]);
  /** 대화 제안 선택(★D13): `/search` 기록 항목을 그 대화 경로로 바꾼다(「뒤로」 = 검색 전 화면). 주소가 먼저 같아져 주소 동기화 effect는 push하지 않는다. */
  const pickSearchSpace = (conversationId: string) => {
    if (history !== undefined && settings === 'search') history.replace(formatRoute({ kind: 'conversation', conversationId }));
    goTo(conversationId);
  };
  /** 사이드바 「진행 현황」 행·레이어 「전체 보기」 → `/status`(STF1 h1). */
  const openStatus = () => {
    openedFromSaved.current = null;
    statusOpened.current = null;
    statusChipOrigin.current = null;
    setSettings('status');
  };
  /** compact 대화 머리 칩 → `/status`(같은 경로) + 출처 대화 기억(§2-24-21 「뒤로」). */
  const openStatusFromChip = () => {
    const origin = state.conversationId;
    openStatus();
    statusChipOrigin.current = origin;
  };
  /** 이동 링크 다섯 칸 — 사이드바와 compact 하단 바가 같은 데이터·여는 동작을 쓴다. */
  const navLinkProps: NavLinksProps = {
    spaces: snap.spaces,
    ...(savedApi === undefined
      ? {}
      : {
          onOpenSaved: () => {
            openedFromSaved.current = null;
            // 이동 링크로 새로 들어오면 헤더 h1(§2-16-9) — 뒤로가기 복원 대상은 지운다.
            savedOpened.current = null;
            setSettings('saved');
          },
          savedCurrent: settings === 'saved',
        }),
    ...(unreadsApi === undefined
      ? {}
      : {
          onOpenUnreads: () => {
            openedFromSaved.current = null;
            unreadsOpened.current = null;
            unreadsOpenedGroup.current = null;
            setSettings('unreads');
            // 열린 대화를 닫아 배경 구독으로 돌린다 — 그 대화 새 글도 목록 재조회로 unread 수에 반영(§2-18-4).
            dispatch({ type: 'route', conversationId: null });
          },
          unreadsCurrent: settings === 'unreads',
        }),
    ...(remindersApi === undefined
      ? {}
      : {
          onOpenReminders: () => {
            openedFromSaved.current = null;
            remindersOpened.current = null;
            setSettings('reminders');
          },
          remindersCurrent: settings === 'reminders',
        }),
    ...(dataSource.refreshStatusBoards === undefined
      ? {}
      : {
          onOpenStatus: openStatus,
          statusCurrent: settings === 'status',
          statusSummary: snap.statusBoards?.boards === undefined || snap.statusBoards.boards.length === 0 ? null : statusSummary,
        }),
    ...(searchSession === null ? {} : { onOpenSearch: openSearch, searchCurrent: settings === 'search' }),
  };
  /**
   * 하단 바에서 누른 이동(UI_STATES §2-16-4): 열린 공간 패널을 닫고 그 화면으로. 탭 → 탭은 replace라 기록이 쌓이지 않는다 —
   * 주소가 먼저 같아져 주소 동기화 effect는 push하지 않는다. 지금 칸을 다시 누르면 기록 없이 목록을 맨 위로.
   */
  const fromBar = (kind: TabKind, open: () => void) => () => {
    if (panel === null && settings === kind) {
      shell.current?.querySelector('.saved-body, .search-page-body')?.scrollTo?.({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      if (kind === 'search') bumpSearchFocus();
      return;
    }
    if (isTab(settings)) history?.replace(formatRoute({ kind }));
    statusChipOrigin.current = null;
    // 「검색」은 지금 화면을 출처로 기록한다 — 패널을 닫기 전에 연다.
    open();
    setPanel(null);
  };
  const barCurrent = (kind: TabKind) => panel === null && settings === kind;
  const barProps = (): NavLinksProps => {
    const { onOpenSearch, onOpenSaved, onOpenUnreads, onOpenReminders, onOpenStatus } = navLinkProps;
    return {
      ...navLinkProps,
      ...(onOpenSearch && { onOpenSearch: fromBar('search', onOpenSearch), searchCurrent: barCurrent('search') }),
      ...(onOpenSaved && { onOpenSaved: fromBar('saved', onOpenSaved), savedCurrent: barCurrent('saved') }),
      ...(onOpenUnreads && { onOpenUnreads: fromBar('unreads', onOpenUnreads), unreadsCurrent: barCurrent('unreads') }),
      ...(onOpenReminders && { onOpenReminders: fromBar('reminders', onOpenReminders), remindersCurrent: barCurrent('reminders') }),
      ...(onOpenStatus && { onOpenStatus: fromBar('status', onOpenStatus), statusCurrent: barCurrent('status') }),
    };
  };
  const sidebarWith = (selectedId: string | null) => (
    <Sidebar
      {...navLinkProps}
      {...(dataSource.sidebarFolders === undefined || snap.sidebarFolders === undefined
        ? {}
        : { folders: snap.sidebarFolders, folderApi: dataSource.sidebarFolders, announce: setAnnouncement })}
      selectedId={selectedId}
      collapsed={collapsed}
      {...(!statusLayerAllowed || statusLayer.hidden || dataSource.refreshStatusBoards === undefined
        ? {}
        : {
            statusLayer: (
              <StatusBoardLayer
                view={snap.statusBoards ?? { boards: undefined, error: null }}
                refresh={() => dataSource.refreshStatusBoards?.() ?? Promise.resolve()}
                spaces={(snap.listState ?? 'ready') === 'ready' ? snap.spaces : []}
                expanded={statusLayer.expanded}
                onExpandedChange={statusLayer.setExpanded}
                onHide={statusLayer.hide}
                onViewAll={openStatus}
                onOpen={(href) => {
                  openedFromSaved.current = null;
                  if (history?.navigate !== undefined) {
                    history.navigate(href);
                    return;
                  }
                  const route = parseRoute(new URL(href, 'https://app.invalid').pathname);
                  if (route.kind !== 'conversation') return;
                  setSettings(null);
                  dispatch({ type: 'select-space', conversationId: route.conversationId });
                }}
              />
            ),
          })}
      compact={bp === 'compact'}
      onSelect={(id) => {
        openedFromSaved.current = null;
        setSettings(null);
        // compact는 선택 뒤 사이드바가 화면에서 사라진다 → F4 규칙으로 포커스를 옮긴다(BODY 유실 방지).
        // 자동 접힘(스레드)도 선택이 스레드를 닫아 레일 플라이아웃이 펼친 목록으로 바뀐다 → 같은 F4(RAIL-FLY-AC-06).
        // 그 밖의 wide·medium은 사이드바가 남으므로 키보드 탐색 중인 포커스를 빼앗지 않는다.
        if (bp === 'compact' || autoCollapsed) {
          focusComposer.current = true;
          bumpFocus();
        }
        dispatch({ type: 'select-space', conversationId: id });
      }}
      {...(snap.account === undefined ? {} : { account: snap.account })}
      {...(snap.listState === undefined ? {} : { listState: snap.listState })}
      {...(dataSource.discoverChannels && dataSource.joinChannel ? { onBrowseChannels: () => setPanel('browse') } : {})}
      {...(dataSource.listMembers && dataSource.startDm ? { onStartDm: () => setPanel('dm') } : {})}
      {...(dataSource.createChannel ? { onCreateChannel: () => setPanel('create') } : {})}
      {...(dataSource.reload ? { onRetryList: () => dataSource.reload?.() } : {})}
      {...(split.toggleNav === undefined ? {} : { onToggleCollapse: split.toggleNav })}
      {...(dataSource.joinChannel ? { onRejoin: rejoin } : {})}
      {...(preferenceSections.length > 0 ? { onOpenPreferences: () => setOverlay('preferences') } : {})}
    />
  );
  const sidebar = sidebarWith(isTab(settings) ? null : state.conversationId);
  const spacePanel = panel !== null && (
    <SpacePanel
      kind={panel}
      breakpoint={bp}
      dataSource={dataSource}
      selfId={snap.account?.id}
      onClose={() => setPanel(null)}
      onDone={goTo}
    />
  );
  /**
   * compact 검색 머리 「뒤로」(search2-back): 진입 직전 화면으로 replace — 기록을 거슬러 가지 않는다(history.back 금지).
   * 주소가 먼저 같아져 주소 동기화 effect는 push하지 않는다. 출처 없음·사라진 대화 = 「공간」 + 「검색」 내비 포커스.
   */
  const backFromSearch = () => {
    const origin = searchEntryOrigin.current;
    searchEntryOrigin.current = null;
    if (origin !== null && origin.kind === 'conversation' && snap.spaces.some((s) => s.id === origin.conversationId && s.left !== true)) {
      const path = formatRoute({ kind: 'conversation', conversationId: origin.conversationId });
      history?.replace(origin.threadRootId === null ? path : withThread(path, origin.threadRootId));
      setSettings(null);
      dispatch({ type: 'select-space', conversationId: origin.conversationId });
      // SF11: 대화 진입 포커스(F4 작성기, 터치는 제목)를 그대로 쓴다. 스레드 출처는 ThreadPanel 마운트 포커스가 우선이고,
      // 원문이 그사이 사라져 패널이 열리지 않으면 F4가 받는다(s2-fix P2-2).
      if (origin.threadRootId !== null) dispatch({ type: 'open-thread', rootId: origin.threadRootId });
      focusComposer.current = true;
      bumpFocus();
      return;
    }
    if (origin !== null && origin.kind !== 'conversation') {
      // 목록 화면은 기존 진입 포커스(h1) — 방금 연 항목 복원은 그 목록에서 연 대화의 「뒤로」 경로에서만.
      if (origin.kind === 'saved') savedOpened.current = null;
      else if (origin.kind === 'unreads') unreadsOpened.current = null;
      else if (origin.kind === 'status') statusOpened.current = null;
      else remindersOpened.current = null;
      history?.replace(formatRoute({ kind: origin.kind }));
      setSettings(origin.kind);
      return;
    }
    sidebarFocus.current = { conversationId: null, search: true };
    history?.replace(formatRoute({ kind: 'root' }));
    setSettings(null);
    dispatch({ type: 'route', conversationId: null });
  };
  const searchScreen = settings === 'search' && searchSession !== null && (
    <main className="conversation-pane saved-pane search-pane">
      <SearchResults
        session={searchSession}
        spaces={snap.spaces}
        input={{ spaces: searchSpaces, titleOf: spaceTitle, onSearch: runSearch, onPickSpace: pickSearchSpace }}
        {...(dataSource.searchAuthor === undefined ? {} : { authorOf: dataSource.searchAuthor.bind(dataSource) })}
        {...(snap.account === undefined ? {} : { me: snap.account })}
        {...(dataSource.listMembers === undefined ? {} : { listMembers: dataSource.listMembers.bind(dataSource) })}
        onFocusInput={openSearch}
        onOpen={(href) => {
          const url = new URL(href, 'https://app.invalid');
          const route = parseRoute(url.pathname);
          openedFromSaved.current = route.kind === 'conversation' ? route.conversationId : null;
          openedFromScreen.current = 'search';
          if (history?.navigate !== undefined) {
            history.navigate(href);
            return;
          }
          if (route.kind !== 'conversation') return;
          setSettings(null);
          dispatch({ type: 'select-space', conversationId: route.conversationId });
          const thread = parseThreadParam(url.search);
          if (thread !== null) dispatch({ type: 'open-thread', rootId: thread });
        }}
        {...(bp === 'compact'
          ? {
              onBack: backFromSearch,
            }
          : {})}
      />
    </main>
  );
  const savedScreen = settings === 'saved' && savedApi !== undefined && (
    <main className="conversation-pane saved-pane">
      <SavedItems
        load={savedApi.load}
        unsave={savedApi.unsave}
        {...(snap.savedIds === undefined ? {} : { savedIds: snap.savedIds })}
        connection={snap.connection}
        announce={setAnnouncement}
        restoreFocusId={savedOpened.current}
        spaces={snap.spaces}
        {...(snap.listState === undefined ? {} : { listState: snap.listState })}
        messages={snap.messages}
        onOpen={(href, messageId) => {
          savedOpened.current = messageId;
          const opened = parseRoute(new URL(href, 'https://app.invalid').pathname);
          openedFromSaved.current = opened.kind === 'conversation' ? opened.conversationId : null;
          openedFromScreen.current = 'saved';
          if (history?.navigate !== undefined) {
            history.navigate(href);
            return;
          }
          const url = new URL(href, 'https://app.invalid');
          const route = parseRoute(url.pathname);
          if (route.kind !== 'conversation') return;
          setSettings(null);
          dispatch({ type: 'select-space', conversationId: route.conversationId });
          const thread = parseThreadParam(url.search);
          if (thread !== null) dispatch({ type: 'open-thread', rootId: thread });
        }}
        {...(bp === 'compact'
          ? {
              onBack: () => {
                sidebarFocus.current = { conversationId: null };
                setSettings(null);
                dispatch({ type: 'route', conversationId: null });
              },
            }
          : {})}
      />
    </main>
  );
  const unreadsScreen = settings === 'unreads' && unreadsApi !== undefined && (
    <main className="conversation-pane saved-pane">
      <UnreadsScreen
        spaces={snap.spaces}
        {...(snap.listState === undefined ? {} : { listState: snap.listState })}
        messages={snap.messages}
        connection={snap.connection}
        loader={unreadsApi.loader}
        {...(snap.unreadsRevision === undefined ? {} : { revision: snap.unreadsRevision })}
        {...(snap.unreadsEpoch === undefined ? {} : { epoch: snap.unreadsEpoch })}
        markRead={unreadsApi.markRead}
        announce={setAnnouncement}
        {...(dataSource.reload ? { onRetryList: () => dataSource.reload?.() } : {})}
        restoreFocusId={unreadsOpened.current}
        restoreGroup={unreadsOpenedGroup.current}
        onOpenGroup={(group) => {
          unreadsOpenedGroup.current = group;
        }}
        onOpen={(href, messageId) => {
          unreadsOpened.current = messageId;
          const url = new URL(href, 'https://app.invalid');
          const route = parseRoute(url.pathname);
          openedFromSaved.current = route.kind === 'conversation' ? route.conversationId : null;
          openedFromScreen.current = 'unreads';
          if (history?.navigate !== undefined) {
            history.navigate(href);
            return;
          }
          if (route.kind !== 'conversation') return;
          setSettings(null);
          dispatch({ type: 'select-space', conversationId: route.conversationId });
          const thread = parseThreadParam(url.search);
          if (thread !== null) dispatch({ type: 'open-thread', rootId: thread });
        }}
        {...(bp === 'compact'
          ? {
              onBack: () => {
                sidebarFocus.current = { conversationId: null };
                setSettings(null);
                dispatch({ type: 'route', conversationId: null });
              },
            }
          : {})}
      />
    </main>
  );
  const remindersScreen = settings === 'reminders' && remindersApi !== undefined && (
    <main className="conversation-pane saved-pane">
      <Reminders
        entries={snap.reminderEntries}
        {...(snap.reminderDroppedConversations === undefined ? {} : { droppedConversations: snap.reminderDroppedConversations })}
        refresh={remindersApi.refresh}
        onSet={remindersApi.set}
        onClear={remindersApi.clear}
        {...(snap.reminderInFlight === undefined ? {} : { inFlight: snap.reminderInFlight })}
        connection={snap.connection}
        announce={setAnnouncement}
        restoreFocusId={remindersOpened.current}
        {...((snap.listState ?? 'ready') === 'ready' ? { spaces: snap.spaces } : {})}
        messages={snap.messages}
        onOpen={(href, messageId) => {
          remindersOpened.current = messageId;
          const url = new URL(href, 'https://app.invalid');
          const route = parseRoute(url.pathname);
          openedFromSaved.current = route.kind === 'conversation' ? route.conversationId : null;
          openedFromScreen.current = 'reminders';
          if (history?.navigate !== undefined) {
            history.navigate(href);
            return;
          }
          if (route.kind !== 'conversation') return;
          setSettings(null);
          dispatch({ type: 'select-space', conversationId: route.conversationId });
          const thread = parseThreadParam(url.search);
          if (thread !== null) dispatch({ type: 'open-thread', rootId: thread });
        }}
        {...(bp === 'compact'
          ? {
              onBack: () => {
                sidebarFocus.current = { conversationId: null };
                setSettings(null);
                dispatch({ type: 'route', conversationId: null });
              },
            }
          : {})}
      />
    </main>
  );
  const refreshStatusBoards = dataSource.refreshStatusBoards;
  const statusScreen = settings === 'status' && refreshStatusBoards !== undefined && (
    <main className="conversation-pane saved-pane">
      <StatusBoardScreen
        view={snap.statusBoards ?? { boards: undefined, error: null }}
        refresh={() => refreshStatusBoards.call(dataSource)}
        spaces={(snap.listState ?? 'ready') === 'ready' ? snap.spaces : []}
        restoreFocus={statusOpened.current}
        display={statusDisplay}
        onDisplayChange={setStatusDisplay}
        {...(dataSource.dismissStatusItem === undefined
          ? {}
          : { onDismiss: (botUserId: string, itemId: string) => dataSource.dismissStatusItem?.(botUserId, itemId) ?? Promise.resolve({ ok: false, status: 'network' } as const) })}
        onFocusLane={bp === 'compact' || touchFirst ? undefined : dataSource.focusStatusItem?.bind(dataSource)}
        onOpen={(href, key) => {
          statusOpened.current = key;
          statusChipOrigin.current = null;
          const url = new URL(href, 'https://app.invalid');
          const route = parseRoute(url.pathname);
          openedFromSaved.current = route.kind === 'conversation' ? route.conversationId : null;
          openedFromScreen.current = 'status';
          if (history?.navigate !== undefined) {
            history.navigate(href);
            return;
          }
          if (route.kind !== 'conversation') return;
          setSettings(null);
          dispatch({ type: 'select-space', conversationId: route.conversationId });
        }}
        {...(bp === 'compact'
          ? {
              onBack: () => {
                // §2-24-21: 대화 머리 칩으로 들어왔으면 그 대화로 replace(검색 출처 복귀와 같은 방식 — 대화 진입 포커스).
                const origin = statusChipOrigin.current;
                statusChipOrigin.current = null;
                if (origin !== null && snap.spaces.some((s) => s.id === origin && s.left !== true)) {
                  history?.replace(formatRoute({ kind: 'conversation', conversationId: origin }));
                  setSettings(null);
                  dispatch({ type: 'select-space', conversationId: origin });
                  focusComposer.current = true;
                  bumpFocus();
                  return;
                }
                // §2-24-9: 「공간」으로 replace(기록 push 0) + 「진행 현황」 행 포커스.
                sidebarFocus.current = { conversationId: null, status: true };
                history?.replace(formatRoute({ kind: 'root' }));
                setSettings(null);
                dispatch({ type: 'route', conversationId: null });
              },
            }
          : {})}
      />
    </main>
  );
  const memberAdmin = settings !== null && settings !== 'saved' && settings !== 'unreads' && settings !== 'reminders' && settings !== 'search' && settings !== 'status' && (
    <div className="member-admin-screen">
      {bp === 'compact' && (
        <button type="button" className="screen-close" aria-label={DIALOG_CLOSE_LABEL} title={DIALOG_CLOSE_LABEL} onClick={() => setSettings(null)}>
          <CloseIcon />
        </button>
      )}
      {settings === 'members' ? <MemberAdmin account={snap.account} {...memberApi} /> : <SessionList {...sessionApi} />}
    </div>
  );
  // 이미지·문서 업로드(W-22): 본문 작성기와 스레드 답글 작성기가 같은 대상 대화(지금 대화)로 올린다.
  const upload: UploadFn | undefined =
    space === undefined || dataSource.uploadAttachment === undefined
      ? undefined
      : (file: File, options?: UploadAttachmentOptions) =>
          dataSource.uploadAttachment?.(space.id, file, options) ?? Promise.resolve({ ok: false as const, status: 'network' as const });
  // T7 콜드 창 앱 안 가장자리 스와이프 뒤로: 홈 화면 앱·compact·시스템 뒤로 항목 없음, 스레드 또는 대화 화면만(설정·패널·오버레이·목록은 0).
  const edgeBackScreen = standalone && bp === 'compact' && !canSystemBack && overlay === null && settings === null && panel === null && !missingShown;
  const inShell = (selector: string) => () => shell.current?.querySelector<HTMLElement>(`:scope > ${selector}`) ?? null;
  const underlayFor = (id: string): EdgeUnderlay => ({
    show: () => setEdgeUnderlayOf(id),
    hide: () => setEdgeUnderlayOf(null),
    layer: inShell('.edge-underlay'),
    scrim: inShell('.edge-underlay-scrim'),
  });
  const swipeCloseThread = () => {
    closedBySwipe.current = true;
    closeThread();
  };
  // 저장·새 글 등 목록에서 연 대화의 「뒤로」는 공간 목록이 아니다 — 그때는 하층 없음.
  const backToList = space !== undefined && state.threadRootId === null && openedFromSaved.current !== space.id;
  useEdgeSwipeBack(
    !edgeBackScreen
      ? null
      : threadOpen
        ? { key: `thread:${root.id}`, surface: inShell('.thread-panel'), onBack: swipeCloseThread, underlay: underlayFor(root.id) }
        : space !== undefined
          ? { key: `conv:${space.id}`, surface: inShell('main.conversation-pane'), onBack: backFromConversation, ...(backToList ? { underlay: underlayFor(space.id) } : {}) }
          : null,
  );
  /** `displayOnly` = 스와이프 하층(T7): 읽음 보고·이전 페이지 요청·열린 스레드 강조 없음. */
  const paneWith = (displayOnly: boolean, landOnRoot: string | null) => space && (
    <ConversationPane
      space={space}
      {...(landOnRoot === null ? {} : { landOnRoot })}
      {...(bp === 'compact' && dataSource.refreshStatusBoards !== undefined && settings !== 'status' && (snap.statusBoards?.boards?.length ?? 0) > 0 && statusSummary.open > 0
        ? { statusChip: <StatusBoardHeaderChip summary={statusSummary} onOpen={openStatusFromChip} cap={BADGE_CAP} /> }
        : {})}
      notice={
        <>
          {/* 스레드 대상 안내는 스레드가 닫혀 있을 때만 대화 화면에(열려 있으면 패널이 그린다). */}
          {anchorNoticeEl(false)}
          {!threadOpen && anchorNoticeEl(true)}
        </>
      }
      roots={snap.messages.filter((m) => m.conversationId === space.id && m.rootId === undefined)}
      breakpoint={bp}
      inert={(bp === 'medium' && threadOpen) || previewSplit}
      {...(dataSource.sidebarFolders === undefined || snap.sidebarFolders?.status !== 'ready'
        ? {}
        : { folderMove: { folders: snap.sidebarFolders.folders, api: dataSource.sidebarFolders, announce: setAnnouncement } })}
      drafts={drafts}
      attachmentDrafts={attachmentDrafts}
      onBack={backFromConversation}
      onReply={(id) => dispatch({ type: 'open-thread', rootId: id })}
      onSend={(body, mentionUserIds, attachmentIds) => dataSource.send({ conversationId: space.id }, body, mentionUserIds, attachmentIds)}
      {...(upload === undefined ? {} : { onUpload: upload })}
      onRetry={retry}
      onDiscard={discard}
      itemActions={{
        ...messageActions,
        onOpenThread: (id) => dispatch({ type: 'open-thread', rootId: id }),
        threadHolding: snap.connection === 'catching-up',
        ...(mainLink === undefined ? {} : { messageLink: mainLink }),
      }}
      {...(membership === undefined ? {} : { membership })}
      {...(botControl === undefined ? {} : { botControl })}
      entering={enteringThread || pendingBody}
      {...(displayOnly ? {} : { onSeen: (seq: number) => dataSource.markRead?.(space.id, null, seq, ...(awaitingRoot === null ? [] : [awaitingRoot])) })}
      {...(bp === 'wide' && threadOpen ? { onCloseThread: closeThread } : {})}
      {...(threadOpen && state.threadRootId !== null && !displayOnly ? { openThreadRootId: state.threadRootId } : {})}
      holding={snap.connection === 'catching-up'}
      historyReady={historyReady}
      {...(snap.olderHistory?.conversationId === space.id ? { olderHistory: snap.olderHistory } : {})}
      {...(dataSource.loadOlder === undefined || displayOnly ? {} : { onLoadOlder: () => dataSource.loadOlder?.(space.id) })}
      {...(dataSource.reachOlder === undefined || displayOnly ? {} : { onReachOlder: reachFor(space.id, highlighted) })}
      offline={snap.connection === 'offline'}
      {...(bp === 'compact' ? {} : { onShortcuts: () => setOverlay('shortcuts') })}
      {...(space.bot === true && pushEnv !== null && dataSource.push ? { onNotifications: () => setOverlay('notifications') } : {})}
      {...(mentionNames === undefined ? {} : { mentionNames })}
      {...(snap.account === undefined ? {} : { selfName: snap.account.displayName })}
      {...(deletion === undefined ? {} : { deletion })}
    />
  );
  // 직전 커밋에 스레드 화면이 보였고 같은 대화에서 닫혔을 때만 착지를 맞춘다 — 버튼·Esc·뒤로 가기·스와이프가 모두 같다. 본문 링크로 옮긴 것은 닫기가 아니다.
  const closedThread = state.threadRootId === null && !pendingBody && shownThread.current?.conversationId === state.conversationId ? shownThread.current.rootId : null;
  const pane = paneWith(false, closedThread);
  // T7 앱 안 스와이프 하층: 끌리는 화면 뒤 형제로 둔다(앞에 두면 셸의 첫 일치 조회가 하층을 잡는다). 설치 카드는 standalone에 없어 뺀다.
  const underlayScreen = !edgeBackScreen || edgeUnderlayOf === null ? null : threadOpen ? edgeUnderlayOf === root.id && paneWith(true, root.id) : edgeUnderlayOf === space?.id && sidebarWith(null);
  const edgeUnderlay = underlayScreen && (
    <>
      <div className="edge-underlay" inert aria-hidden="true">
        {underlayScreen}
      </div>
      <div className="edge-underlay-scrim" aria-hidden="true" />
    </>
  );
  const missing = missingShown && (
    <MissingConversation
      breakpoint={bp}
      // 숨은 `?thread=`가 복원돼 있어도 한 번에 목록으로(`back`은 스레드부터 닫는다 — Codex r1 P2).
      onBack={() => dispatch({ type: 'route', conversationId: null })}
      {...(dataSource.discoverChannels && dataSource.joinChannel ? { onBrowseChannels: () => setPanel('browse') } : {})}
    />
  );
  const thread = threadOpen && space && root && (
    <ThreadPanel
      variant={bp}
      root={root}
      replies={snap.messages.filter((m) => m.rootId === root.id)}
      onClose={closeThread}
      onSend={(body, mentionUserIds, attachmentIds) => dataSource.send({ conversationId: space.id, rootId: root.id }, body, mentionUserIds, attachmentIds)}
      attachmentDrafts={attachmentDrafts}
      {...(upload === undefined ? {} : { onUpload: upload })}
      announce={setAnnouncement}
      drafts={drafts}
      onRetry={retry}
      onDiscard={discard}
      messageActions={threadLink === undefined ? messageActions : { ...messageActions, messageLink: threadLink }}
      onSeen={(seq) => dataSource.markRead?.(space.id, root.id, seq)}
      spaceTitle={space.name}
      notice={anchorNoticeEl(true)}
      holdBottom={pendingThreadRoot === root.id}
      {...(composerLocked(space) ? { composerNotice: COMPOSER_COPY.inactivePeer } : {})}
      {...(mentionNames === undefined ? {} : { mentionNames })}
      {...(mentionCandidates === undefined
        ? {}
        : { mentions: { candidates: mentionCandidates, ...(snap.account === undefined ? {} : { selfId: snap.account.id }) }, mentionScope: space.kind })}
      mentionsSelf={(m) => mentionsSelfOf(m, snap.account?.displayName, snap.account?.id, mentionNames)}
    />
  );
  // 시안 04: compact 공간 목록 위 설치 안내 카드(standalone·미지원이면 InstallCard가 렌더하지 않음).
  const compactScreen = (bp === 'compact' && spacePanel) || searchScreen || savedScreen || unreadsScreen || remindersScreen || statusScreen || memberAdmin || thread || pane || missing || (
    <>
      <InstallCard mode={installPrompt.mode} onInstall={() => void installPrompt.install()} />
      {sidebar}
    </>
  );

  // 하단 바(UI_STATES §2-16-4)는 화면과 따로 셸에 1개 — 화면이 바뀌어도 같은 요소다. 하층(.edge-underlay)에는 그리지 않는다.
  const tabBar = bp === 'compact' && <TabBar {...barProps()} />;

  // 문서 미리보기·이미지 뷰어 열림은 구간 분기 위 소유자가 가진다 — 회전으로 메시지 패널이 다시 마운트돼도 유지(UI_STATES §2-21·§2-21-12, docprev-rotate·docprev-zoom-fix1).
  return (
    <VoiceEngineContext.Provider value={voiceEngine}>
    <DocumentPreviewHost requestSnapshot={requestSnapshot} splitSlot={previewSplitSlot} onOpenChange={setPreviewOpen}>
    <ImagePreviewHost presenceOf={imagePresence}>
    <div
      ref={shell}
      className="app-shell"
      data-layout={bp}
      data-sidebar={collapsed ? 'collapsed' : 'expanded'}
      data-thread={threadOpen && !members ? 'open' : 'closed'}
      data-split={bp === 'wide' ? 'on' : undefined}
      data-doc-preview={previewSplit ? 'split' : undefined}
      onKeyDown={onKeyDown}
    >
      <ConnectionBanner state={snap.connection} />
      {bp === 'compact' ? compactScreen : (
        <>
          {sidebar}
          {split.navSplitter}
          {searchScreen || savedScreen || unreadsScreen || remindersScreen || statusScreen || memberAdmin || pane || missing}
          {!members && thread && split.threadSplitter}
          <div ref={setPreviewSlot} className="doc-preview-slot" />
          {!members && thread}
          {spacePanel}
          {overlay === 'shortcuts' && <ShortcutsDialog onClose={() => setOverlay(null)} />}
        </>
      )}
      {edgeUnderlay}
      {/* 알림 설정은 compact(iPhone 홈 화면 앱)에서도 연다 — 위 오버레이 묶음은 compact에서 그리지 않는다. */}
      {overlay === 'notifications' && pushEnv !== null && dataSource.push && (
        <PushDialog env={pushEnv} server={dataSource.push} onClose={() => setOverlay(null)} />
      )}
      {/* 환경설정도 compact에서 연다(「환경설정」 버튼은 compact 공간 목록 하단에도 있다). */}
      {overlay === 'preferences' && preferenceSections.length > 0 && (
        <PreferencesDialog sections={preferenceSections} onClose={() => setOverlay(null)} />
      )}
      {tabBar}
      <div className="visually-hidden" aria-live="polite">
        <span key={announcement.seq}>{announcement.text}</span>
      </div>
    </div>
    </ImagePreviewHost>
    </DocumentPreviewHost>
    </VoiceEngineContext.Provider>
  );
}
