import { useRef, useState } from 'react';
import type { AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { Dialog } from '../../../ui/Dialog.js';
import { ATTACHMENT_COPY, IMAGE_FORMAT_COPY } from '../../../ui/copy.js';
import { attachmentUrl } from './attachment-url.js';
import { DownloadIcon } from './DownloadIcon.js';
import { imageDownloadName } from './file-kinds.js';
import { ImageZoomControls, useImageZoom } from './ImageZoom.js';
import { reservedBox } from './thumb-box.js';
import { useDocumentDownload } from './use-document-download.js';
import type { ShareDownloadState } from './use-share-download.js';
import './doc-preview.css';

/** 「받기」 이름(G-274) + 홈 화면 앱 공유 경로 상태(G-176 받는 중 · G-177 준비됨 · G-178 실패) — 문서 받기와 같은 꼬리. */
function imageDownloadLabel(state: ShareDownloadState): string {
  if (state === 'fetching') return `${ATTACHMENT_COPY.imageDownload}, ${ATTACHMENT_COPY.downloading}`;
  if (state === 'ready') return `${ATTACHMENT_COPY.imageDownload}, ${ATTACHMENT_COPY.downloadReady}`;
  if (state === 'failed') return `${ATTACHMENT_COPY.imageDownload}, ${ATTACHMENT_COPY.downloadFailed}`;
  return ATTACHMENT_COPY.imageDownload;
}

function imageFormat(mime: string): string {
  return IMAGE_FORMAT_COPY[mime] ?? mime.replace(/^image\//, '').toUpperCase();
}

interface NaturalSize {
  readonly width: number;
  readonly height: number;
}

/**
 * 이미지 뷰어(UI_STATES §2-21-12): 문서 뷰어와 같은 창 전체 틀(CMP-18 `Dialog size="viewer"`) + 머리 [제목·메타][받기][닫기] + 보조 줄 확대 컨트롤 + 본문 영역.
 * 기본 폭 맞춤(업스케일 0), 열면 본문 영역 포커스. 원본을 불러오지 못하거나 「받기」가 만료를 알게 되면 `onGone`.
 * 그리는 쪽은 셸 위 소유자(`ImagePreviewHost`) — 카드가 구간 전환으로 다시 마운트돼도 이 컴포넌트(배율 상태 포함)는 그대로다.
 * 「받기」 파일 이름은 `image.<확장자>`(이미지는 서버 filename이 없다) — 공유 File 이름과 앵커 `download`가 같다.
 */
export function ImageViewer({ attachment, onClose, onGone }: { readonly attachment: AttachmentView; readonly onClose: () => void; readonly onGone: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [natural, setNatural] = useState<NaturalSize | null>(null);
  const zoom = useImageZoom(body, img, natural?.width ?? null);
  const downloadName = imageDownloadName(attachment.mime);
  const download = useDocumentDownload(attachment, onGone, downloadName);
  const src = attachmentUrl(attachment.id);
  const width = natural?.width ?? attachment.width;
  const height = natural?.height ?? attachment.height;
  const meta = typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0 ? ATTACHMENT_COPY.imageMeta(imageFormat(attachment.mime), width, height) : imageFormat(attachment.mime);
  const reserve = natural === null ? reservedBox(attachment.width, attachment.height) : null;
  const imgClass = ['attachment-full', reserve === null ? '' : 'attachment-full-sized', zoom.imgStyle === undefined ? '' : 'attachment-full-zoomed'].filter(Boolean).join(' ');
  const onLoad = () => {
    const el = img.current;
    setNatural({ width: el?.naturalWidth || attachment.width || 0, height: el?.naturalHeight || attachment.height || 0 });
  };
  const headerActions = (
    <>
      <span className="doc-preview-meta">{meta}</span>
      <a className="doc-download doc-preview-download" href={download.href} download={downloadName} onClick={download.onClick} aria-label={imageDownloadLabel(download.shareState)} aria-busy={download.shareState === 'fetching' ? true : undefined}>
        <DownloadIcon />
        <span className="visually-hidden">{ATTACHMENT_COPY.download}</span>
      </a>
    </>
  );
  return (
    <Dialog title={ATTACHMENT_COPY.imageDialogTitle} size="viewer" onClose={onClose} initialFocus={body} headerActions={headerActions}>
      <div className="image-preview">
        <p className="visually-hidden" role="status">
          {zoom.announce}
        </p>
        <div className="doc-preview-bar">
          <ImageZoomControls zoom={zoom} />
        </div>
        <div ref={body} className="doc-preview-body image-preview-body" tabIndex={0} role="region" aria-label={ATTACHMENT_COPY.imageRegion} aria-busy={zoom.ready ? undefined : true} onKeyDown={zoom.onBodyKeyDown}>
          <img ref={img} className={imgClass} src={src} alt={ATTACHMENT_COPY.imageAlt} {...(reserve === null ? {} : { style: reserve })} {...(zoom.imgStyle === undefined ? {} : { style: zoom.imgStyle })} onLoad={onLoad} onError={onGone} />
        </div>
      </div>
    </Dialog>
  );
}
