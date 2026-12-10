-- 0017: 첨부 HTML 좁은 화면 「전체 보기」 스냅샷 캐시(FR-OPS-10, ADR-005 §7 D1-a 2026-12-10, TRD §2 `attachment_html_snapshots`·`attachment_html_snapshot_pages`·§6-1-2 (8)).
-- 추가형: 새 테이블 2개만(기존 테이블·행 변경·백필 0). 롤백은 이전 서버 코드로만(DB 유지 — 이전 코드는 이 테이블을 읽지 않는다). 완전 제거가 필요하면
-- 이전 코드로 되돌린 뒤 사람이 `DROP TABLE attachment_html_snapshot_pages; DROP TABLE attachment_html_snapshots;`(파생 캐시라 원본 손실 0).
-- 배포 순서: 새 서버를 올리기 전에 이 마이그레이션을 먼저 적용한다(보존 삭제·메시지 삭제가 attachment_html_snapshots를 항상 참조하고, 기동 스키마 확인이 0017을 요구한다).
-- 왜 attachment_previews를 쓰지 않나: 운영에 S4 HTML PNG(LibreOffice) 행이 같은 PK로 남아 있어(ON CONFLICT DO NOTHING) 새 스냅샷을 막는다 — 0016과 같은 이유.
-- 스키마 중립: 이름을 스키마로 한정하지 않는다. 트랜잭션은 실행기가 연다. 일시 상태(pending·timeout 기억)는 저장하지 않는다.

CREATE TABLE attachment_html_snapshots (
  attachment_id uuid NOT NULL,
  status text NOT NULL,
  failure_code text,
  page_count smallint,
  truncated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  CONSTRAINT attachment_html_snapshots_pkey PRIMARY KEY (attachment_id),
  CONSTRAINT attachment_html_snapshots_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES attachments (id) ON DELETE CASCADE,
  CONSTRAINT attachment_html_snapshots_status_check CHECK (status IN ('ready', 'failed')),
  CONSTRAINT attachment_html_snapshots_failure_code_check CHECK (failure_code IN ('conversion_failed')),
  -- failed일 때만 failure_code가 있고, ready일 때만 page_count가 1..PREVIEW_MAX_PAGES(20)다.
  CONSTRAINT attachment_html_snapshots_state_check CHECK (
    (status = 'ready' AND failure_code IS NULL AND page_count BETWEEN 1 AND 20)
    OR (status = 'failed' AND failure_code IS NOT NULL AND page_count IS NULL AND truncated = false)
  )
);

CREATE TABLE attachment_html_snapshot_pages (
  attachment_id uuid NOT NULL,
  page_no smallint NOT NULL,
  png bytea NOT NULL,
  width smallint NOT NULL,
  height smallint NOT NULL,
  byte_size integer NOT NULL,
  CONSTRAINT attachment_html_snapshot_pages_pkey PRIMARY KEY (attachment_id, page_no),
  CONSTRAINT attachment_html_snapshot_pages_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES attachment_html_snapshots (attachment_id) ON DELETE CASCADE,
  CONSTRAINT attachment_html_snapshot_pages_page_no_check CHECK (page_no >= 1)
);
