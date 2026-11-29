-- 0010 텍스트 계열 확장(file-types-ext): HTML·JSON·XML·YAML 저장 MIME 4종 추가. 정본: docs/03-trd/TRD.md §6-1-1 (1)·R3.6,
-- 상수 packages/shared/src/attachments.ts ATTACHMENT_TEXT_MIMES. 0005 패턴 그대로 두 CHECK를 DROP/ADD한다. 단방향(롤백 없음).
-- 스키마 중립: 이름을 스키마로 한정하지 않는다(실행기가 search_path의 스키마에 적용). 트랜잭션은 실행기가 연다.
-- 기존 행: 집합을 넓히기만 하므로 0009까지의 모든 행이 그대로 통과한다(재작성·백필 0).

ALTER TABLE attachments DROP CONSTRAINT attachments_mime_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_mime_check CHECK (mime IN (
  'audio/mpeg', 'image/png', 'image/jpeg', 'image/webp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-word.document.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel.sheet.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  'application/hwp+zip',
  'application/x-hwp',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  'application/json',
  'application/xml',
  'application/yaml'));

-- 문서·텍스트 계열이면 파일명 필수, 미디어면 NULL.
ALTER TABLE attachments DROP CONSTRAINT attachments_filename_presence_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_filename_presence_check CHECK ((mime IN (
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-word.document.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel.sheet.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  'application/hwp+zip',
  'application/x-hwp',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  'application/json',
  'application/xml',
  'application/yaml')) = (filename IS NOT NULL));
