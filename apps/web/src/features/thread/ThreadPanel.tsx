import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { COMPOSER_COPY, THREAD_EMPTY_TEXT, THREAD_MUTE_COPY, THREAD_SUMMARY_COPY } from '../../ui/copy.js';
import { ThreadMuteButton } from '../thread-mute/index.js';
import { prefersNoAutoKeyboard } from '../../ui/no-auto-keyboard.js';
import { useTouchActions } from '../../ui/touch-actions.js';
import { Composer, ComposerNotice, MessageItem, lastServerSeq, scrolledToBottom, useFocusOnLock, usePinBottom, withDiscardFocus, THREAD_DISCARD_FOCUS, type AttachmentDraftStore, type DraftStore, type MessageItemData, type MessageItemProps, type UploadFn } from '../conversation';

export type ThreadVariant = 'wide' | 'medium' | 'compact';

export interface ThreadPanelProps {
  readonly variant: ThreadVariant;
  readonly root: MessageItemData;
  readonly replies: readonly MessageItemData[];
  readonly onClose: () => void;
  readonly onSend: (body: string, mentionUserIds?: readonly string[], attachmentIds?: readonly string[]) => void;
  /** 이미지·문서 첨부 업로드(W-22). 있을 때만 답글 작성기에 첨부 버튼·칩·붙여넣기를 붙인다(대상 대화는 호출자가 묶는다). */
  readonly onUpload?: UploadFn;
  /** 첨부 초안 저장소(칩·진행 중 업로드). 키는 글 초안과 같은 스레드 root id — 본문 작성기(대화 id)와 섞이지 않는다. */
  readonly attachmentDrafts?: AttachmentDraftStore;
  /** StatusRegion(CMP-16) 안내. */
  readonly announce: (text: string) => void;
  /** 대상별 초안 저장소(디자인 §7-3 초안 규칙). 키는 스레드 root id. */
  readonly drafts?: DraftStore;
  /** 실패 답글 「다시 시도」·「삭제」(client_message_id). */
  readonly onRetry?: (clientMessageId: string) => void;
  readonly onDiscard?: (clientMessageId: string) => void;
  /** 본인 메시지 수정·삭제(W-10i). 원문·답글 모두 같은 규칙. */
  readonly messageActions?: Pick<MessageItemProps, 'selfId' | 'onEdit' | 'onDelete' | 'messageLink' | 'onReact' | 'reactionNameOf' | 'reactDisabled' | 'announce' | 'savedIds' | 'onSave' | 'saveDisabled' | 'mutedThreadIds' | 'onThreadMute' | 'threadMuteDisabled' | 'threadMutePending' | 'reminders' | 'onSetReminder' | 'onClearReminder' | 'reminderDisabled' | 'reminderPending'>;
  /** FR-SYNC-03: 패널이 맨 아래(마지막 답글이 보임)일 때 그 답글 seq를 알린다. 답글이 없으면 부르지 않는다(본문 열기 ≠ 답글 읽음). */
  readonly onSeen?: (seq: number) => void;
  /** 헤더 보조 줄 「채널 · 답글 n」의 채널 이름(시안 01·06). 없으면 「답글 n」만. */
  readonly spaceTitle?: string;
  /** 본문 `@이름` 토큰 근거(대화 멤버 이름) — 대화 목록과 같은 소스(Codex r2 P2). */
  readonly mentionNames?: readonly string[];
  /** 「나를 멘션」 판정 — 대화 목록과 같은 규칙. */
  readonly mentionsSelf?: (message: MessageItemData) => boolean;
  /** 헤더 아래 안내(알림 탭 대상 없음 등, W-23b). */
  readonly notice?: ReactNode;
  /** 있으면 답글 작성기 대신 이 안내를 둔다(G-52 비활성 상대 DM). 원문·답글 읽기는 그대로. */
  readonly composerNotice?: string;
  /** 알림 탭 앵커가 이 스레드를 처리하는 동안 true — 맨 아래 이동·읽음 보고를 멈춘다(FR-SYNC-03 실제 열람). */
  readonly holdBottom?: boolean;
  /** 답글 작성기 멘션 후보·본인 id — 본문 작성기와 같은 값(없으면 멘션 버튼·`@` 후보 없음). */
  readonly mentions?: ComponentProps<typeof Composer>['mentions'];
  readonly mentionScope?: 'channel' | 'dm';
}

/** 디자인 §7-3: wide 작성기에 입력이 있으면 1.5초 안에 Esc 2회로 닫는다. */
export const DOUBLE_ESC_WINDOW_MS = 1500;
export const DOUBLE_ESC_HINT = '닫으려면 Esc를 한 번 더 누르세요';

function variantProps(variant: ThreadVariant) {
  if (variant === 'medium') return { role: 'dialog', 'aria-modal': true } as const;
  return {};
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]';

/** 지금 Tab으로 갈 수 있는 요소(전송 버튼 disabled가 바뀌므로 매번 조회). */
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0);
}

