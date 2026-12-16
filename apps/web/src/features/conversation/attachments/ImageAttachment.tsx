import { useLayoutEffect, useRef, useState } from 'react';
import type { AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { ATTACHMENT_COPY } from '../../../ui/copy.js';
import { attachmentUrl } from './attachment-url.js';
import { ImagePreviewHost, useImageHost, useRequiredImageHost } from './image-host.js';
import { reservedBox } from './thumb-box.js';

/**
 * CMP-29 ImageAttachment — 썸네일 `<img loading="lazy">`(가로 넘침 0), 탭하면 이미지 뷰어(창 전체 + 폭 맞춤·확대/축소, docprev-zoom).
 * 만료면 src 없이 자리표시자. 불러오기 실패(404 등)도 깨진 이미지 대신 자리표시자로 바꾸고 다시 요청하지 않는다.
 * 뷰어 열림 상태는 셸 위 소유자(`ImagePreviewHost`)가 가진다 — 카드는 등록과 열기 요청만 한다(구간 전환 유지, docprev-zoom-fix1).
 * 위에 소유자가 없으면(단독 카드) 카드가 자기 소유자를 둔다(`DocumentAttachment`와 같은 규칙).
 */
export function ImageAttachment(props: { readonly attachment: AttachmentView; readonly announce?: ((text: string) => void) | undefined }) {
  const host = useImageHost();
  if (host === null) {
    return (
      <ImagePreviewHost>
        <ImageCard {...props} />
      </ImagePreviewHost>
    );
  }
  return <ImageCard {...props} />;
}

function ImageCard({ attachment, announce }: { readonly attachment: AttachmentView; readonly announce?: ((text: string) => void) | undefined }) {
  const host = useRequiredImageHost();
  const [broken, setBroken] = useState(false);
  // 자리 확보는 로드 전까지만 — 로드 뒤에는 실제 원본 크기(EXIF 회전 반영)로 상자를 정한다(서버 치수는 회전 전 값일 수 있다).
  const [loaded, setLoaded] = useState(false);
  const root = useRef<HTMLElement | null>(null);
  /** 썸네일 로드 실패 때 포커스가 이 카드 안에 있었는가 — 교체 뒤 자리표시자로 옮겨 보던 위치를 지킨다(UI_STATES §2-21-12). */
  const focusPlaceholder = useRef(false);
  const gone = attachment.expired || broken;
  const id = attachment.id;
  // 썸네일↔자리표시자로 루트가 바뀌면(gone) 새 요소로 다시 등록 — 같은 커밋 안이라 소유자는 카드가 사라졌다고 보지 않는다.
  useLayoutEffect(() => {
    const el = root.current;
    if (el === null) return undefined;
    return host.register({ attachmentId: id, element: el, markGone: () => setBroken(true), announce });
  }, [host, id, announce, gone]);
  useLayoutEffect(() => {
    if (!gone || !focusPlaceholder.current) return;
    focusPlaceholder.current = false;
    // onError(비-Discrete)와 커밋 사이에 사용자가 옮긴 포커스는 그대로 둔다 — 썸네일 버튼이 사라져 BODY로 떨어졌을 때만(preview-host focusWhenReleased와 같은 판정).
    if (document.activeElement === null || document.activeElement === document.body) root.current?.focus();
  }, [gone]);
  if (gone)
    return (
      <p ref={(el) => { root.current = el; }} className="attachment-expired" tabIndex={-1}>
        {ATTACHMENT_COPY.expired}
      </p>
    );
  const src = attachmentUrl(attachment.id);
  const size = {
    ...(typeof attachment.width === 'number' ? { width: attachment.width } : {}),
    ...(typeof attachment.height === 'number' ? { height: attachment.height } : {}),
  };
  const reserve = loaded ? null : reservedBox(attachment.width, attachment.height);
  return (
    <div ref={(el) => { root.current = el; }} className="attachment attachment-image">
      <button type="button" className="attachment-image-open" onClick={(e) => host.open(attachment, e.currentTarget)}>
        <img className={reserve === null ? 'attachment-thumb' : 'attachment-thumb attachment-thumb-sized'} src={src} alt={ATTACHMENT_COPY.imageAlt} loading="lazy" {...size} {...(reserve === null ? {} : { style: reserve })} onLoad={() => setLoaded(true)} onError={() => {
            focusPlaceholder.current = root.current?.contains(document.activeElement) === true;
            setBroken(true);
          }} />
      </button>
    </div>
  );
}
