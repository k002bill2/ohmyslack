import { useRef, useState, type MouseEvent } from 'react';
import { ATTACHMENT_FILENAME_FALLBACK_STEM, type AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { ATTACHMENT_COPY, documentDownloadName, documentOpenName } from '../../../ui/copy.js';
import { attachmentUrl } from './attachment-url.js';
import { formatBytes } from './composer-upload.js';
import { isAttachmentGone } from './expiry-check.js';
import { documentFormat, documentKindLabel } from './file-kinds.js';
import { FileKindTile } from './FileKindTile.js';
import { FileName } from './FileName.js';
import { useShareDownload, type ShareDownloadState } from './use-share-download.js';

/** Lucide `download` 형태(장식). */
function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <path d="m7 10 5 5 5-5M12 15V3" />
      </g>
    </svg>
  );
}

/**
 * CMP-32 DocumentAttachment — 메시지 안 문서·텍스트 카드(UI_STATES §2-13, COPY_GAPS G-59–G-62).
 * [형식 타일(장식)] [파일명 / 「{형식} · {크기}」(+「매크로 포함」)] [「받기」 아이콘 링크 — 글자는 스크린리더 전용].
 * 「받기」는 일반 `<a download>` 링크(서버 `Content-Disposition: attachment`) — 바이트를 JS로 받지 않는다(UI-D5, B7).
 * 단, 누를 때 `HEAD`로 만료만 먼저 확인한다(QA iPhone r2 W3 — 화면을 연 뒤 만료되면 오류 JSON이 파일로 내려오던 문제).
 * 사람·봇 문서가 같은 DOM이다(UI-D9). 만료면 「받기」·크기 없이 자리표시자만.
 * 서버는 사람 다운로드의 문서·텍스트를 octet-stream으로 보내 창 안에서 열리지 않게 하지만(실기 r3), iOS 홈 화면 앱은 그 다운로드 화면이
 * 앱 창 전체를 차지하고 돌아오면 페이지가 다시 로드된다(Jarvis 실기 프로브 2026-12-07). 그래서 홈 화면 앱(standalone)에서
 * 파일 공유가 되면 같은 URL을 메모리로 받아 공유 시트로 연다(`useShareDownload`, UI_STATES §2-13 「받기 · 홈 화면 앱 공유」, TRD §6-1-1 (6)).
 */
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

/**
 * 공유 경로 메타 줄 텍스트(G-177 다시 눌러 열기 · G-178 실패). 받는 중은 보이는 문구 없음(G-176).
 * `role="status"` 요소는 항상 두고 텍스트만 바꾼다 — 문구와 함께 새로 마운트된 live region은 읽히지 않을 수 있다(WAI-ARIA live region).
 */
function ShareStatus({ state }: { readonly state: ShareDownloadState }) {
  const text = state === 'ready' ? ATTACHMENT_COPY.downloadReady : state === 'failed' ? ATTACHMENT_COPY.downloadFailed : '';
  return (
    <span className="doc-share-status" role="status">
      {text}
    </span>
  );
}

/** 「받기」 접근 이름(G-62 + G-176 받는 중 · G-177 열기 · G-178 실패). */
function downloadLabel(state: ShareDownloadState, filename: string, kind: string, size: string, macros: boolean): string {
  if (state === 'ready') return documentOpenName(filename, kind, size, macros);
  const base = documentDownloadName(filename, kind, size, macros);
  if (state === 'fetching') return `${base}, ${ATTACHMENT_COPY.downloading}`;
  if (state === 'failed') return `${base}, ${ATTACHMENT_COPY.downloadFailed}`;
  return base;
}

export function DocumentAttachment({ attachment }: { readonly attachment: AttachmentView }) {
  const [goneSinceRender, setGone] = useState(false);
  const href = attachmentUrl(attachment.id);
  const onExpiryClick = useExpiryCheckedClick(href, () => setGone(true));
  const expired = attachment.expired || goneSinceRender;
  const filename = attachment.filename ?? ATTACHMENT_FILENAME_FALLBACK_STEM;
  const kind = documentKindLabel(attachment.mime, attachment.filename) ?? '';
  const macros = attachment.has_macros === true;
  const size = formatBytes(attachment.byte_size);
  const format = documentFormat(attachment.mime, attachment.filename);
  // 공유 File 이름: 서버 저장 이름(항상 확장자 있음). 이름이 없으면 대체 줄기 + 형식 확장자(서버 finalizeFilename과 같은 모양).
  const shareName = attachment.filename ?? (format === null ? ATTACHMENT_FILENAME_FALLBACK_STEM : `${ATTACHMENT_FILENAME_FALLBACK_STEM}.${format.ext}`);
  const share = useShareDownload(href, shareName, attachment.mime, () => setGone(true));
  const onDownloadClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (share.handle(e)) return;
    onExpiryClick(e);
  };
  return (
    <div className={expired ? 'attachment doc-attachment doc-attachment-expired' : 'attachment doc-attachment'}>
      {format !== null && <FileKindTile kind={format.kind} ext={format.ext} />}
      <div className="doc-main">
        <FileName name={filename} base="doc-name" />
        <span className="doc-meta">
          <span className="doc-kind">{kind}</span>
          <span className="doc-sep" aria-hidden="true">
            ·
          </span>
          {expired ? (
            <span className="doc-expired">{ATTACHMENT_COPY.expired}</span>
          ) : (
            <>
              <span className="doc-size">{size}</span>
              {macros && <span className="doc-macros">{ATTACHMENT_COPY.macros}</span>}
              <ShareStatus state={share.state} />
            </>
          )}
        </span>
      </div>
      {!expired && (
        <a
          className="doc-download"
          href={href}
          // 값 없는 download: 저장 파일명은 서버 Content-Disposition 하나가 정한다(QA iPhone r2 W2).
          download=""
          onClick={onDownloadClick}
          aria-label={downloadLabel(share.state, filename, kind, size, macros)}
          aria-busy={share.state === 'fetching' ? 'true' : undefined}
        >
          <DownloadIcon />
          <span className="visually-hidden">{ATTACHMENT_COPY.download}</span>
        </a>
      )}
    </div>
  );
}