/** medium 오버레이 포커스 트랩: 끝에서 Tab → 처음, 처음에서 Shift+Tab → 끝(디자인 §7-3). 처리하면 true. */
function trapTab(root: HTMLElement, shiftKey: boolean): boolean {
  const items = focusables(root);
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return false;
  const active = document.activeElement;
  const inside = active instanceof HTMLElement && items.includes(active);
  if (shiftKey && (!inside || active === first)) {
    last.focus();
    return true;
  }
  if (!shiftKey && (!inside || active === last)) {
    first.focus();
    return true;
  }
  return false;
}

/** CMP-13 ThreadPanel — wide `aside` / medium `role="dialog"` 오버레이 / compact 화면(디자인 §7-2, UI_STATES §2-7). */
export function ThreadPanel({ variant, root, replies, onClose, onSend, onUpload, attachmentDrafts, announce, drafts, onRetry, onDiscard, messageActions, onSeen, spaceTitle, mentionNames, mentionsSelf, notice, composerNotice, holdBottom = false, mentions, mentionScope }: ThreadPanelProps) {
  const timePlacement: 'inline' | 'below' = variant === 'compact' ? 'below' : 'inline';
  // 터치 우선 기기는 폭과 무관하게 액션 시트(UI_STATES §2-15-2).
  const touchActions = useTouchActions();
  const actionMode: 'toolbar' | 'sheet' = touchActions || variant === 'compact' ? 'sheet' : 'toolbar';
  const locked = composerNotice !== undefined;
  const container = useRef<HTMLElement>(null);
  // a11y-focus-order: 실패 답글을 지우면 포커스를 스레드 작성기 → 안내 → 닫기 순으로.
  const discard = withDiscardFocus(container, onDiscard, THREAD_DISCARD_FOCUS);
  const actions = {
    timePlacement,
    actionMode,
    retryLocked: locked,
    ...(onRetry === undefined ? {} : { onRetry }),
    ...(discard === undefined ? {} : { onDiscard: discard }),
    ...(mentionNames === undefined ? {} : { mentionNames }),
    ...messageActions,
  };
  // 끄기 항목은 원문(최상위)에만 — 답글에는 메뉴·시트 항목을 만들지 않는다(§2-19-1).
  const { onThreadMute, ...replyActions } = actions;
  const selfMention = (m: MessageItemData) => mentionsSelf?.(m) === true;
  /** 헤더 토글 실패·끊김 안내(§2-19-5 `role="alert"`). 같은 문구도 seq로 다시 만들어 매번 읽힌다. */
  const [muteNote, setMuteNote] = useState<{ readonly text: string; readonly seq: number } | null>(null);
  useEffect(() => setMuteNote(null), [root.id]);
  // 원문이 삭제된 스레드는 버튼 없음(서버 404, §2-19-1).
  const showMute = onThreadMute !== undefined && root.deleted !== true && root.pending === undefined;
  const muted = messageActions?.mutedThreadIds?.has(root.id) === true;
  const muteButton = showMute && (
    <ThreadMuteButton
      rootId={root.id}
      mutedIds={messageActions?.mutedThreadIds}
      onToggle={onThreadMute}
      disabled={messageActions?.threadMuteDisabled === true}
      inFlight={messageActions?.threadMutePending?.has(root.id) === true}
      announce={announce}
      note={(text) => setMuteNote((prev) => ({ text, seq: (prev?.seq ?? 0) + 1 }))}
    />
  );
  const lastEsc = useRef(0);
  const lastReply = lastServerSeq(replies);
  const reportSeen = () => {
    const el = container.current;
    if (!holdBottom && el !== null && lastReply !== undefined && scrolledToBottom(el)) onSeen?.(lastReply);
  };
  useEffect(reportSeen);
  // CMP-06과 같은 하단 고정(UI_STATES §2-7): 열기·스레드 전환 → 맨 아래(최근 답글), 이후 맨 아래일 때만 새 답글을 따라간다.
  // 레이아웃 effect라 위 reportSeen(일반 effect)보다 먼저 맨 아래로 옮긴다 — 열자마자 마지막 답글이 보이면 읽음.
  // 알림 탭으로 특정 답글에 들어온 동안(holdBottom)은 그 답글 위치가 우선 — 맨 아래 이동·읽음 보고를 하지 않는다.
  const pinScroll = usePinBottom(container, root.id, holdBottom);
  const onScroll = () => {
    pinScroll();
    reportSeen();
  };

  useEffect(() => {
    // 작성기가 없으면(G-52) 닫기 버튼으로 — medium 오버레이에서 포커스가 inert 본문에 남지 않게.
    const el = container.current;
    if (prefersNoAutoKeyboard()) {
      // 터치 기기: 입력란 focus는 가상 키보드를 띄운다 — 제목(tabIndex=-1)으로, 없으면 닫기.
      (el?.querySelector<HTMLElement>('.thread-title') ?? el?.querySelector<HTMLElement>('.thread-close'))?.focus({ preventScroll: true });
      return;
    }
    (el?.querySelector('textarea') ?? el?.querySelector<HTMLElement>('.thread-close'))?.focus();
  }, [root.id]);

  // 열린 스레드에서 작성기가 안내로 바뀌면(403 뒤 비활성 확인) 지워진 입력란의 포커스를 닫기 버튼으로(Codex r2 P2).
  useFocusOnLock(locked, container, () => container.current?.querySelector<HTMLElement>('.thread-close'));

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented) return;
    // portal(삭제 확인 Dialog 등)에서 React 트리로 전파된 키는 처리하지 않는다(Codex r1 P2).
    if (!(e.target instanceof Node) || container.current?.contains(e.target) !== true) return;
    // 디자인 §7-4 순위 1: 조합 중에는 앱이 어떤 키도 처리하지 않는다.
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'Tab' && variant === 'medium' && container.current !== null) {
      if (trapTab(container.current, e.shiftKey)) e.preventDefault();
      return;
    }
    if (e.key !== 'Escape') return;
    const target = e.target as HTMLElement;
    const typed = target instanceof HTMLTextAreaElement && target.value !== '';
    e.preventDefault();
    if (variant !== 'wide' || !typed) {
      onClose();
      return;
    }
    const now = Date.now();
    if (now - lastEsc.current <= DOUBLE_ESC_WINDOW_MS) {
      lastEsc.current = 0;
      onClose();
      return;
    }
    lastEsc.current = now;
    announce(DOUBLE_ESC_HINT);
  };

  const Tag = variant === 'wide' ? 'aside' : 'section';
  // 헤더 수는 서버 확정 답글만(메인 칩 `replyCount`와 일치) — 대기·실패 로컬 항목은 목록에만 보인다.
  const replyCount = THREAD_SUMMARY_COPY.replies(replies.filter((r) => r.pending === undefined).length);
  const subtitle = spaceTitle === undefined ? replyCount : `${spaceTitle} · ${replyCount}`;
  // R4 시안: wide·medium은 X 아이콘 버튼(접근 이름 「닫기」 그대로), compact는 글자 「뒤로」 유지.
  const closeButton =
    variant === 'compact' ? (
      <button type="button" className="btn btn-secondary thread-close" onClick={onClose}>
        뒤로
      </button>
    ) : (
      <button type="button" className="thread-close thread-close-icon" aria-label="닫기" title="닫기" onClick={onClose}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
          <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
    );
  return (
    <Tag
      ref={container}
      className={`thread-panel thread-${variant}`}
      aria-label="스레드"
      {...variantProps(variant)}
      onKeyDown={onKeyDown}
      onScroll={onScroll}
    >
      {/* 시안 01·06: 「스레드」 + 「채널 · 답글 n」 보조 + 닫기(compact는 왼쪽 「뒤로」). */}
      <div className="thread-header">
        {variant === 'compact' && closeButton}
        <div className="thread-heading">
          <h2 className="thread-title" tabIndex={-1}>
            스레드
          </h2>
          <p className="thread-subtitle">
            <span className="thread-subtitle-text">{subtitle}</span>
            {showMute && muted && <span className="thread-mute-mark">{` · ${THREAD_MUTE_COPY.mutedMark}`}</span>}
          </p>
        </div>
        {variant === 'compact' ? (
          muteButton
        ) : (
          <div className="thread-header-actions">
            {muteButton}
            {closeButton}
          </div>
        )}
      </div>
      {muteNote !== null && (
        <p key={muteNote.seq} className="thread-mute-note" role="alert">
          {muteNote.text}
        </p>
      )}
      {notice}
      <ul className="thread-root">
        {/* 원문이 바뀌면 다시 마운트 — 편집·삭제 확인 상태가 다른 메시지로 이어지지 않게(Codex r1 P1). */}
        <MessageItem key={root.id} message={root} {...actions} mentionsSelf={selfMention(root)} />
      </ul>
      {replies.length === 0 ? (
        <p className="thread-empty">{THREAD_EMPTY_TEXT}</p>
      ) : (
        <ul className="thread-replies">
          {replies.map((r) => (
            <MessageItem key={r.id} message={r} {...replyActions} mentionsSelf={selfMention(r)} />
          ))}
        </ul>
      )}
      {/* 하단 도크: 불투명 래퍼가 작성기 둘레까지 덮어 스크롤되는 답글이 비치지 않게(메인 [data-composer='main']과 같은 패턴). */}
      <div data-composer="thread">
        {composerNotice !== undefined ? (
          <ComposerNotice text={composerNotice} />
        ) : (
          <Composer
            key={root.id}
            label={COMPOSER_COPY.replyLabel}
            placeholder={COMPOSER_COPY.replyPlaceholder}
            showHint={variant !== 'compact'}
            onSend={onSend}
            {...(mentions === undefined ? {} : { mentions, ...(mentionScope === undefined ? {} : { mentionScope }) })}
            {...(drafts === undefined ? {} : { draft: { store: drafts, key: root.id } })}
            {...(onUpload === undefined ? {} : { onUpload })}
            {...(attachmentDrafts === undefined ? {} : { attachmentDraft: { store: attachmentDrafts, key: root.id } })}
          />
        )}
      </div>
    </Tag>
  );
}
