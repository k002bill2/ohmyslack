import { z } from 'zod';

/** 첨부 계약(정본: TRD §6-1, §3 attachments 라우트, §4 첨부 projection). 테스트는 이 상수를 읽는다(정본 수치 복제 금지). */
export const ATTACHMENT_MIMES = Object.freeze(['audio/mpeg', 'image/png', 'image/jpeg', 'image/webp'] as const);
export type AttachmentMime = (typeof ATTACHMENT_MIMES)[number];
/** 파일당 상한 10 MiB(10,485,760바이트). 업로드 라우트만 이 body 상한 예외를 쓴다. */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
/** 메시지당 첨부 상한. */
export const ATTACHMENTS_PER_MESSAGE_MAX = 4;
/** 미결속 첨부 유예(업로드 후 이 시간 안에 메시지에 결속되지 않으면 삭제). */
export const ATTACHMENT_UNBOUND_TTL_MS = 60 * 60 * 1000;
/** 보존(제안): 오디오 30일, 이미지 90일. 경과 시 바이트 삭제·메타 유지. */
export const ATTACHMENT_RETENTION_DAYS = Object.freeze({ audio: 30, image: 90 } as const);

/* ── 문서·텍스트 첨부(정본: TRD §6-1-1 R3.5·R3.6, ADR-002 §4) ─────────────────────────────── */

/** 한글 문서 저장 MIME(hwpx·hwp, TRD §6-1-1 (1) 표). 문서 MIME 목록과 웹 G-195 안내 분류가 이 목록 하나에서 파생한다. */
export const ATTACHMENT_HWP_MIMES = Object.freeze(['application/hwp+zip', 'application/x-hwp'] as const);
/** 문서 9종 저장 MIME(TRD §6-1-1 (1) 표). OOXML 매크로형 3종은 매크로 감지 시 저장 MIME. */
export const ATTACHMENT_DOC_MIMES = Object.freeze([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-word.document.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel.sheet.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  ...ATTACHMENT_HWP_MIMES,
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
] as const);
/**
 * 텍스트 계열 7종(R3.6 + file-types-ext). 판정은 UTF-8 유효 + NUL 0 + 확장자로 MIME 확정. 봇 응답 Content-Type은 `; charset=utf-8`을
 * 붙이고, 사람 응답은 문서와 같이 octet-stream이다(TRD §6-1-1 (6)).
 */
export const ATTACHMENT_TEXT_MIMES = Object.freeze([
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/html',
  'application/json',
  'application/xml',
  'application/yaml',
] as const);
export type AttachmentDocMime = (typeof ATTACHMENT_DOC_MIMES)[number];
export type AttachmentTextMime = (typeof ATTACHMENT_TEXT_MIMES)[number];

/**
 * 텍스트 계열 MIME → 허용 확장자(소문자, 점 제외, 첫 번째가 정규형) 정본. 서버 판정(`doc-sniff` TEXT_KINDS)과 웹 `accept`·표지가
 * 이 표 하나에서 파생한다(중복 하드코딩 금지). 명시적 제외: svg(스크립트 가능 이미지), xhtml, env, 실행 파일.
 */
export const ATTACHMENT_TEXT_EXTENSIONS: Readonly<Record<AttachmentTextMime, readonly string[]>> = Object.freeze({
  'text/plain': Object.freeze([
    'txt', 'log',
    'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift',
    'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'sql', 'css', 'scss', 'toml', 'ini', 'conf',
  ]),
  'text/markdown': Object.freeze(['md']),
  'text/csv': Object.freeze(['csv']),
  'text/html': Object.freeze(['html', 'htm']),
  'application/json': Object.freeze(['json']),
  'application/xml': Object.freeze(['xml']),
  'application/yaml': Object.freeze(['yaml', 'yml']),
});
/** 파일명이 필수인 계열(문서 + 텍스트). 마이그레이션 0005(0010에서 텍스트 계열 확장)의 `(mime IN …) = (filename IS NOT NULL)` CHECK와 같은 집합. */
export const ATTACHMENT_FILE_MIMES = Object.freeze([...ATTACHMENT_DOC_MIMES, ...ATTACHMENT_TEXT_MIMES] as const);
export type AttachmentFileMime = AttachmentDocMime | AttachmentTextMime;
/** 저장 가능한 모든 MIME(미디어 4 + 문서 + 텍스트). */
export const ATTACHMENT_ALL_MIMES = Object.freeze([...ATTACHMENT_MIMES, ...ATTACHMENT_FILE_MIMES] as const);
export type AttachmentAnyMime = AttachmentMime | AttachmentFileMime;

