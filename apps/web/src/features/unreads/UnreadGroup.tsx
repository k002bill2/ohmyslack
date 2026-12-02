import { useId } from 'react';
import type { Message, Space } from '../../data/index.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { UNREADS_COPY } from '../../ui/copy.js';
import { MessageSummary, savedItemHref } from '../saved';
import { UNREADS_GROUP_LIMIT } from './constants.js';
import type { GroupStatus } from './use-unread-groups.js';

export interface UnreadGroupProps {
  readonly space: Space;
  /** 읽음 위치 뒤 원문(오래된 순, 전부). 화면은 앞 20건만 보인다. */
  readonly unread: readonly Message[];
  readonly status: GroupStatus | undefined;
  /** 스레드 원문 찾기(스냅숏·받은 원문). */
  readonly findMessage: (id: string) => Message | undefined;
  readonly offline: boolean;
  readonly busy: boolean;
  readonly note: string | null;
  readonly isBot?: (userId: string) => boolean;
  readonly onOpen: (href: string, messageId: string) => void;
  readonly onMarkRead: (space: Space, seq: number) => void;
  readonly onRetry: (conversationId: string) => void;
}

/** 같은 탭 이동만 가로챈다 — Ctrl/⌘/Shift 클릭은 브라우저 기본(새 탭·창). */
function openHandler(href: string, messageId: string, onOpen: UnreadGroupProps['onOpen']) {
  return (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onOpen(href, messageId);
  };
}

function ThreadRows({ space, findMessage, onOpen }: Pick<UnreadGroupProps, 'space' | 'findMessage' | 'onOpen'>) {
  const roots = space.unreadThreadRoots ?? [];
  if (space.unreadThreadCount <= 0 || roots.length === 0) return null;
  return (
    <div className="unreads-threads">
      <p className="unreads-threads-title">{UNREADS_COPY.threads(space.unreadReplyCount ?? space.unreadThreadCount)}</p>
      <ul className="unreads-thread-list" role="list">
        {roots.map((rootId) => {
          const root = findMessage(rootId);
          const href = savedItemHref({ conversationId: space.id, rootId, messageId: rootId });
          return (
            <li key={rootId}>
              <a className="unreads-thread-link" href={href} onClick={openHandler(href, rootId, onOpen)}>
                {root === undefined || root.body.trim() === '' ? UNREADS_COPY.openThread : <span className="saved-preview">{root.body}</span>}
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** 「대화에서 n건 더 보기」: 첫 안 읽은 메시지로. 페이지 상한까지 보일 글이 없었으면(tombstone 페이지, Codex r1 P2-3) 대화 자체로 — 대화 화면이 새 메시지 구분선으로 맞춘다. */
function MoreLink({ space, first, hidden, onOpen }: { space: Space; first: Message | undefined; hidden: number; onOpen: UnreadGroupProps['onOpen'] }) {
  const href = first === undefined ? `/c/${encodeURIComponent(space.id)}` : savedItemHref({ conversationId: space.id, rootId: null, messageId: first.id });
  return (
    <a className="unreads-more-link" href={href} onClick={openHandler(href, first?.id ?? space.id, onOpen)}>
      {UNREADS_COPY.moreInConversation(hidden)}
    </a>
  );
}

/** CMP-39 그룹: `section` + h2(대화 이름·안 읽은 수) + 「읽음으로 표시」, 안 읽은 원문 최대 20건, 스레드 행(§2-18-2). */
export function UnreadGroup(props: UnreadGroupProps) {
  const { space, unread, status, offline, busy } = props;
  const titleId = useId();
  const shown = unread.slice(0, UNREADS_GROUP_LIMIT);
  const last = shown.at(-1)?.seq;
  const hidden = Math.max(0, space.unreadCount - shown.length);
  const name = space.kind === 'channel' ? `#${space.name}` : space.name;
  return (
    <section className="unreads-group" aria-labelledby={titleId} data-group-id={space.id}>
      <header className="unreads-group-header">
        <h2 id={titleId} className="unreads-group-title" tabIndex={-1}>
          <span className="unreads-group-name">{name}</span> <span className="unreads-group-count">{UNREADS_COPY.count(space.unreadCount)}</span>
        </h2>
        {last !== undefined && (
          <button
            type="button"
            className="btn btn-secondary unreads-mark-read"
            {...(offline || busy ? { 'aria-disabled': true } : {})}
            {...(busy ? { 'aria-busy': true } : {})}
            onClick={() => props.onMarkRead(space, last)}
          >
            {UNREADS_COPY.markRead}
          </button>
        )}
      </header>
      {props.note !== null && (
        <p className="saved-note unreads-note" role="status">
          {props.note}
        </p>
      )}
      {status?.kind === 'error' ? (
        <ErrorState message={status.text} onRetry={() => props.onRetry(space.id)} retryBlocked={offline} />
      ) : shown.length === 0 && status?.kind === 'loading' ? (
        <div className="skeleton saved-skeleton" aria-hidden="true" />
      ) : (
        <ul className="unreads-list" role="list" aria-labelledby={titleId}>
          {shown.map((m) => {
            const href = savedItemHref({ conversationId: space.id, rootId: null, messageId: m.id });
            return (
              <li key={m.id} className="unreads-item" data-unread-id={m.id}>
                <a className="saved-link" href={href} onClick={openHandler(href, m.id, props.onOpen)}>
                  <MessageSummary
                    metaId={`unread-meta-${m.id}`}
                    author={m.author}
                    bot={m.authorKind === 'bot' || (m.authorId !== undefined && props.isBot?.(m.authorId) === true)}
                    createdAt={m.createdAt}
                    editedAt={m.editedAt ?? null}
                    body={m.body}
                    attachmentCount={m.attachments?.length ?? 0}
                  />
                </a>
              </li>
            );
          })}
        </ul>
      )}
      {hidden > 0 && status === undefined && <MoreLink space={space} first={shown[0]} hidden={hidden} onOpen={props.onOpen} />}
      <ThreadRows space={space} findMessage={props.findMessage} onOpen={props.onOpen} />
    </section>
  );
}
