import { useLayoutEffect, useRef, useState } from 'react';
import { ATTACHMENT_FILENAME_FALLBACK_STEM, type AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { ATTACHMENT_COPY, documentPreviewName } from '../../../ui/copy.js';
import { formatBytes } from './composer-upload.js';
import { DownloadIcon } from './DownloadIcon.js';
import { documentFormat, documentKindLabel } from './file-kinds.js';
import { FileKindTile } from './FileKindTile.js';
import { FileName } from './FileName.js';
import { previewKindOf } from './preview-load.js';
import { DocumentPreviewHost, usePreviewHost, useRequiredPreviewHost, type PreviewHostApi } from './preview-host.js';
import { downloadLabel, useDocumentDownload } from './use-document-download.js';
import type { ShareDownloadState } from './use-share-download.js';

/**
 * CMP-32 DocumentAttachment — 메시지 안 문서·텍스트 카드(UI_STATES §2-13, COPY_GAPS G-59–G-62).
 * [형식 타일(장식)] [파일명 / 「{형식} · {크기}」(+「매크로 포함」)] [「받기」 아이콘 링크 — 글자는 스크린리더 전용].
 * 「받기」는 일반 `<a download>` 링크(서버 `Content-Disposition: attachment`) — 바이트를 JS로 받지 않는다(UI-D5, B7).
 * 단, 누를 때 `HEAD`로 만료만 먼저 확인한다(QA iPhone r2 W3 — 화면을 연 뒤 만료되면 오류 JSON이 파일로 내려오던 문제).
 * 사람·봇 문서가 같은 DOM이다(UI-D9). 만료면 「받기」·크기 없이 자리표시자만.
 * 서버는 사람 다운로드의 문서·텍스트를 octet-stream으로 보내 창 안에서 열리지 않게 하지만(실기 r3), iOS 홈 화면 앱은 그 다운로드 화면이
 * 앱 창 전체를 차지하고 돌아오면 페이지가 다시 로드된다(Jarvis 실기 프로브 2026-12-07). 그래서 홈 화면 앱(standalone)에서
 * 파일 공유가 되면 같은 URL을 메모리로 받아 공유 시트로 연다(`useShareDownload`, UI_STATES §2-13 「받기 · 홈 화면 앱 공유」, TRD §6-1-1 (6)).
 * 미리보기(FR-OPS-10 S1·S2, UI_STATES §2-21-1): 텍스트 계열·CSV·HTML·PDF(`PREVIEW_PAGE_MIMES`) 카드만 [형식 타일 + 파일명]이 미리보기 버튼(CMP-42 열기),
 * 메타 줄은 버튼 밖, 「받기」는 형제. Office는 S3·HWP는 S4부터 버튼(`PREVIEW_PAGE_MIMES`) — 진입은 `previewKindOf` 하나로 분기.
 * HTML 「미리보기」는 서버 정화 HTML을 sandbox iframe으로, 「원문」은 텍스트로 보인다(ADR-005 §7 D1 원안 복귀).
 */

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

/**
 * 카드 등록·열기 요청(UI_STATES §2-21 구간 전환 유지). 뷰어 열림 상태는 `DocumentPreviewHost`가 가진다 — 카드가 구간 전환으로
 * 다시 마운트돼도 뷰어는 닫히지 않고, 닫힘·포커스·원격 삭제(G-61) 판정도 소유자가 한다.
 */
function usePreviewCard(host: PreviewHostApi, attachment: AttachmentView, expired: boolean, markGone: () => void, announce: ((text: string) => void) | undefined) {
  const card = useRef<HTMLDivElement>(null);
  const expiredRef = useRef(expired);
  const markGoneRef = useRef(markGone);
  useLayoutEffect(() => {
    expiredRef.current = expired;
    markGoneRef.current = markGone;
  });
  const id = attachment.id;
  useLayoutEffect(() => {
    const el = card.current;
    if (el === null) return undefined;
    return host.register({ attachmentId: id, element: el, markGone: () => markGoneRef.current(), isExpired: () => expiredRef.current, announce });
  }, [host, id, announce]);
  const show = () => {
    if (card.current !== null) host.open(attachment, card.current);
  };
  return { card, show };
}

/** 셸 밖(단독 카드)에서도 같은 소유자 규칙을 쓰도록, 위에 소유자가 없으면 카드가 자기 소유자를 둔다. */
export function DocumentAttachment(props: { readonly attachment: AttachmentView; readonly announce?: (text: string) => void }) {
  const host = usePreviewHost();
  if (host === null) {
    return (
      <DocumentPreviewHost>
        <DocumentCard {...props} />
      </DocumentPreviewHost>
    );
  }
  return <DocumentCard {...props} />;
}

function DocumentCard({ attachment, announce }: { readonly attachment: AttachmentView; readonly announce?: (text: string) => void }) {
  const [goneSinceRender, setGone] = useState(false);
  const markGone = () => setGone(true);
  const download = useDocumentDownload(attachment, markGone);
  const expired = attachment.expired || goneSinceRender;
  const preview = usePreviewCard(useRequiredPreviewHost(), attachment, expired, markGone, announce);
  const filename = attachment.filename ?? ATTACHMENT_FILENAME_FALLBACK_STEM;
  const kind = documentKindLabel(attachment.mime, attachment.filename) ?? '';
  const macros = attachment.has_macros === true;
  const size = formatBytes(attachment.byte_size);
  const format = documentFormat(attachment.mime, attachment.filename);
  const previewable = !expired && previewKindOf(attachment.mime) !== null;
  const tile = format !== null && <FileKindTile kind={format.kind} ext={format.ext} />;
  const name = <FileName name={filename} base="doc-name" />;
  const meta = (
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
          <ShareStatus state={download.shareState} />
        </>
      )}
    </span>
  );
  const classes = ['attachment', 'doc-attachment', expired ? 'doc-attachment-expired' : '', previewable ? 'doc-attachment-previewable' : ''];
  return (
    <div ref={preview.card} className={classes.filter((c) => c !== '').join(' ')}>
      {previewable ? (
        <>
          <button type="button" className="doc-preview-open" aria-label={documentPreviewName(filename, kind, size, macros)} onClick={preview.show}>
            {tile}
            {name}
          </button>
          {meta}
        </>
      ) : (
        <>
          {tile}
          <div className="doc-main">
            {name}
            {meta}
          </div>
        </>
      )}
      {!expired && (
        <a
          className="doc-download"
          href={download.href}
          // 값 없는 download: 저장 파일명은 서버 Content-Disposition 하나가 정한다(QA iPhone r2 W2).
          download=""
          onClick={download.onClick}
          aria-label={downloadLabel(download.shareState, filename, kind, size, macros)}
          aria-busy={download.shareState === 'fetching' ? 'true' : undefined}
        >
          <DownloadIcon />
          <span className="visually-hidden">{ATTACHMENT_COPY.download}</span>
        </a>
      )}
    </div>
  );
}