/** 문서·텍스트 파일당 상한 25 MiB(26,214,400바이트). 업로드 라우트(사람·봇) body 상한도 이 값. */
export const ATTACHMENT_DOC_MAX_BYTES = 25 * 1024 * 1024;
/** 문서·텍스트 보존(TRD §6-1-1 (7)): 90일. */
export const ATTACHMENT_DOC_RETENTION_DAYS = 90;
/** 사람 계정 동시 업로드 상한(초과 429, TRD §6-1-1 (2) ★). */
export const ATTACHMENT_HUMAN_CONCURRENT_UPLOADS = 2;

/** 판정기 자원 상한(TRD §6-1-1 (2) ★). */
export const DOC_ZIP_MAX_ENTRIES = 5000;
export const DOC_ZIP_MAX_CD_BYTES = 2 * 1024 * 1024;
export const DOC_ZIP_MAX_NAME_BYTES = 1024;
export const DOC_ZIP_EOCD_SCAN_BYTES = 22 + 65535;
export const DOC_OLE_MAX_DIR_SECTORS = 1024;
export const DOC_OLE_MAX_DIR_ENTRIES = 4096;
/** FAT·DIFAT·미니 FAT 체인 순회 총 단계 상한(= 25 MiB / 512B). */
export const DOC_OLE_MAX_CHAIN_STEPS = ATTACHMENT_DOC_MAX_BYTES / 512;
export const DOC_SNIFF_DEADLINE_MS = 1000;

/** 파일명 전달 헤더(퍼센트 인코딩 UTF-8)와 상한(TRD §6-1-1 (5)). */
export const ATTACHMENT_FILENAME_HEADER = 'x-attachment-filename';
export const ATTACHMENT_FILENAME_HEADER_MAX_BYTES = 1024;
export const ATTACHMENT_FILENAME_MAX_CHARS = 200;
export const ATTACHMENT_FILENAME_MAX_BYTES = 255;
export const ATTACHMENT_FILENAME_FALLBACK_STEM = 'document';

/** 415 하위 코드(TRD §3 R3.6). 사람·봇 업로드 공통, 본문·파일명 미포함. */
export const ATTACHMENT_415_CODES = Object.freeze(['unsupported_media_type', 'extension_mismatch', 'macro_extension_mismatch', 'encrypted_document'] as const);
export type Attachment415Code = (typeof ATTACHMENT_415_CODES)[number];

export function isAttachmentFileMime(value: string): value is AttachmentFileMime {
  return (ATTACHMENT_FILE_MIMES as readonly string[]).includes(value);
}

export function isAttachmentTextMime(value: string): value is AttachmentTextMime {
  return (ATTACHMENT_TEXT_MIMES as readonly string[]).includes(value);
}

/** 한글 문서(hwpx·hwp) MIME인지 — `ATTACHMENT_HWP_MIMES` 단일 정의에서 판정(웹 G-195 안내 분류). */
export function isAttachmentHwpMime(value: string): value is (typeof ATTACHMENT_HWP_MIMES)[number] {
  return (ATTACHMENT_HWP_MIMES as readonly string[]).includes(value);
}

export function isAttachmentMime(value: string): value is AttachmentMime {
  return (ATTACHMENT_MIMES as readonly string[]).includes(value);
}

