-- 0014: 나중에 알림(FR-MSG-16, TRD R3.17). 사용자 개인 상태 — conversation_changes 미기록.
-- 정본: docs/03-trd/TRD.md §2·§3·§5·§6-2·§6-4 R3.17, SQL 초안 docs/04-dev-design/DEV_DESIGN.md 6-7-2, 상수 packages/shared/src/reminders.ts.
-- 추가형: 새 테이블 1개만(기존 테이블 변경·백필 0). 롤백은 이전 서버 코드로만(DB 유지 — 이전 코드는 이 테이블을 읽지 않는다).
-- 배포 순서: 새 서버를 올리기 전에 이 마이그레이션을 먼저 적용한다(알림 라우트·스케줄러 스캔 SQL이 message_reminders를 항상 참조한다).
-- 스키마 중립: 이름을 스키마로 한정하지 않는다(실행기가 search_path의 스키마에 적용). 트랜잭션은 실행기가 연다. 단방향(롤백 없음).
-- 알림은 사용자 개인 상태다: conversation_changes·sync change log에 기록하지 않는다. saved_messages와 독립.

CREATE TABLE message_reminders (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  -- 메시지는 tombstone(deleted_at)이라 실제 발화는 없다. 발송·조회 때 deleted_at으로 거른다.
  message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  remind_at timestamptz NOT NULL,
  -- 서버가 서비스 시계 값으로 넣는다.
  created_at timestamptz NOT NULL,
  -- 스케줄러가 선점(발송 처리)한 시각. NULL = 예정. 다시 걸면(PUT 다른 시각) NULL로 돌아간다.
  fired_at timestamptz,
  PRIMARY KEY (user_id, message_id)
);
-- 스케줄러 선점 스캔(due = fired_at IS NULL AND remind_at <= now)
CREATE INDEX message_reminders_due_idx ON message_reminders (remind_at) WHERE fired_at IS NULL;
-- 목록(사용자별 remind_at 오름차순)
CREATE INDEX message_reminders_user_idx ON message_reminders (user_id, remind_at, message_id);
