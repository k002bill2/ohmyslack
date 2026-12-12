import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Dialog } from '../../ui/Dialog.js';
import { LONG_PRESS_MS, MOVE_TOLERANCE_PX } from '../../ui/touch-actions.js';
import { QUICK_REACTIONS } from '../../../../../packages/shared/src/index.js';
import { CANCEL_LABEL, MESSAGE_ACTION_COPY, MESSAGE_MENU_COPY, REACTION_COPY } from '../../ui/copy.js';
import { SmilePlusIcon } from './MessageItemReactions.js';
import { ReactionPicker } from './ReactionPicker.js';
import { isMine, type Reactions } from './reactions.js';

/** compact 시트의 반응(§2-15-5): 맨 위 빠른 반응 행 + 같은 Dialog 안 선택기 화면 전환. */
export interface MessageSheetReactions {
  readonly shown: Reactions;
  readonly selfId: string | undefined;
  readonly disabled: boolean;
  readonly view: 'actions' | 'picker';
  readonly onView: (view: 'actions' | 'picker') => void;
  readonly onPick: (emoji: string) => void;
}
import { CONVERSATION_DESIGN_COPY } from '../../ui/copy.js';

/** 시트 항목 — 고른 뒤 시트를 먼저 닫고(언마운트) 소유자가 동작을 적용한다(Dialog 중첩 금지). */
export type MessageSheetAction = 'save' | 'thread-mute' | 'remind' | 'remindChange' | 'remindClear' | 'reply' | 'copy-text' | 'copy-link' | 'edit' | 'delete';

export interface MessageActionSheetProps {
  readonly author: string;
  /** 미리보기 — 일반 텍스트(HTML 해석 없음), CSS line-clamp로 2줄. */
  readonly body: string;
  readonly canReply: boolean;
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  /** 새 시안 Mobile-Actions: 텍스트 복사·메시지 링크 복사. 없으면 false. */
  readonly canCopyText?: boolean;
  readonly canCopyLink?: boolean;
  readonly onSelect: (action: MessageSheetAction) => void;
  readonly onClose: () => void;
  /** 있으면 반응 행·선택기 화면(canReact). */
  readonly reactions?: MessageSheetReactions;
  /** 있으면 `.msg-sheet-items` 첫 항목 「저장」/「저장 취소」(UI_STATES §2-16-2). */
  readonly save?: { readonly label: string; readonly ariaDisabled: boolean };
  /** 있으면 「저장」 다음 「스레드 알림 끄기/켜기」(UI_STATES §2-19-2). */
  readonly threadMute?: { readonly label: string; readonly ariaDisabled: boolean };
  /** 있으면 「스레드 알림 끄기/켜기」 다음 나중에 알림 항목들(U §2-20-2 — 메뉴와 같은 순서). */
  readonly reminder?: readonly { readonly key: 'remind' | 'remindChange' | 'remindClear'; readonly label: string; readonly ariaDisabled: boolean }[];
}

/**
 * 시안 08 / UI_STATES §3 「메시지 액션」 compact 액션 시트. 공통 Dialog(포커스 트랩·Esc·트리거 복귀)를
 * MessageItemDelete와 같은 portal로 body에 — 앱 전체가 inert가 된다. 추가 래퍼로 감싸지 않는다.
 */
