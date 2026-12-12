import type { SearchAuthor, SearchHitEntry, Space } from '../../data';
import { BotBadge } from '../../ui/BotBadge.js';
import { SAVED_COPY } from '../../ui/copy.js';
import { savedItemHref } from '../saved';
import { SEARCH_COPY } from './copy.js';
import { Highlighted } from './Highlighted.js';
import { snippet } from './snippet.js';

const TIME = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const FULL = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'short' });

/** 결과 행 링크 `href` — 저장 목록과 같은 형식 `/c/:id(?thread=:root)#message-:id`(기존 앵커 이동). */
export const searchHitHref = (hit: SearchHitEntry): string =>
  savedItemHref({ conversationId: hit.conversationId, rootId: hit.threadRootId, messageId: hit.messageId });

/** 1줄 대화 표기(G-96 형식). 공간 목록에 없으면 「알 수 없는 대화」(names_pending). */
export function whereOf(space: Space | undefined): string {
  if (space === undefined) return SEARCH_COPY.unknownConversation;
  return space.kind === 'channel' ? SAVED_COPY.channel(space.name) : SAVED_COPY.dm(space.name);
}

export interface SearchHitItemProps {
  readonly hit: SearchHitEntry;
  readonly space: Space | undefined;
  /** 렌더 때 해석한 작성자(리뷰 P3-2). */
  readonly author: SearchAuthor;
  readonly onOpen: (href: string, messageId: string) => void;
}

/** CMP-44 결과 카드(§2-23-3, ★D14): 열기 링크 하나(카드 전체). 메타 한 줄(작성자 → 대화 표기 → 시각) + 본문 3줄(강조). */
export function SearchHitItem({ hit, space, author, onOpen }: SearchHitItemProps) {
  const href = searchHitHref(hit);
  const part = snippet(hit.body, hit.matches);
  return (
    <li className="search-item" data-search-id={hit.messageId}>
      <a
        className="search-link search-card"
        href={href}
        onClick={(e) => {
          if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          onOpen(href, hit.messageId);
        }}
      >
        <span className="search-meta">
          <span className="search-author" {...(author.name === '' ? {} : { title: author.name })}>
            <span className="search-author-name">{author.name}</span>
            {author.bot && <BotBadge />}
          </span>
          <span className="search-where">
            {whereOf(space)}
            {hit.threadRootId !== null && SAVED_COPY.threadReply}
          </span>
          <time className="search-time" dateTime={hit.createdAt} title={FULL.format(new Date(hit.createdAt))}>
            {TIME.format(new Date(hit.createdAt))}
          </time>
        </span>
        <span className="search-body">
          {part.cut && SEARCH_COPY.ellipsis}
          <Highlighted text={part.text} matches={part.matches} />
        </span>
      </a>
    </li>
  );
}
