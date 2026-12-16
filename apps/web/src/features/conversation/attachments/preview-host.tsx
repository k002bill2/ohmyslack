import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { ATTACHMENT_COPY } from '../../../ui/copy.js';
import { DocumentPreview } from './DocumentPreview.js';
import { nearestComposer } from './use-document-download.js';
import type { RequestSnapshot } from './use-html-snapshot.js';

/**
 * 미리보기를 열 수 있는 문서 카드 한 장(등록 = 마운트). 같은 첨부가 본문·스레드에 동시에 보이면 카드가 둘이다.
 * `element`는 등록 시점의 카드 루트 — 구간 전환으로 카드가 다시 마운트되면 새 카드가 새 요소로 다시 등록한다.
 */
export interface PreviewCard {
  readonly attachmentId: string;
  readonly element: HTMLElement;
  /** 카드를 만료 자리표시자로 바꾼다(뷰어가 만료로 끝남 — §2-21-3). */
  readonly markGone: () => void;
  readonly isExpired: () => boolean;
  readonly announce?: ((text: string) => void) | undefined;
}

export interface PreviewHostApi {
  readonly open: (attachment: AttachmentView, from: HTMLElement) => void;
  readonly register: (card: PreviewCard) => () => void;
}

/** 열린 뷰어 — 첨부와, 연 카드가 있던 메시지 항목·영역(작성기 `data-composer` 값). 요소 참조는 두지 않는다(구간 전환 뒤 끊긴다). */
interface Opened {
  readonly attachment: AttachmentView;
  readonly messageId: string | null;
  readonly region: string | null;
  readonly seq: number;
}

const PreviewHostContext = createContext<PreviewHostApi | null>(null);

export function usePreviewHost(): PreviewHostApi | null {
  return useContext(PreviewHostContext);
}

export function useRequiredPreviewHost(): PreviewHostApi {
  const host = useContext(PreviewHostContext);
  if (host === null) throw new Error('문서 카드는 DocumentPreviewHost 안에서만 렌더한다');
  return host;
}

export function regionOf(el: HTMLElement): string | null {
  return nearestComposer(el)?.closest('[data-composer]')?.getAttribute('data-composer') ?? null;
}

/** 연 영역(`region`) 안의 메시지 항목만 찾는다 — 본문·스레드 패널에 같은 `data-message-id`가 둘이어도 연 쪽 기준. */
export function findItem(messageId: string, region: string | null): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>('[data-message-id]')].find((el) => el.dataset.messageId === messageId && regionOf(el) === region) ?? null;
}

/** 항목째 없을 때의 포커스 자리: 연 영역의 지금 작성기 → 없으면 보이는(inert 아닌) 아무 작성기. */
export function fallbackComposer(region: string | null): HTMLElement | null {
  const boxes = [...document.querySelectorAll<HTMLElement>('[data-composer] textarea')].filter((el) => el.closest('[inert]') === null);
  return boxes.find((el) => el.closest('[data-composer]')?.getAttribute('data-composer') === region) ?? boxes[0] ?? null;
}

/**
 * 뷰어가 닫힌 뒤 포커스(QA4 P1). Dialog 정리가 배경 `inert`를 풀기 전의 `focus()`는 실브라우저가 무시하므로 정리가 끝난 뒤(마이크로태스크)
 * 옮기고, 그때도 inert면 다음 프레임에 1번 더 본다. `preventScroll`: 「닫기」를 포인터로 눌렀을 때만 — 스레드 스크롤 위치를 그대로 둔다(키보드 닫기는 보이는 포커스를 위해 스크롤 포함). 그 사이 다른 곳에 포커스가 잡혔으면(`body` 아님) 건드리지 않는다.
 * `overrideFrom`(D2): WebKit은 탭한 `<button>`에 포커스를 주지 않아 `Dialog`가 열 때의 `activeElement`(포커스 가능한 조상, 예: 메시지 항목)를 트리거로 기록해 닫을 때 거기로 돌려놓는다.
 * `Dialog` 정리(flushSync 안에서 끝남)보다 나중인 이 마이크로태스크에서, 포커스가 연 카드(`overrideFrom`)의 조상에 있으면 `target`(카드 미리보기 버튼 또는 만료·삭제 때 작성기)으로 덮어쓴다 — `Dialog` 뒤에 실행되므로 경쟁 없음.
 */
export function focusWhenReleased(target: HTMLElement, preventScroll = false, overrideFrom: HTMLElement | null = null) {
  const options: FocusOptions | undefined = preventScroll ? { preventScroll: true } : undefined;
  const settled = () => document.activeElement === null || document.activeElement === document.body || (overrideFrom !== null && document.activeElement !== target && document.activeElement.contains(overrideFrom));
  const ready = () => target.isConnected && target.closest('[inert]') === null && settled();
  queueMicrotask(() => {
    if (ready()) target.focus(options);
    else requestAnimationFrame(() => ready() && target.focus(options));
  });
}

