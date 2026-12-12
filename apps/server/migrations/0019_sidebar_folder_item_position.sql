-- 0019 폴더 안 채널 순서(FR-CONV-07, UI_STATES §2-22-16-0 ★1안 ⓐ). 정본: docs/03-trd/TRD.md §2·§3·§4 R3.38, shared packages/shared/src/sidebar-folders.ts.
-- 기존 테이블 sidebar_folder_items에 열 1개 추가 + 백필 + 인덱스 1개. 새 테이블 0.
-- 잠금: ALTER TABLE ... ADD COLUMN ... DEFAULT 0(상수 DEFAULT)은 테이블 재작성 없이 메타데이터만 바꾼다. 짧은 ACCESS EXCLUSIVE 잠금은 실행기 트랜잭션이 끝날 때까지 유지된다.
--   백필 UPDATE는 사용자당 배치 ≤ SIDEBAR_FOLDER_ITEMS_LIMIT(500)행이라 작다(운영 사용자 수 한 자릿수).
-- 백필: 폴더별 row_number() OVER (PARTITION BY folder_id ORDER BY conversation_id) - 1 = 0018 시절 화면 순서(대화 id 오름차순)와 같다 → 배포 직후 순서 변화 0.
-- DEFAULT 0을 남기는 이유: migrate는 운영 서버를 띄운 채 먼저 실행하고, 롤백하면 이전 코드가 다시 돈다. 이전 코드의 INSERT는 position을 모르므로
--   DEFAULT가 없으면 NOT NULL 위반으로 채널 넣기가 깨진다. 새 코드는 (position, conversation_id)로 정렬해 중복 0을 견디고, 그 폴더에 쓸 때 0..n-1로 재번호한다.
-- 롤백: 이전 서버 코드로만(열·인덱스 유지 — 이전 코드는 이 열을 읽지 않는다). 단방향(DOWN 없음).
-- 스키마 중립: 이름을 스키마로 한정하지 않는다(실행기가 search_path의 스키마에 적용). 트랜잭션은 실행기가 연다.

-- 0-based 폴더 안 순서. 서버가 쓰기마다 그 폴더를 0..n-1로 재번호한다(사용자 advisory 잠금으로 직렬화 — 유니크 제약 없음).
ALTER TABLE sidebar_folder_items
  ADD COLUMN position integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT sidebar_folder_items_position_check CHECK (position >= 0);

UPDATE sidebar_folder_items i
SET position = ranked.ord
FROM (
  SELECT user_id, conversation_id, (row_number() OVER (PARTITION BY folder_id ORDER BY conversation_id) - 1)::integer AS ord
  FROM sidebar_folder_items
) ranked
WHERE i.user_id = ranked.user_id AND i.conversation_id = ranked.conversation_id AND i.position <> ranked.ord;

-- 폴더별 순서 조회(GET·프레임 conversation_ids 정렬, 재번호 대상 읽기).
CREATE INDEX sidebar_folder_items_folder_position_idx ON sidebar_folder_items (folder_id, position);
