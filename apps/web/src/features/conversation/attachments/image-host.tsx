import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { ATTACHMENT_COPY } from '../../../ui/copy.js';
import { ImageViewer } from './ImageViewer.js';
import { fallbackComposer, findItem, focusWhenReleased, regionOf } from './preview-host.js';
import { nearestComposer } from './use-document-download.js';

/** 이미지 카드 한 장(등록 = 마운트). 썸네일↔만료 자리표시자로 루트 요소가 바뀌면 새 요소로 다시 등록한다. */
export interface ImageCard {
  readonly attachmentId: string;
  readonly element: HTMLElement;
  /** 카드를 만료 자리표시자로 바꾼다. */
  readonly markGone: () => void;
  readonly announce?: ((text: string) => void) | undefined;
}

export interface ImageHostApi {
  readonly open: (attachment: AttachmentView, from: HTMLElement) => void;
  readonly register: (card: ImageCard) => () => void;
  /** 원본 로드 실패·「받기」 HEAD 404 — 뷰어가 이미 닫힌 뒤 늦게 와도 부른다(P3-1). */
  readonly gone: (attachmentId: string) => void;
}

interface Opened {
  readonly attachment: AttachmentView;
  readonly messageId: string | null;
  readonly region: string | null;
  readonly seq: number;
}

/**
 * 열린 첨부가 데이터상 어떤 상태인가(QA P3): `live` = 지금 대화에 메시지·첨부가 남아 있음(카드가 화면에 없어도 — compact에서 스레드가 화면을 차지하는 등),
 * `removed` = 메시지는 지금 대화에 있지만 삭제·첨부 제거·만료, `absent` = 지금 대화에 메시지가 없음(대화 전환·목록 재구성).
 */
export type AttachmentPresence = 'live' | 'removed' | 'absent';
export type PresenceOf = (messageId: string, attachmentId: string) => AttachmentPresence;

interface PresenceMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly deleted?: boolean | undefined;
  readonly attachments?: readonly Pick<AttachmentView, 'id' | 'expired'>[] | undefined;
}

export function attachmentPresence(messages: readonly PresenceMessage[], conversationId: string | null, messageId: string, attachmentId: string): AttachmentPresence {
  const message = messages.find((m) => m.id === messageId && m.conversationId === conversationId);
  if (message === undefined) return 'absent';
  const live = message.deleted !== true && (message.attachments ?? []).some((a) => a.id === attachmentId && !a.expired);
  return live ? 'live' : 'removed';
}

const ImageHostContext = createContext<ImageHostApi | null>(null);

export function useImageHost(): ImageHostApi | null {
  return useContext(ImageHostContext);
}

export function useRequiredImageHost(): ImageHostApi {
  const host = useContext(ImageHostContext);
  if (host === null) throw new Error('이미지 카드는 ImagePreviewHost 안에서만 렌더한다');
  return host;
}

/**
 * 만료를 알게 됐을 때 포커스를 작성기로 옮겨도 되는가(P3-1): 포커스가 BODY·없음, 사라질 뷰어 안, 또는 그 첨부 카드(썸네일·자리표시자) 안일 때만.
 * 사용자가 다른 곳(사이드바 등)으로 옮긴 포커스는 그대로 둔다.
 */
function ownsFocus(cards: readonly ImageCard[], viewerOpen: boolean): boolean {
  const active = document.activeElement;
  if (active === null || active === document.body) return true;
  if (viewerOpen && active.closest('[role="dialog"]') !== null) return true;
  return cards.some((c) => c.element.contains(active));
}

/**
 * CMP-29 이미지 뷰어 소유자(UI_STATES §2-21-12, docprev-zoom-fix1 — 문서 뷰어 `DocumentPreviewHost`와 같은 패턴, 분할 없음·모달만).
 * 열린 첨부를 카드가 아니라 이 소유자가 들고 `ImageViewer`를 body 직속 portal로 그린다 — 휴대폰 회전 등 레이아웃 구간 전환으로
 * 메시지 패널·카드가 다시 마운트돼도 뷰어·배율이 그대로다. 닫힘 규칙은 §2-21-3과 같다:
 * - 사용자 닫기: Dialog가 트리거(연 썸네일)로 돌려보낸다. 트리거가 구간 전환으로 사라졌으면 같은 첨부의 지금 썸네일(연 영역 우선) → 작성기.
 * - 만료(`gone`): 같은 첨부 카드를 모두 자리표시자로, 뷰어가 열려 있으면 닫고, 포커스가 사라질 자리에 있었을 때만 작성기 → 자리표시자.
 * - 열린 첨부의 마지막 카드가 사라지면 같은 커밋의 재마운트를 기다린 뒤 판정 — 다시 등록되면 유지, `presenceOf`(셸이 데이터 경계에서 넘김)가
 *   `live`면 카드가 화면에 없어도 유지(QA P3: compact에서 스레드가 본문 카드를 가림)하고 데이터가 바뀔 때 다시 판정한다.
 *   그 밖에는 연 영역에 메시지 항목이 남았거나 데이터상 `removed`면 원격 삭제(닫고 작성기 + G-61 1번), 항목째 없으면 조용히 닫고 연 영역 작성기 → 보이는 작성기.
 * - 카드가 없을 때 사용자 닫기: 연 영역 작성기 → 보이는 작성기(BODY 금지).
 */
