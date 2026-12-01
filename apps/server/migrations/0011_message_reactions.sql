-- 0011 메시지 이모지 반응(FR-MSG-11). 정본: docs/03-trd/TRD.md §2·§3·§4·§5 R3.13, 상수 packages/shared/src/reactions.ts.
-- 스키마 중립: 이름을 스키마로 한정하지 않는다(실행기가 search_path의 스키마에 적용). 트랜잭션은 실행기가 연다. 단방향(롤백 없음).
-- 기존 행: 새 테이블 + op 집합 확장만이라 0010까지의 모든 행이 그대로 통과한다(재작성·백필 0).

CREATE TABLE message_reactions (
  message_id uuid NOT NULL,
  user_id uuid NOT NULL,
  -- 허용 목록(shared REACTION_EMOJI)의 정본 문자열. 길이 상한은 방어선(허용 판정은 서버 경계).
  emoji text NOT NULL,
  created_at timestamptz NOT NULL,
  -- 반응 단위: (메시지, 사용자, 이모지) 1행. 동시 같은 요청은 ON CONFLICT로 1행만 남는다.
  CONSTRAINT message_reactions_pkey PRIMARY KEY (message_id, user_id, emoji),
  CONSTRAINT message_reactions_message_fkey FOREIGN KEY (message_id) REFERENCES messages (id) ON DELETE CASCADE,
  CONSTRAINT message_reactions_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT message_reactions_emoji_length_check CHECK (char_length(emoji) BETWEEN 1 AND 16)
);

-- 집계 projection(메시지별, 첫 반응 시각 순)과 서로 다른 이모지 수 검사용.
CREATE INDEX message_reactions_message_created_idx ON message_reactions (message_id, created_at);

-- sync change log: 반응 변경은 op 'react'(sync가 메시지 현재 상태 + 반응 집계를 싣는다).
ALTER TABLE conversation_changes DROP CONSTRAINT conversation_changes_op_check;
ALTER TABLE conversation_changes ADD CONSTRAINT conversation_changes_op_check CHECK (op IN ('create', 'edit', 'delete', 'react'));
