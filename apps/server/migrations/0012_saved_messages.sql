-- 0012 저장된 항목(FR-MSG-12). 정본: docs/03-trd/TRD.md §2·§3·§4·§5 R3.14, 상수 packages/shared/src/saved.ts.
-- 추가형: 새 테이블 1개만(기존 테이블 변경·백필 0). 롤백은 이전 서버 코드로만(DB 유지 — 이전 코드는 이 테이블을 읽지 않는다).
-- 스키마 중립: 이름을 스키마로 한정하지 않는다(실행기가 search_path의 스키마에 적용). 트랜잭션은 실행기가 연다. 단방향(롤백 없음).
-- 저장은 사용자 개인 상태다: conversation_changes·sync change log에 기록하지 않는다.

CREATE TABLE saved_messages (
  user_id uuid NOT NULL,
  message_id uuid NOT NULL,
  -- 서버가 서비스 시계 값으로 넣는다(키셋 cursor와 같은 정밀도). DEFAULT는 수동 SQL 방어선.
  saved_at timestamptz NOT NULL DEFAULT now(),
  -- (사용자, 메시지) 1행. 동시 같은 요청은 ON CONFLICT로 1행만 남는다.
  CONSTRAINT saved_messages_pkey PRIMARY KEY (user_id, message_id),
  CONSTRAINT saved_messages_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT saved_messages_message_fkey FOREIGN KEY (message_id) REFERENCES messages (id) ON DELETE CASCADE
);

-- 최근 저장 순 키셋 페이지(saved_at DESC, message_id DESC).
CREATE INDEX saved_messages_user_saved_idx ON saved_messages (user_id, saved_at DESC, message_id DESC);
