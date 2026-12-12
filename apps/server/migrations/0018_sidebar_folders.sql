-- 0018 사이드바 폴더(FR-CONV-07, ADR-006). 정본: docs/03-trd/TRD.md §2·§3·§4·§5, 상수 packages/shared/src/sidebar-folders.ts.
-- 추가형: 새 테이블 2개만(기존 테이블 변경·백필 0). 롤백은 이전 서버 코드로만(DB 유지 — 이전 코드는 이 테이블을 읽지 않는다).
-- 배포 순서: 새 서버를 올리기 전에 이 마이그레이션을 먼저 적용한다(채널 삭제 트랜잭션이 sidebar_folder_items를 항상 참조한다).
-- 스키마 중립: 이름을 스키마로 한정하지 않는다(실행기가 search_path의 스키마에 적용). 트랜잭션은 실행기가 연다. 단방향(롤백 없음).
-- 폴더·배치는 사용자 개인 상태다: conversation_changes·sync change log·봇 API에 기록하지 않는다.

CREATE TABLE sidebar_folders (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  -- 서버 경계에서 normalizeSidebarFolderName(trim, 1..40자, 제어문자 거부)으로 1회 정규화한 값.
  name text NOT NULL,
  -- 0-based 표시 순서. 서버가 쓰기마다 0..n-1로 재번호한다(사용자 advisory 잠금으로 직렬화 — 유니크 제약 없음).
  position integer NOT NULL,
  collapsed boolean NOT NULL DEFAULT false,
  -- 서버가 서비스 시계 값으로 넣는다. DEFAULT는 수동 SQL 방어선.
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sidebar_folders_pkey PRIMARY KEY (id),
  -- sidebar_folder_items의 복합 FK 대상(배치의 user_id = 폴더의 user_id 강제).
  CONSTRAINT sidebar_folders_id_user_key UNIQUE (id, user_id),
  CONSTRAINT sidebar_folders_position_check CHECK (position >= 0),
  CONSTRAINT sidebar_folders_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT
);

-- 사용자 안에서 trim+대소문자 무시 중복 금지(409 sidebar_folder_name_taken의 최종 방어선).
CREATE UNIQUE INDEX sidebar_folders_user_name_key ON sidebar_folders (user_id, lower(btrim(name)));
-- GET /api/sidebar-folders(position 오름차순)·상한 집계.
CREATE INDEX sidebar_folders_user_position_idx ON sidebar_folders (user_id, position);

CREATE TABLE sidebar_folder_items (
  user_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  folder_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- (사용자, 대화) 1행 = 대화 1개는 폴더 최대 1개. 이동은 이 행의 folder_id 교체.
  CONSTRAINT sidebar_folder_items_pkey PRIMARY KEY (user_id, conversation_id),
  -- 폴더 삭제 시 배치 행도 함께 삭제. 복합 FK가 남의 폴더에 배치하는 행을 구조적으로 막는다.
  CONSTRAINT sidebar_folder_items_folder_fkey FOREIGN KEY (folder_id, user_id) REFERENCES sidebar_folders (id, user_id) ON DELETE CASCADE,
  CONSTRAINT sidebar_folder_items_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
  -- 대화는 soft delete(deleted_at)라 실제 발화는 없다. 채널 삭제 트랜잭션이 배치 행을 직접 지운다.
  CONSTRAINT sidebar_folder_items_conversation_fkey FOREIGN KEY (conversation_id) REFERENCES conversations (id) ON DELETE RESTRICT
);

-- 폴더별 배치 조회·채널 삭제 시 전 사용자 배치 삭제.
CREATE INDEX sidebar_folder_items_folder_idx ON sidebar_folder_items (folder_id);
CREATE INDEX sidebar_folder_items_conversation_idx ON sidebar_folder_items (conversation_id);
