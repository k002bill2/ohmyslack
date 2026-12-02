import { BotBadge } from '../../ui/BotBadge.js';
import { MESSAGE_ACTION_COPY, SAVED_COPY } from '../../ui/copy.js';
import { plainSegments } from '../conversation';
import type { SavedEntry } from '../../data/index.js';

const TIME = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const FULL = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'short' });

/** `/c/:id(?thread=:root)#message-:id` — 메시지 링크 복사·알림 탭 앵커와 같은 형식(message-anchor.ts). */
export function savedItemHref(entry: Pick<SavedEntry, 'conversationId' | 'rootId' | 'messageId'>): string {
  const path = `/c/${encodeURIComponent(entry.conversationId)}`;
  const thread = entry.rootId === null ? '' : `?${new URLSearchParams({ thread: entry.rootId }).toString()}`;
  return `${path}${thread}#message-${entry.messageId}`;
}

export interface SavedItemProps {
  readonly entry: SavedEntry;
  /** 대화 이름(DM은 상대 이름 — 호출자가 공간 목록에서 정한다). */
  readonly conversationName: string;
  readonly bot: boolean;
  readonly busy: boolean;
  readonly inert: boolean;
  readonly note: string | null;
  readonly onOpen: (href: string, messageId: string) => void;
  readonly onUnsave: (messageId: string) => void;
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

/** CMP-37 항목: 열기 링크(본체 전체)와 「저장 취소」 버튼이 형제(중첩 대화형 요소 금지, §2-16-5). */
export function SavedItem({ entry, conversationName, bot, busy, inert, note, onOpen, onUnsave }: SavedItemProps) {
  const href = savedItemHref(entry);
  const metaId = `saved-meta-${entry.messageId}`;
  const where = entry.conversation.kind === 'dm' ? SAVED_COPY.dm(conversationName) : SAVED_COPY.channel(conversationName);
  return (
    <li className="saved-item" data-saved-id={entry.messageId}>
      <a
        className="saved-link"
        href={href}
        onClick={(e) => {
          // 같은 탭 이동만 가로챈다 — Ctrl/⌘/Shift 클릭은 브라우저 기본(새 탭·창).
          if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          onOpen(href, entry.messageId);
        }}
      >
        <span className="saved-where">
          <span className="saved-where-name" title={where}>
            {where}
          </span>
          {entry.rootId !== null && <span>{SAVED_COPY.threadReply}</span>}
        </span>
        <span className="saved-meta" id={metaId}>
          <span className="saved-author">
            {entry.author}
            {bot && <BotBadge />}
          </span>{' '}
          <time className="saved-time" dateTime={entry.createdAt} title={FULL.format(new Date(entry.createdAt))}>
            {TIME.format(new Date(entry.createdAt))}
          </time>
          {entry.editedAt !== null && <span className="saved-edited"> {MESSAGE_ACTION_COPY.edited}</span>}
        </span>
        <Preview body={entry.body} />
        {entry.attachmentCount > 0 && <span className="saved-attachments">{SAVED_COPY.attachments(entry.attachmentCount)}</span>}
      </a>
      <div className="saved-actions">
        <button
          type="button"
          className="btn btn-secondary saved-unsave"
          aria-describedby={metaId}
          {...(inert ? { 'aria-disabled': true } : {})}
          {...(busy ? { 'aria-busy': true } : {})}
          onClick={() => onUnsave(entry.messageId)}
        >
          {SAVED_COPY.unsave}
        </button>
        {note !== null && (
          <span className="saved-note" role="status">
            {note}
          </span>
        )}
      </div>
    </li>
  );
}
