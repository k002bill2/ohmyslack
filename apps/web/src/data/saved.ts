/**
 * 저장 ID 집합(FR-MSG-12, TRD R3.14). 저장은 sync·change log·MessageView에 없는 개인 상태라 버전이 없다:
 * 시작·재연결 복귀·410 뒤 `GET /api/saved/ids`로 통째로 맞추고, 그 사이에는 쓰기 응답·`saved.changed` 프레임을
 * 받은 순서대로 덮어쓴다(마지막이 이김). 응답과 프레임이 엇갈려 틀어진 표시는 다음 복귀의 재조회가 수렴시킨다.
 */
import { savedIdsResponseSchema, type SavedItem } from '../../../../packages/shared/src/saved.js';
import type { SavedEntry } from './index.js';

export interface SavedState {
  ids(): ReadonlySet<string>;
  /** 한 메시지의 저장 여부를 바꾼다. 바뀌었으면 onChange. */
  apply(messageId: string, saved: boolean): void;
  /** `GET /api/saved/ids` — 늦게 온 이전 조회는 버린다. 실패는 조용히(다음 복귀가 다시 맞춘다). */
  refresh(): Promise<void>;
  /** 세션 종료: 비우고 진행 중 조회를 무효화한다. */
  clear(): void;
}

/** `api.get`: 응답은 unknown으로 받아 shared 스키마로 검증한다(REVIEW 3.7). */
export function createSavedState(api: { readonly get: (path: string) => Promise<unknown> }, onChange: () => void): SavedState {
  let ids: ReadonlySet<string> = new Set();
  let seq = 0;
  return {
    ids: () => ids,
    apply(messageId, saved) {
      if (ids.has(messageId) === saved) return;
      const next = new Set(ids);
      if (saved) next.add(messageId);
      else next.delete(messageId);
      ids = next;
      onChange();
    },
    async refresh() {
      seq += 1;
      const mine = seq;
      try {
        const parsed = savedIdsResponseSchema.safeParse(await api.get('/api/saved/ids'));
        if (!parsed.success || mine !== seq) return;
        ids = new Set(parsed.data.message_ids);
        onChange();
      } catch {
        // 네트워크·HTTP 실패: 표시는 그대로 두고 다음 복귀에서 다시 맞춘다(B4).
      }
    },
    clear() {
      seq += 1;
      ids = new Set();
    },
  };
}

/** shared 항목(snake_case) → 화면 항목. 작성자 이름은 호출자의 이름 해석 규칙(G-50·G-51)을 쓴다. */
export function toSavedEntry(item: SavedItem, authorName: (id: string) => string, isBot: (id: string) => boolean = () => false): SavedEntry {
  return {
    messageId: item.message_id,
    conversationId: item.conversation_id,
    conversation: { kind: item.conversation.kind, name: item.conversation.name },
    rootId: item.root_id,
    authorId: item.author_id,
    author: authorName(item.author_id),
    ...(isBot(item.author_id) ? { authorKind: 'bot' as const } : {}),
    body: item.body,
    createdAt: item.created_at,
    editedAt: item.edited_at,
    attachmentCount: item.attachment_count,
    savedAt: item.saved_at,
  };
}