/** 메시지 projection의 첨부 행(이력·sync·WS·봇 공통). `expired`=바이트 삭제됨(`deleted_at` 존재 또는 `expires_at` 경과). */
export const attachmentViewSchema = z.object({
  id: z.uuid(),
  mime: z.enum(ATTACHMENT_ALL_MIMES),
  byte_size: z.number().int(),
  duration_ms: z.number().int().nullable().optional(),
  width: z.number().int().nullable().optional(),
  height: z.number().int().nullable().optional(),
  expires_at: z.string(),
  expired: z.boolean(),
  /** 문서·텍스트 계열의 정규화 원 파일명(미디어는 null/생략, TRD §6-1-1 (5)). */
  filename: z.string().nullable().optional(),
  /** 매크로 감지(TRD §6-1-1 (3)). 미디어·PDF·텍스트는 false. */
  has_macros: z.boolean().optional(),
});

export type AttachmentView = z.infer<typeof attachmentViewSchema>;

export const attachmentIdsSchema = z.array(z.uuid()).max(ATTACHMENTS_PER_MESSAGE_MAX);

export const attachmentUploadQuerySchema = z.object({ conversation_id: z.uuid() }).strict();

/** 업로드 응답: 미결속 첨부(메시지 생성 `attachment_ids`로 결속). */
export const attachmentUploadResponseSchema = z.object({
  attachment_id: z.uuid(),
  attachment: attachmentViewSchema,
});

export type AttachmentUploadResponse = z.infer<typeof attachmentUploadResponseSchema>;

/**
 * 첨부 미리보기 S1 상한(정본: TRD §6-1-2 (4)·(6), ADR-005). 텍스트·CSV·HTML 원문 미리보기(웹 Range 요청)가 쓰는 바이트 상한이다
 * (HTML 렌더 정화 입력 상한은 따로 `PREVIEW_HTML_MAX_BYTES`). CSV 행 상한은 머리글을 뺀 데이터 행 수다 — 넘는 행·열은 그리지 않고 「일부만 표시」.
 */
export const PREVIEW_TEXT_MAX_BYTES = 1024 * 1024;
/**
 * 서버가 격리 컨테이너에서 PNG 페이지로 변환하는 판정 MIME(TRD §6-1-2 (1)) — S2 PDF · S3 Office · S4 HWP·HWPX(H2Orestart) = 문서 9종 전부.
 * HTML은 PNG 변환 대상이 아니다(ADR-005 §7 D1 원안 복귀, 2026-12-10 — 격리 컨테이너 정화 HTML을 `/render` sandbox iframe으로, `PREVIEW_HTML_MIME`).
 * 서버 고정 필터 표(`preview-service.ts`)와 웹 카드 진입·뷰 종류(`preview-load.ts`)가 이 목록 하나에서 파생한다.
 */
export const PREVIEW_CONVERTED_MIMES = ATTACHMENT_DOC_MIMES;
export type PreviewConvertedMime = (typeof PREVIEW_CONVERTED_MIMES)[number];
/**
 * 정화 HTML 렌더 대상 판정 MIME(TRD §6-1-2 (7), ADR-005 §7 D1): `/preview`가 정화 작업을 만들고 `rendered`로 답하며, 본문은 `/render`가 inline으로만 낸다.
 */
export const PREVIEW_HTML_MIME = 'text/html' satisfies AttachmentTextMime;
/**
 * 정화 HTML 입력 상한(8 MiB, TRD §6-1-2 (6)·(7), ADR-005 §7 D1 r2). 원문 텍스트 상한(`PREVIEW_TEXT_MAX_BYTES`)과 분리 — 실문서 1.5 MB(> 1 MiB),
 * 첨부 상한 25 MiB, 정화 시간·메모리 실측(REPORT)으로 정했다. **잘린 HTML은 렌더하지 않는다**(태그 중간 절단 위험): 첨부가 이 값을 넘으면 서버는
 * 작업 없이 `unavailable` `too_large`, 웹은 「원문」(앞 1 MiB)으로 연다. 격리 컨테이너 정화기도 넘는 입력을 거부한다(sanitize_html.py MAX_INPUT_BYTES).
 */
