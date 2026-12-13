-- 0020 봇 상태판(FR-BOT-12, ADR-008). 정본: docs/03-trd/TRD.md §2·§3·§4·§5, 상수 packages/shared/src/status-board.ts.
-- 추가형: 새 테이블 1개만(기존 테이블 변경·백필 0). 롤백은 이전 서버 코드로만(DB 유지 — 이전 코드는 이 테이블을 읽지 않는다).
-- 배포 순서: 새 서버를 올리기 전에 이 마이그레이션을 먼저 적용한다(봇 비활성화 트랜잭션이 status_boards를 항상 참조한다).
-- 스키마 중립: 이름을 스키마로 한정하지 않는다(실행기가 search_path의 스키마에 적용). 트랜잭션은 실행기가 연다. 단방향(롤백 없음).
-- 상태판은 봇 owner 개인 열람 상태다: conversation_changes·sync change log·푸시에 기록하지 않는다.

CREATE TABLE status_boards (
  -- 봇 1개당 상태판 1개. 봇 users 행 실삭제 시 함께 삭제(비활성화는 서버가 같은 트랜잭션에서 행을 지운다).
  bot_user_id uuid NOT NULL,
  -- statusBoardPutRequestSchema로 검증한 {title, items, generated_at}(평문).
  doc jsonb NOT NULL,
  -- 내용(title·items)이 바뀔 때만 +1. 첫 PUT = 1.
  revision bigint NOT NULL DEFAULT 0,
  -- 서버가 마지막으로 PUT을 받은 시각(서비스 시계 값, 내용 불변 PUT도 갱신).
  updated_at timestamptz NOT NULL,
  CONSTRAINT status_boards_pkey PRIMARY KEY (bot_user_id),
  CONSTRAINT status_boards_revision_check CHECK (revision >= 0),
  CONSTRAINT status_boards_bot_fkey FOREIGN KEY (bot_user_id) REFERENCES users (id) ON DELETE CASCADE
);
