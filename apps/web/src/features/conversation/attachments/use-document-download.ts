import { useRef, type MouseEvent } from 'react';
import { ATTACHMENT_FILENAME_FALLBACK_STEM, type AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { ATTACHMENT_COPY, documentDownloadName, documentOpenName } from '../../../ui/copy.js';
import { attachmentUrl } from './attachment-url.js';
import { isAttachmentGone } from './expiry-check.js';
import { documentFormat } from './file-kinds.js';
import { useShareDownload, type ShareDownloadState } from './use-share-download.js';

/**
 * 「받기」 클릭 처리: 기본 동작을 잠시 막고 HEAD로 만료를 확인한 뒤, 만료면 `onGone`, 아니면 같은 링크를 다시 눌러
 * 원래 링크 동작(다운로드)을 그대로 진행한다. 보조키·가운데 버튼 클릭은 확인 없이 브라우저에 맡긴다.
 */
function useExpiryCheckedClick(href: string, onGone: () => void) {
  const passThrough = useRef(false);
  const checking = useRef(false);
  return (e: MouseEvent<HTMLAnchorElement>) => {
    if (passThrough.current) {
      passThrough.current = false;
      return;
    }
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (checking.current) return;
    checking.current = true;
    const link = e.currentTarget;
    void isAttachmentGone(href).then((gone) => {
      checking.current = false;
      if (gone) {
        onGone();
        return;
      }
      if (!link.isConnected) return;
      passThrough.current = true;
      link.click();
    });
  };
}

/** 「받기」 접근 이름(G-62 + G-176 받는 중 · G-177 열기 · G-178 실패). */
export function downloadLabel(state: ShareDownloadState, filename: string, kind: string, size: string, macros: boolean): string {
  if (state === 'ready') return documentOpenName(filename, kind, size, macros);
  const base = documentDownloadName(filename, kind, size, macros);
  if (state === 'fetching') return `${base}, ${ATTACHMENT_COPY.downloading}`;
  if (state === 'failed') return `${base}, ${ATTACHMENT_COPY.downloadFailed}`;
  return base;
}

/**
 * 문서 「받기」 링크 동작(카드·미리보기 머리·「원본 받기」 공용, UI_STATES §2-13): HEAD 만료 확인 + 홈 화면 앱 공유 경로.
 * 만료·삭제를 알게 되면 `onGone`. `shareName`: 공유 File 이름을 호출자가 정할 때(이미지 「받기」 — 문서는 생략).
 */
export function useDocumentDownload(attachment: AttachmentView, onGone: () => void, shareName?: string) {
  const href = attachmentUrl(attachment.id);
  const onExpiryClick = useExpiryCheckedClick(href, onGone);
  const format = documentFormat(attachment.mime, attachment.filename);
  // 공유 File 이름: 서버 저장 이름(항상 확장자 있음). 이름이 없으면 대체 줄기 + 형식 확장자(서버 finalizeFilename과 같은 모양).
  const name = shareName ?? attachment.filename ?? (format === null ? ATTACHMENT_FILENAME_FALLBACK_STEM : `${ATTACHMENT_FILENAME_FALLBACK_STEM}.${format.ext}`);
  const share = useShareDownload(href, name, attachment.mime, onGone);
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (share.handle(e)) return;
    onExpiryClick(e);
  };
  return { href, onClick, shareState: share.state };
}

/** 뷰어를 닫은 뒤 만료로 사라진 트리거 대신 같은 영역 작성기 입력란(UI_STATES §2-21-3 만료 행): 가장 가까운 `[data-composer]` 조상 범위. */
export function focusNearestComposer(from: HTMLElement): void {
  nearestComposer(from)?.focus();
}

/** `from`에서 가장 가까운 `[data-composer]` 조상 범위의 작성기 입력란(없으면 null). */
export function nearestComposer(from: HTMLElement): HTMLElement | null {
  for (let el = from.parentElement; el !== null; el = el.parentElement) {
    const input = el.querySelector<HTMLElement>('[data-composer] textarea');
    if (input !== null) return input;
  }
  return null;
}
