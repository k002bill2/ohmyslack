import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { Dialog } from '../../../ui/Dialog.js';
import { ATTACHMENT_COPY, IMAGE_FORMAT_COPY } from '../../../ui/copy.js';
import { attachmentUrl } from './attachment-url.js';
import { DownloadIcon } from './DownloadIcon.js';
import { ImageZoomControls, useImageZoom } from './ImageZoom.js';
import { reservedBox } from './thumb-box.js';
import { nearestComposer, useDocumentDownload } from './use-document-download.js';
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
 */
function ImageViewer({ attachment, src, onClose, onGone }: { readonly attachment: AttachmentView; readonly src: string; readonly onClose: () => void; readonly onGone: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [natural, setNatural] = useState<NaturalSize | null>(null);
  const zoom = useImageZoom(body, img, natural?.width ?? null);
  const download = useDocumentDownload(attachment, onGone);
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
      <a className="doc-download doc-preview-download" href={download.href} download="" onClick={download.onClick} aria-label={imageDownloadLabel(download.shareState)} aria-busy={download.shareState === 'fetching' ? true : undefined}>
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

/**
 * CMP-29 ImageAttachment — 썸네일 `<img loading="lazy">`(가로 넘침 0), 탭하면 이미지 뷰어(창 전체 + 폭 맞춤·확대/축소, docprev-zoom).
 * 만료면 src 없이 자리표시자. 불러오기 실패(404 등)도 깨진 이미지 대신 자리표시자로 바꾸고 다시 요청하지 않는다.
 * 뷰어에서 만료·실패를 알게 되면 뷰어를 닫고 자리표시자로 — 트리거(썸네일)가 사라지므로 포커스는 같은 영역 작성기(없으면 자리표시자, BODY 금지 — §2-21-3 만료 행).
 */
export function ImageAttachment({ attachment }: { readonly attachment: AttachmentView }) {
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  // 자리 확보는 로드 전까지만 — 로드 뒤에는 실제 원본 크기(EXIF 회전 반영)로 상자를 정한다(서버 치수는 회전 전 값일 수 있다).
  const [loaded, setLoaded] = useState(false);
  const placeholder = useRef<HTMLParagraphElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    const el = placeholder.current;
    if (!broken || !refocus.current || el === null) return;
    refocus.current = false;
    (nearestComposer(el) ?? el).focus();
  }, [broken]);
  if (attachment.expired || broken)
    return (
      <p ref={placeholder} className="attachment-expired" tabIndex={-1}>
        {ATTACHMENT_COPY.expired}
      </p>
    );
  const src = attachmentUrl(attachment.id);
  const size = {
    ...(typeof attachment.width === 'number' ? { width: attachment.width } : {}),
    ...(typeof attachment.height === 'number' ? { height: attachment.height } : {}),
  };
  const reserve = loaded ? null : reservedBox(attachment.width, attachment.height);
  const onGone = () => {
    refocus.current = true;
    setOpen(false);
    setBroken(true);
  };
  return (
    <div className="attachment attachment-image">
      <button type="button" className="attachment-image-open" onClick={() => setOpen(true)}>
        <img className={reserve === null ? 'attachment-thumb' : 'attachment-thumb attachment-thumb-sized'} src={src} alt={ATTACHMENT_COPY.imageAlt} loading="lazy" {...size} {...(reserve === null ? {} : { style: reserve })} onLoad={() => setLoaded(true)} onError={() => setBroken(true)} />
      </button>
      {/* body 직속 portal — Dialog가 backdrop 형제(앱 전체)를 inert로 만든다(Codex r1 P2, DeleteMessageDialog와 같은 구조). */}
      {open && createPortal(<ImageViewer attachment={attachment} src={src} onClose={() => setOpen(false)} onGone={onGone} />, document.body)}
    </div>
  );
}