export function ImagePreviewHost({ children, presenceOf }: { readonly children: ReactNode; readonly presenceOf?: PresenceOf | undefined }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const openedRef = useRef<Opened | null>(null);
  openedRef.current = opened;
  const presenceRef = useRef(presenceOf);
  presenceRef.current = presenceOf;
  const cards = useRef<ReadonlySet<ImageCard>>(new Set());
  /** 카드 0장인데 데이터상 `live`라 열어 둔 뷰어의 마지막 카드(낭독 경로) — 데이터가 바뀌면 다시 판정한다. */
  const hidden = useRef<ImageCard | null>(null);
  const seq = useRef(0);
  const { api, removed } = useMemo(() => {
    const cardsFor = (id: string) => [...cards.current].filter((c) => c.attachmentId === id && c.element.isConnected);
    const removed = (card: ImageCard, current: Opened) => {
      if (openedRef.current?.seq !== current.seq || cardsFor(card.attachmentId).length > 0) return;
      const presence = current.messageId === null || presenceRef.current === undefined ? null : presenceRef.current(current.messageId, current.attachment.id);
      if (presence === 'live') {
        hidden.current = card;
        return;
      }
      hidden.current = null;
      flushSync(() => setOpened(null));
      const item = current.messageId === null ? null : findItem(current.messageId, current.region);
      if (item === null) {
        const fallback = fallbackComposer(current.region);
        if (fallback !== null) focusWhenReleased(fallback);
        if (presence === 'removed') card.announce?.(ATTACHMENT_COPY.expired);
        return;
      }
      const composer = nearestComposer(item);
      if (composer !== null) focusWhenReleased(composer, false, item);
      card.announce?.(ATTACHMENT_COPY.expired);
    };
    const api: ImageHostApi = {
      open: (attachment, from) => {
        seq.current += 1;
        hidden.current = null;
        setOpened({ attachment, messageId: from.closest<HTMLElement>('[data-message-id]')?.dataset.messageId ?? null, region: regionOf(from), seq: seq.current });
      },
      register: (card) => {
        cards.current = new Set([...cards.current, card]);
        // 열린 첨부의 카드가 다시 보이면 카드 없는 동안의 재판정(hidden)은 끝 — 이후 판정은 이 카드의 언마운트 하나로만.
        if (openedRef.current?.attachment.id === card.attachmentId) hidden.current = null;
        return () => {
          cards.current = new Set([...cards.current].filter((c) => c !== card));
          const current = openedRef.current;
          if (current === null || current.attachment.id !== card.attachmentId) return;
          queueMicrotask(() => removed(card, current));
        };
      },
      gone: (id) => {
        const current = openedRef.current;
        const viewerOpen = current?.attachment.id === id;
        const list = cardsFor(id);
        // 열려 있으면 연 영역의 카드, 닫힌 뒤면 포커스를 가진 카드(본문·스레드에 같은 첨부가 둘일 때 — 2차 리뷰 P3-2), 없으면 첫 카드.
        const active = document.activeElement;
        const card = (viewerOpen ? list.find((c) => regionOf(c.element) === current.region) : list.find((c) => active !== null && c.element.contains(active))) ?? list[0];
        const owned = ownsFocus(list, viewerOpen);
        // 자리표시자로 바뀌면 카드 루트가 떨어져 나가므로 포커스 자리는 먼저 잡는다. WebKit 덮어쓰기 기준(overrideFrom)도 남는 부모(holder)로 —
        // 떨어진 썸네일 div는 트리거(메시지 항목)의 자손이 아니게 되어 포커스가 메시지 항목에 남는다(2차 리뷰 별건 메모).
        const composer = card === undefined ? null : nearestComposer(card.element);
        const holder = card?.element.parentElement ?? null;
        flushSync(() => {
          if (viewerOpen) setOpened(null);
          list.forEach((c) => c.markGone());
        });
        if (!owned) return;
        const target = composer ?? holder?.querySelector<HTMLElement>('.attachment-expired') ?? (current === null ? null : fallbackComposer(current.region));
        // 덮어쓰기 기준은 남는 자리표시자 — 이미 자리표시자에 포커스가 있던 경우(p.contains(p))와 WebKit 메시지 항목(조상) 둘 다 잡는다(리뷰 P3-A).
        const placeholder = holder?.querySelector<HTMLElement>('.attachment-expired') ?? null;
        if (target !== null) focusWhenReleased(target, false, placeholder ?? holder ?? card?.element ?? null);
      },
    };
    return { api, removed };
  }, []);
  // 카드 없이 열어 둔 뷰어: 데이터가 바뀔 때마다(원격 삭제·만료·대화 전환) 다시 판정한다.
  useEffect(() => {
    const card = hidden.current;
    const current = openedRef.current;
    if (card === null || current === null) return;
    queueMicrotask(() => removed(card, current));
  }, [presenceOf, removed]);
  const close = () => {
    const current = openedRef.current;
    if (current === null) return;
    const list = [...cards.current].filter((c) => c.attachmentId === current.attachment.id && c.element.isConnected);
    const card = list.find((c) => regionOf(c.element) === current.region) ?? list[0];
    hidden.current = null;
    flushSync(() => setOpened(null));
    if (card === undefined) {
      const fallback = fallbackComposer(current.region);
      if (fallback !== null) focusWhenReleased(fallback);
      return;
    }
    const target = card.element.querySelector<HTMLElement>('.attachment-image-open') ?? nearestComposer(card.element);
    if (target !== null) focusWhenReleased(target, false, card.element);
  };
  return (
    <ImageHostContext.Provider value={api}>
      {children}
      {/* body 직속 portal — Dialog가 backdrop 형제(앱 전체)를 inert로 만든다(Codex r1 P2, DeleteMessageDialog와 같은 구조). */}
      {opened !== null && createPortal(<ImageViewer key={opened.seq} attachment={opened.attachment} onClose={close} onGone={() => api.gone(opened.attachment.id)} />, document.body)}
    </ImageHostContext.Provider>
  );
}