export const PREVIEW_HTML_MAX_BYTES = 8 * 1024 * 1024;
/**
 * 정화 HTML 산출물 상한(16 MiB = 입력 상한 × 2). 실문서 같은 현실 문서는 엔티티가 풀려 입력과 비슷하거나 작다(실측 REPORT). 이스케이프 확장
 * (`&` → `&amp;` 5배 등)만으로 커진 병적 입력은 넘으면 `conversion_failed`. 컨테이너 stdout 상한(`PREVIEW_OUTPUT_MAX_BYTES`)보다 작다.
 */
export const PREVIEW_HTML_OUTPUT_MAX_BYTES = 2 * PREVIEW_HTML_MAX_BYTES;
export const PREVIEW_CSV_MAX_ROWS = 500;
export const PREVIEW_CSV_MAX_COLS = 50;


/* ── 첨부 미리보기 S2 변환 파이프라인(정본: TRD §6-1-2 (2)·(3)·(4) R3.19·R3.20, ADR-005, docprev-spike 실측) ─────── */

/** 페이지 상한. 넘는 쪽은 그리지 않고 `truncated:true`. */
export const PREVIEW_MAX_PAGES = 20;
/** PNG 긴 변(`pdftoppm -scale-to`). 각 PNG IHDR 폭·높이 상한도 이 값. */
export const PREVIEW_MAX_EDGE_PX = 1600;
/**
 * 페이지 PNG 1개 상한(4 MiB). 넘으면 작업 전체 `conversion_failed`. ★ = min(4 MiB, 실측 최대 × 1.25를 0.5 MiB 단위로 올림)(SEC-01,
 * 2026-12-09 PREVIEW_REAL 실측: 일반 텍스트 A4 0.61 MiB · RGB 잡음 A4 5.14 MiB → 6.5 MiB > 4 MiB라 4 MiB). 잡음 같은 고엔트로피 쪽은 실패한다.
 */
export const PREVIEW_PAGE_MAX_BYTES = 4 * 1024 * 1024;
/** 실행 마감 — 호스트 타이머가 슬롯 획득 시점부터 잰다(컨테이너 기동 포함). 만료 시 `docker kill`. */
export const PREVIEW_DEADLINE_MS = 35_000;
/** `docker kill`이 끝나지 않아도 실행 마감 + 이 값에 슬롯을 반환한다(2차 마감). */
export const PREVIEW_KILL_GRACE_MS = 20_000;
/** 컨테이너 안 `timeout -s KILL` 보조 상한(실행 마감보다 짧게). */
export const PREVIEW_INNER_TIMEOUT_MS = 30_000;
/** 전역 변환 슬롯·대기열. */
export const PREVIEW_CONCURRENCY = 1;
export const PREVIEW_QUEUE_MAX = 5;
/** 대기 상한 = 대기열 × (실행 마감 + 2차 마감) = 275초 — 작업 생성부터 슬롯 획득까지. 초과는 기억하지 않는다. */
export const PREVIEW_QUEUE_WAIT_MAX_MS = PREVIEW_QUEUE_MAX * (PREVIEW_DEADLINE_MS + PREVIEW_KILL_GRACE_MS);
/** 실행 마감으로 끝난 작업만 메모리에 기억하는 기간(그동안 504 `preview_timeout`, DB 미저장). */
export const PREVIEW_TIMEOUT_MEMO_MS = 10 * 60 * 1000;
/** docker를 띄우지 못한 작업(`unavailable`) 뒤 게이트 전체를 기억하는 기간 — 그동안 새 작업 0, 503 `preview_unavailable`(DB 미저장). */
export const PREVIEW_UNAVAILABLE_MEMO_MS = 30_000;
/** 사용자당 대기·실행 중 작업 상한(같은 첨부 합류는 세지 않음). 초과 503 `preview_busy`. */
export const PREVIEW_QUEUE_MAX_PER_USER = 2;
/** 컨테이너 stdout(tar) 상한 = 20 × 4 MiB + tar 오버헤드 1 MiB. 초과 즉시 `docker kill`·`conversion_failed`. */
export const PREVIEW_OUTPUT_MAX_BYTES = PREVIEW_MAX_PAGES * PREVIEW_PAGE_MAX_BYTES + 1024 * 1024;
/** docker stderr 읽기 상한(원문은 로그에 남기지 않음, B6). */
export const PREVIEW_STDERR_MAX_BYTES = 64 * 1024;
/** 202 재조회 간격(웹). */
export const PREVIEW_POLL_INTERVAL_MS = 1000;

