-- 0016: 첨부 HTML 정화 렌더 캐시(FR-OPS-10, ADR-005 §7 D1 원안 복귀 2026-12-10, TRD §2 `attachment_html_renders`·§6-1-2 (5)·(7)).
-- 추가형: 새 테이블 1개만(기존 테이블 변경·백필 0). 롤백은 이전 서버 코드로만(DB 유지 — 이전 코드는 이 테이블을 읽지 않는다).
-- 배포 순서: 새 서버를 올리기 전에 이 마이그레이션을 먼저 적용한다(보존 삭제·메시지 삭제가 attachment_html_renders를 항상 참조하고, 기동 스키마 확인이 0016을 요구한다).
-- 왜 attachment_previews를 쓰지 않나: 운영에 S4 HTML PNG 미리보기 행이 같은 PK로 남아 있어(ON CONFLICT DO NOTHING) 새 결과를 막는다 — HTML은 이 테이블만 읽고 쓰며, 남은 PNG 행은 읽지 않고 원본과 함께 지워진다.
-- 스키마 중립: 이름을 스키마로 한정하지 않는다. 트랜잭션은 실행기가 연다. 단방향(롤백 없음). 일시 상태는 저장하지 않는다.

CREATE TABLE attachment_html_renders (
  attachment_id uuid NOT NULL,
  status text NOT NULL,
  failure_code text,
  html bytea,
  truncated boolean NOT NULL DEFAULT false,
  byte_size integer,
  created_at timestamptz NOT NULL,
  CONSTRAINT attachment_html_renders_pkey PRIMARY KEY (attachment_id),
  CONSTRAINT attachment_html_renders_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES attachments (id) ON DELETE CASCADE,
  CONSTRAINT attachment_html_renders_status_check CHECK (status IN ('ready', 'failed')),
  CONSTRAINT attachment_html_renders_failure_code_check CHECK (failure_code IN ('conversion_failed')),
  -- ready일 때만 정화 HTML·바이트 수가 있고, failed일 때만 failure_code가 있다.
  CONSTRAINT attachment_html_renders_state_check CHECK (
    (status = 'ready' AND failure_code IS NULL AND html IS NOT NULL AND byte_size = octet_length(html))
    OR (status = 'failed' AND failure_code IS NOT NULL AND html IS NULL AND byte_size IS NULL AND truncated = false)
  )
);
