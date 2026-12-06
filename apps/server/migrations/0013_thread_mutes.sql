-- 0013 스레드 알림 끄기(FR-MSG-15). 정본: docs/03-trd/TRD.md §2·§3·§5·§6-2 R3.16, 상수 packages/shared/src/thread-mute.ts.
-- 추가형: 새 테이블 1개만(기존 테이블 변경·백필 0). 롤백은 이전 서버 코드로만(DB 유지 — 이전 코드는 이 테이블을 읽지 않는다).
-- 배포 순서: 새 서버를 올리기 전에 이 마이그레이션을 먼저 적용한다(목록·푸시 SQL이 thread_mutes를 항상 참조한다).
-- 스키마 중립: 이름을 스키마로 한정하지 않는다(실행기가 search_path의 스키마에 적용). 트랜잭션은 실행기가 연다. 단방향(롤백 없음).
-- 끄기는 사용자 개인 상태다: conversation_changes·sync change log에 기록하지 않는다. thread_unread_targets(대상 자격)와 독립.

CREATE TABLE thread_mutes (
  user_id uuid NOT NULL,
  root_message_id uuid NOT NULL,
  -- 서버가 서비스 시계 값으로 넣는다. DEFAULT는 수동 SQL 방어선.
  muted_at timestamptz NOT NULL DEFAULT now(),
  -- (사용자, 원문) 1행. 동시 같은 요청은 사용자 advisory 잠금으로 직렬화되어 1행만 남는다.
  CONSTRAINT thread_mutes_pkey PRIMARY KEY (user_id, root_message_id),
  CONSTRAINT thread_mutes_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
  -- 메시지는 tombstone(deleted_at)이라 실제 발화는 없다. 원문 삭제 뒤에도 행은 남아 남은 답글 필터에 쓰인다.
  CONSTRAINT thread_mutes_root_fkey FOREIGN KEY (root_message_id) REFERENCES messages (id) ON DELETE CASCADE
);

-- GET /api/threads/muted(muted_at 내림차순).
CREATE INDEX thread_mutes_user_muted_idx ON thread_mutes (user_id, muted_at DESC);
-- 푸시 대상 질의의 NOT EXISTS(root_message_id, user_id) 조회는 PK 순서가 반대라 이 인덱스로 받는다.
CREATE INDEX thread_mutes_root_idx ON thread_mutes (root_message_id, user_id);
