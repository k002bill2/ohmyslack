import { BotBadge } from '../../ui/BotBadge.js';
import { MESSAGE_ACTION_COPY, SAVED_COPY } from '../../ui/copy.js';
import { plainSegments } from '../conversation';

const TIME = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const FULL = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'short' });

export interface MessageSummaryProps {
  /** 메타(작성자·시각) 요소 id — 형제 버튼의 `aria-describedby` 대상. */
  readonly metaId: string;
  readonly author: string;
  readonly bot: boolean;
  readonly createdAt: string;
  readonly editedAt: string | null;
  readonly body: string;
  readonly attachmentCount: number;
}

function Preview({ body }: { readonly body: string }) {
  const segments = plainSegments(body);
  if (segments.every((s) => s.text.trim() === '')) return null;
  return (
    <span className="saved-preview">
      {segments.map((s, i) => (s.code === true ? <code key={i} className="saved-code">{s.text}</code> : s.text))}
    </span>
  );
}

/** 메시지 요약 행 본문(작성자·봇 배지·시각·수정됨·본문 요약·첨부 표지) — 저장 목록(CMP-37)과 새 글(CMP-39) 공통. 링크 안에 둔다. */
export function MessageSummary({ metaId, author, bot, createdAt, editedAt, body, attachmentCount }: MessageSummaryProps) {
  return (
    <>
      <span className="saved-meta" id={metaId}>
        <span className="saved-author">
          {author}
          {bot && <BotBadge />}
        </span>{' '}
        <time className="saved-time" dateTime={createdAt} title={FULL.format(new Date(createdAt))}>
          {TIME.format(new Date(createdAt))}
        </time>
        {editedAt !== null && <span className="saved-edited"> {MESSAGE_ACTION_COPY.edited}</span>}
      </span>
      <Preview body={body} />
      {attachmentCount > 0 && <span className="saved-attachments">{SAVED_COPY.attachments(attachmentCount)}</span>}
    </>
  );
}