/**
 * `unavailable` 응답의 code(TRD §6-1-2 (2)). `encrypted`·`conversion_failed`만 DB 캐시 대상이다. `too_large` = HTML 첨부가 `PREVIEW_HTML_MAX_BYTES`
 * 초과(정화 작업 0, 매 요청 계산).
 */
export const PREVIEW_UNAVAILABLE_CODES = Object.freeze(['unsupported', 'encrypted', 'conversion_failed', 'expired', 'too_large'] as const);
export type PreviewUnavailableCode = (typeof PREVIEW_UNAVAILABLE_CODES)[number];
/** 미리보기 오류 code(503·504 본문 `error.code`). */
export const PREVIEW_ERROR_CODES = Object.freeze(['preview_busy', 'preview_unavailable', 'preview_timeout', 'preview_quota_exceeded'] as const);
export type PreviewErrorCode = (typeof PREVIEW_ERROR_CODES)[number];
/**
 * 사용자별 미리보기 생성 바이트 상한(저장한 PNG 합, SEC-01) = 업로드 일 바이트와 같은 500 MiB·같은 24시간 이동 창. 넘으면 새 작업 없이
 * 429 `preview_quota_exceeded` + Retry-After(가장 오래된 기록이 창을 벗어날 때까지). 캐시 조회·합류는 상한과 무관. 판정은 작업 생성 전,
 * 기록은 저장 후라 진행 중 작업만큼(사용자당 최대 2건) 넘을 수 있다.
 */
export const PREVIEW_DAILY_BYTES_PER_USER = 500 * 1024 * 1024;
/**
 * SNAP-SEC-01: 슬롯을 마감까지 붙잡은 작업(실행 마감 `timeout`·kill)이 일일 생성 바이트 창에 기록하는 고정 비용. ★규칙 = 마감 실패는 가장 큰 성공보다
 * 싸지 않다 → stdout 상한 `PREVIEW_OUTPUT_MAX_BYTES`(81 MiB). 500 MiB 창이면 사용자당 하루 마감 실패 7건 뒤 429(판정은 작업 전·기록은 뒤, 최악 슬롯 점유 ≈ 7 × 35초 ≈ 4분).
 * 빨리 끝난 정상 실패(`conversion_failed`·`encrypted`·`unsupported` 등 저장된 실패)·docker 불가(`unavailable`)·원본 삭제로 버린 결과·대기 상한 초과·합류는 기록하지 않는다 —
 * 정상 사용자의 미리보기가 빠른 실패 7건으로 하루 막히는 피해를 피한다(TRD §6-1-2 (4), THREAT_MODEL TM-ATT-15).
 */
export const PREVIEW_FAILED_JOB_COST_BYTES = PREVIEW_OUTPUT_MAX_BYTES;

const previewPageSchemaOf = (maxEdge: number) =>
  z.object({
    page_no: z.number().int().min(1).max(PREVIEW_MAX_PAGES),
    width: z.number().int().min(1).max(maxEdge),
    height: z.number().int().min(1).max(maxEdge),
  });

export const attachmentPreviewPageSchema = previewPageSchemaOf(PREVIEW_MAX_EDGE_PX);

/**
 * 좁은 화면 HTML 「전체 보기」 스냅샷 쪽 크기(CSS px, ADR-005 §7 D1-a, TRD §6-1-2 (8)): 정화 HTML을 헤드리스 Chromium이 이 쪽 크기로 인쇄하고
 * pdftoppm이 긴 변을 `PREVIEW_SNAPSHOT_MAX_EDGE_PX`로 맞춘다(1280×1800 → 1920×2700 PNG). 값은 docker/docconv/preview.sh `@page` 주입과 같아야 한다
 * (apps/server/test/attachments/preview-snapshot.unit.test.ts가 대조). 폭 = 웹 「보기 크기」 기준 폭(본문 영역이 이보다 좁을 때만 전환).
 */