export function MessageActionSheet({ author, body, canReply, canEdit, canDelete, canCopyText = false, canCopyLink = false, onSelect, onClose, reactions, save, threadMute, reminder }: MessageActionSheetProps) {
  const addButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const prevView = useRef(reactions?.view);
  useEffect(() => {
    // 선택기 → 「뒤로」면 포커스는 「반응 추가」(§2-15-5 3).
    if (prevView.current === 'picker' && reactions?.view === 'actions') addButton.current?.focus();
    prevView.current = reactions?.view;
  }, [reactions?.view]);
  if (reactions !== undefined && reactions.view === 'picker') {
    return createPortal(
      <Dialog title={REACTION_COPY.picker} onClose={onClose}>
        <div className="msg-action-sheet msg-sheet-picker">
          <button ref={backButton} type="button" className="msg-sheet-back" onClick={() => reactions.onView('actions')}>
            {REACTION_COPY.back}
          </button>
          <ReactionPicker variant="sheet" reactions={reactions.shown} selfId={reactions.selfId} onPick={reactions.onPick} />
        </div>
      </Dialog>,
      document.body,
    );
  }
  return createPortal(
    <Dialog title={CONVERSATION_DESIGN_COPY.messageActions} onClose={onClose}>
      <div className="msg-action-sheet">
        {reactions !== undefined && (
          <div className="msg-sheet-reactions">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="msg-sheet-reaction"
                aria-label={REACTION_COPY.quick(emoji)}
                aria-pressed={isMine(reactions.shown, emoji, reactions.selfId)}
                {...(reactions.disabled ? { 'aria-disabled': true } : {})}
                onClick={() => reactions.onPick(emoji)}
              >
                {emoji}
              </button>
            ))}
            <button
              ref={addButton}
              type="button"
              className="msg-sheet-reaction msg-sheet-reaction-add"
              aria-label={REACTION_COPY.add}
              {...(reactions.disabled ? { 'aria-disabled': true } : {})}
              onClick={() => {
                if (!reactions.disabled) reactions.onView('picker');
              }}
            >
              <SmilePlusIcon />
            </button>
          </div>
        )}
        <div className="msg-sheet-preview">
          <span className="msg-sheet-author">{author}</span>
          <p className="msg-sheet-body">{body}</p>
        </div>
        <div className="msg-sheet-items">
          {save !== undefined && (
            <button type="button" className="msg-sheet-item" {...(save.ariaDisabled ? { 'aria-disabled': true } : {})} onClick={() => onSelect('save')}>
              {save.label}
            </button>
          )}
          {threadMute !== undefined && (
            <button type="button" className="msg-sheet-item" {...(threadMute.ariaDisabled ? { 'aria-disabled': true } : {})} onClick={() => onSelect('thread-mute')}>
              {threadMute.label}
            </button>
          )}
          {reminder?.map((r) => (
            <button key={r.key} type="button" className="msg-sheet-item" {...(r.ariaDisabled ? { 'aria-disabled': true } : {})} onClick={() => onSelect(r.key)}>
              {r.label}
            </button>
          ))}
          {canReply && (
            <button type="button" className="msg-sheet-item" onClick={() => onSelect('reply')}>
              답글
            </button>
          )}
          {canCopyText && (
            <button type="button" className="msg-sheet-item" onClick={() => onSelect('copy-text')}>
              {MESSAGE_MENU_COPY.copyText}
            </button>
          )}
          {canCopyLink && (
            <button type="button" className="msg-sheet-item" onClick={() => onSelect('copy-link')}>
              {MESSAGE_MENU_COPY.copyLink}
            </button>
          )}
          {canEdit && (
            <button type="button" className="msg-sheet-item" onClick={() => onSelect('edit')}>
              {MESSAGE_ACTION_COPY.edit}
            </button>
          )}
          {canDelete && (
            <button type="button" className="msg-sheet-item msg-sheet-danger" onClick={() => onSelect('delete')}>
              {MESSAGE_ACTION_COPY.delete}
            </button>
          )}
          <button type="button" className="msg-sheet-item msg-sheet-cancel" onClick={onClose}>
            {CANCEL_LABEL}
          </button>
        </div>
      </div>
    </Dialog>,
    document.body,
  );
}

const IGNORE_TARGETS = 'a, button, textarea, input';

/**
 * 길게 누르기(~500ms). 손을 떼거나·취소·이탈·10px 넘게 움직이거나·스크롤하면 취소.
 * 시트가 열리면 앱이 inert라 pointerup이 안 올 수 있어 발화 시점에 정리까지 끝낸다.
 * `contextmenu`는 누르는 동안에만 막는다(텍스트 선택 방해 최소화).
 * 안쪽 링크·버튼·입력에서 시작한 누르기는 무시한다 — 단 핸들러를 단 요소 자신이 버튼이면(사이드바 행·폴더 머리) 그 버튼은 대상이다.
 * 발화한 누르기를 뗀 뒤 오는 클릭 한 번은 삼킨다(행 선택·폴더 토글이 함께 일어나지 않게).
 */
export function useLongPress(enabled: boolean, onFire: (at: { readonly x: number; readonly y: number }) => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const fired = useRef(false);
  const fire = useRef(onFire);
  fire.current = onFire;

  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    window.removeEventListener('scroll', cancel, true);
  }, []);

  useEffect(() => cancel, [cancel]);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    cancel();
    fired.current = false;
    if (!enabled || e.button !== 0 || e.isPrimary === false) return;
    // portal(삭제 확인 Dialog 등)의 합성 이벤트는 React 트리로 올라온다 — DOM상 항목 안에서 시작한 누르기만.
    if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
    const inner = e.target instanceof Element ? e.target.closest(IGNORE_TARGETS) : null;
    if (inner !== null && inner !== e.currentTarget) return;
    origin.current = { x: e.clientX, y: e.clientY };
    window.addEventListener('scroll', cancel, true);
    timer.current = setTimeout(() => {
      cancel();
      fired.current = true;
      fire.current(origin.current);
    }, LONG_PRESS_MS);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (timer.current === null) return;
    const dx = e.clientX - origin.current.x;
    const dy = e.clientY - origin.current.y;
    if (Math.hypot(dx, dy) > MOVE_TOLERANCE_PX) cancel();
  };

  const onContextMenu = (e: { preventDefault: () => void }) => {
    if (timer.current !== null) e.preventDefault();
  };

  const onClickCapture = (e: { preventDefault: () => void; stopPropagation: () => void }) => {
    if (!fired.current) return;
    fired.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  /** 키보드 활성화(Enter·Space)는 길게 누르기와 무관 — 남아 있는 삼키기를 푼다(시트가 열려 뗀 뒤 클릭이 오지 않은 경우). */
  const onKeyDownCapture = () => {
    fired.current = false;
  };

  return enabled
    ? { onPointerDown, onPointerMove, onPointerUp: cancel, onPointerCancel: cancel, onPointerLeave: cancel, onContextMenu, onClickCapture, onKeyDownCapture }
    : {};
}
