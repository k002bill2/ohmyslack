-- 0015: 첨부 미리보기 캐시(FR-OPS-10 S2, ADR-005, TRD §2 `attachment_previews`·`attachment_preview_pages` R3.18, §6-1-2 (5)).
-- 추가형: 새 테이블 2개만(기존 테이블 변경·백필 0). 롤백은 이전 서버 코드로만(DB 유지 — 이전 코드는 이 테이블을 읽지 않는다).
-- 배포 순서: 새 서버를 올리기 전에 이 마이그레이션을 먼저 적용한다(보존 삭제 CTE·메시지 삭제 트랜잭션이 attachment_previews를 항상 참조한다).
-- 스키마 중립: 이름을 스키마로 한정하지 않는다(실행기가 search_path의 스키마에 적용). 트랜잭션은 실행기가 연다. 단방향(롤백 없음).
-- 일시 상태(preview_busy·preview_timeout·preview_unavailable)는 저장하지 않는다. 원본 바이트 삭제와 같은 문장/트랜잭션에서 함께 지운다.

CREATE TABLE attachment_previews (
  attachment_id uuid NOT NULL,
  status text NOT NULL,
  failure_code text,
  page_count smallint,
  truncated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  CONSTRAINT attachment_previews_pkey PRIMARY KEY (attachment_id),
  CONSTRAINT attachment_previews_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES attachments (id) ON DELETE CASCADE,
  CONSTRAINT attachment_previews_status_check CHECK (status IN ('ready', 'failed')),
  CONSTRAINT attachment_previews_failure_code_check CHECK (failure_code IN ('unsupported', 'encrypted', 'conversion_failed')),
  -- failed일 때만 failure_code가 있고, ready일 때만 page_count가 1..PREVIEW_MAX_PAGES(20)다.
  CONSTRAINT attachment_previews_state_check CHECK (
    (status = 'ready' AND failure_code IS NULL AND page_count BETWEEN 1 AND 20)
    OR (status = 'failed' AND failure_code IS NOT NULL AND page_count IS NULL AND truncated = false)
  )
);

CREATE TABLE attachment_preview_pages (
  attachment_id uuid NOT NULL,
  page_no smallint NOT NULL,
  png bytea NOT NULL,
  width smallint NOT NULL,
  height smallint NOT NULL,
  byte_size integer NOT NULL,
  CONSTRAINT attachment_preview_pages_pkey PRIMARY KEY (attachment_id, page_no),
  CONSTRAINT attachment_preview_pages_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES attachment_previews (attachment_id) ON DELETE CASCADE,
  CONSTRAINT attachment_preview_pages_page_no_check CHECK (page_no >= 1)
);