export const PREVIEW_SNAPSHOT_PAGE_WIDTH_PX = 1280;
export const PREVIEW_SNAPSHOT_PAGE_HEIGHT_PX = 1800;
/**
 * 스냅샷 쪽 PNG 긴 변(`preview.sh html-snap` `pdftoppm -scale-to`, 서버 IHDR 검사·스키마 상한) = 쪽 높이 1800 × DPR 1.5 → 1920×2700.
 * 스냅샷 전용 — PDF·Office·HWP 쪽은 `PREVIEW_MAX_EDGE_PX`(1600) 그대로. 근거(docprev-sharp 실측, TRD §6-1-2 (8)): 1138 폭(DPR ≈0.89)은
 * iPhone(DPR 3) 390 폭에서 확대 전부터 흐림. DPR 2(2560×3600)는 실행 마감·메모리 여유 기준을 넘어 탈락.
 */
export const PREVIEW_SNAPSHOT_MAX_EDGE_PX = 2700;
export const attachmentSnapshotPageSchema = previewPageSchemaOf(PREVIEW_SNAPSHOT_MAX_EDGE_PX);
/** 스냅샷 `unavailable` code: `conversion_failed` = 저장된 실패(쪽·출력 상한 초과 포함), `timeout` = 실행 마감 기억 중(저장 0). */
export const PREVIEW_SNAPSHOT_UNAVAILABLE_CODES = Object.freeze(['conversion_failed', 'timeout'] as const);

/**
 * 좁은 화면 HTML 스냅샷 상태(TRD §6-1-2 (8)) — `POST /api/attachments/{id}/preview/snapshot` 응답 본문(202 pending · 200 ready·unavailable)이자
 * `rendered.snapshot` 필드. `none` = 아직 요청 없음(GET에서만). 쪽 PNG는 기존 `GET …/preview/pages/{n}`(HTML 첨부면 스냅샷 쪽)으로 받는다.
 */
export const attachmentSnapshotSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('none') }),
  z.object({ status: z.literal('pending') }),
  z.object({
    status: z.literal('ready'),
    page_count: z.number().int().min(1).max(PREVIEW_MAX_PAGES),
    truncated: z.boolean(),
    pages: z.array(attachmentSnapshotPageSchema).min(1).max(PREVIEW_MAX_PAGES),
  }),
  z.object({ status: z.literal('unavailable'), code: z.enum(PREVIEW_SNAPSHOT_UNAVAILABLE_CODES) }),
]);

export type AttachmentSnapshot = z.infer<typeof attachmentSnapshotSchema>;

/** `GET /api/attachments/{id}/preview` 응답(200 ready·rendered·unavailable, 202 pending). */
export const attachmentPreviewResponseSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ready'),
    page_count: z.number().int().min(1).max(PREVIEW_MAX_PAGES),
    truncated: z.boolean(),
    pages: z.array(attachmentPreviewPageSchema).min(1).max(PREVIEW_MAX_PAGES),
  }),
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('unavailable'), code: z.enum(PREVIEW_UNAVAILABLE_CODES) }),
  /**
   * HTML 정화 완료(TRD §6-1-2 (7)) — 본문은 `GET /api/attachments/{id}/render`(sandbox iframe 전용). 잘린 HTML은 렌더하지 않으므로 항상 원본 전체다.
   * `snapshot`(TRD §6-1-2 (8)): 좁은 화면 「전체 보기」 상태. **없으면 기능 꺼짐**(`PREVIEW_HTML_SNAPSHOT_ENABLED=false` 또는 이 필드를 모르는 서버) — 웹은 전환을 그리지 않는다.
   */
  z.object({ status: z.literal('rendered'), snapshot: attachmentSnapshotSchema.optional() }),
]);

export type AttachmentPreviewResponse = z.infer<typeof attachmentPreviewResponseSchema>;