/**
 * CMP-42 뷰어 소유자(UI_STATES §2-21 구간 전환 유지, docprev-rotate). 열린 첨부를 카드가 아니라 이 소유자가 들고 `DocumentPreview`를 그린다 —
 * 레이아웃 구간 전환(휴대폰 회전)으로 메시지 패널·카드가 다시 마운트돼도 뷰어(보기 방식·보기 크기 포함)는 그대로다. 카드는 열기 요청과 등록만 한다.
 * 닫힘 규칙(§2-21-3):
 * - 사용자 닫기: Dialog가 트리거(연 카드 버튼)로 돌려보낸다. 트리거가 구간 전환으로 사라졌으면 같은 첨부의 지금 카드 버튼(연 영역 우선) → 작성기.
 *   만료로 끝났거나 카드가 이미 만료면 카드를 자리표시자로 바꾸고 그 영역 작성기로.
 * - 열린 첨부의 마지막 카드가 사라지면 같은 커밋의 재마운트(구간 전환)를 기다린 뒤(마이크로태스크) 판정한다 — 다시 등록됐으면 유지,
 *   메시지 항목(`[data-message-id]`)이 남았으면 원격 삭제(닫고 작성기 + G-61 1번), 항목째 없으면(목록 재구성·대화 전환) 조용히 닫는다.
 * - 로그아웃은 셸(이 소유자)째 내려가 닫힌다. 소유자가 없는 곳(단독 카드)에서는 카드가 자기 소유자를 둔다(`DocumentAttachment`).
 * `requestSnapshot`(셸이 데이터 경계에서 넘김): 좁은 화면 HTML 「전체 보기」 스냅샷 요청. 없으면(단독 카드) 그 기능 0.
 */
export function DocumentPreviewHost({
  children,
  requestSnapshot,
  splitSlot = null,
  onOpenChange,
}: {
  readonly children: ReactNode;
  readonly requestSnapshot?: RequestSnapshot | undefined;
  /** 분할 자리(셸 안 슬롯, UI_STATES §2-21 A′) — 셸이 wide·스레드 열림일 때만 넘긴다. 없으면 모달. */
  readonly splitSlot?: HTMLElement | null;
  /** 열림 여부 — 열고 닫는 같은 커밋에 알린다(셸이 덮인 영역 inert를 뷰어와 함께 걸고 푼다). */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const [opened, setOpenedState] = useState<Opened | null>(null);
  const openedRef = useRef<Opened | null>(null);
  openedRef.current = opened;
  const openChange = useRef(onOpenChange);
  openChange.current = onOpenChange;
  const setOpened = (next: Opened | null) => {
    setOpenedState(next);
    openChange.current?.(next !== null);
  };
  const cards = useRef<ReadonlySet<PreviewCard>>(new Set());
  const seq = useRef(0);
  const cardsFor = (id: string) => [...cards.current].filter((c) => c.attachmentId === id && c.element.isConnected);
  const api = useMemo<PreviewHostApi>(
    () => ({
      open: (attachment, from) => {
        seq.current += 1;
        setOpened({ attachment, messageId: from.closest<HTMLElement>('[data-message-id]')?.dataset.messageId ?? null, region: regionOf(from), seq: seq.current });
      },
      register: (card) => {
        cards.current = new Set([...cards.current, card]);
        return () => {
          cards.current = new Set([...cards.current].filter((c) => c !== card));
          const current = openedRef.current;
          if (current === null || current.attachment.id !== card.attachmentId) return;
          queueMicrotask(() => {
            if (openedRef.current?.seq !== current.seq || [...cards.current].some((c) => c.attachmentId === card.attachmentId && c.element.isConnected)) return;
            flushSync(() => setOpened(null));
            const item = current.messageId === null ? null : findItem(current.messageId, current.region);
            if (item === null) {
              const fallback = fallbackComposer(current.region);
              if (fallback !== null) focusWhenReleased(fallback);
              return;
            }
            const composer = nearestComposer(item);
            if (composer !== null) focusWhenReleased(composer, false, item);
            card.announce?.(ATTACHMENT_COPY.expired);
          });
        };
      },
    }),
    [],
  );
  const close = (expired: boolean, pointer = false) => {
    const current = openedRef.current;
    if (current === null) return;
    const list = cardsFor(current.attachment.id);
    const gone = expired || list.some((c) => c.isExpired());
    const card = list.find((c) => regionOf(c.element) === current.region) ?? list[0];
    flushSync(() => {
      setOpened(null);
      if (gone) list.forEach((c) => c.markGone());
    });
    if (card === undefined) return;
    const target = gone ? nearestComposer(card.element) : (card.element.querySelector<HTMLElement>('.doc-preview-open') ?? nearestComposer(card.element));
    if (target !== null) focusWhenReleased(target, pointer && !gone, card.element);
  };
  return (
    <PreviewHostContext.Provider value={api}>
      {children}
      {opened !== null && <DocumentPreview key={opened.seq} attachment={opened.attachment} splitSlot={splitSlot} onClose={close} requestSnapshot={requestSnapshot} />}
    </PreviewHostContext.Provider>
  );
}
