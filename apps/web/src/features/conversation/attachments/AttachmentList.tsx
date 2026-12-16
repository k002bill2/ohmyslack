import { ATTACHMENTS_PER_MESSAGE_MAX, isAttachmentFileMime, type AttachmentView } from '../../../../../../packages/shared/src/index.js';
import { AudioAttachment } from './AudioAttachment.js';
import { DocumentAttachment } from './DocumentAttachment.js';
import { ImageAttachment } from './ImageAttachment.js';
import { isAudio } from './attachment-url.js';
import './attachments.css';

/**
 * CMP-27 AttachmentList(문서·텍스트는 CMP-32) — 메시지 본문 아래, 서버 순서 그대로 최대 `ATTACHMENTS_PER_MESSAGE_MAX`개. 사람·봇 메시지 공통.
 * `announce`는 화면 공용 live region — 열린 미리보기·이미지 뷰어 카드가 원격 삭제로 사라질 때 G-61 낭독에 쓴다(§2-21-3·§2-21-12).
 */
export function AttachmentList({ attachments, announce }: { readonly attachments: readonly AttachmentView[]; readonly announce?: ((text: string) => void) | undefined }) {
  if (attachments.length === 0) return null;
  return (
    <ul className="attachment-list">
      {attachments.slice(0, ATTACHMENTS_PER_MESSAGE_MAX).map((a) => (
        <li key={a.id} className="attachment-item">
          {isAttachmentFileMime(a.mime) ? (
            <DocumentAttachment attachment={a} {...(announce === undefined ? {} : { announce })} />
          ) : isAudio(a) ? (
            <AudioAttachment attachment={a} />
          ) : (
            <ImageAttachment attachment={a} {...(announce === undefined ? {} : { announce })} />
          )}
        </li>
      ))}
    </ul>
  );
}
