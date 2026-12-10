---
title: "ohmyslack 기술요구사항 — GPT-Luna"
tags: [ohmyslack, trd, architecture]
status: active
created: 2026-11-07
---

# TRD — ohmyslack (내부 코드명)

- 상태: R3 최종안 (R3.3 개정, 2026-11-08 ADR-001 채택; R3.5 문서 첨부 계약 §6-1-1, 2026-11-13 — 구현 대기; R3.6 정본 정합 — 415 하위 코드·텍스트 계열 첨부·기기 세션 계약, 2026-11-13 — 구현 대기; R3.7 첨부 표시 순서 = 요청 `attachment_ids` 순서·`attachments.bind_order`, 2026-11-14)
- 작성자: GPT-Luna
- 입력: BUZZ_ROUND2_DOCS.md, BUZZ_ROUND3_FINAL.md, PRD v1.3(R3.3 반영), `docs/decisions/ADR-001-hermes-agent-integration.md`, R1 개발설계서·디자인 레퍼런스, GPT-Sol·Claude-Opus·Claude-Fable R2 리뷰
- 정합성: FR ID·우선순위·수용 기준은 PRD 정본을 따릅니다. 저장소·단계·테스트 계약은 개발설계서 정본을 따르고, 토큰·브레이크포인트·레이아웃·컴포넌트·IME 규칙은 디자인 레퍼런스 정본을 따릅니다.

## 1. 시스템과 범위

확정 방향은 개인 전용 메신저입니다. 영환님 계정 하나로 Mac·다른 Mac·휴대폰이 로그인하며, 앱 인증과 Tailscale 접근 인증은 별개입니다. Mac에서 단일 Fastify 프로세스와 PostgreSQL을 구동합니다. DB가 대화·메시지·읽음 상태의 단일 원장이고 WebSocket은 best-effort 알림 경로입니다. 모바일 웹과 PWA는 MVP입니다.

~~~text
[Mac / iPhone browser or PWA]
  ├─ HTTPS REST ─────────────┐
  └─ WSS / same-origin cookie ┤
                              v
                  [Tailscale Serve HTTPS]
                    tailnet-only reverse proxy
                              │ → 127.0.0.1
                              v
              [Fastify static UI + REST + WS]
                              │
                              v
                  [PostgreSQL single ledger]
            messages + global changes + read cursors

[Hermes gateway (same Mac)] ── Bearer ──► 127.0.0.1:<BOT_PORT>
                    [bot listener: /api/bot/v1/** + WS]   (Serve 대상 아님, §5-2)
[Fastify] ── outbound HTTPS ──► [Web Push service]       (§6-2)
~~~

스택은 React + TypeScript + Vite, Node.js + Fastify, PostgreSQL, 같은 앱의 PWA입니다. 설치 기록의 Node 26.12.1은 확인된 설치 버전이지 승인된 runtime pin은 아닙니다. 목표 major는 Node 26이며, 착수 때 공식 Node.js release 표에서 26.x가 지원 LTS인지 확인하고 그 LTS 최신 보안 패치의 정확한 버전을 `.nvmrc`, `engines`, CI, lockfile에 함께 고정합니다. 26.x가 아직 지원 LTS가 아니면 당시 지원 중인 LTS major를 사용하고 이 문서를 갱신합니다. PostgreSQL 운영 버전과 연결 경계는 착수 전 확인 항목입니다.

MVP는 본인 다기기 대화 동기화, 합성 계정으로 초대·DM 권한 검증, 채널·1:1 DM·1단 스레드·수정/삭제·멘션·unread·실시간·복구·모바일 PWA입니다. 타인 초대/tailnet 추가는 별도 승인입니다. Redis, Slack API/브리지, 지속(영구) 오프라인 발신 큐, 사용자 본문 지속 캐시, 검색, presence, 네이티브 앱, Electron은 MVP 의존성에서 제외합니다. **최소 첨부(§6-1)·Web Push(§6-2)·Hermes 봇(§5-2)은 v1.3에서 MVP에 포함**하며 일반 파일은 제외합니다.

## 2. 데이터 모델

UUID는 공개 개체 ID, `timestamptz`는 UTC 시각입니다. 아래는 구현 가능한 제약의 계약이며, 구체적인 migration 문법은 개발설계서의 저장소 규칙을 따릅니다. 모든 FK는 아래에서 정한 `ON DELETE`를 사용합니다. 사용자를 비활성화할 때는 `users.status`만 바꾸며, `workspace_members`에는 중복 status를 두지 않습니다.

| 테이블 | 주요 필드·제약 | 역할 |
|---|---|---|
| `workspaces` | `id uuid PK`, `name text NOT NULL`, `created_at timestamptz NOT NULL` | 고정 1개. 참조 FK는 `ON DELETE RESTRICT` |
| `users` | `id uuid PK`, `email_norm text UNIQUE NOT NULL`, `display_name text NOT NULL`, `password_hash text NULL`, `status text NOT NULL CHECK (status IN ('active','disabled'))`, `kind text NOT NULL DEFAULT 'human' CHECK (kind IN ('human','bot'))`, `CHECK ((kind='human') = (password_hash IS NOT NULL))` | 실제 계정 1명과 합성 계정, 봇 계정(§5-2). 비활성화의 기준 필드. 봇의 `email_norm`은 `<slug>@bot.invalid`(RFC 2606 예약 TLD, 로그인 불가 식별자) |
| `workspace_members` | `workspace_id`, `user_id`, `role text CHECK (role IN ('owner','member')) NOT NULL`, composite PK, 두 FK `ON DELETE RESTRICT` | 단일 workspace 멤버십·관리 권한 |
| `invites` | `id uuid PK`, `token_hash text UNIQUE NOT NULL`, `created_by uuid NOT NULL`, `expires_at timestamptz NOT NULL`, nullable `used_at timestamptz`, nullable `revoked_at timestamptz` | 만료·1회 사용. 사용자 FK `RESTRICT`, token 원문 미저장 |
| `sessions` | `id uuid PK`, `user_id uuid NOT NULL`, `token_hash text UNIQUE NOT NULL`, `created_at timestamptz NOT NULL`, `last_seen_at timestamptz NOT NULL`, `expires_at timestamptz NOT NULL`, nullable `revoked_at timestamptz`, nullable `device_label text`(R3.6, `CHECK (device_label IS NULL OR char_length(device_label) BETWEEN 1 AND 64)`) | 기기별 세션. 사용자 FK `ON DELETE CASCADE`. `device_label`은 §5-3 생성 규칙의 거친 라벨만(원문 User-Agent·IP 저장 0), 마이그레이션 ★`0006_session_device_label.sql`(1c 구현 시 반영, 기존 행은 NULL) |
| `conversations` | `id uuid PK`, `workspace_id uuid NOT NULL`, `kind text CHECK (kind IN ('channel','dm')) NOT NULL`, nullable `name text`, nullable `name_norm text`, nullable `normalized_pair_key text`, `last_seq bigint NOT NULL DEFAULT 0`, `created_at timestamptz NOT NULL`; unique `(workspace_id,id)` | `workspace_id` FK `RESTRICT`; 채널은 `(workspace_id,name_norm)` 부분 unique; DM은 `normalized_pair_key` 부분 unique |
| `conversation_members` | `(conversation_id,user_id)` PK, `joined_at`, `joined_seq bigint`, nullable `left_at` | 양 FK `RESTRICT`; 재참여 시 `joined_seq=last_seq`로 갱신. 접근은 현재 `left_at IS NULL`만 허용 |
| `messages` | `id uuid PK`, `conversation_id uuid NOT NULL`, `seq bigint NOT NULL`, `author_id uuid NOT NULL`, `client_message_id uuid NOT NULL`, nullable `thread_root_id uuid`, nullable `body text`, `created_at timestamptz NOT NULL`, nullable `edited_at timestamptz`, nullable `deleted_at timestamptz`; unique `(conversation_id,id)`, `(conversation_id,seq)`, `(conversation_id,author_id,client_message_id)` | 대화 FK `RESTRICT`, 작성자 FK `RESTRICT`, `(conversation_id,thread_root_id)` 자기참조 FK `RESTRICT`; tombstone 외에는 body NOT NULL |
| `sync_clock` | singleton `id integer PRIMARY KEY CHECK(id=1)`, `last_change_id bigint NOT NULL DEFAULT 0` | 전역 커서 할당 잠금 행. 서비스 시작 시 1행 생성 |
| `conversation_changes` | `change_id bigint UNIQUE NOT NULL`, `conversation_id uuid NOT NULL`, `message_id uuid NOT NULL`, `op text CHECK (op IN ('create','edit','delete','react')) NOT NULL`(R3.13 `react` = 반응 변경, 마이그레이션 `0011`), `created_at timestamptz NOT NULL` | 전역 변경 로그. message FK `RESTRICT`; 메시지 본문·mention snapshot은 저장하지 않음 |
| `conversation_read_state` | `(conversation_id,user_id)` PK, `last_read_seq bigint NOT NULL`, `updated_at` | 대화 본문 읽음 위치 |
| `thread_read_state` | `(root_message_id,user_id)` PK, `last_read_seq bigint NOT NULL`, `updated_at` | 스레드별 읽음 위치. root FK `RESTRICT` |
| `thread_unread_targets` | `(root_message_id,user_id)` PK, `qualified_at timestamptz NOT NULL` | PRD §7-7의 스레드 대상 자격을 기록; 편집·삭제 뒤에도 자격 유지. root/user FK `RESTRICT` |
| `message_mentions` | `(message_id,user_id)` PK | 메시지와 멤버 FK `RESTRICT`; 수정 시 재계산, 삭제 시 같은 트랜잭션에서 제거 |
| `message_reactions` | `(message_id,user_id,emoji)` PK, `emoji text CHECK (char_length(emoji) BETWEEN 1 AND 16)`, `created_at timestamptz NOT NULL`; 인덱스 `(message_id,created_at)` | R3.13, P1 FR-MSG-11, 마이그레이션 `0011`. 메시지 FK `ON DELETE CASCADE`, 사용자 FK `RESTRICT`. emoji는 shared `REACTION_EMOJI`의 정본 문자열만(정규화는 서버 경계). 메시지 삭제 트랜잭션에서 행 제거 |
| `saved_messages` | `(user_id,message_id)` PK, `saved_at timestamptz NOT NULL DEFAULT now()`(서버가 서비스 시계 값으로 넣음); 인덱스 `(user_id,saved_at DESC,message_id DESC)` | R3.14, P1 FR-MSG-12, 마이그레이션 `0012`(추가형, 기존 테이블 변경·백필 0, 롤백은 이전 서버 코드로만 — DB 유지). 사용자 FK `RESTRICT`, 메시지 FK `ON DELETE CASCADE`. **사용자 개인 상태** — `conversation_changes`·sync change log에 기록하지 않음. 메시지 삭제 트랜잭션에서 그 메시지의 행 제거. 탈퇴·채널 삭제 시 행은 남기고 조회에서 거름 |
| `thread_mutes` | `(user_id,root_message_id)` PK, `muted_at timestamptz NOT NULL`(서버 서비스 시계 값); 인덱스 `(user_id,muted_at DESC)` | **R3.16**, P1 FR-MSG-15, 마이그레이션 `0013`(추가형, 기존 테이블 변경·백필 0, 롤백은 이전 서버 코드로만 — DB 유지). 사용자 FK `RESTRICT`, 원문 FK `ON DELETE CASCADE`(saved와 같음 — 메시지는 tombstone이라 실제 발화는 없음). `root_message_id`는 최상위 원문만(서비스 검사). **사용자 개인 상태** — `conversation_changes`·sync change log에 기록하지 않음. `thread_unread_targets`(대상 자격)와 독립: 끄기가 자격을 만들거나 지우지 않음. 탈퇴·채널 삭제 시 행은 남기고 조회·필터에서 거름 |
| `message_reminders` | `(user_id,message_id)` PK, `remind_at timestamptz NOT NULL`, `created_at timestamptz NOT NULL`, nullable `fired_at timestamptz`(선점·발송 처리 시각); 부분 인덱스 `(remind_at) WHERE fired_at IS NULL`, 인덱스 `(user_id,remind_at)` | **R3.17**, P1 FR-MSG-16, 마이그레이션 `0014`(추가형, 기존 테이블 변경·백필 0, 롤백은 이전 서버 코드로만 — DB 유지). 사용자 FK `RESTRICT`, 메시지 FK `ON DELETE CASCADE`(tombstone이라 실제 발화 없음 — 발송·조회 때 `deleted_at`로 거름). **사용자 개인 상태** — `conversation_changes`·sync change log에 기록하지 않음. `saved_messages`와 독립(저장 없이 걸 수 있고, 저장 취소가 알림을 지우지 않음). 다시 걸면 `remind_at` 교체 + `fired_at = NULL`. 메시지 삭제 트랜잭션에서 그 메시지의 행 제거(숨은 행이 사용자 상한을 차지하지 않게). 탈퇴·채널 삭제 시 행은 남기고 조회에서 거름(재가입하면 다시 보임) |
| `bot_tokens` | `id uuid PK`, `bot_user_id uuid NOT NULL` FK users `ON DELETE CASCADE`, `token_hash text UNIQUE NOT NULL`(SHA-256), `label text NOT NULL`, `created_at`, nullable `last_used_at`, nullable `revoked_at`; 부분 unique: 봇당 미폐기 토큰 **최대 2개**(회전 겹침용, 서비스 검사) | 봇 인증(§5-2). 원문 미저장 |
| `attachments` | `id uuid PK`, `conversation_id uuid NOT NULL`, `uploader_id uuid NOT NULL`, nullable `message_id uuid`(결속 전 NULL), `mime text CHECK (mime IN ('audio/mpeg','image/png','image/jpeg','image/webp'))`, `byte_size integer CHECK (byte_size BETWEEN 1 AND 10485760)`, `sha256 text NOT NULL`, nullable `duration_ms`/`width`/`height`, `created_at`, `expires_at timestamptz NOT NULL`, nullable `deleted_at` | 첨부 메타데이터(§6-1). `(conversation_id,message_id)`→messages 복합 FK `RESTRICT`. 문서 확장(`filename`·`has_macros`·MIME 12종 = 문서 9 + 텍스트 3·상한 26,214,400)은 §6-1-1 마이그레이션 `0005`(1b 구현 시 반영). 텍스트 계열 7종 확장(R3.12)은 마이그레이션 `0010`. nullable `bind_order smallint`(R3.7, 마이그레이션 `0007`): 결속 때 요청 `attachment_ids`에서의 0부터 위치. 0007 이전에 결속된 행은 NULL(백필 없음) |
| `attachment_blobs` | `attachment_id uuid PK` FK `ON DELETE CASCADE`, `bytes bytea NOT NULL` | 바이트 분리 저장(목록 조회가 bytea를 읽지 않게). 보존 만료·메시지 삭제 시 행 삭제 |
| `attachment_previews` (R3.18, ADR-005) | `attachment_id uuid PK` FK attachments `ON DELETE CASCADE`, `status text CHECK (status IN ('ready','failed'))`, nullable `failure_code text CHECK (failure_code IN ('unsupported','encrypted','conversion_failed'))`(`status='failed'`일 때만 NOT NULL), nullable `page_count smallint`(`ready`면 1..`PREVIEW_MAX_PAGES`), `truncated boolean NOT NULL DEFAULT false`, `created_at timestamptz NOT NULL` | 첨부 미리보기 캐시(§6-1-2, 마이그레이션 ★`0015` 추가형). 일시 상태(busy·timeout·unavailable)는 저장하지 않음. 원본 바이트 삭제(만료 CTE·메시지 삭제 트랜잭션·안전망)와 같은 문장/트랜잭션에서 삭제 |
| `attachment_preview_pages` (R3.18) | `(attachment_id, page_no)` PK, `attachment_id` FK attachment_previews `ON DELETE CASCADE`, `page_no smallint CHECK (page_no >= 1)`, `png bytea NOT NULL`, `width smallint NOT NULL`, `height smallint NOT NULL`, `byte_size integer NOT NULL` | PNG 페이지 바이트 분리 저장(B10, `attachment_blobs`와 같은 이유). 상태 행 삭제 시 CASCADE |
| `attachment_html_renders` (R3.29, ADR-005 §7 D1 원안 복귀) | `attachment_id uuid PK` FK attachments `ON DELETE CASCADE`, `status text CHECK (status IN ('ready','failed'))`, nullable `failure_code text CHECK (failure_code IN ('conversion_failed'))`(`failed`일 때만 NOT NULL), nullable `html bytea`(`ready`일 때만 NOT NULL — 정화 HTML UTF-8), nullable `byte_size integer`(`ready`면 `octet_length(html)`), `created_at timestamptz NOT NULL`. `truncated` 열 없음(잘라서 그리지 않음 — §6-1-2 (7)) | 첨부 HTML 정화 결과 캐시(§6-1-2 (5)·(7), 마이그레이션 ★`0016_attachment_html_renders.sql` 추가형). `attachment_previews`와 별도인 이유: 운영에 S4 HTML PNG 행이 같은 PK로 남아 있어 새 결과를 막음 — HTML은 이 테이블만 읽고 쓰며 남은 PNG 행은 읽지 않고 원본과 함께 지움. 원본 바이트 삭제와 같은 문장/트랜잭션에서 삭제 |
| `push_subscriptions` | `id uuid PK`, `user_id uuid NOT NULL` FK `CASCADE`, `session_id uuid` FK sessions `CASCADE`, `endpoint text UNIQUE NOT NULL`, `p256dh text NOT NULL`, `auth text NOT NULL`, `vapid_key_id text NOT NULL`, `created_at`, nullable `last_success_at` | 기기(세션)별 구독(§6-2). 로그아웃·세션 폐기 시 함께 삭제 |
| `metric_daily` | `day date`, `event text`, `dims jsonb`(검증된 allowlist 필드만), `count integer` — PK `(day, event, dims)` | 로컬 계측 일 단위 집계(PRD §10, 마이그레이션 0009). 식별자·본문 열 없음. 일자는 UTC, 오늘 포함 7일 밖 행은 기동 시·24시간마다 삭제. 서버는 프로세스 메모리에서 합산한 뒤 주기 flush(`METRIC_FLUSH_INTERVAL_MS`)로 행마다 `count + n`을 올리고, 종료 시 마지막 flush를 시도한다(실패분은 다음 flush에 재합산하는 최선 노력, 버퍼 키 상한 `METRIC_MAX_KEYS`). 저장 호출 1회는 쓰기 상한 `METRIC_WRITE_TIMEOUT_MS`(flush 주기보다 짧음)로 끊어 실패·재합산하고, 계측 쿼리는 트랜잭션 로컬 서버측 `statement_timeout`(`METRIC_STATEMENT_TIMEOUT_MS` < 쓰기 상한)으로 DB에서 취소된다(pool 전역 설정 불변). 포기했지만 정착하지 않은 저장 호출이 `METRIC_MAX_ABANDONED`(2)개면 그 주기 저장을 건너뛴다(계측이 쥐는 연결·대기 자리 기록기 단독 ≤ 2·retention 겹침 시 ≤ 3, 정착하지 않으면 정지하되 주기마다 `metric_write_failed`). 상한(연결 대기 포함)이 COMMIT 왕복과 겹치면 그 flush의 1행이 과대 집계될 수 있다(상한 초과 flush마다 최대 1행) |

모든 `id`, `*_id`, `user_id`, `conversation_id`, `workspace_id`는 `uuid NOT NULL`이며 PK/FK 구성 컬럼은 예외 없이 타입이 일치합니다. 식별·관계 컬럼은 PK, FK, nullable 표기가 없는 한 `NOT NULL`입니다. 시각은 `timestamptz NOT NULL`(nullable로 표시된 종료·폐기 시각 제외), 정렬·읽음·변경 cursor는 `bigint NOT NULL`입니다. enum은 표의 `CHECK` 허용값으로 제한합니다. `name_norm`은 channel 행에서 필수, `normalized_pair_key`는 DM 행에서 필수입니다. `messages.body`/`deleted_at` 조합은 미삭제 본문 또는 삭제 tombstone만 허용합니다.

필수 인덱스: `messages(conversation_id,seq DESC)`, `messages(conversation_id,thread_root_id,seq)`, `conversation_changes(change_id)`, `conversation_changes(conversation_id,change_id)`, `conversation_members(user_id,conversation_id)`, `message_mentions(user_id,message_id)`, `attachments(message_id)`, `attachments(expires_at) WHERE deleted_at IS NULL`, `bot_tokens(bot_user_id) WHERE revoked_at IS NULL`. 메시지 본문은 `text NOT NULL`이며 `length(body) <= 4000`; 삭제 행은 `body IS NULL AND deleted_at IS NOT NULL`입니다. 빈 메시지는 거부합니다. **첨부 메시지도 비어 있지 않은 본문을 가집니다**(FR-MSG-01 불변, ADR-001 §3-g 선택 b) — 어댑터는 caption 또는 파일명, 웹은 자리 문구로 채웁니다. 길이는 Unicode code point 기준입니다.

채널 이름은 앞뒤 공백을 제거하고 Unicode NFC 정규화 후 case-fold한 `name_norm`으로 유일성을 검사합니다. DM 쌍 키는 두 사용자 UUID를 정렬해 만든 고정 표현이며, 두 사용자 멤버십은 생성 트랜잭션에서 함께 만듭니다. `thread_root_id` 복합 FK는 `(conversation_id,id)` unique key를 참조하며 원문은 같은 대화에 있어야 하고 그 원문 자체는 `thread_root_id IS NULL`이어야 합니다. 복합 FK와 서비스 검증으로 대화 경계를 보장하고, root가 답글인 입력은 거부합니다. 물리 삭제 대신 tombstone을 사용합니다.

메시지 생성·수정·삭제는 membership 확인과 관련 row 잠금, 메시지·mention·change 기록을 단일 트랜잭션으로 처리합니다. 메시지별 `seq`는 conversation 행 잠금 안에서 증가합니다. 전역 `change_id`는 매 변경 트랜잭션에서 `sync_clock` singleton row를 갱신해 할당합니다. 이 row 잠금은 직전 변경 트랜잭션이 commit/rollback할 때까지 유지되므로 커서 순서가 commit 순서와 일치합니다. PostgreSQL sequence의 할당 순서에 기대지 않습니다. 메시지 변경과 커서 갱신은 원자적입니다. 같은 `(conversation_id, author_id, client_message_id)`와 같은 payload 재시도는 원래 결과를 반환하고, 다른 payload는 409입니다. ACK와 WS 알림은 commit 이후에만 발생합니다.

수정 이력은 `conversation_changes`의 본문 없는 식별자·op 기록과 현재 `messages` 상태를 함께 사용합니다. sync는 변경 row를 그대로 내보내지 않고 페이지 내 message id를 모아 현재 상태로 접습니다. 삭제된 메시지는 body와 mention이 없는 tombstone으로만 응답하고, 삭제 트랜잭션은 mention row를 제거합니다. 따라서 삭제 이후 과거 커서부터 여러 페이지를 재생해도 본문 snapshot이 재등장하지 않습니다. 백업 보존 중인 과거 사본 제거는 서비스 sync replay와 별개인 보존 정책입니다.

읽음 상태는 계정 기준 `max(current, request)`로만 증가합니다. 멤버십 생성/재참여 때 `joined_seq=conversations.last_seq`를 저장하고 본문 read cursor도 이 값으로 초기화해 이전 대화가 신규 unread가 되지 않게 합니다. seq 숫자에 중간 값이 없어도 원문/답글/삭제로 생긴 정상 간격이므로, read cursor는 현재 화면에서 정렬된 대상 종류의 마지막 표시 메시지로 판정합니다. 사용자가 원문을 작성하거나 답글을 작성하거나 다른 사용자가 보낸 메시지에서 mention을 받으면 해당 `(root_message_id,user_id)`를 `thread_unread_targets`에 삽입합니다. 스레드 read-state가 없는 대상 사용자는 초기 cursor를 `joined_seq`로 취급하므로 멤버십 이후의 접근 가능한 답글을 unread로 셉니다. 자격을 얻은 뒤 mention/답글이 수정·삭제돼도 대상 행은 유지하며, 접근을 잃으면 목록/집계에서 제외합니다. 단순히 스레드를 열어 본 것은 대상 자격을 만들지 않습니다. read cursor가 이미 더 앞서 있으면 뒤로 이동시키지 않습니다. 본문 읽음은 실제 화면에서 마지막으로 연속 표시한 top-level `seq`, 스레드 읽음은 해당 root의 실제 답글 중 마지막 연속 표시 위치여야 합니다. 서버는 대상 대화/root의 membership, root가 top-level인지, 요청 seq가 그 범위에서 실제로 존재하는 최대 seq 이하인지 확인하고 범위 밖 요청은 400으로 거부합니다. 자기 메시지와 삭제 tombstone은 unread에서 제외합니다.

## 3. HTTP 계약

모든 요청은 same-origin JSON, UUID, UTC RFC3339를 사용합니다(첨부 업로드 body는 원시 바이트, §6-1; 봇 리스너 요청은 §5-2). 사용자 권한은 서버 세션으로 결정하고 body의 `user_id`를 권한 판정에 사용하지 않습니다. 목록은 cursor paging, 최대 100개이며 offset은 금지합니다. 오류는 `{error:{code,request_id}}`이며 본문·token·SQL·stack을 포함하지 않습니다.

| Route | 계약·권한 |
|---|---|
| `POST /api/auth/login`, `POST /api/auth/logout` | 로그인·현재 기기 로그아웃. DB 세션 즉시 revoke |
| `GET /api/me`, `GET /api/sessions` | 현재 계정·기기 세션. `GET /api/sessions`(`access: account`)는 `{sessions:[{id,device_label,created_at,last_seen_at,current}]}` — 본인의 살아 있는 세션만(남의 세션·폐기·만료 세션 미포함), `device_label: string \| null`(§5-3), `current: boolean`(요청 세션 여부). R3.6 계약(1c 구현 대기) |
| `DELETE /api/sessions/{id}` | R3.6, P1 FR-AUTH-04(1c 구현 대기). `access: account`, CSRF·Origin 통제는 다른 상태 변경과 동일. 본인 세션만 폐기 → 204. 남의 세션 ID·없는 ID는 404(존재 오라클 0 — 둘을 구분하지 않음), 이미 폐기·만료된 본인 세션은 204(멱등), 현재 요청 세션 ID는 400(`POST /api/auth/logout` 사용). 폐기 후 5초 안 그 세션의 WS close + 그 세션의 push 구독 삭제(§5-3). 「다른 기기 모두」 일괄 라우트는 두지 않음(UI-D11) |
| `POST /api/invites`, `POST /api/invites/accept` | owner 발급, 만료/1회 token 원자적 교환; 외부 메일 없음 |
| `POST /api/invites/{id}/revoke` | owner 전용 초대 폐기(§5-1 S3) |
| `GET /api/members` | 활성 멤버 목록(초대·DM·멘션 후보). 본인 계정 세션 필요 |
| `GET /api/users/names?ids=` | 같은 워크스페이스 사용자 이름(비활성 포함) `{users:[{id,display_name,status,kind}]}`. UUID 1–100개(초과·형식 오류 400), 없는 ID는 빠질 뿐 200. 본인 계정 세션 필요, 봇 리스너 미노출 |
| `POST /api/admin/members/{user_id}/deactivate` | owner 전용. `users.status=disabled`, 세션 revoke, WS close |
| `GET /api/conversations` | 현재 접근 가능한 대화와 unread 요약. 대화별 추가 unread 호출 금지. **R3.16:** `unread_threads[]`는 본인이 끈(`thread_mutes`) 스레드를 빼되, 그 스레드에 읽지 않은 본인 대상 멘션이 있으면(`mention_count > 0`) 넣는다. 대화 `mention_count`·`unread_count`는 끄기와 무관 |
| `GET /api/conversations/discover?after=&limit=` | 아직 참여하지 않은 공개 채널 목록. join 전에는 메시지·멤버 정보를 반환하지 않음 |
| `POST /api/conversations` | `{kind:"channel",name}` 채널 생성. owner 전용(PRD FR-CONV-01) |
| `POST /api/conversations/{id}/join`, `DELETE /api/conversations/{id}/membership` | 공개 채널 참여·나가기. 나간 뒤 구독 즉시 해제 |
| `DELETE /api/conversations/{id}` | 공개 채널 소프트 삭제(P1 FR FR-CONV-06, 마이그레이션 `0008`: `conversations.deleted_at`·`deleted_by`, 채널 이름 유니크는 `deleted_at IS NULL` 부분 인덱스). 본문 없음 → 204. `access: conversation`(action `delete`, `assertAccess` 단일 판정): owner만 허용(멤버 여부 무관), 비owner 멤버 403 `forbidden`, 비멤버·없는 ID·이미 삭제 404 `not_found`, DM 400 `invalid_request`(DM 비멤버 owner는 404). 메인 리스너 전용(봇 리스너 미등록). 삭제된 대화는 접근 판정·목록·discover·join·전송 잠금에서 없는 대화와 같다. commit 후 기존 멤버의 구독을 끊고 `conversation.deleted`(사람)·`membership.changed left`(봇)를 보냄. `conversation_changes`에는 기록하지 않음(오프라인 기기는 재연결 시 목록으로 정합) |
| `POST /api/conversations/{id}/bots`, `DELETE /api/conversations/{id}/bots/{bot_user_id}` | owner가 참여 중인 공개 채널에 봇 추가·제거(access `conversation`, action `manage_bots`, P1 FR FR-BOT-08). 추가 201·이미 멤버 200, 제거 204(멱등). 제거 뒤 봇 구독 즉시 해제 |
| `POST /api/dms` | `{user_id}`로 DM 시작. 정렬된 pair key로 동시 중복 생성 방지 |
| `GET /api/conversations/{id}/members` | 활성 참여자 목록. 참여자만 접근 |
| `GET /api/conversations/{id}/messages?before_seq=&after_seq=&around_seq=&limit=` | 접근 가능한 대화 이력. `roots_only=true`로 본문만, 기본 최대 100건 |
| `GET /api/messages/{root_id}/replies?before_seq=&after_seq=&limit=` | 1단 답글 목록. root 대화 접근 검사 |
| `GET /api/messages/{id}/preview` | push 알림 본문용 평문 미리보기 `{text: string \| null}`(§6-2, shared `messagePreviewResponseSchema`). 접근 판정은 replies와 같은 `message` 메타·`read`(비참여자·없는 ID 404, 미인증 401). 서버가 마크다운 표식을 걷어 낸 평문을 최대 100 code point(초과 시 `…`)로 자르고, 삭제·평문 없음은 `null`. `Cache-Control: no-store`, 로그·계측 0. 메인 리스너 전용(봇 리스너 미등록) |
| `POST /api/conversations/{id}/messages` | `{client_message_id,body,thread_root_id?,attachment_ids?}`; 생성 메시지(`client_message_id` 포함)·seq·global `change_id` 반환. `attachment_ids`는 최대 4개, 같은 요청자가 올리고 아직 결속되지 않은 같은 대화 첨부만(§6-1). 멱등 payload 비교에 포함(첨부 ID **집합** 비교 — 순서만 바꾼 같은 키 재시도는 원결과·첫 요청의 순서를 반환). **R3.7:** 응답·이력·답글·`GET /api/sync`·WS 이벤트(사람·봇 경로 공통)의 `attachments` 배열은 이 요청 `attachment_ids`의 순서입니다. 같은 ID가 두 번 든 새 요청은 지금처럼 400 `invalid_attachments`(결속 0)이므로 순서는 첫 등장 위치 = 유일 위치입니다 |
| `POST /api/conversations/{id}/messages` — 비활성 상대 DM | DM 상대(보내는 사람 외 멤버, 봇 owner DM의 봇 포함)가 비활성이면 루트·답글 모두 403 `forbidden`(새 오류 코드 없음). DB·이벤트·push 변화 없음. 판정 전에 같은 멱등 키 재시도는 원결과를 반환. 편집·삭제·읽기·읽음·첨부 업로드/다운로드는 변경 없음 |
| `PATCH /api/messages/{id}` | 작성자만 수정. 새 `change_id`, 수정된 mention ID 반환 |
| `DELETE /api/messages/{id}` | 작성자만 tombstone 처리. 과거 본문/mention replay 방지 |
| `PUT /api/messages/{id}/reactions/{emoji}`, `DELETE /api/messages/{id}/reactions/{emoji}` | R3.13, P1 FR-MSG-11. 반응 추가·제거(둘 다 멱등). `access: message`(action `write`, `assertAccess` 단일 판정), 쿠키 세션 + Origin·CSRF(다른 상태 변경과 동일), 메인 리스너 전용(봇 리스너 미등록). `{emoji}`는 URL 인코딩한 이모지 문자열 — 서버가 NFC·U+FE0F 무시로 정규화해 shared `REACTION_EMOJI` 정본 문자열로 바꾸고, 목록 밖은 400 `invalid_reaction`(저장 0). 응답 200 `{message_id, change_id, reactions}`(shared `reactionWriteResponseSchema`); 변화 없는 멱등 재요청은 `change_id: null`(change·이벤트 0). 비참여자·없는·삭제된 메시지·삭제 채널 404 `not_found`(존재 은폐; 전송 확정 전 메시지는 서버 ID가 없어 같은 404). 메시지당 서로 다른 이모지 `REACTION_DISTINCT_MAX`(20) 초과의 **새** 이모지 409 `reaction_limit`(기존 이모지에 사람 추가는 허용). 계정별 쓰기 상한 초과 429 `rate_limited`(§5). 원문·답글 모두 가능. `edited_at`·unread·멘션·push 영향 0 |
| `PUT /api/messages/{id}/saved`, `DELETE /api/messages/{id}/saved` | R3.14, P1 FR-MSG-12. 저장·해제(둘 다 멱등). `access: message`(action `read` — 읽을 수 있는 메시지면 저장 가능, `assertAccess` 단일 판정; 트랜잭션 안에서 살아 있는 메시지·대화·현재 참여자를 다시 확인), 쿠키 세션 + Origin·CSRF, 메인 리스너 전용(봇 리스너 미등록). 응답 200 `{message_id, saved, saved_at}`(shared `savedWriteResponseSchema`; 해제는 `saved:false, saved_at:null`). 이미 저장이면 기존 `saved_at`(이벤트 0), 없던 해제도 200(이벤트 0). 비참여자·없는·삭제된 메시지·삭제 채널 404 `not_found`(존재 은폐). 새 저장이 사용자당 `SAVED_MAX_PER_USER`(1000, 사용자의 전체 저장 행 기준) 이상이면 409 `saved_limit`(기존 저장 재저장은 200). 계정별 쓰기 상한 초과 429 `rate_limited`(§5). 원문·답글 모두 가능. `conversation_changes`·unread·멘션·push·`edited_at`·반응 영향 0 |
| `GET /api/saved?cursor=&limit=` | R3.14, P1 FR-MSG-12. `access: account`. 최근 저장 순(`saved_at` 내림차순, 동률 `message_id` 내림차순) 키셋 페이지 `{items, next_cursor}`(shared `savedListResponseSchema`). 항목 `{message_id, conversation_id, conversation:{kind,name}, root_id, author_id, body, created_at, edited_at, attachment_count, saved_at}` — `root_id`는 답글이면 스레드 원문 id·원문이면 null, DM의 `name`은 null(대화 목록 규칙). `cursor`는 불투명 문자열(형식 밖 400 `invalid_request`), `limit` 기본 30·최대 `SAVED_PAGE_LIMIT_MAX`(50, 밖이면 400). **현재 활성 멤버(`left_at IS NULL`)인 대화·삭제 안 된 메시지·삭제 안 된 대화만**(재가입하면 다시 보임) |
| `GET /api/saved/ids` | R3.14, P1 FR-MSG-12. `access: account`. `{message_ids}`(목록과 같은 필터·순서, 최대 `SAVED_MAX_PER_USER`). 웹은 시작·재연결 복귀 때 이 응답으로 저장 표시를 맞춘다(개인 상태는 sync에 없으므로 이것이 수렴 경로) |
| `PUT /api/threads/{root_id}/mute`, `DELETE /api/threads/{root_id}/mute` | **R3.16**, P1 FR-MSG-15. 스레드 알림 끄기·켜기(둘 다 멱등). `access: message`(action `read` — `root_id`로 `assertAccess` 단일 판정; 트랜잭션 안에서 살아 있는 원문·대화·현재 참여자를 다시 확인), 쿠키 세션 + Origin·CSRF, 메인 리스너 전용(봇 리스너 미등록). `root_id`가 답글이면 400 `invalid_request`. 응답 200 `{root_message_id, muted, muted_at}`(shared `threadMuteWriteResponseSchema`; 켜기는 `muted:false, muted_at:null`). 이미 꺼져 있으면 기존 `muted_at`, 없던 켜기도 200. 비참여자·없는·삭제된 원문·삭제 채널 404 `not_found`(존재 은폐 — 끄기·켜기 모두. 원문 삭제 전에 만든 행은 남아 그 스레드의 남은 답글 필터에 계속 쓰임). 새 끄기가 사용자당 `THREAD_MUTE_MAX_PER_USER`(1000, 전체 행 기준) 이상이면 409 `thread_mute_limit`. 계정별 쓰기 상한 초과 429 `rate_limited`(§5). 답글 0개 원문도 가능. `conversation_changes`·읽음 위치·`thread_unread_targets`·`edited_at` 영향 0, 새 WS 프레임 0 |
| `GET /api/threads/muted` | **R3.16**, P1 FR-MSG-15. `access: account`. `{root_message_ids}`(`muted_at` 내림차순, 최대 `THREAD_MUTE_MAX_PER_USER`) — 현재 활성 멤버(`left_at IS NULL`)인 대화·삭제 안 된 대화의 행만(원문 삭제 여부 무관 — 남은 답글 필터에 계속 쓰임). 개인 상태는 sync·WS에 없으므로 웹은 시작·재연결 복귀·스레드 패널 열 때 이 응답으로 꺼짐 표시를 맞춘다 |
| `PUT /api/messages/{id}/reminder`, `DELETE /api/messages/{id}/reminder` | **R3.17**, P1 FR-MSG-16. 알림 걸기·바꾸기(PUT 본문 `{remind_at}` UTC RFC3339, shared `reminderWriteRequestSchema`)·지우기(DELETE — 예정 취소와 지난 알림 「완료」 공통). 둘 다 멱등. `access: message`(action `read`, `assertAccess` 단일 판정; 트랜잭션 안에서 살아 있는 메시지·대화·현재 참여자 재확인), 쿠키 세션 + Origin·CSRF, 메인 리스너 전용(봇 리스너 미등록). `remind_at`이 서버 시각 기준 `REMINDER_MIN_LEAD_MS`(60초) 미만 또는 `REMINDER_MAX_AHEAD_MS`(30일) 초과면 400 `invalid_reminder_time`(저장 0). 응답 200 `{message_id, remind_at, fired_at}`(shared `reminderWriteResponseSchema`; 지우기는 `remind_at:null, fired_at:null`). 같은 `remind_at` 재요청·없던 지우기는 200(변화 0). 새 알림이 사용자당 `REMINDER_MAX_PER_USER`(200, 전체 행 기준) 이상이면 409 `reminder_limit`(기존 행 시각 바꾸기는 허용). 계정별 쓰기 상한 초과 429 `rate_limited`(§5). 판정 순서 404 → 400 `invalid_reminder_time`(버킷 미소비) → 429 → 409(새 행일 때만); 본문 형식 위반(`remind_at` 누락·UTC `Z` 아님)은 라우트 스키마 단계의 400 `invalid_request`. 원문·답글 모두 가능. `conversation_changes`·unread·멘션·`edited_at`·반응·저장 영향 0, 새 WS 프레임 0 |
| `GET /api/reminders` | **R3.17**, P1 FR-MSG-16. `access: account`. `{items}`(shared `reminderListResponseSchema`, 최대 `REMINDER_MAX_PER_USER` — 페이지 없음) — `remind_at` 오름차순, 동률 `message_id` 오름차순. 항목 = `GET /api/saved` 항목 필드에서 `saved_at`을 빼고 `remind_at`·`fired_at`을 더한 것(`{message_id, conversation_id, conversation:{kind,name}, root_id, author_id, body, created_at, edited_at, attachment_count, remind_at, fired_at}`). 현재 활성 멤버인 대화·삭제 안 된 메시지·삭제 안 된 대화만(저장 목록과 같은 필터). 웹은 시작·재연결 복귀·목록 화면 열기·앱이 다시 보일 때 이 응답으로 메시지 표지·메뉴 라벨·목록을 맞춘다(개인 상태는 sync에 없음) |
| `GET /api/sync?after={change_id}&through={change_id?}&limit=` | 계정 전역 catch-up. 첫 페이지에서 watermark `through_cursor` 확정, 후속 페이지에 그대로 전달 |
| `GET /api/sync/snapshot?conversation_id=&before_seq=&limit=` | cursor 만료(410) 또는 새 기기 초기화. 응답에 요청 시작점의 `snapshot_cursor`, 선택 대화의 현재 메시지 상태 페이지, `has_more`와 `next_before_seq` 포함 |
| `PUT /api/read-state` | `{conversation_id,thread_root_id?,last_read_seq}`; 유효 위치 검사 후 단조 병합 |
| `GET /api/healthz` | 비민감 상태만 공개 |
| `POST /api/metrics` | PRD §10 2단계 클라이언트 계측 수집. `access: account`(쿠키 세션 + Origin·CSRF, 다른 상태 변경과 동일), 메인 리스너 전용(봇 리스너 미등록). 본문 `{records:[{event,dims,n}]}`(shared `clientMetricBatchSchema`, 본문 8KB·records 32개 상한, 넘으면 413·400). 8KB 초과 본문은 본문 파싱 단계라 인증(세션·CSRF) 전에 413이다(Host·Origin은 그보다 먼저 적용, 파싱 비용은 8KB로 유계). event는 클라이언트 3종(`sync_result`·`read_sync_result`·`client_state`)만, dims는 `toMetricRecord` allowlist(enum·구간값), `n`은 1..100 정수 — 위반 레코드는 개별로 버리고 202 `{"status":"accepted"}`(입력 반향 없음). 사용자별 분당 증분 합 300·창당 서로 다른 (event, dims) 키 64 초과분은 버림(고정 코드 `metric_client_limited` 창당 1회). 기록은 서버 기록기 메모리 합산 → 주기 flush(`metric_daily`). `Cache-Control: no-store` |
| `GET /api/stt/status` | R3.15, P1 FR-MSG-13. `access: account`(사람 세션, 미인증 401), 메인 리스너 전용(봇 리스너 미등록). 200 `{available, max_seconds, max_bytes}`(shared `sttStatusResponseSchema`, `max_seconds`=`STT_MAX_SECONDS` 60, `max_bytes`=`STT_MAX_BYTES` 4,194,304). `available` = 설정 활성 && whisper-cli·ffmpeg 실행 가능 && 모델 파일 읽기 가능(서버 시작 시 1회 판정·캐시, §6-3) |
| `POST /api/stt` | R3.15, P1 FR-MSG-13. `access: account`, 쿠키 세션 + Origin·CSRF(다른 상태 변경과 동일). 본문 = 원시 오디오 바이트 + `Content-Type`(§6-3 허용표). 200 `{text}`(shared `sttTranscriptResponseSchema`; 앞뒤 공백 제거, 무음·비발화 토큰만이면 `""`). 오류: 400 `invalid_request`(빈 본문) · 413 `stt_too_large` · 415 `stt_unsupported_media` · 429 `stt_rate_limited`(+`Retry-After`) · 503 `stt_unavailable`(비활성·파일 없음) · 503 `stt_busy`(대기열 초과) · 504 `stt_timeout` · 500 `stt_failed`. 검사 순서: 세션·CSRF(본문 수신 전) → 가용성 503 → 계정별 동시 1 초과 429 `stt_rate_limited`(본문 수신 전) → 크기 413 → 빈 본문 400·형식 415 → 계정 속도 429 → 대기열 503. 메인 리스너 전용 |
| `POST /api/attachments?conversation_id=` | conversation write. 원시 바이트 body + `Content-Type`; 미결속 `attachment_id` 반환(§6-1). 문서·텍스트는 `X-Attachment-Filename` 필수(§6-1-1). 웹 클라이언트의 이 요청은 웹 요청 20초 상한(`REQUEST_TIMEOUT_MS`, `apps/web/src/data/api.ts:44`, PR #31 `55ac812`)에서 **면제**됩니다(원시 바이트 요청은 마감 없이 보냄 — `api.ts:89`). 업로드 취소는 사용자의 「첨부 제거」(요청 abort)뿐입니다(UI-D4, UI_STATES §2-13). 본문 전(onRequest) 판정 순서와 사람 상한은 §6-1-1 (2): 411 `length_required`·413·404·429 `rate_limited`(분·일 `retry-after`) |
| `GET /api/attachments/{id}` | `access: attachment`(첨부의 대화 read 검사). HTTP Range(206) 지원, 응답 헤더는 §6-1 |
| `GET /api/attachments/{id}/preview` | R3.18(ADR-005 채택, FR-OPS-10). `access: attachment`. 200 `ready`·200 `rendered`(R3.29 — HTML 정화 완료)·202 `pending`·200 `unavailable`+`code`(R3.29: `too_large` 추가), 503 `preview_busy`·`preview_unavailable`, 504 `preview_timeout`, 429 `preview_quota_exceeded`(R3.22, §6-1-2 (2)). 메인 리스너 전용 |
| `GET /api/attachments/{id}/preview/pages/{n}` | R3.18. `access: attachment`. `image/png` + `inline` + `nosniff` + `no-store` + 첨부 sandbox CSP(§6-1-2 (2)). `PREVIEW_ENABLED=false`면 503 `preview_unavailable`(R3.22). 메인 리스너 전용 |
| `GET /api/attachments/{id}/render` | **S5(R3.29, ADR-005 §7 D1 원안 복귀 — R3.27 「폐기」를 되돌림).** `access: attachment`, 사람 세션만. 판정 MIME `text/html`만(그 밖 404), 정화 결과가 `ready`일 때 200 `text/html; charset=utf-8` + 렌더 전용 CSP(§5-1 S6-1). 접근 판정 뒤 `Sec-Fetch-Dest: iframe`·`Sec-Fetch-Site: same-origin`이 아니면 404, `PREVIEW_ENABLED=false`면 503 `preview_unavailable`(§6-1-2 (2)). 메인 리스너 전용 |
| `GET /api/push/vapid-public-key` | account. VAPID 공개키; push 비활성 시 404(§6-2) |
| `POST /api/push/subscriptions`, `DELETE /api/push/subscriptions/{id}` | account. 현재 세션 기기의 구독 등록·해제(§6-2). 구독 상한 세션당 1·사용자당 5, 다른 사용자 소유 endpoint 재등록은 새 구독 ID로 소유 이전 |

`GET /api/conversations` 각 항목은 `last_seq`, `last_read_seq`, `unread_count`, `mention_count`, `unread_thread_count`, `unread_threads[{root_message_id,last_read_seq,last_reply_seq,unread_reply_count,mention_count}]`를 포함합니다. 본문 `unread_count`는 읽지 않은 top-level 원문만 셉니다. `unread_threads`는 PRD §7-7에서 정한 자격이 있는 스레드만 포함하고, 대상별 `unread_reply_count`는 자기 답글·삭제 답글을 제외합니다. `mention_count`는 본인이 작성하지 않은 접근 가능 미열람 원문/답글에서 본인을 대상으로 한 mention만 세며, 본문 수에 스레드 수를 더하지 않습니다. 이 목록 응답은 사이드바 badge와 복귀 후 read-state snapshot의 데이터원이며 N+1 unread 요청을 만들지 않습니다. 답글 화면은 replies 응답과 사용자 read state로 표시합니다.

`/api/sync`는 전역 커서 기준으로 요청 `limit`은 1–500으로 제한하며 페이지당 최대 500개 change row를 스캔하고 `scanned_through`, `through_cursor`, `has_more`, `next_cursor`를 반환합니다. 현재 membership이 있는 대화의 변경만 payload에 싣고, cursor 자체는 모든 row를 안전히 스캔한 위치까지 전진시킵니다. 첫 페이지의 watermark는 해당 요청 시작 시점의 마지막 commit cursor입니다. 후속 페이지는 그 watermark까지만 읽으며, watermark에 도달하면 다음 동기화부터 더 새로운 변경을 읽습니다. 적용 키는 `change_id`; 메시지 projection은 message id와 최신 `seq/edited_at/deleted_at`을 사용해 중복 적용에 안전합니다. cursor가 보존 경계보다 오래됐으면 410을 반환합니다.

새 기기에 저장된 sync checkpoint가 없으면 먼저 현재 conversation list와 read snapshot을 읽고, 활성 대화별 `GET /api/sync/snapshot?conversation_id=...`에서 최근 100개 메시지 단위의 현재 상태를 채웁니다. 오래된 이력은 일반 messages paging으로 요청합니다. 첫 snapshot 응답의 `snapshot_cursor` 이후 모든 대화 snapshot 완료까지 `/api/sync?after=snapshot_cursor`로 다시 catch-up하고, conversation list/read snapshot을 한 번 더 읽은 뒤 catch-up watermark를 기기 checkpoint로 저장합니다. cursor 만료(410)도 같은 절차를 사용합니다. 체크포인트는 기기별 숫자 metadata만 저장할 수 있고 메시지 본문·인증 응답은 지속 저장하지 않습니다. 이 절차가 끝날 때까지 UI는 최신으로 표시하지 않습니다.

상태 코드는 400 입력/범위 오류, 401 인증 또는 비활성 계정, 403 참여자가 관리자 권한/타인 메시지 쓰기를 요청한 경우, 404 비멤버가 대화 단위 자원에 접근한 경우(존재 은폐), 409 멱등 충돌·반응 상한(`reaction_limit`, R3.13)·저장 상한(`saved_limit`, R3.14)·스레드 알림 끄기 상한(`thread_mute_limit`, R3.16)·나중에 알림 상한(`reminder_limit`, R3.17), 410 만료 cursor, 411 `length_required`(사람 첨부 업로드에 `Content-Length` 없음·chunked, §6-1-1), 413 첨부 상한 초과(§6-1), 415 허용목록 밖 첨부 형식(§6-1), 429 로그인 제한·봇 rate limit(§5-2)·사람 동시 업로드 상한과 분·일·미결속 업로드 상한 `rate_limited`(분·일은 `retry-after` 포함, 미결속은 없음, §6-1-1)·사람 반응 쓰기 상한(§5, R3.13)·사람 저장 쓰기 상한(§5, R3.14), 5xx 일반 오류입니다. 모든 route에 schema와 payload 상한 검증을 적용합니다.

415 하위 코드(R3.6): 첨부 업로드의 415는 `{error:{code,request_id}}`의 `code`로 아래 4개 중 하나를 냅니다(사람·봇 업로드 라우트 공통, 본문·파일명 미포함). 판정 순서는 §6-1-1 (4)를 따르고 한 요청에는 처음 걸린 사유 하나만 보냅니다.

| `code` | 조건 | 웹 표시(UI_STATES §2-13) |
|---|---|---|
| `unsupported_media_type` | 허용목록 밖 형식, 판정기 0개 일치·2개 이상 일치(폴리글랏), 선언 `Content-Type` 불일치, 판정기 자원 상한 초과·ZIP64·분할, 텍스트 판정 실패(유효 UTF-8 아님·NUL 포함) | G-54 형식 문구 |
| `extension_mismatch` | 원 파일명 확장자가 판정 형식의 허용 확장자가 아님(일반) | G-54 형식 문구(전용 문구 없음) |
| `macro_extension_mismatch` | 매크로가 감지된 OOXML이 `.docx/.xlsx/.pptx` 확장자로 옴 | G-56 |
| `encrypted_document` | 암호 걸린 문서(OLE `EncryptionInfo`·`EncryptedPackage`, ZIP 암호화 플래그) | G-54 형식 문구(전용 문구 없음) |

웹은 모르는 415 `code`(코드 없음 포함)를 G-54로 표시합니다. 미디어(§6-1) 업로드의 415도 `unsupported_media_type`입니다.

## 4. WebSocket·동기화

Endpoint는 same-origin `/api/ws`입니다. handshake에서 cookie session, 정확한 Origin, 활성 사용자 확인을 합니다. 모든 대화 접근은 개발설계서 정본의 `conversations.service.assertAccess(userId, conversationId, action)` 단일 경계를 통과합니다. 봇 연결은 §5-2의 **별도 봇 리스너** `/api/bot/v1/ws`에서 같은 이벤트 스키마를 씁니다. handshake는 `Authorization: Bearer`이며 쿠키·Origin을 받지 않습니다.

| 이벤트 | 방향·필드 |
|---|---|
| `conversation.subscribe` | client→server: `conversation_id`, `after_cursor`(마지막 완료된 sync checkpoint) |
| `conversation.subscribed` | server→client: `conversation_id`, `through_cursor` ACK |
| `message.created` | server→client: `conversation_id`, `change_id`, `message{id,seq,author_id,author_kind,client_message_id,thread_root_id,body,created_at,mention_user_ids,root_reply_count?,attachments[{id,mime,byte_size,duration_ms?,width?,height?,expires_at,expired:boolean}]}`; `author_kind`는 `users.kind`에서 서버가 채움(이력·sync projection 동일). 첨부 projection은 바이트 삭제 후에도 메타데이터를 유지하며 `expires_at`(보존 기한)과 `expired`(바이트 삭제됨 = `deleted_at` 존재 또는 `expires_at` 경과)를 이력·sync·이벤트에 공통으로 싣습니다. `expired=true`면 바이트 라우트는 404이고 웹은 만료 자리표시자를 그립니다(UI_STATES §2-5) |
| `message.updated` | server→client: `conversation_id`, `change_id`, 현재 message projection(`author_kind`·`attachments` 포함) 및 `mention_user_ids` |
| `message.deleted` | server→client: `conversation_id`, `change_id`, `message_id`, `seq`, `deleted_at`; body·mention 없음 |
| `message.reactions_updated` | R3.13, P1 FR-MSG-11. server→client: `conversation_id`, `change_id`, `message_id`, `reactions[{emoji,count,user_ids}]`(그 메시지의 **전체** 집계 — 클라이언트는 교체 접기). DB 커밋 후 대화 구독자(사람 연결)에만 팬아웃, 봇 연결에는 보내지 않음. 같은 변경은 `conversation_changes`에 op `react`로 남고, `GET /api/sync`·WS replay는 그 메시지의 현재 projection(반응 집계 포함, 사람 경로 `op: 'react'`)으로 접어 싣습니다. 봇 sync·봇 WS replay는 op `react` 행을 스캔에서 제외합니다. 메시지 projection(이력·답글·snapshot·sync·`message.created/updated`)의 `reactions`는 사람 경로에서 항상 있고(삭제 메시지 빈 배열, 정렬: 남아 있는 행 기준 첫 반응 시각 오름차순), 봇 경로에서는 필드가 없습니다. 메시지 삭제는 기존 `message.deleted`로 충분합니다(반응 행은 같은 트랜잭션에서 제거) |
| `saved.changed` | R3.14, P1 FR-MSG-12. server→client: `message_id`, `saved`, `saved_at`(해제면 null) — `conversation_id`·`change_id` 없음(개인 상태, 대화 구독과 무관). 저장 변경 DB 커밋 후 **그 사용자 본인의 사람 연결 전부**에만 보낸다(세션 재확인 후). 다른 사용자·봇 연결 0. 실제 변화가 없는 멱등 요청은 프레임 0. sync·WS replay에는 없으므로 재연결 복귀 때 `GET /api/saved/ids`로 수렴. 메시지 삭제로 사라진 저장은 별도 프레임 없이 기존 `message.deleted`로 정리 |
| `read.updated` | server→client: `conversation_id`, `thread_root_id?`, `last_read_seq`, `updated_at`; null root은 본문 읽음 |
| `sync.required` | server→client: REST catch-up 수행 지시 |
| `membership.changed` | server→client: `conversation_id`, `state: 'joined' \| 'left'`. 영향받는 봇의 모든 연결에만 보냄(대화 구독자 팬아웃 아님, P1 FR FR-BOT-09). `left`는 기존 멤버십 종료 처리(`error not_found` + 구독 삭제) 뒤에 보냄 |
| `conversation.deleted` | server→client: `conversation_id`. owner가 채널을 삭제했을 때(P1 FR FR-CONV-06) 그 채널에 멤버 행이 있었던 사람 사용자 전원(먼저 나간 사람 포함)과 삭제를 요청한 owner의 모든 연결에 보냄(중복 제거). 기존 구독 종료(`error not_found` + 구독 삭제) 뒤에 보냄. 봇은 삭제 시점 활성 봇의 연결에만 대신 `membership.changed left` |
| `error` | 비민감 `code`, `retryable` |

메시지 read/history 응답과 create/update 이벤트는 `mention_user_ids: uuid[]`를 제공하며, 본문 속 `@이름`은 표시용입니다. 멘션 집계는 ID 배열과 `message_mentions`를 기준으로 합니다. 답글 생성은 `root_reply_count`를 갱신해 이벤트 및 root 응답에 반영하며, 삭제된 답글은 이 수에서 제외합니다. 원문·답글 작성 및 수신 mention은 해당 root의 `thread_unread_targets`를 원자적으로 추가합니다. 읽은 메시지에 나중에 추가된 mention은 unread cursor를 후퇴시키지 않습니다. 수정은 같은 트랜잭션에서 mention 관계를 교체합니다.

복귀 순서는 인증 → `GET /api/sync` 페이지 catch-up → `GET /api/conversations`에서 목록·unread·읽음 snapshot → 현재 대화 구독입니다. 구독 서버는 listener를 먼저 등록하고 global cursor watermark를 읽은 뒤 `(after_cursor, through_cursor]`의 해당 대화 변경을 재생합니다. 이 동안 도착한 더 새 이벤트는 replay 다음에 전달하고, `conversation.subscribed` ACK는 replay 경계를 표시합니다. 클라이언트는 `change_id`로 live/replay 중복을 안전하게 처리합니다. 영속 sync checkpoint는 REST catch-up이 완료된 watermark에 대해서만 전진시키므로 서로 다른 대화의 live 이벤트 순서가 달라도 누락되지 않습니다. 나간 대화의 구독은 즉시 닫습니다.

cursor 만료 시 410 snapshot 절차를 사용하고 완료 전 최신 상태로 표시하지 않습니다. 모바일이 5분 이상 백그라운드에 있다가 복귀할 때 인증·메시지 변경·삭제·읽음 snapshot을 동기화합니다. WebSocket은 commit 후 알림만 담당하고, 이벤트 유실은 DB 변경 로그에서 회복합니다. 메모리 연결 목록은 전달 최적화입니다.

## 5. 인증·TR-SEC

- **사람 반응 쓰기 상한(R3.13, FR-MSG-11):** 계정별 60초 창 `REACTION_WRITES_PER_MINUTE`(60)회(추가·제거 합산, 메모리). 초과 429 `rate_limited`, 저장 0. 정본 상수 shared `packages/shared/src/reactions.ts`.
- **저장 상한(R3.14, FR-MSG-12):** 사용자당 `SAVED_MAX_PER_USER`(1000) — 사용자의 전체 저장 행 기준(탈퇴한 대화의 숨은 행 포함), 초과 새 저장 409 `saved_limit`. 계정별 60초 창 `SAVED_WRITES_PER_MINUTE`(60)회(저장·해제 합산, 변화 없는 멱등 요청 포함, 메모리, 버킷 `saved` — 반응 버킷과 분리). 초과 429 `rate_limited`, 저장 0. 목록 페이지 `SAVED_PAGE_LIMIT_MAX`(50)·기본 30. 정본 상수 shared `packages/shared/src/saved.ts`.
- **스레드 알림 끄기 상한(R3.16, FR-MSG-15):** 사용자당 `THREAD_MUTE_MAX_PER_USER`(1000, 전체 행 기준 — 탈퇴한 대화의 숨은 행 포함), 초과 새 끄기 409 `thread_mute_limit`. 계정별 60초 창 `THREAD_MUTE_WRITES_PER_MINUTE`(60)회(끄기·켜기 합산, 변화 없는 멱등 요청 포함, 메모리, 버킷 `thread_mute` — 반응·저장 버킷과 분리). 초과 429 `rate_limited`, 저장 0. 정본 상수 shared `packages/shared/src/thread-mute.ts`.
- **나중에 알림 상한(R3.17, FR-MSG-16):** 사용자당 `REMINDER_MAX_PER_USER`(200, 지난 알림 포함 전체 행), 초과 새 알림 409 `reminder_limit`. 계정별 60초 창 `REMINDER_WRITES_PER_MINUTE`(60)회(걸기·바꾸기·지우기 합산, 변화 없는 멱등 요청 포함, 메모리, 버킷 `reminder`). 초과 429 `rate_limited`. 시각 범위 `REMINDER_MIN_LEAD_MS`(60,000)·`REMINDER_MAX_AHEAD_MS`(30일 = 2,592,000,000). 스캔 주기 `REMINDER_SCAN_INTERVAL_MS`(30,000), 1회 선점 상한 `REMINDER_CLAIM_BATCH`(50), 늦은 발송 상한 `REMINDER_LATE_PUSH_MAX_MS`(12시간 = 43,200,000). 정본 상수 shared `packages/shared/src/reminders.ts`.

- 최초 owner 계정은 원격 HTTP 가입이 아니라 로컬 운영 런북에서 한 번만 생성합니다. 빈 DB에서만 성공하는 로컬 명령과 비노출 credential 입력을 사용하고, 이미 owner가 있으면 기존 계정·비밀번호를 덮어쓰지 않고 실패해야 합니다. secret은 로그에 쓰지 않고 password hash만 저장합니다. 초기 생성 성공·재실행 거부·원격 생성 거부·이후 초대 시작의 증거는 개발설계서 준비/인증 게이트에 기록합니다. 복구 절차는 외부 이메일 없이 로컬 운영으로 제한하며 상세 방법은 착수 전 확정합니다.
- 앱 인증은 tailnet 인증과 독립입니다. PRD 입력에 따라 이메일+비밀번호입니다. password hash는 검토된 Node 지원 해시 라이브러리를 사용하고, 착수 때 알고리즘·파라미터·라이브러리 버전을 보안 결정 기록에 고정합니다.
- 무작위 세션 token은 DB에 hash만 저장합니다. Cookie는 `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, host-only입니다. 세션 수명은 30일 sliding이며 매 인증 요청에서 연장합니다. 로그아웃·revoke·비활성화 후 5초 안에 해당 WS를 닫습니다.
- 상태 변경 HTTP는 session-bound CSRF custom header와 정확한 Origin 검사를 통과해야 합니다. `GET /api/me`가 session-bound `csrf_token`을 반환하고, 변경 요청은 `X-CSRF-Token`으로 돌려줍니다. GET/HEAD 부작용은 금지합니다.
- WS handshake와 각 subscription에서 cookie session·Origin·membership을 확인합니다. 인증 token은 URL·localStorage·로그에 두지 않습니다.
- 대화 목록·이력·수정·삭제·읽음·sync·subscribe는 같은 서버 접근 검사를 사용합니다. 비참여자는 대화 ID의 존재를 추론할 수 없습니다.
- 메시지는 안전한 text node로 렌더합니다. 줄바꿈·코드 fence는 inert text/code block으로 표시하고, 자동 링크는 `https`·`http`만 허용합니다. raw HTML과 다른 위험 scheme은 실행하지 않습니다. 메시지 본문 최대 4,000 Unicode code point, WS frame 최대 64 KiB입니다. 초과 입력은 저장 전에 거부합니다. 첨부 업로드 body 상한은 §6-1 값입니다(이 라우트만 예외, 전역 64 KiB 유지).
- 로그인 실패는 계정과 source IP별 15분 동안 최대 5회 허용하고 이후 15분 차단합니다. 차단 만료 뒤 정상 자격 증명 로그인 성공 시 해당 제한 카운터를 초기화합니다. 계정 존재를 드러내지 않는 동일 오류 응답을 사용합니다. 제한값은 단일 사용자 운영을 위한 제안값이며 구현 전 보안 검토에서 확인합니다.
- sync change 보존은 30일 또는 100,000개 change row 중 먼저 도달하는 경계까지입니다. 경계 이전 cursor는 410입니다. 삭제 본문을 담은 change snapshot은 존재하지 않습니다.
- 로그·계측에서 본문·초안·이메일·IP·user agent·식별 ID·token·cookie·URL query·raw stack을 제외합니다.

| ID | 요구사항 | 수용 기준 제안 |
|---|---|---|
| TR-SEC-01 | 매 요청 세션·활성 membership 확인 | 합성 비참여자의 목록·이력·sync·쓰기·구독 결과 0 |
| TR-SEC-02 | 비밀번호/세션/초대 secret 원문 미저장 | DB·로그에서 표식 원문 0 |
| TR-SEC-03 | CSRF header + Origin 검증 | 잘못된 출처·token 요청의 변경 0 |
| TR-SEC-04 | revoke·비활성화 WS 전파 | 5초 내 close, 후속 HTTP 401 |
| TR-SEC-05 | 안전한 입력 표시 | 합성 script·위험 링크 실행 0 |
| TR-SEC-06 | HTTP/WS schema 및 크기 제한 | 잘못된 입력 저장 없이 거절; 4,000 code point·64 KiB 경계 검사 |
| TR-SEC-07 | tailnet 전용 노출 | 앱·봇 listener 모두 loopback만; 봇 listener 포트는 Serve 설정에 없음; public port·Funnel 없음; Tailscale Serve HTTPS endpoint 허용 |
| TR-SEC-08 | 사용자 본문 지속 캐시 금지 | Cache API/IndexedDB/localStorage에 본문·인증 응답 없음 |
| TR-SEC-09 | 개인정보 없는 계측 allowlist | 허용목록 외 필드 0; 계측 실패가 메시지 처리를 막지 않음 |
| TR-SEC-10 | 백업/복원 경계 | 별도 승인·격리 복원 대조; shared-infra 변경 없음 |

### 5-1. 보안 결정 R3.2 (Jarvis ★, 2026-11-07 — `docs/08-security/THREAT_MODEL.md` §6 해소)

위 본문과 충돌하면 이 절이 우선합니다. 값은 단일 사용자 개인 운영 기준이며 G1 Security 리뷰에서 재확인합니다.

| # | 주제 | 결정 | 근거·대상 테스트 |
|---|---|---|---|
| S1 | 로그인 제한 출처 | 앱은 Serve 뒤 루프백 요청만 받으므로 **source IP 제한을 쓰지 않습니다.** 계정별 15분 5회 실패 → 15분 차단(본문 유지) + **전역** 15분 20회 실패 → 15분 차단. 프록시·Tailscale 신원 헤더는 제한 키로도 신뢰하지 않습니다 | §6 #1, NC-06·NC-18, FR-AUTH-06 |
| S2 | 초대 수명·엔트로피 | 수명 **72시간**, token은 CSPRNG 32바이트(base64url), DB에는 SHA-256 hash만 | §6 #2, NC-16 |
| S3 | 초대 폐기 | `POST /api/invites/{id}/revoke` 추가(owner, `admin` 메타). 폐기·사용·만료 token 수락은 같은 오류로 거부 | §6 #3, FR-AUTH-01 |
| S4 | 자격 증명 복구 | 로컬 전용 명령 `apps/server/bin/reset-password.ts`(비노출 입력). 성공 시 대상 계정 **전 세션 revoke + WS 5초 내 close** | §6 #4, NC-21 |
| S5 | HTTP 캐시 | `/api/**` 모든 응답 `Cache-Control: no-store` | §6 #5, NC-02 |
| S6 | 보안 헤더(정본 이동) | 모든 HTML·API 응답: `Content-Security-Policy: default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`. 디자인 §6의 `Referrer-Policy`는 이 행을 인용. 첨부 오디오는 `default-src 'self'`(media-src 폴백)로 허용하며, 첨부 다운로드 응답에만 `Content-Security-Policy: sandbox; default-src 'none'`을 씁니다(§6-1, R3.3). ★S2 구현 항목(R3.20, SEC F-09): 첨부 응답 CSP(`ATTACHMENT_CSP` — 다운로드·미리보기 PNG 공통)를 `sandbox; default-src 'none'; frame-ancestors 'none'`으로 바꾼다(`<img>`·다운로드 영향 0, 그때까지 첨부 응답에는 `frame-ancestors`가 없다) | §6 #6, NC-13 |
| S6-1 (R3.18, ADR-005 — **S5 구현, R3.29 D1 원안 복귀**) | 첨부 HTML 렌더 경로 CSP 예외 | **S5(R3.29 — R3.27 「폐기」를 되돌림, ADR-005 §7 D1 원안 복귀 2026-12-10):** HTML 「미리보기」는 격리 컨테이너 허용 목록 정화 산출물만 `GET /api/attachments/{id}/render`로 inline(§6-1-2 (7)). 이 응답에서만 전역 CSP를 `sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'`로 대체하고 `X-Content-Type-Options: nosniff`·`Cache-Control: no-store`·`Referrer-Policy: no-referrer`·`X-DNS-Prefetch-Control: off`·`Content-Disposition: inline`을 붙인다(라우트 onSend — 오류 응답 포함). Fetch Metadata 404는 §6-1-2 (2). 그 밖 HTML·API 응답은 S6 그대로(`frame-ancestors 'none'`), 미리보기 PNG·다운로드는 첨부 sandbox CSP(`frame-ancestors 'none'`). 아래는 R3.21 설계 기록(S5가 같은 요구를 구현 — S4 R3.27의 폐기 문장은 무효): S2 구현 항목(S1에는 이 경로 없음 — HTML도 원문 텍스트, ADR-005 §7 D1). 본문은 격리 컨테이너가 정화한 산출물만 inline(링크 `href`·외부 리소스 힌트 `link`·`meta`·`base`·`iframe`/`frame`/`object`/`embed`·`form`·스크립트 제거, 외부 URL 0 — sandbox·CSP만으로는 QA D-1·D-2를 막지 못함, §6-1-2 (7)). `GET /api/attachments/{id}/render` 응답에서만 전역 CSP를 `sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'`로 대체합니다 — 전역 `frame-ancestors 'none'`이 이 경로에서만 `'self'`가 되고(같은 출처 iframe 삽입 허용), 스크립트 0·외부 요청 0·opaque origin. `nosniff`·`Referrer-Policy: no-referrer`·`no-store` 유지 + `X-DNS-Prefetch-Control: off`(R3.20). `Sec-Fetch-Dest: iframe`·`Sec-Fetch-Site: same-origin`이 아닌 요청은 404(§6-1-2 (2)). 미리보기 PNG(`…/preview/pages/{n}`)는 첨부 sandbox CSP(S6 — S2에서 `frame-ancestors 'none'` 추가)이고, 메인 페이지 CSP(S6)는 바뀌지 않습니다(`default-src 'self'`가 같은 출처 frame 허용) | ADR-005 §2-6, THREAT_MODEL TM-ATT-17·18 |
| S7 | 세션 만료와 WS | 만료 시각 도달 시 열린 WS를 close(1008). WS 트래픽은 세션을 연장하지 않음(HTTP 인증 요청만 연장) | §6 #7, NC-10 |
| S8 | 세션 절대 상한 | sliding 30일 + **절대 90일** | §6 #9 |
| S9 | 비밀번호 해시·정책 | Node 26 내장 `crypto.argon2`(argon2id), memory 19456 KiB·passes 2·parallelism 1·tag 32바이트·salt 16바이트, PHC 문자열로 저장. 길이 12–128자(code point), 그 외 조합 규칙 없음 | §6 #13, NC-20 |
| S10 | owner 보호 | owner 자신 또는 마지막 owner 비활성화는 409, DB 무변경 | §6 #14, NC-19 |
| S11 | 401·계정 전환 시 checkpoint | 401 수신·로그아웃·다른 계정 로그인 시 sync checkpoint 삭제 | §6 #15, NC-14 |
| S12 | 복원 후 처리 | 복원 드릴 대상 DB에서 서비스 재개 전 전 세션·미사용 초대 무효화. 비활성화 목록 재적용 방식은 PRD ⚖️-3(백업) 결정 때 확정 | §6 #10, NC-23 |
| S13 | PG 노출(사실 확인) | shared-postgres는 `127.0.0.1:5432`에만 바인드(2026-11-07 `docker port` 확인), Serve 대상 아님 | §6 #11 |

TR-SEC 추가 행: **TR-SEC-11** 세션 cookie 속성(`HttpOnly`·`Secure`·`SameSite=Lax`·`Path=/`·host-only, 절대 90일) — 통합 테스트로 Set-Cookie 단언(NC-08). **TR-SEC-12** 로그인 제한(S1) — FR-AUTH-06.

TR-SEC 추가 행(R3.3, ADR-001): **TR-SEC-13** 봇 토큰 경계(§5-2) — 토큰 원문 DB·로그 0, 폐기·회전 후 옛 토큰 401·열린 봇 WS 5초 내 close, 봇 토큰으로 사람 `/api/**` 401·사람 쿠키로 봇 경로 401, `Origin`/`Cookie` 동봉 봇 요청 400, 봇 listener는 Serve에서 닿지 않음(FR-BOT-02). **TR-SEC-14** 첨부 응답 헤더·형식 판정(§6-1) — 매직 바이트 판정 불일치 415·상한 초과 413·저장 0, 다운로드 응답에 `no-store`·`nosniff`·`sandbox` CSP, 비참여자 404(FR-OPS-05). **TR-SEC-15** push payload 무본문·endpoint 허용목록(§6-2) — payload 허용 키 밖 필드 0(본문·대화 이름·작성자 이름 0), 허용목록 밖·비 https endpoint 등록 거부, 404/410 구독 삭제(FR-CLIENT-05). 따라서 TR-SEC 집합은 TR-SEC-01–15입니다.

위 표는 설계 제안이며 보안 감사나 구현 검증 결과가 아닙니다. 코드·DB·`.env`·인증정보·shared-infra에 접근하지 않았습니다.

### 5-2. 봇 인증·권한 (R3.3, ADR-001 §3-a–e)

봇 리스너와 봇 토큰 요청에 한해, 위 §3·§4·§5 본문·§5-1과 충돌하면 이 절이 우선합니다(사람 요청·메인 리스너 규칙은 바꾸지 않습니다). 수치는 단일 사용자 운영 **제안값**이며 미측정입니다. 구현 전 Security 리뷰에서 확인합니다.

1. **봇 계정**: `users.kind='bot'`, `password_hash` NULL, workspace role `member`. 생성·비활성화·토큰 발급/회전/폐기는 로컬 명령 `apps/server/bin/bot-admin.ts`(비노출 출력, 원격 경로 없음)만 사용합니다. 로그인 서비스는 kind=bot을 일반 실패와 같은 오류로 거부하고 `sessions` 행을 만들지 않습니다.
2. **토큰**: CSPRNG 32바이트 base64url에 접두사 `omsb_`(로그 마스킹·유출 스캔용). DB에는 SHA-256만 저장합니다. 원문은 발급 시 1회 출력합니다. 회전은 새 토큰 발급 → 어댑터 교체 → 옛 토큰 폐기 순서이며 봇당 미폐기 토큰은 2개까지입니다. 폐기·봇 비활성화 시 열린 봇 WS를 5초 안에 close합니다(TR-SEC-04와 같은 sweep). 만료 시각은 두지 않고(ADR-001 D-7 ★, 로컬 전용·회전 CLI로 관리) `last_used_at`을 기록합니다. `last_used_at`은 **분 단위 해상도**로만 갱신합니다(`LAST_USED_RESOLUTION_MS` 60,000 — 직전 값이 1분 안이면 UPDATE 없음, 토큰 요청마다 UPDATE 0).
3. **봇 리스너**: 별도 Fastify 인스턴스가 `127.0.0.1:<BOT_PORT>`에만 바인드합니다(bind 가드 재사용). Tailscale Serve 설정에 넣지 않습니다. 등록 라우트는 `/api/bot/v1/**`뿐이며 Host 허용목록은 `127.0.0.1:<BOT_PORT>`·`localhost:<BOT_PORT>`입니다. 메인 리스너는 `Authorization` 헤더를 인증에 쓰지 않습니다.
4. **CSRF·Origin 예외 범위**: 봇 리스너에서만 CSRF 헤더·Origin 일치 검사를 적용하지 않습니다. 근거: 쿠키를 인증에 쓰지 않으므로 브라우저 자동 자격 증명 첨부가 없습니다. 대신 **`Origin` 또는 `Cookie` 헤더가 있는 요청은 400으로 거부**(브라우저발 요청 차단)합니다. 메인 리스너의 기존 규칙(security.ts 전역 훅, accountGuard CSRF)은 바꾸지 않습니다.
5. **멤버십 상한**: 봇은 ① 봇 생성 시 CLI가 만드는 owner와의 DM ② owner가 웹에서 명시적으로 봇을 추가한 공개 채널(P1 FR FR-BOT-08)에만 참여합니다. 수치 상한은 두지 않습니다. 채널에서 봇이 읽는 메시지는 참여 시점 `joined_seq` 이후 메시지이며, 참여 전에 시작된 스레드는 통째로 제외합니다(P1 FR FR-BOT-09, 봇 행위자에만 적용). 봇 토큰용 `POST /api/dms`·채널 참여·멤버 추가·멤버 목록 조회 라우트는 등록하지 않습니다. 접근 검사는 기존 `assertAccess` 단일 경계를 그대로 씁니다.
6. **봇 라우트(최소)**: `GET /api/bot/v1/me`(봇 id, owner_user_id, 참여 대화 id 목록; P1 FR FR-BOT-09에서 `conversations[{id,kind}]`·`display_name` 추가, `conversation_ids`는 호환 유지), `GET /api/bot/v1/conversations/{id}/messages`, `GET /api/bot/v1/messages/{root_id}/replies`, `POST /api/bot/v1/conversations/{id}/messages`, `PATCH /api/bot/v1/messages/{id}`, `GET /api/bot/v1/sync`, `GET /api/bot/v1/sync/snapshot`(사람 `GET /api/sync/snapshot`과 같은 계약·`assertAccess`), `POST /api/bot/v1/attachments`, `GET /api/bot/v1/attachments/{id}`, `PUT /api/bot/v1/read-state`, WS `/api/bot/v1/ws`. 요청·응답 스키마는 사람 라우트와 같은 shared zod 스키마입니다. **최초 연결·cursor 만료(410) 복구**는 사람 기기와 같은 절차(§3 snapshot·§4 복귀 순서)를 봇 라우트로 수행합니다: `GET /api/bot/v1/me`로 참여 대화 확인 → 대화별 `GET /api/bot/v1/sync/snapshot`으로 `snapshot_cursor` 확보 → 그 cursor부터 `GET /api/bot/v1/sync` 페이지 catch-up → WS 구독. 복구 중 받은 지시는 ADR-001 D-7의 밀린 메시지 처리 상한(15분)을 그대로 적용합니다.
7. **rate limit(봇 토큰별, 메모리)**: 메시지 생성 30건/분, 수정 60건/분, 첨부 업로드 10건/분·100 MiB/일. 초과 시 429, 저장 0. 읽기 경로(history·replies·sync·snapshot·read-state)에는 상한을 두지 않습니다(루프백·owner 토큰, 어댑터 429 처리 후 재도입은 후속 — SECURITY_REVIEW_P1).
8. **작성자 종류 노출**: 모든 메시지 projection에 `author_kind`를 싣습니다. 어댑터의 owner 판정은 `GET /api/bot/v1/me`의 `owner_user_id`와 서버가 채운 `author_id` 비교로 합니다(본문 내용으로 판정 금지).
9. **봇 WS 연결 상한·close 코드(SR-D-07)**: 봇 토큰당 동시 WS 연결 `BOT_WS_MAX_CONNECTIONS` 3(`apps/server/src/modules/bots/ws.ts`). 초과 연결은 업그레이드 뒤 즉시 close하고 열린 연결은 유지합니다.

   | close 코드 | 사유 문구 | 뜻·어댑터 동작 |
   |---|---|---|
   | 1008 | `unauthenticated` 등 | 토큰 무효·폐기·비활성. 어댑터는 재연결을 멈춥니다 |
   | 1013 | `too_many_connections` | 토큰당 연결 3 초과(RFC 6455 Try Again Later). 토큰은 유효하므로 어댑터가 토큰 무효로 보고 재연결을 멈추는 1008을 쓰지 않습니다 |

### 5-3. 기기 세션 라벨·원격 로그아웃 (R3.6, ADR-002 §3 1c, P1 FR-AUTH-04 — 계약 확정·구현 대기)

사람 세션에 한해 §3 `GET /api/sessions`·`DELETE /api/sessions/{id}`의 세부입니다. ★는 이 레인의 제안값입니다(미측정).

1. **라벨 생성:** 로그인 성공으로 세션 행을 만들 때 한 번만, 서버가 요청 `User-Agent`에서 `「{기기 종류} · {브라우저}」` 형식의 거친 라벨을 만들어 `sessions.device_label`에 저장합니다. 원문 User-Agent·IP·버전 번호·OS 버전은 저장·로그·응답 어디에도 남기지 않습니다(§5 로그 제외 목록 유지). 라벨은 이후 갱신하지 않습니다. 길이 ★1–64자(code point), 넘거나 규칙에 없으면 NULL. 웹은 NULL을 「알 수 없는 기기」로 그립니다(COPY_GAPS G-65).
2. **★ 생성 규칙(표 밖 값은 만들지 않음):** 기기 종류와 브라우저를 각각 아래 표에서 처음 맞는 행으로 고르고, 둘 중 하나라도 정하지 못하면 라벨 전체를 NULL로 둡니다(부분 라벨 없음).

| 축 | 판정(UA 부분 문자열, 위에서부터 첫 일치) | 라벨 값 |
|---|---|---|
| 기기 종류 | `iPhone` | `iPhone` |
| 기기 종류 | `iPad` | `iPad` |
| 기기 종류 | `Android` | `Android` |
| 기기 종류 | `Macintosh` | `Mac` |
| 기기 종류 | `Windows` | `Windows` |
| 기기 종류 | `Linux` | `Linux` |
| 브라우저 | `Edg/` | `Edge` |
| 브라우저 | `Firefox/` 또는 `FxiOS/` | `Firefox` |
| 브라우저 | `Chrome/` 또는 `CriOS/` | `Chrome` |
| 브라우저 | `Safari/` (위 행에 걸리지 않은 경우) | `Safari` |

   - 예: iPhone Safari → 「iPhone · Safari」, Mac Chrome → 「Mac · Chrome」. iPad 데스크톱 모드처럼 UA가 `Macintosh`를 보내면 「Mac」으로 보일 수 있습니다(거친 라벨의 한계, 수용).
   - 상수(제안 이름) `SESSION_DEVICE_LABEL_MAX = 64`는 `packages/shared` 인증 모듈에 둡니다.
3. **목록:** 본인(`user_id` = 요청 계정)의 `revoked_at IS NULL AND expires_at > now()` 세션만, 항목은 `id`·`device_label`·`created_at`·`last_seen_at`·`current`입니다. 현재 응답(`{id,created_at,last_seen_at,expires_at,current}` — `apps/server/src/modules/auth/routes.ts:52-63`, 스키마 `packages/shared/src/auth.ts:25-35`)에서 `device_label`을 더하고 `expires_at`은 빼는 변경입니다(웹 화면이 쓰지 않음 — UI_STATES §2-14. 2026-11-13 `git grep` 기준 `apps/web/src`·서버 테스트에 세션 응답 `expires_at` 소비처 0).
4. **원격 로그아웃 판정 순서:** 인증·CSRF·Origin(실패 401/403) → 경로 `id` UUID 형식(아니면 400) → `id` = 현재 요청 세션이면 400 → 본인 세션 행 조회(없거나 남의 세션이면 404, 같은 응답·같은 처리 경로) → 이미 폐기·만료면 204(DB 무변경) → 폐기 204.
5. **폐기 동작:** 로그아웃과 같은 저장소 연산을 재사용합니다 — 현재 `store.revokeSession`이 한 문장에서 `revoked_at`을 쓰고 그 세션의 `push_subscriptions` 행을 지웁니다(`apps/server/src/modules/auth/repo.ts:91-97`). `push_subscriptions.session_id`의 FK `ON DELETE CASCADE`(`apps/server/migrations/0004_push.sql:18`)는 세션 행 **삭제** 때만 동작하고 폐기는 행을 지우지 않으므로, ★ push 구독 삭제는 **서비스(저장소) 삭제**로 정합니다(CASCADE 의존 아님). 커밋 후 `sessionRevoked([id])` 이벤트를 내면 WS 허브가 그 세션 연결을 즉시 1008로 닫고(`apps/server/src/modules/realtime/hub.ts:276-279`), 이벤트를 놓쳐도 세션 sweep(4초, `hub.ts:71,113-114,144-154`)이 닫아 5초 상한(TR-SEC-04)을 지킵니다. 그 기기의 다음 HTTP 요청은 401입니다.
6. **로그:** 원격 로그아웃 성공·실패는 ops 로거 허용 필드(라우트 템플릿·상태 코드)만 남기고 세션 ID·라벨은 남기지 않습니다(B6).

## 6. Tailscale Serve와 PWA

Tailscale Serve HTTPS는 tailnet에서 로컬 reverse proxy로 제안합니다. 앱 백엔드 listener는 `127.0.0.1:<port>`만 사용하며, tailnet HTTPS 접점은 Tailscale Serve가 제공합니다. Funnel, router port forwarding, LAN bind, `0.0.0.0` listener는 금지합니다. Serve hostname은 비밀이 아니므로 앱 인증을 유지하고 Mac sleep/offline은 명시적으로 표시합니다. DB port는 Serve하지 않습니다.

PWA manifest는 승인된 배포 이름, `start_url=/`, `scope=/`, `display=standalone`을 사용합니다. 아이콘 세트와 관련 크기·purpose·apple touch icon은 디자인 레퍼런스 §9-2 정본을 따릅니다. service worker는 해시된 app shell 정적 파일만 캐시하고 `/api/**`, 메시지·읽음·인증·초대 응답과 WS를 우회합니다. 첨부(`/api/attachments/**`)도 우회합니다. push 이벤트 핸들러는 알림 표시만 하고 본문을 저장하지 않습니다. 본문은 Cache API·IndexedDB·localStorage에 저장하지 않고 화면 메모리에서만 일시 보유합니다. 지속 발신 큐는 없고 server ACK 전 성공 표시도 없습니다. 예외로 오프라인 때문에 보내지 못한 메시지는 같은 화면 세션 안에서 `online` 복귀 때 같은 `client_message_id`로 한 번 자동 재전송합니다(화면 메모리 한정, 2026-11-17 결정, UI_STATES §2-5). 로그아웃 시 화면 데이터를 비웁니다.

반응형 구간·레이아웃 폭·IME·키보드 동작·상태 문구는 디자인 레퍼런스의 브레이크포인트·레이아웃·IME 규칙을 정본으로 따릅니다. offline messaging은 약속하지 않습니다. Web Push는 §6-2 범위로 제공합니다. iOS Safari별 설치·cookie·WS 동작은 QA 확인 대상입니다.

### 6-1. 첨부 (R3.3, ADR-001 §3-g, PRD FR-OPS-05)

- 허용 형식: `audio/mpeg`(mp3), `image/png`, `image/jpeg`, `image/webp`. **서버가 매직 바이트로 판정**하고 선언 `Content-Type`·파일명과 다르면 415입니다. SVG·HTML·PDF 등은 FR-OPS-09(P1) 전까지 거부합니다.
- 상한: 파일당 10 MiB(10,485,760바이트), 메시지당 4개. 업로드 라우트만 body 상한 예외입니다. 초과 시 413, 저장 0.
- 저장: PostgreSQL `attachment_blobs`(ADR-001 D-4 ★ — 단일 원장·백업/복원 일관성). 대안(로컬 디스크 디렉터리)은 ADR-001 §3-g.
- 결속: 업로드 → `attachment_id`(미결속, 1시간 내 메시지에 결속 안 되면 삭제) → 메시지 생성 시 `attachment_ids`로 결속합니다. 결속 때 요청 배열에서의 위치를 `bind_order`에 기록하고, 첨부 projection은 `bind_order NULLS LAST, created_at, id`로 정렬합니다(R3.7 — 0007 이전 결속 행은 NULL이라 기존 표시 순서 유지). 잠금 순서(ID 정렬 `FOR UPDATE`)와 결속 검증은 그대로입니다.
- 보존: 오디오 30일, 이미지 90일(제안) 경과 시 바이트를 삭제하고 메타데이터는 「만료된 첨부」 자리표시자로 유지합니다. 메시지 삭제 시 즉시 바이트를 삭제합니다.
- 다운로드 응답: `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'`(★S2 구현 항목: `frame-ancestors 'none'` 추가 — §5-1 S6, R3.20 SEC F-09), `Content-Disposition: inline`(허용 미디어만), **HTTP Range(206) 지원**(iOS 오디오 재생 — 실기 QA 확인 필요).
- 권한: `access: attachment` 메타 → 첨부의 `conversation_id`로 `assertAccess(read)`. 비참여자 404.

### 6-1-1. 문서 첨부 (R3.5, ADR-002 §4, PRD FR-OPS-09 — 계약 확정·구현 대기 1b)

§6-1의 경계(허용목록·내용 판정·`attachment_blobs` 저장·`access: attachment`·응답 헤더)를 그대로 재사용하고 **문서 형식만** 넓힙니다. 문서와 충돌하는 §6-1 문장(PDF 거부, `inline`, 10 MiB)은 이 소절이 문서 형식에 한해 우선합니다. ADR-002 §4-3 결정 5개(매크로 문서 받음·구형 Office 받음·양방향·25 MiB·90일, 영환님 2026-11-10)는 바꾸지 않습니다. ★는 이 레인의 제안값입니다(미측정).

**(1) 허용 형식과 서버 판정**

| 형식 | 저장 확장자 | 저장 MIME | 판정 규칙(모두 만족) |
|---|---|---|---|
| PDF | `.pdf` | `application/pdf` | 오프셋 0이 `%PDF-` + 파일 끝 65,557바이트 안에 ZIP EOCD 서명 `PK\x05\x06`이 없음(있으면 PDF+ZIP 이중 해석으로 보고 415) |
| Word (OOXML) | `.docx` / 매크로 시 `.docm` | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` / `application/vnd.ms-word.document.macroEnabled.12` | ZIP 컨테이너(아래) + `[Content_Types].xml` 엔트리 + `word/document.xml` 엔트리 |
| Excel (OOXML) | `.xlsx` / 매크로 시 `.xlsm` | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` / `application/vnd.ms-excel.sheet.macroEnabled.12` | ZIP 컨테이너 + `[Content_Types].xml` + `xl/workbook.xml` |
| PowerPoint (OOXML) | `.pptx` / 매크로 시 `.pptm` | `application/vnd.openxmlformats-officedocument.presentationml.presentation` / `application/vnd.ms-powerpoint.presentation.macroEnabled.12` | ZIP 컨테이너 + `[Content_Types].xml` + `ppt/presentation.xml` |
| 한글 (HWPX) | `.hwpx` | `application/hwp+zip` | ZIP 컨테이너 + 첫 엔트리 `mimetype`(저장 방식 0=무압축)의 내용이 정확히 `application/hwp+zip` + `Contents/content.hpf` 엔트리 |
| 한글 (HWP 5.x) | `.hwp` | ★`application/x-hwp` | OLE 컨테이너(아래) + 루트 `FileHeader` 스트림 첫 17바이트 `HWP Document File` + `DocInfo` 스트림 + `BodyText` 저장소 |
| Word 97–2003 | `.doc` | `application/msword` | OLE 컨테이너 + 루트 `WordDocument` 스트림 |
| Excel 97–2003 | `.xls` | `application/vnd.ms-excel` | OLE 컨테이너 + 루트 `Workbook` 스트림(`Book` = Excel 5/95 이하는 415) |
| PowerPoint 97–2003 | `.ppt` | `application/vnd.ms-powerpoint` | OLE 컨테이너 + 루트 `PowerPoint Document` 스트림 |
| 텍스트 (R3.6, R3.12 확장자 확대) | `.txt`·`.log`·`.js`·`.mjs`·`.cjs`·`.ts`·`.tsx`·`.jsx`·`.py`·`.rb`·`.go`·`.rs`·`.java`·`.kt`·`.swift`·`.c`·`.h`·`.cpp`·`.hpp`·`.cs`·`.php`·`.sh`·`.sql`·`.css`·`.scss`·`.toml`·`.ini`·`.conf` | `text/plain`(봇 응답 `text/plain; charset=utf-8`) | 텍스트 판정(아래 「텍스트 계열」) + 확장자가 왼쪽 목록 중 하나 |
| 마크다운 (R3.6) | `.md` | `text/markdown`(봇 응답 `text/markdown; charset=utf-8`) | 텍스트 판정 + 확장자 `.md` |
| CSV (R3.6) | `.csv` | `text/csv`(봇 응답 `text/csv; charset=utf-8`) | 텍스트 판정 + 확장자 `.csv` |
| HTML (R3.12) | `.html`·`.htm` | `text/html`(봇 응답 `text/plain; charset=utf-8` — `text/html`로 보내지 않음) | 텍스트 판정 + 확장자 `.html`·`.htm` |
| JSON (R3.12) | `.json` | `application/json`(봇 응답 `application/json; charset=utf-8`) | 텍스트 판정 + 확장자 `.json` |
| XML (R3.12) | `.xml` | `application/xml`(봇 응답 `text/plain; charset=utf-8` — `application/xml`로 보내지 않음) | 텍스트 판정 + 확장자 `.xml` |
| YAML (R3.12) | `.yaml`·`.yml` | `application/yaml`(봇 응답 `application/yaml; charset=utf-8`) | 텍스트 판정 + 확장자 `.yaml`·`.yml` |

- 텍스트 계열 7종의 응답 `Content-Type`(R3.12): 사람 다운로드는 아래 (6)대로 모두 `application/octet-stream`, 위 표의 「봇 응답」은 봇 경로 값입니다. 확장자 목록 정본은 shared `ATTACHMENT_TEXT_EXTENSIONS`(MIME 목록은 `ATTACHMENT_TEXT_MIMES`).
- **읽는 범위(불변식):** ZIP은 EOCD·중앙 디렉터리 **목록만**, OLE는 헤더·FAT/DIFAT·디렉터리 엔트리 **목록만** 읽습니다. 예외는 두 곳의 고정 길이 읽기뿐입니다: HWPX `mimetype`(무압축 저장 엔트리 19바이트), HWP `FileHeader` 첫 32바이트(미니 스트림 경유 가능). **압축 해제·XML 파싱·형식 파싱·형식 변환·미리보기·썸네일·텍스트 추출은 서버 프로세스와 그 호스트 자식 프로세스에서 0입니다**(ADR-002 §5-7, R3.20). 판정기 불변식은 그대로이고, 신뢰할 수 없는 문서 바이트를 읽는 외부 도구(`soffice`·`pdftoppm`·`pdfinfo` 포함)는 판정기 밖 격리 컨테이너(ADR-005 채택, §6-1-2)에서만 돌립니다. `docker` 호출은 `attachments/preview-worker.ts` 1곳뿐이고, 컨테이너 출력은 신뢰하지 않습니다(§6-1-2 (3))(R3.19·R3.20 개정).
- **ZIP 컨테이너 규칙:** 오프셋 0이 로컬 헤더 `PK\x03\x04`. EOCD(`PK\x05\x06`)는 파일 끝에서 22+주석 길이 위치에 정확히 하나이고 그 뒤 잔여 바이트 0. `cd_offset + cd_size = EOCD 오프셋`. 분할(다중 디스크)·ZIP64(`PK\x06\x06`/`PK\x06\x07`)·암호화 플래그(general purpose bit 0) 엔트리는 415. 엔트리 이름 중복·NUL 포함은 415.
- **OLE 컨테이너 규칙:** 오프셋 0이 `D0 CF 11 E0 A1 B1 1A E1`, 바이트 순서 `FE FF`, 메이저 버전 3(섹터 512B) 또는 4(섹터 4,096B)만. 섹터 번호는 파일 섹터 수 미만이어야 하고 체인 순환은 방문 표식으로 즉시 415. 루트에 `EncryptionInfo`·`EncryptedPackage`가 있으면(암호 걸린 OOXML) 415.
- **단일 일치 규칙(폴리글랏 차단):** 모든 이진 판정기(§6-1 미디어 4종 + 위 문서 9종)를 돌려 **정확히 하나**만 일치해야 저장합니다(텍스트 판정은 아래처럼 이 집합 밖의 마지막 단계). 0개 또는 2개 이상(예: ZIP 안에 `word/document.xml`과 `xl/workbook.xml` 동시 존재)은 415입니다. ZIP 판정은 오프셋 0 `PK\x03\x04`를 요구하므로 `%PDF-`로 시작하고 끝에 ZIP을 붙인 파일은 PDF 행의 EOCD 서명 검사로 415가 됩니다.
- **텍스트 계열(R3.6, ADR-002 §4-3 Q12 ★; R3.12 7종으로 확대):** 이진 판정기 13종이 **모두 0개 일치**일 때만 텍스트 판정을 돌립니다(이진 판정기가 1개라도 일치하면 텍스트로 보지 않고, 2개 이상이면 위 규칙대로 415). 조건(모두 만족): ① 버퍼 전체가 유효 UTF-8(선두 BOM `EF BB BF` 허용, 잘린 다중 바이트·과장 인코딩·서로게이트 코드 포인트는 실패) ② NUL(0x00) 바이트 0개 ③ 원 파일명 확장자가 위 표 텍스트 계열 7종(`text/plain`·`text/markdown`·`text/csv`·`text/html`·`application/json`·`application/xml`·`application/yaml`) 행의 확장자 중 하나 — 저장 MIME은 이 확장자로 정합니다(내용으로 7종을 구분하지 않음). 확장자가 목록 밖이면(예 `.svg`·`.xhtml`·`.env`) `extension_mismatch`가 아니라 `unsupported_media_type` 415입니다(허용 형식이 아님). 명시적 제외(R3.12): `.svg`(스크립트 가능 이미지)·`.xhtml`·`.env`(`.env` 파일)·실행 파일. `has_macros = false` 고정, 상한은 문서와 같은 25 MiB(`ATTACHMENT_DOC_MAX_BYTES`), 보존은 문서와 같은 90일(`document`). 내용이 HTML·SVG·스크립트여도 다운로드는 항상 아래 (6)의 `attachment` + `nosniff` + sandbox CSP라 다운로드 응답의 브라우저 렌더는 0입니다(THREAT_MODEL TM-ATT-12). 예외(R3.19, ADR-005): 미리보기는 웹이 `textContent`·텍스트 노드로만 그리고(HTML 「원문」 보기 포함), HTML 「미리보기」는 격리 컨테이너가 허용 목록으로 정화한 산출물만 `/render` sandbox iframe으로 그립니다 — 브라우저가 업로드 원본 HTML을 해석하는 경로 0(§6-1-2 (6)·(7), R3.29 — ADR-005 §7 D1 원안 복귀, R3.27 LibreOffice PNG 렌더는 폐기).
- **선언 값:** 업로드 `Content-Type`은 판정 결과 MIME 또는 `application/octet-stream`일 때만 통과(그 밖은 415). 텍스트 계열은 매개변수(`; charset=…`)를 무시하고 미디어 타입만 비교합니다. 브라우저마다 문서 MIME 선언이 달라 미디어(§6-1, 선언=판정 일치 필수)보다 완화하되, 저장·응답 MIME은 항상 판정 결과입니다.
- **확장자-형식 일치(415):** 원 파일명의 마지막 확장자(대소문자 무시)가 판정 형식의 허용 확장자여야 합니다. 매크로가 감지된 OOXML은 `.docm/.xlsm/.pptm`만 허용(`.docx` 등으로 오면 415 — ADR-002 §4-3-1). 매크로가 없는 OOXML은 `x`·`m` 두 확장자 모두 허용하고 원래 확장자를 유지합니다. 그 밖의 형식은 표의 확장자 1개만(텍스트 계열은 그 행에 적힌 확장자 중 하나 — R3.12).

**(2) 판정기 자원 상한(★, 상수는 `packages/shared` 문서 첨부 모듈)**

| 상수(제안 이름) | ★값 | 근거 |
|---|---|---|
| `DOC_ZIP_MAX_ENTRIES` | 5,000 | 실사용 OOXML·HWPX는 수십–수백 엔트리, 슬라이드 수백 장 pptx도 수천 미만. EOCD 선언 엔트리 수가 넘으면 중앙 디렉터리를 읽기 전에 415 |
| `DOC_ZIP_MAX_CD_BYTES` | 2 MiB (2,097,152) | 엔트리 5,000 × (고정 46B + 이름 ≤ 300B) 상한 근사. 선언 `cd_size` 초과 시 415 |
| `DOC_ZIP_MAX_NAME_BYTES` | 1,024 | ZIP 형식 상한 65,535B를 판정용으로 축소. 초과 엔트리 415 |
| `DOC_ZIP_EOCD_SCAN_BYTES` | 65,557 | EOCD 22B + 주석 최대 65,535B(ZIP 형식 상한). 그 밖은 탐색하지 않음 |
| `DOC_OLE_MAX_DIR_SECTORS` | 1,024 | 섹터 512B 기준 디렉터리 엔트리 4,096개. 실사용 문서는 수십–수백 엔트리 |
| `DOC_OLE_MAX_DIR_ENTRIES` | 4,096 | 위와 같음(섹터 4,096B 버전 4에도 엔트리 수로 같은 상한) |
| `DOC_OLE_MAX_CHAIN_STEPS` | 파일 섹터 수(25 MiB/512B = 51,200) | FAT·DIFAT·미니 FAT 체인 순회 총 단계. 순환·자기 참조는 방문 표식으로 즉시 415 |
| `DOC_SNIFF_DEADLINE_MS` | 1,000 | 위 단계 상한이 1차 통제(결정적·테스트 가능). 벽시계 상한은 보조 안전판이며 초과 시 415 + ops 로그 `reason=sniff_deadline`(본문·파일명 미기록) |

- 판정기는 업로드 body 버퍼(최대 25 MiB) 위에서 동기로 돌고 추가 할당은 중앙 디렉터리·디렉터리 섹터 크기 이하입니다.
- ★ 사람 계정 동시 업로드 2건(`ATTACHMENT_HUMAN_CONCURRENT_UPLOADS`, 메모리, 초과 429): 25 MiB 버퍼가 동시에 쌓이는 것을 막습니다. 봇은 §5-2 (7) rate limit을 그대로 씁니다.
- **사람 업로드 사용자별 상한(SR-D-02, 상수 정본 `apps/server/src/modules/attachments/upload-limits.ts`, 메모리·단일 프로세스라 서버 재시작 시 초기화):** 분당 `HUMAN_UPLOADS_PER_MINUTE` 30건, 24시간 이동 창 `HUMAN_UPLOAD_BYTES_PER_DAY` 500 MiB(=524,288,000바이트), 미결속 `HUMAN_UNBOUND_MAX_COUNT` 20건·`HUMAN_UNBOUND_MAX_BYTES` 200 MiB. 초과는 429 `rate_limited`, 저장 0. 분·일 상한은 `retry-after`(초)를 싣고 미결속 상한 429에는 `retry-after`가 없습니다. **`Content-Length`가 필수**이며 없거나 chunked면 411 `length_required`(저장 0, `connection: close`), 선언이 25 MiB(26,214,400)를 넘으면 본문 전 413 `payload_too_large`. 분·일 사용량은 **선언 길이로 본문 수신 전에 기록**하고 뒤의 415·400·연결 중단으로 끝나도 환불하지 않습니다(거부된 업로드도 건수 1을 소비). 봇 업로드(§5-2 (7))는 이 규칙의 대상이 아닙니다.
- **사람 업로드 판정 순서(본문 전, onRequest):** 세션 확인·동시 자리 → `Content-Length`(411) → 25 MiB(413) → 대화 `write`(비참여·삭제 404) → 미결속 상한(429) → 분·일 상한(429). 이후 preHandler가 인증·대화 write를 다시 판정하고(본문 수신 중 권한 회수 대비) 본문 수신 뒤 §6-1-1 (4) 순서를 따릅니다.

**(3) 매크로 감지 → `has_macros`**

- OOXML: 엔트리 이름이 `vbaProject.bin`으로 끝나는 것(대소문자 무시, 예 `word/vbaProject.bin`) 또는 `xl/macrosheets/` 아래 엔트리 → `has_macros = true`.
- OLE(.doc/.xls/.ppt/.hwp): 디렉터리 어디든 `Macros`·`_VBA_PROJECT_CUR`·`VBA` 저장소 → `true`. ★ HWP는 `Scripts` 저장소(스크립트 매크로)도 `true`, HWPX는 `Scripts/` 아래 엔트리도 `true`. 주의(확인 필요): 일반 HWP 저장본에도 `Scripts` 저장소(`DefaultJScript`·`JScriptVersion`)가 기본으로 들어 있을 수 있어, 그렇다면 사실상 「`.hwp`는 항상 `true`」(아래 `.xls`·`.ppt`와 같은 거짓 양성)가 됩니다. 1b S1이 매크로 없는 표본으로 확인한 뒤 스트림 크기 기준 등으로 좁힐지 정합니다.
- ★ **목록으로 판정할 수 없는 경우 보수 표시:** `.xls`(Excel 4.0 매크로 시트는 `Workbook` 스트림 안)와 `.ppt`(VBA 저장소가 `PowerPoint Document` 스트림 안에 압축 저장)는 목록만으로 매크로 부재를 증명할 수 없으므로 항상 `has_macros = true`로 저장합니다(거짓 양성 수용).
- PDF는 `has_macros = false`(서버 프로세스는 PDF 능동 콘텐츠를 파싱하지 않음 — 다운로드는 `attachment`, 미리보기는 격리 컨테이너 `pdftoppm` PNG라 브라우저 PDF 파서도 0(R3.19, §6-1-2), THREAT_MODEL TM-ATT-07). 텍스트 계열 7종도 `false`.
- 응답 projection에 `has_macros`를 싣고 웹은 첨부 행에 텍스트 표지를 표시합니다(문구는 UI 명세·COPY_GAPS 소관).

**(4) 상한**

| 항목 | 값 | 비고 |
|---|---|---|
| 문서 파일당 | **25 MiB = 26,214,400바이트** (상수 `ATTACHMENT_DOC_MAX_BYTES`) | ADR-002 §4-3-4. 텍스트 계열 7종도 같은 상한(R3.6, R3.12) |
| 이미지·음성 파일당 | 10 MiB = 10,485,760바이트 (기존 `ATTACHMENT_MAX_BYTES`) | 유지. 판정이 미디어인데 10 MiB 초과면 413 |
| 메시지당 개수 | 4개(기존 `ATTACHMENTS_PER_MESSAGE_MAX`, 문서·미디어 합산) | 유지 |
| 업로드 라우트 body 상한 | 26,214,400 | 사람 `POST /api/attachments`, 봇 `POST /api/bot/v1/attachments` 모두 같은 상수. 전역 64 KiB는 유지 |
| 봇 리스너 | 업로드 라우트만 26,214,400, 그 밖 64 KiB 유지 | 어댑터 업로드·다운로드 상한도 같은 값 |
| 봇 업로드 rate | 10건/분·100 MiB/일 유지(§5-2 (7)) | 최대 크기 문서 하루 4개. 실사용 후 조정은 확인 필요 |
| 사람 업로드 rate | 30건/분·500 MiB/24h, 미결속 20건·200 MiB, 동시 2건, `Content-Length` 필수(없으면 411) | 선언 길이·본문 전 기록. 25 MiB 문서 하루 20개분. 정본 `attachments/upload-limits.ts` |

- 순서: body 상한(413, 저장 0) → 0바이트(400) → 판정(415 `unsupported_media_type`·`encrypted_document`; 이진 판정기 0개 일치면 텍스트 판정 — 확장자로 MIME 확정) → 종류별 상한(미디어 10 MiB 초과 413) → 확장자 일치(415 `macro_extension_mismatch`·`extension_mismatch`) → 저장.

**(5) 원 파일명 저장·정규화**

- 현재 `attachments`에는 파일명 컬럼이 없습니다(`apps/server/migrations/0003_attachments.sql:5-27`, 마지막 번호 `0004_push.sql`). 마이그레이션 ★`0005_attachment_documents.sql`: `attachments.mime` CHECK에 위 문서 9종 + 텍스트 3종(R3.6) MIME 추가, `byte_size` CHECK를 `BETWEEN 1 AND 26214400`으로(미디어 10 MiB는 서비스 검사), 컬럼 `filename text NULL`(기존 미디어 행은 NULL), `has_macros boolean NOT NULL DEFAULT false` 추가, `CHECK ((mime IN (<문서 9종·텍스트 3종>)) = (filename IS NOT NULL))`, `CHECK (filename IS NULL OR (char_length(filename) BETWEEN 1 AND 200 AND octet_length(filename) <= 255))`.
- (R3.12) 마이그레이션 `0010_attachment_text_types.sql`: `attachments_mime_check`와 `attachments_filename_presence_check`를 DROP 후 ADD해 텍스트 계열 새 MIME 4종(`text/html`·`application/json`·`application/xml`·`application/yaml`)을 넣습니다. 일방향·스키마 중립(컬럼 변화 없음)이며 기존 행에는 영향이 없습니다.
  - 운영 적용 메모(SEC-03): `ADD CONSTRAINT … CHECK`(NOT VALID 없음)는 트랜잭션 끝까지 `attachments`에 ACCESS EXCLUSIVE 잠금을 잡고 메타 행 전체를 스캔합니다(바이트는 `attachment_blobs`라 스캔 대상 아님). 사람이 적용 직전 `SELECT count(*) FROM attachments`로 행 수를 확인하고, 업로드·조회가 없는 유휴 시간에 `migrate`(`docs/runbooks/BOOTSTRAP_OWNER.md` §0-3)를 실행합니다. 장기 트랜잭션 뒤에서 대기가 걱정되면 `lock_timeout='5s'`를 겁니다 — `migrate`는 자기 연결을 열므로 별도 psql 세션의 `SET`은 효과가 없고, 같은 셸에서 `PGOPTIONS='-c lock_timeout=5s' pnpm --filter @ohmyslack/server migrate`로 그 연결에 적용합니다(pg 클라이언트가 읽는 표준 환경변수, 연결 문자열에 `options`가 있으면 그쪽 우선). 초과 시 `MIGRATE FAILED 55P03`(트랜잭션 롤백, 변경 0) → 유휴 시간에 재시도. 0010은 허용 집합을 넓히기만 하므로 백필·재작성은 0입니다. 롤백은 ★코드만 revert하고 0010은 유지합니다(넓어진 CHECK는 앱 판정이 다시 좁혀 무해, CHECK를 좁히는 새 마이그레이션은 새 MIME 행 삭제가 필요해 사람 승인 대상).
- 전달: ★ 요청 헤더 `X-Attachment-Filename`에 UTF-8 퍼센트 인코딩 값(인코딩 후 ≤ 1,024바이트, 초과·잘못된 UTF-8은 400). 쿼리 문자열은 프록시·이력에 남을 수 있어 쓰지 않습니다. 문서·텍스트 계열인데 헤더가 없으면 400(텍스트는 확장자로 형식을 정하므로 헤더가 필수입니다). 텍스트 계열 7종 중 하나를 `Content-Type`으로 선언했는데(예 `text/html`) 헤더가 없으면 판정 전에 400 `invalid_request`입니다(R3.12 새 4종 포함).
- ★ 정규화(서버, 순서대로): ① 퍼센트 디코드 → 유효 UTF-8 ② NFC ③ 마지막 `/`·`\` 뒤만 남김(basename) ④ C0(U+0000–001F)·DEL·C1(U+0080–009F)·양방향 제어(U+061C, U+200E–200F, U+202A–202E, U+2066–2069) 제거 ⑤ 앞뒤 공백·점 제거 ⑥ 확장자 분리 후 확장자는 판정 형식의 소문자 정규형으로 교체(예 `보고서.PDF` → `보고서.pdf`; 허용 확장자가 여럿인 형식은 원래 확장자를 소문자로 유지, 예 `page.HTM` → `page.htm`) ⑦ 줄기(stem)를 code point 경계에서 잘라 전체 ≤ 200 code point·≤ 255 UTF-8 바이트 ⑧ 줄기가 비면 `document`.
- 파일명은 첨부 projection(`attachments[]`의 `filename`)에만 싣고 로그·계측·push payload에는 넣지 않습니다(B6, TR-SEC-15). 로그 카나리아(`check:log-leak`)에 합성 파일명을 추가합니다.

**(6) 다운로드 응답(문서·텍스트 계열)**

- `Content-Disposition: attachment; filename="<ASCII 대체>"; filename*=UTF-8''<퍼센트 인코딩>`(RFC 6266 §4.3 순서, RFC 5987 `attr-char` 밖은 모두 `%XX`). ASCII 대체는 정규화 이름에서 출력 가능 ASCII 밖 문자와 `"` `\` `%` `;`를 `_`로 바꾼 값입니다. 헤더 값에 원문 문자열을 그대로 넣지 않습니다(CR·LF 주입 불가).
- 헤더 파일명 길이: 저장 시 NFD로 바꿔 255바이트에서 자르는 클라이언트(iOS 「파일」)에서 한글 음절이 자모로 깨지지 않도록, `NFD(이름)`의 UTF-8이 `ATTACHMENT_FILENAME_MAX_BYTES`(255)를 넘으면 줄기를 자소(한글 음절·결합 문자·이모지 시퀀스) 경계에서 줄여 `NFD(줄기 + "." + 확장자)` ≤ 255바이트로 맞춥니다. 확장자는 항상 보존, ASCII 대체도 같은 줄인 이름에서 만듭니다. 저장 이름(DB·projection)은 그대로입니다(`fitDownloadFilename`, `apps/server/src/modules/attachments/filename.ts`).
- `Content-Type`은 저장된 판정 MIME(봇 경로·미디어. 사람 경로의 문서·텍스트는 아래 octet-stream). 봇 경로 텍스트 계열은 R3.12부터 `startsWith('text/')`가 아니라 `ATTACHMENT_TEXT_MIMES` 소속으로 판정합니다: `text/plain`·`text/markdown`·`text/csv`·`application/json`·`application/yaml` → `<mime>; charset=utf-8`, `text/html`·`application/xml` → `text/plain; charset=utf-8`(활성 콘텐츠로 해석될 수 없는 비활성 타입). 어느 경로에서도 `text/html`로 내보내지 않습니다. `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'` 유지(★S2 구현 항목: `frame-ancestors 'none'` 추가 — §5-1 S6, R3.20 SEC F-09). **문서·텍스트 계열은 `inline` 금지**(현재 다운로드는 형식과 무관하게 `inline` 고정 — `apps/server/src/modules/attachments/routes.ts:99`. 형식 분기 누락을 테스트로 고정). Range(206)는 §6-1 그대로.
- 사람 다운로드(`GET·HEAD /api/attachments/:id`)의 문서·텍스트는 `Content-Type: application/octet-stream`으로 보냅니다(파일명은 위 `Content-Disposition` 그대로, 본래 MIME은 projection `mime`에 남음) — iOS 홈 화면 앱은 앱 범위 안 PDF·텍스트를 창 안에 열어 돌아올 수 없게 되고, octet-stream이면 다운로드 시트로 받습니다(실기 r3, 2026-11-14). R3.12 새 텍스트 4종(`text/html`·`application/json`·`application/xml`·`application/yaml`)도 같습니다. 봇 경로(`/api/bot/v1/attachments/:id`)는 위 판정 MIME(텍스트 계열은 위 소속 규칙)이고 `attachment` + sandbox CSP + `nosniff`는 두 경로 공통입니다.
- SW 우회(`/api/attachments/**`)·지속 캐시 0 유지(FR-CLIENT-04).
- 웹의 「받기」는 `<a href="/api/attachments/{id}" download>` 일반 링크이며 JS fetch·blob을 쓰지 않습니다(UI-D5, UI_STATES §2-13). 저장 여부는 위 `attachment` 응답이 정합니다. 예외: iOS 홈 화면 앱(`navigator.standalone === true`이고 `navigator.canShare({files})`가 참)에서는 다운로드 화면이 앱 창을 차지하고 돌아오면 페이지가 다시 로드되므로(실기 프로브 2026-12-07), 같은 URL을 `GET`(쿠키 포함, `no-store`)으로 메모리에만 받아 File(type = projection `mime`)로 `navigator.share`에 넘깁니다 — 서버 응답·헤더는 그대로(octet-stream), 바이트는 브라우저 저장소에 넣지 않습니다(B7).

**(7) 보존·삭제·백업**

- 문서 보존 **90일**(`ATTACHMENT_RETENTION_DAYS`에 `document: 90` 추가): 경과 시 바이트 삭제, 메타는 「만료된 첨부」 자리표시자(파일명·크기 표시는 UI 명세가 정함). 메시지 삭제 시 같은 트랜잭션에서 즉시 바이트 삭제(§6-1 규칙 재사용). 미결속 1시간 삭제 유지.
- 백업·복원 드릴(FR-OPS-02) 측정 항목(1b 레인, 격리 테스트 DB·합성 데이터만): ① 합성 문서 0 / 0.5 / 1 GiB 적재 시 `pg_dump -Fc` 시간·덤프 크기 ② `pg_restore` 시간 ③ 드릴 대조 항목에 첨부 메타 수·`attachment_blobs` 바이트 합·sha256 표본 일치 추가 ④ 결과는 기록만(합격 임계는 확인 필요). 현재 드릴 합성 시드는 첨부 행이 0입니다(`tools/restore-drill/sql.ts:31-59`).

**(8) 방향과 Hermes 경계**

- **봇 → 사람:** Hermes가 어댑터 `send_document(chat_id, file_path, caption, file_name, reply_to, metadata)`를 호출하면 어댑터는 현재 `send_document`가 텍스트 대체뿐이므로(`integrations/hermes-plugin/ohmyslack/adapter.py:759-761`) 기존 음성·이미지 업로드 경로(`O_NOFOLLOW`·일반 파일 읽기 `adapter.py:80-117`, 상한만 25 MiB로; 1B–25 MiB 읽기 → `POST /api/bot/v1/attachments` + `X-Attachment-Filename`(= `file_name` 또는 `file_path` basename) → 메시지 생성 `attachment_ids`)를 씁니다. 415·413·429는 텍스트 대체 + 실패를 Hermes 결과(`success=False` 또는 `warnings`)로 올립니다(1a와 같은 원칙). 본문은 caption, 없으면 정규화 파일명(TRD §2 본문 필수 규칙).
- **사람 → 봇:** 웹 업로드 → 메시지 결속 → 어댑터가 owner 작성 메시지(TM-BOT-04 allowlist)의 문서 첨부만 `GET /api/bot/v1/attachments/{id}`로 받습니다(상한 25 MiB, 만료·삭제 첨부는 건너뜀) → Hermes 문서 캐시에 저장 → 세션에는 파일 경로 안내만 전달합니다.
- **어댑터 문서 캐시 경계:** 현재 어댑터 인바운드는 이미지만 넘깁니다(`adapter.py:545-569`). Hermes 문서 캐시 디렉터리(0700, `~/.hermes/hermes-agent/gateway/platforms/base.py:567-598`·`:724`)만 사용하고 어댑터 자체 디렉터리를 만들지 않습니다. 파일 이름은 Hermes가 붙이는 무작위 접두사 + 정규화 파일명이며(`base.py:1417-1430`; 이 함수는 크기 검사를 하지 않으므로 어댑터 상한이 유일한 크기 통제) 서버가 정한 확장자를 씁니다. 삭제 시점은 Hermes 미디어 캐시 정리(약 24시간 + 정리 주기, `~/.hermes/hermes-agent/agent/provider_media.py:25`)이고, ★ 어댑터는 같은 메시지가 삭제(`message.deleted`)되면 해당 캐시 파일을 즉시 지웁니다. 캐시 파일은 서버 90일 보존보다 짧아야 합니다.
- **Hermes 측 처리:** 받은 문서는 텍스트 추출만 하고 Office 앱 실행·매크로 실행·형식 변환을 하지 않습니다. 추출 입력 상한 = 25 MiB. HWP/HWPX 추출기는 현재 없음(Hermes 코드 검색 기준, 확인 필요 — 경로 안내만). Hermes 추출 경로가 추출 패키지를 실행 시점에 설치할 수 있으므로(`~/.hermes/hermes-agent/tools/read_extract.py:59-90`) 인바운드 문서 처리 전 설치 상태를 고정하는지 확인 필요입니다. 추출 텍스트는 신뢰할 수 없는 입력으로 다룹니다(THREAT_MODEL TM-ATT-09).

### 6-1-2. 문서 미리보기 (R3.18 설계 · R3.19 채택·실측 반영, ADR-005, PRD FR-OPS-10 — S1·S2·S3·S4 구현, S5 HTML 정화 렌더 R3.29)

> 상태: **채택**(2026-12-09 영환님 승인, R3.19). 이 절의 「미리보기」는 첨부 내용 미리보기이며 push 알림 본문 미리보기(§3 `GET /api/messages/{id}/preview`, R3.9)와 무관합니다. 수치는 docprev-spike 실측(2026-12-09, 측정 호스트 Apple M1 Max·Docker Desktop arm64, LibreOffice 7.4.7, 정상 표본 21개 × 4회)으로 확정했고, 스파이크 자리표시 표식은 모두 값으로 바꿨습니다. 운영 호스트가 다르면(CPU 아키텍처·Docker 런타임) 마감·메모리 값을 다시 잽니다.

**(1) 형식별 경로**

| 형식(판정 MIME, §6-1-1 (1)) | 미리보기 경로 | 서버 변환 | 단계 |
|---|---|---|---|
| 텍스트 계열 `text/plain`·`text/markdown`·`application/json`·`application/xml`·`application/yaml` | 웹이 다운로드 바이트를 받아 고정폭 텍스트로 표시 | 없음 | S1 |
| `text/csv` | 웹이 표로 표시(RFC 4180) | 없음 | S1 |
| `text/html`(.html·.htm) | **S5(R3.29, ADR-005 §7 D1 원안 복귀 ★):** 「미리보기」(기본) = 판정 MIME `text/html` → 고정 필터 `sanitize-html` — 격리 컨테이너 python3.11 허용 목록 정화기(LibreOffice 0) → 정화 HTML을 `attachment_html_renders`에 저장 → 200 `rendered` → 웹이 `GET /api/attachments/{id}/render`를 `sandbox=""` iframe으로((7)). 첨부가 `PREVIEW_HTML_MAX_BYTES`(8 MiB)를 넘으면 변환 없이 `unavailable` `too_large`(잘라서 그리지 않음). 「원문」 전환 = S1 원문 텍스트(웹이 다운로드 바이트 앞 1 MiB를 고정폭 텍스트로, (6)). S4의 LibreOffice `HTML (StarWriter)` → PDF → PNG 경로(고정 필터 `html`, R3.27)는 **폐기**(현대 CSS 깨짐 — (7)) | S1 원문: 없음 / S5 렌더: 정화(격리 컨테이너) | S1 원문 텍스트 / S5 정화 HTML sandbox iframe + 원문 전환(S4 격리 PNG는 폐기) |
| PDF | 격리 컨테이너 `pdftoppm` → PNG 페이지 | 있음 | S2 |
| Word·Excel·PowerPoint(OOXML·매크로 OOXML·OLE 9종 중 Office) | 격리 컨테이너 LibreOffice → PDF → `pdftoppm` → PNG 페이지. 판정 MIME → 고정 필터 `docx`·`docm`·`doc`·`xlsx`·`xlsm`·`xls`·`pptx`·`pptm`·`ppt`(서버 `preview-service.ts` 표 = `preview.sh` 화이트리스트, 매크로 문서도 변환 — 매크로 비실행) | 있음 | S3 **구현**(R3.24, docprev-s3) |
| 한글 `hwp`·`hwpx` | S3와 같은 파이프라인 + **H2Orestart 0.9.0 확장(JRE 포함)** — LibreOffice 7.4.7 내장 hwp 필터는 HWP 5.x·HWPX를 열지 못함(실측). S4 = 「H2Orestart 활성」. 판정 MIME 그대로 → 고정 필터 `hwp`(`application/x-hwp`)·`hwpx`(`application/hwp+zip`) — 서버 `preview-service.ts` `FILTER_BY_MIME`·`preview-worker.ts` `PREVIEW_FILTERS`·`preview.sh` case·웹 `PREVIEW_PAGE_MIMES` 4곳이 같은 목록(R3.27). 변환 실패는 다른 형식처럼 `conversion_failed`, 원본 다운로드는 그대로 | 있음 | S4 **구현**(R3.27, docprev-s4) |
| 미디어(mp3·png·jpeg·webp) | 범위 밖 — 기존 `inline` 표시(§6-1) | — | — |

**(2) API (메인 리스너 전용 — 봇 리스너 미등록)**

| 라우트 | 계약 |
|---|---|
| `GET /api/attachments/{id}/preview` | `access: attachment`(원본 다운로드와 같은 `assertAccess(read)`, 비참여자·없는 ID·미결속 남의 첨부 404 — 존재 은닉, 미인증 401). 응답(shared ★`attachmentPreviewResponseSchema`): 200 `{status:"ready", page_count, truncated, pages:[{page_no, width, height}]}`(PNG 페이지형) · 200 `{status:"rendered"}`(R3.29 — 판정 MIME `text/html`의 정화 완료, 본문은 아래 `/render`. `truncated` 필드 없음 — HTML은 잘라서 그리지 않음) · 202 `{status:"pending"}`(변환 작업이 대기열·실행 중 — 이 요청이 방금 만든 작업 포함. 웹은 `PREVIEW_POLL_INTERVAL_MS` 간격으로 재조회, `Retry-After: 1`) · 200 `{status:"unavailable", code}`. `code` ∈ `unsupported`(텍스트 계열·미디어 등 서버 변환 대상 아님 — R3.27: HWP는 S4부터, R3.29: HTML은 S5 정화 대상) · `encrypted`(암호 PDF — 판정은 (3) 성공 판정) · `conversion_failed` · `expired`(원본 바이트 만료·삭제) · `too_large`(R3.29 — 판정 MIME `text/html`이고 `byte_size` > ★`PREVIEW_HTML_MAX_BYTES`: 컨테이너 실행 0·DB 저장 0, 매 요청 계산). 페이지 수가 상한을 넘으면 `unavailable`이 아니라 `ready` + `truncated:true`(앞 `PREVIEW_MAX_PAGES`쪽만). 오류: 503 `preview_busy`(대기열 초과·사용자당 상한 초과·대기 상한 초과 — 혼잡, `Retry-After`) · 503 `preview_unavailable`(기능 꺼짐 `PREVIEW_ENABLED=false` — 캐시가 있어도 / 기동 시 Docker 불가 — 캐시가 없는 첨부만 / 실행 중 docker를 띄우지 못한 뒤 ★`PREVIEW_UNAVAILABLE_MEMO_MS` 동안 — 새 작업 0, R3.22) · 504 `preview_timeout`(**실행 마감**을 넘긴 작업의 메모리 기록이 남아 있는 동안 — (3). 대기 상한 초과는 기억하지 않음) · 429 `preview_quota_exceeded`(R3.22, SEC-01 — 요청 사용자의 일일 생성 바이트가 ★`PREVIEW_DAILY_BYTES_PER_USER`에 닿아 새 작업을 만들지 않음, `Retry-After` = 가장 오래된 기록이 24시간 창을 벗어날 때까지. 캐시 조회·진행 중 작업 합류는 상한과 무관). 503 두 코드는 응답 본문 `code`로 구분합니다(웹 상태가 다름 — UI_STATES §2-21-3). **모든 요청은 즉시 응답합니다**(작업 완료를 기다리며 연결을 잡지 않음 — 웹 요청 20초 상한 `REQUEST_TIMEOUT_MS` 안). `Cache-Control: no-store` |
| `GET /api/attachments/{id}/preview/pages/{n}` | `access: attachment`. `n`은 1..`page_count` 정수(밖이면 404). `Content-Type: image/png`, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, 첨부 sandbox CSP(`ATTACHMENT_CSP` — ★S2에서 `sandbox; default-src 'none'; frame-ancestors 'none'`으로 변경, §5-1 S6). 미리보기가 `ready`가 아니면 404. `PREVIEW_ENABLED=false`면 캐시가 있어도 503 `preview_unavailable`(킬 스위치 — Docker 불가만으로는 숨기지 않음, R3.22 SEC-02) |
| `GET /api/attachments/{id}/render` | **S5(R3.29, ADR-005 §7 D1 원안 복귀 — R3.27 「폐기」를 되돌림).** `access: attachment`(원본 다운로드와 같은 `assertAccess(read)` — 비참여자·없는 ID 404, 미인증 401). **사람 세션만**(메인 리스너 전용, 봇 리스너 등록 0). 판정 순서(구현 순서 — `preview-routes.ts` → `preview-service.ts` `render`): ⓪ 접근 판정(preHandler — 미인증 401·비참여 404) ① **Fetch Metadata(R3.20, SEC F-06):** 요청 `Sec-Fetch-Dest`가 `iframe`이 아니거나 `Sec-Fetch-Site`가 `same-origin`이 아니면(헤더 없는 요청 포함) 404 — 최상위 직접 열기·다른 출처 삽입 차단, 접근 판정 뒤라 존재 은닉은 그대로(그래서 킬 스위치 중에도 최상위 열기는 404) ② 판정 MIME이 `text/html`이 아니면 404 ③ `PREVIEW_ENABLED=false`면 503 `preview_unavailable`(정화 캐시가 있어도 — 킬 스위치) ④ 원본 만료·삭제면 404 ⑤ 정화 결과(`attachment_html_renders`)가 `ready`가 아니면 404(웹은 `/preview`가 `rendered`를 준 뒤에만 iframe을 붙임). 200 = `Content-Type: text/html; charset=utf-8`, 본문 = **격리 컨테이너가 정화한 산출물만** inline((7) — 서버 프로세스는 HTML을 파싱·수정하지 않음). 응답 헤더(라우트 onSend가 전역 CSP를 덮어씀 — 기존 `ATTACHMENT_CSP`와 같은 방식, 오류 응답 포함, §5-1 S6-1): `Content-Security-Policy: sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-DNS-Prefetch-Control: off`, `Content-Disposition: inline`. 봇 경로 `/api/bot/v1/attachments/{id}`는 기존대로 `text/plain; charset=utf-8`(봇 리스너에 이 라우트 없음). (R3.21 설계의 「정화 입력 = 앞 `PREVIEW_TEXT_MAX_BYTES` UTF-8 절단」은 R3.29에서 폐기 — 입력 상한은 `PREVIEW_HTML_MAX_BYTES`, 넘으면 `too_large`) |

- GET이라 Origin·CSRF 검사 대상이 아닙니다. `/preview` GET이 변환을 대기열에 넣으므로 **슬롯·대기열 상한이 이 경로의 유일한 자원 통제**입니다(THREAT_MODEL TM-ATT-15). ★사용자당 대기·실행 중 작업 **2개**(`PREVIEW_QUEUE_MAX_PER_USER`) — 초과 시 503 `preview_busy`. 작업은 만든 사용자에게 세고, 같은 첨부의 기존 작업에 합류하는 요청은 세지 않습니다(R3.20, SEC F-03).
- 원본 다운로드 `GET /api/attachments/{id}`의 헤더·`attachment` 규칙(§6-1-1 (6))은 바뀌지 않습니다.

**(3) 변환 파이프라인·격리 (S2·S3·S4·S5)**

- 실행: `spawn('docker', [고정 인자 배열], {shell:false})` — `run --rm --pull never --network none --read-only --log-driver none --tmpfs /work:rw,noexec,nosuid,nodev,size=512m,mode=1777 --tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777 --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 1g --memory-swap 1g --cpus 2 --user 10001:10001 --name ohmyslack-preview-<무작위 32hex> --mount type=bind,src=<임시>/in,dst=/in,readonly <이미지>@sha256:<고정 digest> timeout -s KILL 30 /opt/docconv/preview.sh <고정 필터>`(R3.20 — 호스트 쓰기 bind 0, bind는 `in/` 읽기 전용 하나뿐. R3.22: `--pull never` = 이미지가 없어도 레지스트리 조회 0, `--log-driver none` = 렌더 결과·stderr를 데몬 로그(VM 디스크)에 남기지 않음 — attach stdout은 그대로, tmpfs 옵션 명시 = 실행·setuid·장치 파일 0, mode 1777은 uid 10001 쓰기용·실변환 확인). 사용자 입력(파일명·MIME 문자열·ID)은 인자·경로·컨테이너 이름에 들어가지 않습니다(`--name`은 고정 접두 + 서버가 CSPRNG로 만든 hex — 접두에 hex가 아닌 글자가 있어 컨테이너 ID 접두로 해석되지 않음). **docker 호출 위생(R3.20, SEC F-04):** 실행 파일은 절대 경로 상수 ★`PREVIEW_DOCKER_BIN`(기동 시 존재 확인, PATH 탐색 0), 자식 env는 allowlist(`PATH` 고정값 + `HOME`·`DOCKER_CONFIG` = 작업 임시 디렉터리 안 빈 0700 디렉터리 — 서버 env 미상속, 사용자 `~/.docker/config.json`(proxies·currentContext) 미사용이라 CLI는 기본 컨텍스트 `/var/run/docker.sock`으로 붙음, R3.22 실변환 확인), 금지 플래그 `-e`/`--env`/`--env-file`/`--privileged`/`-v`/`--volume`/`--device`/`--cap-add`/`--security-opt seccomp=unconfined`·`docker.sock` bind 0, bind 경로는 `^[A-Za-z0-9/_.-]+$` 검사를 통과할 때만 사용(실패면 실행 0 — `--mount` CSV 문법 보호), docker stdout은 아래 출력 상한, stderr는 ★`PREVIEW_STDERR_MAX_BYTES`까지만 읽고 버립니다(로그 원문 0). 자원 인자의 근거(실측): 정상 표본 soffice 피크 157–160 MB, 무작위 바이트 입력 236 MB, `--memory 128m`에서는 OOM kill(rc 137) — tmpfs `/work`도 같은 메모리 cgroup에 과금되므로 1 GiB에 `--memory-swap 1g`로 스왑을 막습니다. pids 256에서 변환 후 남은 프로세스 0.
- **입력 형식(재판정 없음):** 변환 대상은 업로드 판정(§6-1-1, `apps/server/src/modules/attachments/service.ts` `judge` — 업로드 서비스의 유일한 판정 지점)을 통과해 저장된 MIME으로만 정합니다. 0바이트는 업로드 단계 400 `invalid_request`(`judge`의 `bytes.length === 0`), 무작위 바이트·잘린 OOXML은 ZIP·OLE·텍스트 판정 실패로 415라 변환기에 닿지 않습니다(실측: 무작위 200 KB `.docx`를 LibreOffice에 직접 넣으면 텍스트로 해석돼 40쪽·52초, 0바이트 docx는 빈 1쪽으로 「성공」). 압축 폭탄 OOXML은 목록 판정을 통과할 수 있으므로 메모리 상한·마감이 통제입니다(7.4.7은 즉시 로드 거부, 피크 172 MB — 실측).
- 입출력: 호스트 `mkdtemp(os.tmpdir()/ohmyslack-preview-)` 0700 아래 `in/in.bin`(0600, `wx`, 원본 바이트)만 둡니다(호스트 `out/` 없음). **출력(R3.20, SEC F-01 ★):** 컨테이너가 tmpfs `/work/out`에 PNG를 만들고 종료 직전 `cd /work/out && tar --format=ustar -cf - -- info p-*.png`로 stdout에 내보냅니다(R3.22 — `-C … .`는 `./` 디렉터리 항목·`./p-1.png` 이름을 내보내 아래 항목 규칙과 충돌). **보고 항목 `info`(R3.22):** 이름 규칙의 유일한 예외로 일반 파일·256바이트 이하·정확히 세 줄 `pdf=<0|1>`·`pages=<문자열>`·`encrypted=<0|1>`만 받습니다(그 밖 이름·형식은 작업 전체 실패). **정화 출력(R3.29, 필터 `sanitize-html`만):** 항목은 정확히 `info`(한 줄 `html=1`)·`index.html`(일반 파일, 0바이트 초과·≤ ★`PREVIEW_HTML_OUTPUT_MAX_BYTES`·유효 UTF-8) 두 개 — 그 밖(누락·추가·링크·이름·형식·크기·UTF-8 위반)은 `conversion_failed`. 서버는 HTML을 파싱하지 않고 이 검사만 한 뒤 바이트 그대로 저장합니다(stdout 상한 `PREVIEW_OUTPUT_MAX_BYTES`가 16 MiB 출력을 덮음). `pdftoppm`이 도중에 실패하면(메모리 초과 강제 종료 등) 컨테이너가 `pages=`를 빈 값으로 보내 일부만 그린 쪽이 `ready`로 저장되지 않습니다(→ `conversion_failed`). 서버는 stdout을 ★`PREVIEW_OUTPUT_MAX_BYTES`(= `PREVIEW_MAX_PAGES` × `PREVIEW_PAGE_MAX_BYTES` + tar 오버헤드)에서 끊고(초과 즉시 `docker kill` → `conversion_failed`), 메모리에서 tar 항목을 읽어 **일반 파일·이름 `^p-\d{1,2}\.png$`(+ `info`)·개수 ≤ `PREVIEW_MAX_PAGES`·항목 크기 ≤ `PREVIEW_PAGE_MAX_BYTES`**만 받습니다. 심볼릭·하드 링크·장치·FIFO·디렉터리 항목이나 이름·개수·크기 위반이 하나라도 있으면 작업 전체를 `conversion_failed`로 끝냅니다(파일 시스템 경로로 출력을 읽지 않으므로 링크 추종·FIFO 대기 0). 확장자는 판정 MIME에서 서버가 정한 고정 필터 이름으로만 넘깁니다(파일명 미사용). 성공·실패·마감 모두 `finally`에서 컨테이너 `kill` → 임시 디렉터리 재귀 삭제, 서버 시작 시 + ★`PREVIEW_SWEEP_INTERVAL_MS`(5분) 주기로 남은 `ohmyslack-preview-*` 정리(STT `sweepSttTempDirs`와 같은 방식, `PREVIEW_STALE_DIR_MS` 경과분만, R3.23). 입력 준비(`writeFile`·`chmod`)가 실패해도 만든 임시 디렉터리를 바로 지웁니다(R3.22). **컨테이너 잔여(R3.22, SEC R-4):** 실행 마감·stdout 상한 초과면 `docker kill` 뒤 `docker rm -f <이름>`(create 뒤 start 전에 끊겨 `--rm`이 듣지 않는 Created 잔여 제거). 서버 시작 시와 5분 주기로 `docker ps -a --filter name=ohmyslack-preview- --filter status=created|exited|dead --format '{{.Names}}\t{{.CreatedAt}}'`로 **실행 중이 아닌** 것만 받고, 각 이름을 `^ohmyslack-preview-[0-9a-f]{32}$` 전체 일치로 다시 확인하고 **생성 후 `PREVIEW_STALE_DIR_MS`(110초) 이상 지난** 것만 `rm -f`합니다(R3.23, sec2-01 — 같은 데몬을 쓰는 다른 인스턴스의 create~start 사이 컨테이너는 남음, 생성 시각을 못 읽으면 남김. 공용 인프라 컨테이너·진행 중 변환은 매치·삭제 0, 시간 상한, 실패해도 기동 계속).
- 명령: Office·HWP(R3.27 — HWP는 S4. HTML은 R3.29부터 LibreOffice를 타지 않음 — 아래 `sanitize-html` 분기)는 `preview.sh`가 이 순서로 실행합니다(R3.25 — 실제 순서): ① `HOME=/work/home`(tmpfs — 루트가 읽기 전용) ② `cp -R /opt/docconv/profile /work/profile`(이미지의 사용자 프로필 틀을 요청마다 tmpfs로 복사 — 매크로 잠금 정본은 공유 계층 finalized) ③ `cp /in/in.bin /work/src/in.<고정 필터>`(고정 확장자 사본) ④ `soffice --headless --norestore --nologo --nolockcheck -env:UserInstallation=file:///work/profile --convert-to pdf --outdir /work/pdf /work/src/in.<고정 필터>`(`--nolockcheck` = 잠금 파일 확인 끔 — 일회용 tmpfs라 공유 0) ⑤ 사본 삭제. 확장자 사본의 보안 이유: LibreOffice 필터 선택의 첫 힌트를 서버가 판정한 형식(고정 필터 이름)으로 묶고 사용자 파일명·MIME 문자열은 경로에 넣지 않으며, 읽기 전용 bind 원본은 그대로 둔다(내용 재감지 자체는 남음 — THREAT_MODEL TM-ATT-13). 고정 필터 목록(R3.29, `preview.sh` case 화이트리스트 — 밖이면 exit 64) = `pdf`·`docx`·`docm`·`doc`·`xlsx`·`xlsm`·`xls`·`pptx`·`pptm`·`ppt`·`hwp`·`hwpx`·`sanitize-html`(HWP·HWPX는 H2Orestart 필터. R3.27의 `html`(Writer `HTML (StarWriter)` 가져오기 → PDF → PNG)은 폐기 — `preview.sh html`은 exit 64). **HTML 정화 분기(R3.29 — `preview.sh sanitize-html`):** LibreOffice·`pdftoppm`을 부르지 않고 `/usr/bin/python3.11 -I -S -B /opt/docconv/sanitize_html.py /in/in.bin /work/out`(격리 모드·site 미적재·`.pyc` 쓰기 0, 도구 출력은 `/dev/null`) → 실패(비영 종료 — 입력 상한 초과 포함)면 비영 종료로 끝나 서버가 `conversion_failed` → 성공이면 `cd /work/out && tar --format=ustar -cf - -- info index.html`. 정화 규칙·상한은 (7). Office·HWP는 ④ 다음 `pdftoppm -png -r 150 -scale-to ${PREVIEW_MAX_EDGE_PX} -f 1 -l ${PREVIEW_MAX_PAGES} <pdf> /work/out/p`(`-scale-to`가 해상도를 정하므로 `-r`은 실측 명령 그대로 둔 값). 컨테이너 안 명령 전체는 `timeout -s KILL`로 ★`PREVIEW_INNER_TIMEOUT_MS`(30초)에 끊습니다(보조 상한 — 정본 마감은 아래 호스트 타이머, 실측 rc 137). **종료 코드 처리(R3.22):** rc 137이고 유효한 tar가 없으면 실행 마감과 같은 `timeout`(저장 0·10분 기억·504 — 운영에서는 안쪽 30초가 호스트 35초보다 먼저 끝나므로 이 매핑이 없으면 마감 경로가 실행되지 않음, 일시 부하로 느렸던 정상 PDF도 다시 변환 가능), rc 137이어도 끝까지 검증을 통과한 tar는 그 결과. docker 자체 실패 rc 125·126·127(데몬·이미지·실행 불가)은 `conversion_failed`로 저장하지 않는 일시 상태 `unavailable`. PDF 첨부는 `pdftoppm`만. 페이지 수는 `pdfinfo`로 먼저 읽어 `truncated`를 정합니다. **`pdfinfo`는 같은 컨테이너 안에서만 실행합니다**(호스트 실행 금지 — §6-1-1 (1) 불변식). 보고값(`Pages`·암호 여부)은 신뢰하지 않습니다(R3.20, SEC F-10): 서버는 보고된 `Pages`를 정수 1..`PREVIEW_MAX_PAGES`로 자르고(정수가 아니거나 1 미만이면 `conversion_failed`), `page_count` = 실제로 받은 유효 PNG 수(위 출력 규칙), `truncated` = 보고 `Pages` > 받은 수. 각 PNG는 서명 + IHDR 폭·높이 ≤ `PREVIEW_MAX_EDGE_PX`(0 금지)를 검사합니다(서명만으로 통과 금지). 비용 대부분은 래스터(쪽당 ≈0.35–0.45초, 1600px)라 페이지 상한이 곧 지연 상한입니다.
- **성공 판정:** soffice 종료 코드가 아니라 **PDF 파일 존재 + `pdfinfo` `Pages` > 0**입니다. soffice는 로드 실패(손상·잘린 파일·압축 폭탄·암호 문서)에도 rc 0을 돌려줍니다(실측). 판정 실패 = `conversion_failed`(캐시). 암호 처리: 암호 PDF는 `pdfinfo` 판정으로 `encrypted`. Office·HWP 암호 문서는 LibreOffice가 프롬프트 없이 즉시 로드 실패(실측 1.4초, 매달림 0)하지만 신호가 다른 로드 실패와 같아 ★`conversion_failed`입니다(R3.24 S3 실측: 암호 docx와 잘린 docx 모두 soffice rc 0·PDF 없음·출력 문장 동일 — 컨테이너가 구별할 신호가 없음. 컨테이너 안 OLE 구조 검사로 가르는 안은 판정기 밖 형식 파싱을 늘리므로 채택하지 않음). 암호 OOXML(`EncryptionInfo`·`EncryptedPackage`)은 업로드 단계 415라 변환기에 오지 않고, 변환기에 실제로 닿는 것은 레거시 RC4 `.doc`·`.xls`·`.ppt`(OLE 루트에 `EncryptionInfo`가 없음)뿐 — 이 표본은 미측정(확인 필요).
- **외부 참조:** 외부 링크 이미지·원격 참조는 `--network none`이라 빈칸으로 렌더되고 변환은 성공합니다(실측 — 패킷 수준 시도 횟수는 미측정, 나갈 경로 없음).
- LibreOffice 설정(필수 키, R3.20 정정 — SEC F-08): ① 매크로: `/org.openoffice.Office.Common/Security/Scripting`의 `MacroSecurityLevel=3`(최고)·`DisableMacrosExecution=true` ② VBA 가져오기: Writer·Calc·Impress 각 `/org.openoffice.Office.{Writer|Calc|Impress}/Filter/Import/VBA/Load=false`·`Executable=false` ③ 링크 갱신: 각 앱 링크 갱신 키(`…/Content/Update/Link` 또는 7.4.7의 해당 키) = 「안 함」(never), 외부 링크·OLE 객체 갱신 「안 함」, 원격 그래픽·외부 데이터 원본 갱신 금지 ④ 보조: `BlockUntrustedRefererLinks=true`(신뢰하지 않는 출처 링크 차단 — 매크로 키 아님). 정확한 키 경로는 S3 스파이크가 7.4.7 기본 `registry/main.xcd`에서 확인해 기록합니다. 배치 ★ 이미지의 공유 설정 계층에 **finalized**로 굽기(문서·tmpfs 사용자 프로필이 덮어쓸 수 없게). **(R3.24 S3 구현)** `docker/docconv/lockdown.xcd` → 이미지 `/usr/lib/libreoffice/share/registry/zz-ohmyslack-lockdown.xcd`, 모든 키 `oor:finalized="true"`: `org.openoffice.Office.Common/Security/Scripting/{MacroSecurityLevel=3, DisableMacrosExecution=true, BlockUntrustedRefererLinks=true}` · `org.openoffice.Office.Writer/Filter/Import/VBA/{Load=false, Executable=false}` · `org.openoffice.Office.Calc/Filter/Import/VBA/{Load=false, Executable=false}` · `org.openoffice.Office.Impress/Filter/Import/VBA/Load=false`(7.4.7 Impress 스키마에 `Executable` 없음) · `org.openoffice.Office.Writer/Content/Update/Link=0`(never — 0 never·1 요청 시(기본)·2 항상) · `org.openoffice.Office.Calc/Content/Update/Link=1`(never — 0 항상·1 never·2 요청 시(기본)). **(R3.25 정정, SEC S3-SEC-01)** Calc `Filter/Import/VBA/Load=false`는 7.4.7에서 xlsm에 **효과가 없다** — VBA 모듈이 문서 Basic 라이브러리로 적재되고 `Executable=false`(finalized)가 모든 줄을 `Rem` 주석으로 만든다(ods 내보내기 실측, 위험 사용자 프로필에서도 같음). 따라서 Calc의 실효 통제는 「가져오기 끔 + 실행 끔」 두 겹이 아니라 `Executable=false` + 공통 매크로 키(`MacroSecurityLevel=3`·`DisableMacrosExecution=true`) + 변환 모드(`--convert-to`)다. Writer는 `Load=false`가 유효(docm 적재 0 — R3.26: 유효 odt 단언 + 잠금 없는 대조 이미지는 같은 표본을 `Basic/Project/{ThisDocument,Module1}.xml`로 적재하는 양성 대조). 키 경로는 이미지 안 7.4.7 `main.xcd` 스키마에서 확인(L1). 원격 그래픽·외부 데이터 원본 전용 갱신 키는 7.4.7 스키마에 없음(`DisableActiveContent`·`DisableOLEAutomation` 등은 이후 버전 키) — 네트워크 0이 그 통제. 사용자 프로필 틀(`registrymodifications.xcu`, 같은 매크로 값 + 첫 실행·잠금 파일 끔)은 요청마다 tmpfs `/work/profile`로 복사. 실측(L1)은 사용자 프로필 `registrymodifications.xcu` 배치로 「문서 열기 이벤트 매크로 실행 0(대조 프로필은 실행)」을 확인한 것이라, S3는 최종 배치로 같은 매크로 스파이크를 다시 돌려 통과해야 하고, **실제 VBA `Document_Open`·`Workbook_Open`(·`AutoOpen`) 표본의 실행 흔적 0**도 S3 종료 조건입니다(R3.20 — 잔여 위험을 출시 게이트로 전환). **LibreOffice 버전 고정 7.4.7**(실측) — 업그레이드 시 매크로 스파이크 재실행 의무(`--convert-to` 경로가 대조 설정에서도 이벤트를 실행하지 않은 것은 7.4.7 동작). **VBA 게이트 결과(R3.25, `preview-office-real.unit.test.ts` VBA 게이트 `PREVIEW_REAL=1`, 표본 = 결정적 생성 `fixtures/vba-builder.ts`):** xlsm(`Workbook_Open`·`Auto_Open`)은 S3 변환·위험 프로필 열기 모두 표식 0이고 잠금 없는 대조 이미지에서는 같은 표본이 실행된다(유효 대조 — 차단 입증). docm(`Document_Open`·`AutoOpen`)은 S3 표식 0·Writer가 코드를 적재조차 않는다(유효 odt인데 Basic 0, 대조 이미지 odt는 Basic 모듈 적재 — 적재 대조로 입증, R3.26) — 대조 이미지에서도 7.4.7 Writer가 이벤트를 부르지 않아 실행 경로 대조는 needs_validation. pptm·OLE 바이너리(doc·xls·ppt) VBA는 미측정 — **잔여 수용(2026-12-10 영환님, ADR-005 §7 Q7, R3.27)**: 근거 = xlsm 실행 차단 입증(유효 대조)·docm 적재 0 입증(적재 대조)·변환 모드(`--convert-to`)는 잠금 없는 대조 설정에서도 VBA를 실행하지 않음(7.4.7)·컨테이너 `--network none`·읽기 전용 루트. 실제 Office 저장 표본을 확보하면 재측정, THREAT_MODEL TM-ATT-07. (R3.27 S4) HTML 가져오기가 적재할 수 있는 `<script language="StarBasic">` 문서 Basic 모듈과 JRE가 더하는 스크립트 제공자도 같은 공통 매크로 잠금(finalized)·변환 모드가 통제 — 실측은 (11). 네트워크가 0이라 설정이 빠져도 외부 요청은 실패하지만, 설정은 매크로 실행 자체를 막는 1차 통제입니다.
- 이미지: 고정 digest(태그 참조 금지), 내용 = `debian:bookworm-slim` + LibreOffice 7.4.7(writer·calc·impress, `--no-install-recommends`)·poppler-utils·`fonts-noto-cjk`(OFL)·비루트 uid 10001(실측 디스크 969 MB). **S4 구현(R3.27):** `default-jre-headless=2:1.17-74`·`openjdk-17-jre-headless=17.0.21.1+2-1~deb12u1`·`libreoffice-java-common=4:7.4.7-1+deb12u14`·`ure-java=4:7.4.7-1+deb12u14`(Debian 리비전 고정) + **H2Orestart 0.9.0** — Dockerfile `ADD --checksum=sha256:3d7e14753931e3d775e6b6bb2346dcf6c79386cf7eaf6360d12825cb58514708 https://github.com/ebandal/H2Orestart/releases/download/v0.9.0/H2Orestart.oxt /opt/docconv/H2Orestart.oxt`(sha256 불일치면 빌드 실패) → `unopkg add --shared`(공유 확장 — 요청마다 tmpfs에 새로 만드는 사용자 프로필과 무관). 디스크 1.25 GB / 콘텐츠 353 MB(S4 실측 — 스파이크 추정 1.25 GB와 같음). **S5(R3.29):** + `python3.11-minimal`·`libpython3.11-minimal`·`libpython3.11-stdlib` `3.11.2-6+deb12u9`(Debian 리비전 고정, 별도 계층, 표준 라이브러리만 — pip 0) + HTML 정화기 `/opt/docconv/sanitize_html.py`, 고정 태그 `:s5`, digest = `build.sh` 출력(`preview-config.ts` `PREVIEW_IMAGE_DIGEST`, 크기 실측: REPORT 참조). H2Orestart(https://github.com/ebandal/H2Orestart, **GPL-3.0**)는 우리 코드와 링크하지 않고 이미지 안 별도 프로세스(LibreOffice 확장)로만 실행하며, 이미지는 외부에 배포하지 않습니다. 저장소에는 sha256 고정 다운로드 줄만 둡니다 — `.oxt` sha256 `3d7e14753931e3d775e6b6bb2346dcf6c79386cf7eaf6360d12825cb58514708`(스파이크 로컬 사본 값 = GitHub 릴리스 API 자산 digest — **업스트림 릴리스 자산 일치 확인**, 자산 URL은 위 `ADD` 줄, R3.27). GPL-3.0 의무 범위는 확인 필요(ADR-005 §5). 갱신은 사람이 새 digest를 운영 기록에 남기고 교체(ADR-003 「운영」 절과 같은 방식). **패치 경로(R3.20, SEC F-02):** 버전 고정은 **Debian 패키지 리비전까지**(`libreoffice-core=7.4.7-1+deb12uN`·`poppler-utils=<리비전>` 등) 이미지 빌드 줄과 운영 기록에 남깁니다. 이미지는 ★월 1회와 해당 패키지 보안 공지(DSA·DLA) 시 다시 빌드하고, 리비전이 바뀌면 매크로·HWP 스파이크를 다시 돌려 통과해야 digest를 교체합니다. 기반 배포판이 해당 패키지 보안 지원(정규·LTS 모두)을 끝내면 새 배포판 기반으로 스파이크를 다시 해 버전 고정을 갱신합니다(bookworm LTS의 libreoffice 지원 여부는 확인 필요 — 사람).
- 동시성·마감(폴링 모델): 변환 **작업**은 요청과 독립입니다. `GET /preview`는 판정 순서(R3.22) ⓪ 기능 꺼짐 → 503 `preview_unavailable` · 원본 만료 → 200 `expired` · 대상 형식 아님 → 200 `unsupported` · (R3.29) 판정 MIME `text/html`이고 `byte_size` > `PREVIEW_HTML_MAX_BYTES` → 200 `too_large`(작업 0) ① DB 캐시(`ready`·`failed` — HTML은 `attachment_html_renders`만 보고 `ready`면 200 `rendered`, 그 밖은 `attachment_previews`)가 있으면 200 — **가용성보다 먼저**라 Docker 장애 중에도 이미 만든 결과·페이지는 보임(QA P3) ①-1 기동 시 Docker 불가면 503 `preview_unavailable` ② 같은 첨부의 작업이 대기·실행 중이면(방금 이 요청이 만든 작업 포함) 202 ③ 실행 마감을 넘긴 작업의 메모리 기록이 있으면 504 `preview_timeout` ③-1 docker 불가 기억 중이면 503 `preview_unavailable` ③-2 일일 생성 바이트 상한이면 429 `preview_quota_exceeded` ④ 대기열이 가득 찼거나 요청 사용자의 작업이 `PREVIEW_QUEUE_MAX_PER_USER`개면 503 `preview_busy` 중 하나를 **즉시** 돌려줍니다. 전역 변환 슬롯 1 + 대기열 5(`PREVIEW_QUEUE_MAX`). 마감은 둘로 셉니다(R3.20 재정리, SEC D-01): ① **실행 마감** `PREVIEW_DEADLINE_MS`(35초)는 **호스트 타이머가 슬롯 획득 시점부터** 잽니다(컨테이너 기동 포함 — 컨테이너 안 `timeout`은 기동 시간을 셀 수 없으므로). 만료되면 `docker kill <이름>`, `docker kill`이 `PREVIEW_KILL_GRACE_MS`(20초) 안에 끝나지 않아도 그 시점에 슬롯을 반환합니다(데몬 무응답 대비). 컨테이너 안 `timeout -s KILL`은 그보다 짧은 보조 상한 ★`PREVIEW_INNER_TIMEOUT_MS`(30초)입니다. 따라서 작업 1개의 슬롯 점유 최악값 = 35 + 20 = 55초 ② **대기 상한** `PREVIEW_QUEUE_WAIT_MAX_MS` = `PREVIEW_QUEUE_MAX` × (`PREVIEW_DEADLINE_MS` + `PREVIEW_KILL_GRACE_MS`) = 5 × 55초 = **275초**는 작업 생성(첫 요청 도착)부터 슬롯을 잡을 때까지 — 넘으면 실행 없이 종료. 대기열 5번째 작업은 최악(실행 중 1개 잔여 55초 + 앞 4개 × 55초 = 275초)에도 대기 상한 안에서 실행 기회를 얻습니다(경계값 — 판정은 「슬롯 획득 시각 ≤ 생성 + 대기 상한」, 같으면 실행). **기억 규칙(R3.20, SEC F-03):** **실행 마감**으로 끝난 작업만(파일 자체가 원인) `timeout` 종료 상태를 **메모리에만** `PREVIEW_TIMEOUT_MEMO_MS`(★10분) 동안 기억해 그동안의 재조회는 재변환 없이 504를 받습니다. **대기 상한** 초과는 혼잡이 원인이라 기억하지 않습니다 — 다음 조회는 새 작업을 만들고(202), 대기열·사용자당 상한이 차 있으면 503 `preview_busy`입니다. DB에는 저장하지 않으므로 「timeout은 캐시하지 않음」(5)은 그대로이고 재시작하면 지워집니다. **docker 불가 기억(R3.22, review P3-2):** 작업이 docker를 띄우지 못하면(rc 125–127·spawn 실패) 게이트 **전체**를 ★`PREVIEW_UNAVAILABLE_MEMO_MS`(30초) 기억합니다 — 그동안 모든 첨부의 새 조회는 503 `preview_unavailable`, 대기 작업은 실행 없이 버리고 새 작업 0(데몬이 멈췄을 때 폴링마다 원본 읽기·임시 쓰기·spawn이 반복되던 경로 차단). 첨부별이 아니라 전역인 이유: docker 불가는 파일이 아니라 호스트 상태. 웹은 첫 202부터 `PREVIEW_QUEUE_WAIT_MAX_MS` + `PREVIEW_DEADLINE_MS` + `PREVIEW_KILL_GRACE_MS` + ★5초(= 275 + 35 + 20 + 5 = **335초**)가 지나도 `pending`이면 재조회를 멈추고 실패로 표시합니다(정상 경로는 서버의 504·503이 먼저 옴).
- 가용성: 서버 시작 시 1회 `docker image inspect <digest>` 성공 여부로 판정·캐시. 실패면 DB 캐시가 없는 첨부의 `/preview`는 503 `preview_unavailable`(캐시하지 않음 — 이미 저장된 `ready`·`encrypted`·`conversion_failed`와 페이지 PNG는 그대로 응답, R3.22). STT의 `available:false`와 같은 원칙 — 서버 기동은 계속. **킬 스위치(R3.22, SEC-02):** `PREVIEW_ENABLED=false`면 캐시가 있어도 `/preview`·`/preview/pages/{n}` 모두 503 `preview_unavailable`(`enabled` 기준 — 변환기 손상 의심 시 저장된 출력까지 막는 목적, ADR-005 §6).

**(4) 상한·상수 (값의 정본은 구현 시 `packages/shared/src/attachments.ts` — 근거는 docprev-spike 실측)**

| 상수 | 값 | 비고 |
|---|---|---|
| `PREVIEW_MAX_PAGES` | 20 | 초과분은 `truncated:true`. 근거: 래스터가 지배 비용(쪽당 ≈0.35–0.45초) — 20쪽 래스터 5.8–9.2초, 10,000쪽 PDF도 1.7초에 종료(실측) |
| `PREVIEW_MAX_EDGE_PX` | 1600 | PNG 긴 변(`pdftoppm -scale-to 1600`, `-r 150`). A4 ≈137 dpi 상당, 한글 본문 판독 양호(실측 화질 판정) |
| `PREVIEW_PAGE_MAX_BYTES` | ★4 MiB(4,194,304) | 초과 페이지는 실패(`conversion_failed`). ★규칙(R3.22, SEC-01) = min(4 MiB, 실측 최대 × 1.25를 0.5 MiB 단위로 올림). 실측(2026-12-09 `PREVIEW_REAL=1`, 파서 상한 전 tar 머리 크기): 일반 텍스트 A4 쪽당 최대 642,299 B(0.61 MiB, 3쪽 표본 635,462 B·25쪽 표본 642,299 B)·빈 쪽 7,910 B·RGB 무작위 잡음 A4(1131×1600, 테스트 픽스처 생성) 5,386,774 B(5.14 MiB) → 5.14 × 1.25 = 6.42 → 6.5 MiB > 상한 → **4 MiB 유지**. 잡음 같은 고엔트로피 쪽은 지금처럼 작업 실패이고, 저장량 통제는 아래 `PREVIEW_DAILY_BYTES_PER_USER` |
| `PREVIEW_DEADLINE_MS` | 35,000(35초) | 실행 마감 — 호스트 타이머가 슬롯 획득 시점부터 잼(컨테이너 기동 + soffice + pdftoppm 합계), 만료 시 `docker kill`(R3.20). 근거: 실측 전체 정상 표본 p95 10,788 ms × 3 = 32.4초 → 올림(최악 형식 doc_l.doc p95 10,947 ms × 3 = 32.8초) |
| `PREVIEW_KILL_GRACE_MS` | 20,000(20초) | `docker kill`이 끝나지 않아도 실행 마감 + 이 값에 슬롯 반환(2차 마감). 슬롯 점유 최악 = 35 + 20 = 55초 |
| `PREVIEW_INNER_TIMEOUT_MS` | ★30,000(30초) | (R3.20, SEC D-01) 컨테이너 안 `timeout -s KILL` 보조 상한 — 실행 마감보다 짧게(기동 시간 여유) |
| `PREVIEW_QUEUE_WAIT_MAX_MS` | 275,000(275초) | 대기 상한 = `PREVIEW_QUEUE_MAX` × (`PREVIEW_DEADLINE_MS` + `PREVIEW_KILL_GRACE_MS`) = 5 × 55초, 작업 생성부터 슬롯 획득까지(R3.20 재계산 — 이전 175초). 초과는 기억 0·다음 조회 새 작업 |
| 컨테이너 자원(인자 상수) | `--memory 1g --memory-swap 1g` · `--cpus 2` · `--pids-limit 256` · tmpfs `/work` 512m · `/tmp` 64m · `--user 10001:10001` | (3) 실행 줄. 근거 실측(피크 160 MB·무작위 입력 236 MB·128 MiB OOM) |
| `PREVIEW_TIMEOUT_MEMO_MS` | 600,000(10분) | **실행 마감**으로 끝난 작업만의 메모리 기억 기간(대기 상한 초과는 기억 0 — R3.20) — 그동안 504, 재변환 0(ADR-005 §7 Q4 확정) |
| `PREVIEW_CONCURRENCY` / `PREVIEW_QUEUE_MAX` | 1 / 5 | 서버 설정(STT `createSttGate`와 같은 형태의 범용 게이트로 추출 후 재사용 — 구현 레인 판단). 대기열 5 근거: p50 ≈8.6초 × 5 ≈ 43초 평균 대기, 최악 5 × 55 = 275초 |
| `PREVIEW_QUEUE_MAX_PER_USER` | ★2 | (R3.20, SEC F-03) 사용자당 대기·실행 중 작업 상한 — 초과 503 `preview_busy`, 같은 첨부 합류는 세지 않음 |
| `PREVIEW_UNAVAILABLE_MEMO_MS` | ★30,000(30초) | (R3.22, review P3-2) docker를 띄우지 못한 작업 뒤 게이트 전체 기억 — 그동안 503 `preview_unavailable`·새 작업 0, DB 미저장 |
| `PREVIEW_DAILY_BYTES_PER_USER` | ★524,288,000(500 MiB) | (R3.22, SEC-01) 사용자별 미리보기 생성 바이트(저장한 PNG 합 + R3.29 저장한 정화 HTML 바이트) 상한 — 업로드 일 바이트(SR-D-02 `HUMAN_UPLOAD_BYTES_PER_DAY`)와 같은 값·같은 24시간 이동 창(서버 `createByteWindow` 공용). 넘으면 새 작업 없이 429 `preview_quota_exceeded` + `Retry-After`. 판정은 작업 생성 전, 기록은 저장 후라 진행 중 작업만큼(사용자당 최대 2건 × 81 MiB) 넘을 수 있음. 메모리 상태(재시작 시 초기화) |
| `PREVIEW_DOCKER_BIN` | 서버 설정(절대 경로, 예: Docker Desktop CLI 경로) | (R3.20, SEC F-04) docker 실행 파일 절대 경로 — 기동 시 존재 확인, 없으면 `preview_unavailable`. PATH 탐색 0 |
| `PREVIEW_OUTPUT_MAX_BYTES` | ★84,934,656(81 MiB = 20 × 4 MiB + tar 오버헤드 1 MiB) | (R3.20, SEC F-01) 컨테이너 stdout(tar) 상한 — 초과 즉시 `docker kill`·`conversion_failed` |
| `PREVIEW_STDERR_MAX_BYTES` | ★65,536(64 KiB) | (R3.20, SEC F-04) docker stderr 읽기 상한 — 원문은 로그에 남기지 않음(B6) |
| `PREVIEW_TEXT_MAX_BYTES` | ★1,048,576(1 MiB) | 텍스트·CSV·HTML 「원문」 보기 상한(웹 Range). R3.29: HTML 정화 입력 상한이 아니다 — 정화 입력은 아래 `PREVIEW_HTML_MAX_BYTES`(R3.21의 「정화 입력 = 앞 1 MiB 절단」은 폐기) |
| `PREVIEW_HTML_MAX_BYTES` | ★8,388,608(8 MiB) | (R3.29, ADR-005 §7 D1 r2) HTML 정화 입력 상한 — 첨부 `byte_size`가 넘으면 서버가 컨테이너 없이 200 `unavailable` `too_large`(DB 저장 0, 매 요청 계산), 정화기도 넘는 입력을 거부(비영 종료 → `conversion_failed`, 이중 방어). **잘라서 그리지 않는다**(태그 중간 절단 위험). 근거: 실사용 문서 1.5 MB(1 MiB 초과)·첨부 상한 25 MiB·정화기 시간·메모리 실측(REPORT 참조) |
| `PREVIEW_HTML_OUTPUT_MAX_BYTES` | ★16,777,216(16 MiB) | (R3.29) 정화 HTML 산출물(`index.html`) 상한 = 입력 상한 × 2 — 보통 문서는 줄거나 ≈1배, 전부 `&`인 8 MiB 입력(→ 40 MiB) 같은 병적 이스케이프 확장은 `conversion_failed`. stdout 상한 `PREVIEW_OUTPUT_MAX_BYTES`(81 MiB) 안 |
| `PREVIEW_CSV_MAX_ROWS` / `PREVIEW_CSV_MAX_COLS` | ★500 / ★50 | 넘는 행·열은 표시하지 않고 「일부만 표시」 |
| `PREVIEW_POLL_INTERVAL_MS` | ★1,000 | 202 재조회 간격(웹) |

**(5) 저장·삭제 (마이그레이션 ★`0015_attachment_previews.sql`·R3.29 ★`0016_attachment_html_renders.sql`, 둘 다 추가형)**

- `attachment_previews` / `attachment_preview_pages` / `attachment_html_renders`(R3.29) 스키마는 §2 표. 모두 `attachments` 모듈만 읽고 씁니다(B10). HTML(판정 MIME `text/html`)은 `attachment_html_renders`만 읽고 쓰고, S4가 남긴 HTML PNG 행(`attachment_previews`)은 읽지 않습니다(`/preview/pages/{n}`은 HTML이면 404) — 그 행은 원본과 함께 지워집니다. 서버 기동 스키마 확인 `REQUIRED_MIGRATION` = `0016_attachment_html_renders.sql`(없으면 기동 거부 — 반영 순서 `docs/runbooks/UPGRADE.md`).
- **캐시 규칙:** `ready`와 `failed`(`encrypted`·`conversion_failed`)는 저장합니다 — 같은 파일 재변환 폭주 방지. `unsupported`·`expired`·`too_large`(R3.29)는 저장하지 않고 매 요청 판정 MIME·원본 상태·`byte_size`로 계산합니다(R3.22 — 비용 0, S3·S4에서 대상 형식이 늘어도 영구 `unsupported`가 남지 않아 캐시 무효화가 필요 없음. 스키마 CHECK는 `unsupported` 허용 유지). `preview_busy`·`preview_timeout`·`preview_unavailable`·`preview_quota_exceeded`는 저장하지 않습니다(일시 상태). 원본은 불변이라 캐시 무효화는 없습니다.
- **원본과 함께 삭제(필수):** 보존 스위퍼(`attachments/repo.ts` `retain`)는 코드 주석의 단계 번호로 **①(미결속)·③(안전망)은 문장 단위, ②(만료, `expireBound`)는 한 트랜잭션**이고(아래 목록 번호와 별개), 만료는 `attachments` 행을 지우지 않고 `deleted_at`만 찍으므로 FK CASCADE가 발화하지 않습니다. 따라서 ① 만료 단계: 한 트랜잭션에서 `UPDATE attachments SET deleted_at … RETURNING id` 다음 **별도 문장**으로 그 id의 `attachment_previews`(페이지는 FK CASCADE)·`attachment_html_renders`(R3.29)·`attachment_blobs`를 지움 ② 메시지 삭제: `purgeMessageBlobsInTx`가 호출자 트랜잭션 안에서 같은 방식(UPDATE … RETURNING → 별도 DELETE 문장)으로 지움. **별도 문장인 이유(R3.22, review P2-2):** READ COMMITTED에서 UPDATE가 저장 트랜잭션의 첨부 행 `FOR UPDATE`를 기다렸다 진행해도 같은 문장의 CTE는 문장 시작 스냅샷이라 그 사이 커밋된 미리보기 행을 보지 못합니다 — 새 문장은 새 스냅샷이라 보입니다(겹침 재현 통합 테스트 `preview-delete-race.int.test.ts` — 만료는 ③ 안전망 없이 `expireBound`만 실행해 검증) ③ 안전망 단계: `deleted_at`이 있는데 남은 미리보기 행·정화 HTML 행(R3.29)도 지움 ④ 미결속 1시간 행 삭제는 `attachments` 행 삭제라 CASCADE로 처리.
- **변환·삭제 경합:** 변환이 도는 동안 원본이 만료·삭제될 수 있습니다. 결과 저장 트랜잭션은 `attachments` 행을 `FOR UPDATE`로 잡고 `deleted_at IS NULL AND expires_at > now()`·`attachment_blobs` 존재를 재확인한 뒤에만 넣고, 아니면 결과를 버립니다(삭제된 메시지의 PNG가 남지 않게). 저장이 먼저 잠그면 삭제가 기다렸다가 위 별도 문장으로 그 행까지 지우므로 잔여 0입니다(R3.22 — R3.20까지의 「같은 CTE 문장」은 이 경합에서 안전망 주기까지 행이 남았음).
- 백업·복원 드릴(FR-OPS-02) 측정 항목에 `attachment_preview_pages`·`attachment_html_renders`(R3.29) 바이트 합 추가(기록만).

**(6) 텍스트 계열 웹 렌더 (S1)**

- 바이트: 웹이 같은 출처 `GET /api/attachments/{id}`를 `Range: bytes=0-<PREVIEW_TEXT_MAX_BYTES-1>`로 받아(206, §6-1) 메모리에서만 씁니다 — 브라우저 저장소 0(B7, §6-1-1 (6) iOS 공유 경로와 같은 선례). 응답이 octet-stream이어도 판정 MIME은 projection `mime`으로 압니다. `byte_size > PREVIEW_TEXT_MAX_BYTES`면 「일부만 표시」.
- 디코드: `TextDecoder('utf-8', {fatal:false})`, 잘림 지점의 불완전 다중 바이트는 버립니다. 선두 BOM 제거.
- txt·코드·json·xml·yaml·md·**html(S1 — R3.21, ADR-005 §7 D1: 태그 문자열 그대로. R3.27·R3.29: HTML은 뷰어의 「원문」 전환일 때 — 기본은 (7) 정화 HTML iframe, `PREVIEW_HTML_MAX_BYTES` 초과면 「원문」이 기본)**: 고정폭 `<pre>`에 `textContent`만(★md도 원문 텍스트 — 대안: 기존 메시지 렌더러 `MessageBody`/`parseBody` 재사용, DECISIONS). `innerHTML`·`dangerouslySetInnerHTML`·JSON/XML/YAML 파싱·구문 강조 0.
- csv: 웹 자체 RFC 4180 파서(새 의존성 0, 저장소에 기존 CSV 파서 없음), 따옴표·이스케이프·CRLF 처리, 행 ★500·열 ★50 상한, 셀은 텍스트 노드로만(수식 해석 0 — `=`로 시작해도 그대로 문자).

**(7) HTML 렌더 (S5 — 격리 컨테이너 허용 목록 정화 + `/render` sandbox iframe, R3.29 — ADR-005 §7 D1 원안 복귀·r2)**

- **방식(R3.29 ★):** 판정 MIME `text/html` → 고정 필터 `sanitize-html`. `/preview`가 (3)의 같은 게이트(슬롯 1·대기열 5·사용자당 2·대기 상한·실행 마감 `PREVIEW_DEADLINE_MS` 35초·안쪽 `PREVIEW_INNER_TIMEOUT_MS` 30초·일일 생성 바이트 상한)와 같은 `docker run` 격리 인자(`--network none`·`--read-only`·`--cap-drop ALL`·`no-new-privileges`·uid 10001·`--memory 1g`·`--pids-limit 256`·tmpfs `noexec`)로 정화 작업을 돌린다. 컨테이너는 python3.11(Debian 리비전 고정, 표준 라이브러리 `html.parser`만, pip 0) 정화기 `sanitize_html.py`를 실행해 stdout ustar(`info` = 한 줄 `html=1`, `index.html` = UTF-8 정화 HTML)를 낸다. 서버는 HTML을 파싱하지 않고 (3) 정화 출력 규칙(항목·`PREVIEW_HTML_OUTPUT_MAX_BYTES`·UTF-8)만 본 뒤 `attachment_html_renders`에 저장하고 200 `rendered`로 답한다. 정화 실패는 `conversion_failed`로 캐시, `timeout`·`unavailable`·`busy`·`quota`는 다른 형식과 같다((2)·(4)). LibreOffice·`pdftoppm`은 HTML에 쓰지 않는다.
- **입력 상한(r2):** 첨부 `byte_size` > ★`PREVIEW_HTML_MAX_BYTES`(8 MiB)면 컨테이너 없이 200 `unavailable` `too_large`(저장 0, 매 요청 계산). 정화기도 상한 초과 입력을 읽지 않고 거부한다(비영 종료 → `conversion_failed`, 이중 방어). **잘린 HTML은 그리지 않는다** — 태그·속성 중간에서 자른 입력은 구조가 바뀔 수 있어서다(R3.21의 「앞 1 MiB UTF-8 절단 + `truncated`」는 폐기). 출력 상한 ★`PREVIEW_HTML_OUTPUT_MAX_BYTES`(16 MiB).
- **본문 경로:** `GET /api/attachments/{id}/render`((2) 표 — 사람 세션·`text/html`만·Fetch Metadata 404·킬 스위치 503) + 렌더 전용 CSP(§5-1 S6-1).
- **웹:** 「미리보기」(기본)는 `/preview`를 기존 재조회기로 묻고 `rendered`가 온 뒤에만 `<iframe src="/api/attachments/{id}/render" sandbox="" referrerpolicy="no-referrer" loading="lazy" title="{파일명} 미리보기">`(allow-* 0, `title` = COPY_GAPS G-190)를 붙인다. iframe은 본문 폭·남은 높이를 채우고 스크롤은 iframe 안에서, `color-scheme: light` + 바탕 `Canvas`라 다크 테마에서도 문서 캔버스는 밝다(인라인 style·색 리터럴 0). 「원문」 전환(G-196)은 (6) 텍스트 뷰어 그대로. 첨부가 `PREVIEW_HTML_MAX_BYTES`를 넘으면 뷰어는 「원문」으로 열리고(처음 1 MiB + G-184), 「미리보기」를 누르면 `too_large` 안내(G-197). 형식과 다른 준비 응답(HTML에 페이지 `ready`, 문서에 `rendered`)은 결과 미확인 실패. 늦은 응답은 버린다(REVIEW 3.13). 메인 페이지 CSP는 바뀌지 않는다(`default-src 'self'`가 같은 출처 frame 허용).
- **이중 차단:** 응답 CSP `sandbox`(allow-* 0)와 iframe `sandbox=""` — 스크립트·폼 제출·팝업·최상위 이동·플러그인 0, opaque origin이라 쿠키·같은 출처 API 접근 0. `default-src 'none'` + `img-src data:`라 외부 이미지·글꼴·CSS `url()`·프리페치 요청 0, HTML 안 `<meta http-equiv>` CSP는 헤더 CSP를 완화하지 못한다(그리고 정화가 `meta`를 지움). 정화가 1차 통제, sandbox·CSP는 정화 누락 때의 2차 방어다(QA docprev-s1 D-1·D-2 — sandbox·CSP만으로는 링크 자기 탐색·preconnect 외부 연결이 남음, R3.21).

**정화 규칙(정본 표 — `docker/docconv/sanitize_html.py`가 구현, 바꾸면 이미지 digest가 바뀜):**

| 구분 | 허용·처리 | 비고 |
|---|---|---|
| 직렬화 | 허용 목록 태그·속성만 다시 쓴다. 모든 텍스트·속성 값 이스케이프(`&`·`<`·`>`, 속성은 `"` 포함, 항상 큰따옴표), 주석·PI·선언·CDATA 버림(첫 토큰 `<!doctype html>`만 남김). 출력 맨 앞에 정규화된 `<meta charset="utf-8">` 1개 | 안전은 파서가 아니라 직렬화에서 나온다(아래 mXSS) |
| HTML 허용 태그 | 구조·텍스트(`html`·`head`·`body`·`div`·`span`·`p`·`br`·`hr`·`h1`–`h6`·`main`·`header`·`footer`·`nav`·`section`·`article`·`aside`·`address`·`hgroup`·`search`·`figure`·`figcaption`·`blockquote`·`pre`·`code`·`kbd`·`samp`·`var`·`q`·`cite`·`dfn`·`abbr`·`time`·`data`·`del`·`ins`·`bdi`·`bdo`·`ruby`·`rt`·`rp`·`b`·`i`·`u`·`s`·`strong`·`em`·`small`·`mark`·`sub`·`sup`·`wbr`·`a`·`img`, 구형 `center`·`font`·`big`·`tt`·`strike`·`nobr`), 목록(`ul`·`ol`·`li`·`dl`·`dt`·`dd`·`menu`), 표(`table`·`caption`·`colgroup`·`col`·`thead`·`tbody`·`tfoot`·`tr`·`th`·`td`), 대화상자·접기(`dialog`·`details`·`summary`), 폼 컨트롤 표시 전용(`label`·`button`·`input`·`select`·`option`·`optgroup`·`textarea`·`fieldset`·`legend`·`output`·`progress`·`meter`), `style`(CSS 정화) | 목록 밖 태그는 태그만 버리고 내용(텍스트)은 남김 |
| 내용째 제거 | `script`·`noscript`·`title`·`xmp`·`plaintext`·`noembed`·`noframes`·`iframe`·`frameset`·`object`·`applet`·`template`·`math`·`canvas`·`audio`·`video`·`picture`·`portal`·`fencedframe` | 스크립트·외부 문서·raw text/RCDATA·외래 콘텐츠(svg는 아래 부분집합) |
| 태그만 제거 | `base`·`link`·`meta`(맨 앞 정규화 `meta charset`만 남음)·`frame`·`embed`·`param`·`source`·`track`·`keygen`·`image`·`isindex`·`form`(폼 태그는 버리고 안의 컨트롤은 표시 전용으로 남김 — `action`·`formaction` 0, sandbox라 제출도 0) | 외부 리소스 힌트(`preconnect`·`dns-prefetch`·`prefetch`·`stylesheet`)·`meta refresh`·`<base href>` 0 |
| HTML 속성 | 허용 목록만: `id`·`class`·`style`(CSS 정화)·`title`·`lang`·`dir`·`hidden`·`role`·`tabindex`·`aria-*`·`data-*`, 표·배치(`align`·`valign`·`width`·`height`·`border`·`cellpadding`·`cellspacing`·`bgcolor`·`color`·`face`·`size`·`colspan`·`rowspan`·`scope`·`headers`·`span`·`nowrap`), 목록(`start`·`reversed`), 폼 표시(`value`·`alt`·`open`·`disabled`·`checked`·`selected`·`readonly`·`placeholder`·`label`·`multiple`·`rows`·`cols`·`min`·`max`·`low`·`high`·`optimum`·`step`·`maxlength`·`minlength`·`wrap`), `datetime`·`abbr`·`translate`, `type`(`input`은 표시용 형식만 — `file`·`image`·`hidden` 0, `button`은 `button`·`submit`·`reset`, 목록은 `1 a A i I disc circle square`). 같은 이름은 첫 번째만 | `on*` 전부·`srcset`·`ping`·`background`·`poster`·`formaction`·`action`·`target`·`xlink:href`·`src`(img 밖) 0 |
| URL | img `src`는 `data:image/(png\|jpeg\|gif\|webp)`만(탭·개행 제거·앞뒤 C0·공백 자른 정규화 값). HTML `a[href]`는 정규화한 값이 **같은 문서 조각 `#…`**일 때만 남김(r2 — 실측: 조각 이동·링크 클릭·Enter 모든 경로에서 서버·외부 요청 0. ego 하네스에서는 링크를 눌러도 스크롤이 관찰되지 않았고 원인은 미확인(iframe `src`의 조각 변경은 같은 문서 이동으로 동작). 허용 근거는 요청 0 — REPORT 참조). 외부·상대·`javascript:`·`data:` 링크는 `href`만 지우고 글자는 남김 | URL 규칙은 HTML·svg·CSS 어느 문맥에서나 같다 |
| SVG 안전 부분집합(r2) | 원소: `svg`·`g`·`path`·`rect`·`circle`·`ellipse`·`line`·`polyline`·`polygon`·`text`·`tspan`·`defs`·`marker`·`linearGradient`·`radialGradient`·`stop`·`clipPath`·`mask`·`pattern`·`style`(CSS 정화). **내용째 제거**: `script`·`foreignObject`·`title`·`desc`·`use`·`image`·`feImage`와 필터 원소 전부(HTML 통합 지점·스크립트 가능·외부 가져오기). `animate`·`set`·`animateTransform`·`animateMotion`·`animateColor`·`discard`·`symbol`·`switch`도 내용째 제거(속성 변조 애니메이션·참조 전용 정의). **태그만 제거**: svg `a`(글자 유지). svg 안의 HTML 원소 이름과 svg 밖의 svg 원소 이름은 태그만 버림(글자 유지). 속성: 표현·기하 허용 목록(`width`·`height`·`viewBox`·`preserveAspectRatio`·`x`·`y`·`x1`·`y1`·`x2`·`y2`·`cx`·`cy`·`r`·`rx`·`ry`·`d`·`points`·`fill`·`fill-opacity`·`fill-rule`·`stroke`·`stroke-*`·`opacity`·`transform`·`font-*`·`text-anchor`·`dominant-baseline`·`marker-start`·`marker-mid`·`marker-end`·`refX`·`refY`·`markerWidth`·`markerHeight`·`markerUnits`·`orient`·`offset`·`stop-color`·`stop-opacity`·`gradientUnits`·`gradientTransform`·`clip-path`·`mask`·`pattern*` 등 + `class`·`id`·`style`·`role`·`aria-*`·`data-*`). `xmlns`·`xmlns:xlink`는 값이 정확히 `http://www.w3.org/2000/svg`·`http://www.w3.org/1999/xlink`일 때만(이름공간 리터럴 — 가져오지 않음). svg에서 `href`·`xlink:href`는 내보내지 않는다 | svg 속성 값의 `url()`은 아래 CSS와 같은 조각 참조 규칙 |
| 조각 참조(r2) | CSS(`<style>`·`style` 속성)와 svg 속성(`marker-end`·`fill`·`clip-path`·`mask` 등)의 `url(...)`은 `url("#id")`(같은 문서 조각, id 글자 `[A-Za-z0-9_.:-]`) 또는 `data:image/(png\|jpeg\|gif\|webp)`만, 그 밖 `url()` → `none` | 화살표 마커·그라디언트·클립 참조 유지 |
| CSS | 이스케이프를 먼저 풀고(대소문자·백슬래시 우회 무력화) 판정. 주석 제거, `@import`·`@namespace` 문 제거, `@font-face` 블록 제거, `image-set()`·`image()`·`element()`·`cross-fade()`·`expression()` 등 외부 가져오기·실행 함수 → `none`, `behavior:`·`-moz-binding:` 무력화. 출력 CSS 텍스트는 `\` → `\5c`·`<` → `\3c`, **svg 문맥에서는 `&`도 `\26`**(svg `<style>`은 raw text가 아니라 브라우저가 `u&#114;l(` 같은 엔티티를 `url(`로 되살림 — `&`를 이스케이프해 엔티티 재구성 자체를 막음). svg 문맥 `<style>`은 브라우저와 같은 순서로 엔티티를 먼저 풀어 판정하고, 풀린 본문에 `<`가 있으면(원본에서는 브라우저가 마크업으로 읽는 `<svg><style><img onerror>` mXSS 유형 — CSS가 아님) 본문 전체를 버린다. HTML 문맥 `<style>`은 `&` 유지(CSS 중첩) | flex·grid·position·CSS 변수·`dialog[open]` 등 안전한 배치 CSS는 남김 |
| 인코딩 | BOM(UTF-8·UTF-16) → 그 인코딩, 아니면 엄격 UTF-8, 실패하면 앞 1,024바이트의 `meta charset`·`http-equiv` 선언이 EUC-KR 계열이면 cp949, 그 밖은 UTF-8 대체 문자. 출력은 항상 UTF-8 | 텍스트 계열 업로드 판정이 유효 UTF-8만 받으므로 실제 입력은 대부분 UTF-8 |
| 멱등 | `sanitize(sanitize(x)) == sanitize(x)`(바이트 같음) | 단위·`PREVIEW_REAL` 실측 테스트 |

- **mXSS 방어 진술:** `html.parser`는 HTML5 트리 빌더가 아니라 브라우저와 구조 해석이 다를 수 있다. 안전은 직렬화에서 나온다 — 허용 목록 태그만, 속성은 이스케이프한 큰따옴표 값만, 텍스트·CSS에 날것의 `<` 0, URL 규칙은 어느 이름공간에서나 같게 적용한다. 그래서 정화기와 브라우저의 이름공간 해석이 갈려도 **구조는 바뀔 수 있지만 마크업(새 태그·속성)이나 외부 요청은 생기지 않는다**. 남는 오판은 sandbox CSP(opaque origin·`default-src 'none'`)가 2차로 막는다.
- **통제·잔여:** ① 정화기 버그 → sandbox CSP·iframe sandbox 이중(스크립트·외부 요청·같은 출처 접근 0) ② iframe 안 CSS만으로 만든 UI 위장(앱 화면·로그인 폼 흉내) — 폼 제출·최상위 이동 0이라 입력이 나갈 경로 0, 웹은 iframe을 파일명·보조 줄이 있는 뷰어 틀 안에만 둠(THREAT_MODEL TM-ATT-18) ③ 같은 문서 조각 링크(`#…`)는 네트워크 요청 0(REPORT 실측). 뷰어 안에서 눌렀을 때 스크롤되는지는 미확인(ego 하네스에서 관찰 안 됨). S4의 `<body background="file://…">` 잔여(S4-SEC-01)는 HTML이 LibreOffice를 타지 않으므로 **해당 경로 폐기로 해소**(정화기는 `background` 속성을 허용하지 않음).
- **실측(S5):** 정화기 시간·메모리(8 MiB 입력 포함)·공격 표본 결과·실브라우저 외부 요청 0·조각 이동 네트워크 0 — 실측: REPORT 참조(DEV_DESIGN 6-8-3 T-05·T-06).
- **폐기 기록(R3.27 S4 — 2026-12-10 폐기):** HTML을 (3)과 같은 격리 파이프라인(고정 필터 `html`, `--infilter="HTML (StarWriter)" --convert-to pdf:writer_pdf_Export`)으로 PNG 페이지로 그리던 방식. 브라우저 HTML 해석 0·새 경로 0이었지만 LibreOffice HTML 가져오기가 HTML 3.2 + CSS1 수준이라 현대 CSS(flex·grid·position·CSS 변수·dialog/카드 목업) 문서가 겹치거나 깨져 실사용 불가(영환님 「2」). 실측 기록은 (11)(HTML 행 — 폐기 기록).
- (R3.21 설계 기록 — S5가 구현) S1은 HTML도 (6)의 원문 텍스트였고 `/render`는 S2 예정이었다. QA docprev-s1 D-1(iframe 안 링크 활성화 시 iframe 자기 탐색 — 같은 출처 요청·상위 CSP 위반)·D-2(`<link rel=preconnect>`·차단된 중첩 iframe이 열기만 해도 외부 TCP 연결 — 열람 추적)로 「sandbox·CSP만으로 불충분 → 정화 필수」가 정해졌다. meta refresh 자기 이동·DNS prefetch는 브라우저 구현 의존이라 `X-DNS-Prefetch-Control: off`를 붙이고 실브라우저 확인 항목(T-06)으로 남긴다(R3.20, SEC F-05).

**(8) 매크로·봇·Hermes**

- `has_macros=true` 문서는 미리보기 화면에도 같은 「매크로 포함」 텍스트 표지(문구는 UI 명세·COPY_GAPS 소관). 변환은 매크로를 실행하지 않습니다((3) 설정 + 네트워크 0 + 일회용 컨테이너).
- 봇 리스너에는 미리보기·렌더 라우트가 없습니다(`/render`는 R3.29 S5에서 메인 리스너에만 등록). Hermes 플러그인·봇 계약(TRD §5-2, §6-1-1 (8)) 변경 0.

**(9) 로그·계측**

- 한 줄 `preview_result`에 `error_code`(결과 종류: `ready`·`encrypted`·`conversion_failed`·`timeout`·`unavailable`·`discarded`)·`duration_ms`·`byte_size`(원본 바이트)만(ops 로거 허용 필드). `page_count`는 허용 필드(`LOG_ALLOWED_FIELDS`) 밖이라 싣지 않습니다(R3.22 — 추가는 PRD §10 절차로). 파일명·첨부 ID·변환기 stderr 원문 0(B6).

**(10) S3 실측(R3.24, docprev-s3 — 2026-12-10, Apple M1 Max·Docker Desktop arm64, 운영 실행 줄 그대로 `createDockerConverter`, `PREVIEW_REAL=1` `apps/server/test/attachments/preview-office-real.unit.test.ts`)**

- 이미지: `ohmyslack-docconv@sha256:d5dcf3001f4c9b387592bbf574100754dfd423536b6b1a856540e866731492f7`(linux/arm64 매니페스트, 고정 태그 `:s3`) = `debian:bookworm-slim@sha256:e67eeead…` + `poppler-utils`·`libpoppler126` `22.12.0-2+deb12u3` + `libreoffice-{core,common,writer,calc,impress}` `4:7.4.7-1+deb12u14`(`--no-install-recommends`) + `fonts-noto-cjk` `1:20220127+repack1-1` + `lockdown.xcd`(위 (3) 키) + 비루트 uid 10001. 디스크 967 MB / 콘텐츠 281 MB, 캐시 없는 빌드 44초. `build.sh` 연속 2회 같은 digest·EXIT 0. 실행 줄의 tmpfs `noexec,nosuid,nodev`·`--log-driver none`(S2)에서 LibreOffice 정상 동작(플래그 변경 0).
- 형식별(마감·메모리·CPU·슬롯은 (4) 값 그대로 — 바꿀 근거 없음: 최장 11.1초 < 실행 마감 35초):

| 표본 | 상태 | 쪽 | 시간(ms) | 쪽당 최대 PNG 바이트 |
|---|---|---|---|---|
| doc_s / doc_m / doc_l .docx | ready | 2 / 18 / 20(truncated) | 1,922 / 8,669 / 10,539 | 341,967 / 396,183 / 397,008 |
| doc_s / doc_m / doc_l .doc | ready | 2 / 18 / 20(truncated) | 1,974 / 8,741 / 11,054 | 341,566 / 396,708 / 397,405 |
| sheet_s / sheet_m / sheet_l .xlsx | ready | 2 / 20(truncated) / 20(truncated) | 1,814 / 6,417 / 10,662 | 159,816 / 216,307 / 229,119 |
| sheet_s / sheet_m / sheet_l .xls | ready | 2 / 20(truncated) / 20(truncated) | 1,570 / 5,996 / 10,349 | 159,794 / 222,225 / 227,800 |
| deck_s / deck_m / deck_l .pptx | ready | 2 / 20 / 20(truncated) | 2,003 / 8,416 / 8,680 | 142,223 / 143,404 / 143,404 |
| deck_s / deck_m / deck_l .ppt | ready | 2 / 20 / 20(truncated) | 1,917 / 8,486 / 8,393 | 141,710 / 142,625 / 142,625 |

- 보안(같은 파일): **매크로** — 열기 이벤트 Basic 매크로 문서(ODF 평문 XML, 서버 경로 고정 필터 `docx`) 변환 ready 1쪽·표식 0, 같은 문서를 위험 사용자 프로필(`MacroSecurityLevel=0`)로 「열기」 모드 표식 0, 잠금 없는 대조 이미지(docprev-spike)는 같은 조합에서 **실행** → finalized 잠금이 사용자 계층을 이김. 실제 VBA 표본은 R3.25 VBA 게이트(위 (3)) — xlsm 유효 대조로 차단 입증·docm 코드 미적재, pptm·OLE 바이너리 잔여. **외부 링크** — INCLUDEPICTURE·외부 하이퍼링크 docx·원격 그림 링크 문서 ready 1쪽(그림 자리 빈칸), 컨테이너 안 down이 아닌 네트워크 장치 `lo`뿐·라우팅 표 0행·DNS 실패(외부 연결 시도가 나갈 경로 0 — 패킷 수준 시도 횟수는 미측정). **폭탄** — 압축 폭탄 docx(`document.xml` ≈1.5 GB, 3.8 MB) `conversion_failed` 1.3초(즉시 로드 거부), 무작위 바이트 200 KB(업로드 판정이 415로 막는 입력을 변환기에 직접) 안쪽 마감 rc 137 → `timeout` 30.3초(R3.25: 테스트 표본은 고정 패턴 바이트(시드 고정)로 결정화 — 같은 결과 `timeout` 30.3초, 단언은 35초 이내 종료·잔여 0), 10,000쪽 PDF ready 20쪽 truncated 1.3초, 매 건 잔여 컨테이너 0·임시 디렉터리 0. **암호** — 암호 OOXML(생성 OLE·msoffcrypto 표본) `conversion_failed` 1.2초. soffice 출력은 암호·잘린·손상 문서 모두 `Error: source file could not be loaded`·rc 0·PDF 없음으로 같음 → ★`conversion_failed` 유지(위 (3) 성공 판정).

**(11) S4 실측(R3.27, docprev-s4 — 2026-12-10, Apple M1 Max·Docker Desktop arm64, 운영 실행 줄 그대로 `createDockerConverter`, `PREVIEW_REAL=1`)**

- (R3.29) 이 절의 HTML 항목(표의 HTML 3행·보안 — HTML 줄)은 **폐기 기록**이다 — S5부터 HTML은 LibreOffice를 타지 않는다((7)). HWP·HWPX·Office 회귀·JRE·HWP `Scripts` 항목은 그대로 유효. S5 정화 실측은 (7) 「실측(S5)」.

- 이미지: `ohmyslack-docconv@sha256:72d84ae765a08c2c95095e445b1d61e3258042bf3c95c4fc93ecb65b05c728ad`(고정 태그 `:s4`, `build.sh` 연속 2회 같은 digest·EXIT 0 — 첫 S4 digest `4905a6fc…`는 `preview.sh` 주석 정정으로 교체) = S3 구성((10)) + `default-jre-headless=2:1.17-74`·`openjdk-17-jre-headless=17.0.21.1+2-1~deb12u1`·`libreoffice-java-common=4:7.4.7-1+deb12u14`·`ure-java=4:7.4.7-1+deb12u14` + H2Orestart 0.9.0(`ADD --checksum=sha256:3d7e14753931e3d775e6b6bb2346dcf6c79386cf7eaf6360d12825cb58514708` — GitHub 릴리스 API 자산 digest와 일치 확인, `unopkg add --shared` — `.oxt` 안 13개 파일 sha256이 스파이크 이미지 설치본·S4 설치본과 모두 일치). 디스크 1.25 GB / 콘텐츠 353 MB.
- 형식별(마감·메모리·CPU·슬롯은 (4) 값 그대로 — HWP·HWPX·HTML 표본 모두 35초·1 GiB 안(JVM 기동 포함 최장 6.4초), `preview-hwp-html-real.unit.test.ts`):

| 표본 | 상태 | 쪽 | 시간(ms) | 쪽당 최대 PNG 바이트 |
|---|---|---|---|---|
| HWPX 생성 표본(2문단, `fixtures/hwpx-builder.ts`) | ready | 1 | 1,444 | 17,172 |
| HWPX 생성 긴 문서(문단 400) | ready | 20(truncated) | 6,410 | 263,595 |
| HWP 5.x `target.hwp`(hwplib Apache-2.0, `Scripts/DefaultJScript` 저장소 포함) | ready | 1 | 1,465 | 13,911 |
| HWP 5.x `footnote.hwp`(hwplib, 각주·미주) | ready | 1 | 1,454 | 10,456 |
| 암호 설정 비트 HWP / 잘린 HWP / 잘린 HWPX | conversion_failed | — | 1,269 / 1,275 / 1,189 | — |
| (폐기 기록) HTML 외부 리소스·스크립트(preconnect·stylesheet·meta refresh·`<script>`·StarBasic·img·iframe) | ready | 1 | 1,222 | 35,791 |
| (폐기 기록) HTML EUC-KR 선언 | ready | 1 | 1,232 | 13,230 |
| (폐기 기록) HTML UTF-8 BOM | ready | 1 | 1,291 | 14,367 |

- 메모리(cgroup `memory.peak`, 같은 실행 줄 `--memory 1g`): HWPX 긴 문서 173,510,656 B · HWP 5.x `target.hwp` 166,490,112 B — JVM 기동·tmpfs 포함 1 GiB의 약 16%(S3 docx 157–160 MB와 같은 수준). **T-11:** `ADD --checksum`을 한 자리만 바꾼 Dockerfile 빌드는 ADD 단계 `digest mismatch`로 실패(이미지 0).

- Office 회귀(S3 표본·매크로·VBA 게이트를 S4 이미지로 다시 — DEV_DESIGN 6-8-3 T-11 「JRE 포함 이미지에서도 T-08 재통과」): S4 이미지로 같은 결과 — 열기 이벤트 Basic 매크로 변환 ready 1쪽·표식 0, 위험 프로필 열기 0 / VBA 게이트 xlsm·docm 변환·위험 프로필 열기 표식 0, ods Basic 모듈 `Rem` 주석·docm odt Basic 0 / 대조(spike-base) Basic 매크로·xlsm 실행·ods `Option VBASupport 1`·docm odt Basic 적재 / 외부 링크 ready·네트워크 `lo`뿐·라우팅 0·DNS 실패 / 압축 폭탄 `conversion_failed` 1.3초·고정 패턴 200 KB `timeout` 30.2초·10,000쪽 PDF ready 20쪽 1.2초·암호 OOXML `conversion_failed` 1.3초, 매 건 잔여 0 / PDF 실측(preview-real) 통과. 형식별 소·중·대 표(`PREVIEW_OFFICE_SAMPLES`)는 스파이크 표본 소실로 skipped — 재측정 시 표본 재확보 필요
- (폐기 기록 — R3.29 HTML 경로 폐기, S4-SEC-01은 해당 경로 폐기로 해소) 보안 — **HTML**(StarBasic `<script>` 표식·`file://` 참조·외부 URL): StarBasic `<script>` + `onload` 표본 — S4 변환·위험 사용자 프로필 「열기」 모두 표식 0, 잠금 없는 대조 이미지(spike-base)에서도 변환 모드 표식 0 → 「막혔다」와 「실행 기회가 없었다」를 구별하지 못함 — 실행 경로 대조 **needs_validation**(docm과 같음). `file://`·외부 URL 참조(수동 실측 — 같은 실행 줄의 컨테이너에서 `preview.sh html`): `<iframe src="file:///etc/os-release">`는 빈 객체 자리(「Object 1」)만 그려지고 내용 0, `<img src="file://<이미지 안 PNG>">`는 PDF 이미지 0(`pdfimages -list` 빈 목록), **단 `<body background="file:///usr/share/pixmaps/debian-logo.png">`는 48×48 로고 타일 463개를 그림**(S4-SEC-01, R3.28 — 설정 차단 실측: `Common/Security/Scripting` 전 키 확인·`BlockUntrustedRefererLinks=true`(finalized) 상태에서 재현, Writer `Content/Display/GraphicObject`·`Print/Content/Graphic`·WriterWeb `Content/Display/GraphicObject`=false도 463개 그대로 — 막는 키가 있더라도 모든 Writer 형식 이미지에 걸리는 범용 키라 표적 차단 수단이 아님. 회귀 `preview-hwp-html-real.unit.test.ts` 「S4-SEC-01 잔여」: 배경 있음 타일 > 0·속성 없는 대조 0), 외부 `http(s)` 이미지·iframe도 빈칸, 변환 중 네트워크 장치 `lo`뿐·라우팅 0·DNS 실패(외부 연결 경로 0)
- 보안 — **JRE 스크립트 제공자**(JRE가 매크로·스크립트 실행 경로 — Java 기반 스크립트 제공자 — 를 늘리는지, 공통 매크로 잠금 아래 표식): JRE가 `ScriptProviderForJava.jar`·`share/Scripts/java` 예제(HelloWorld 등)를 더한다 → Java 스크립트 실행 경로가 이미지에 생김. Java 예제 스크립트를 열기 이벤트에 묶은 fodt 변환 — S4 운영·위험 프로필 모두 실행 0, 잠금 없는 JRE 대조 이미지(`spike:20261209`)도 변환 모드 0 → 실행 경로 대조 **needs_validation**(docm과 같음)
- 보안 — **HWP `Scripts` 저장소**(HWP 5.x JScript — H2Orestart가 실행하지 않음 확인): `target.hwp`(`Scripts/DefaultJScript` 포함) ready 1쪽 1.5초, H2Orestart jar에 스크립트 엔진·`Scripts` 참조 0(정적 확인, L2) → HWP JScript 실행 경로 없음

### 6-3. 음성 입력 — 로컬 받아쓰기 (R3.15, ADR-003, PRD FR-MSG-13)

- **외부 전송 0:** 오디오는 같은 맥의 whisper.cpp(`whisper-cli`)와 ffmpeg로만 변환합니다. 외부 API·유료 서비스·새 포트·상주 데몬 없음 — 요청마다 자식 프로세스 2개(ffmpeg → whisper-cli)를 실행합니다. 정본 코드 `apps/server/src/modules/stt/`.
- **허용 형식(본질 타입 비교, `;codecs=` 등 파라미터 무시) → 서버가 정하는 ffmpeg demuxer:** `audio/webm`·`video/webm` → EBML `1A 45 DF A3` → `matroska` / `audio/mp4`·`video/mp4` → offset 4 `ftyp` → `mov` / `audio/ogg` → `OggS` → `ogg` / `audio/wav`·`audio/x-wav` → `RIFF....WAVE` → `wav` / `audio/mpeg` → `ID3` 또는 MPEG 프레임 동기(layer ≠ 00) → `mp3` / `audio/aac` → ADTS 동기(`FFF`, layer 00) → `aac`. `application/octet-stream`(웹이 녹음 Blob의 type이 빈 문자열일 때 보내는 값)은 계열 검사 없이 매직 바이트 판정만으로 demuxer를 정합니다. 매직 판정 실패·선언 타입 계열과 불일치·허용 밖 타입은 415 `stt_unsupported_media`.
- **상수:** `STT_MAX_BYTES` 4 MiB(라우트 범위 원시 바이트 파서 `bodyLimit`, 초과 413) · `STT_MAX_SECONDS` 60(ffmpeg `-t 60`으로 자름, 422 없음) · `STT_TIMEOUT_MS` 30,000(요청 도착(onRequest)부터 본문 수신·대기열 대기·ffmpeg+whisper 실행 전체 — 대기 중에 넘기면 실행 없이 대기열에서 빠지고, 실행 중에 넘기면 두 자식 SIGKILL, 둘 다 즉시 504 `stt_timeout`. 본문 수신 중에 넘기면 본문 끝을 기다리지 않고 504 `stt_timeout`(`Connection: close`)을 보낸 뒤 그 연결만 끊어 남은 수신을 멈춘다(늦게 끝난 본문은 실행 없음). 타이머 하나가 기한 신호와 이 응답을 함께 맡는다. 웹 업로드 상한 35초보다 짧다) · 동시 실행 1(GPU 공유)·대기열 2(초과 즉시 503 `stt_busy`) · 계정별 동시 업로드 1(`STT_ACCOUNT_CONCURRENCY`, 본문 버퍼링 전 onRequest에서 판정·초과 429 `stt_rate_limited`+`Retry-After`, 응답 소켓 close에서 반환 — 첨부 업로드 동시 상한과 같은 방식) · 계정별 60초 이동 창 20회(초과 429) · **연결 종료:** 응답 전에 클라이언트 연결이 닫히면 기한 신호와 `AbortSignal.any`로 합친 신호가 대기열 대기·자식 실행을 멈춘다(자식 SIGKILL·임시 디렉터리 삭제·슬롯 반환, 응답 없음·`stt_result`에 499 `client_closed`로 기록만) · whisper 스레드 4. 정본 상수 shared `STT_MAX_BYTES`·`STT_MAX_SECONDS`, 서버 `modules/stt/config.ts`.
- **자식 프로세스:** `spawn` 인자 배열·`shell:false`, 자식 env는 `PATH`·`LANG`만(서버 env 미상속). ffmpeg `-nostdin -hide_banner -loglevel error -protocol_whitelist file -codec_whitelist opus,vorbis,aac,mp3float,mp3,pcm_s16le,pcm_s24le,pcm_f32le [-enable_drefs 0(mov만)] -f <demuxer> -i <tmp>/in.bin -t 60 -vn -ar 16000 -ac 1 -c:a pcm_s16le -f wav <tmp>/in.wav`(입력은 파일 — 파이프 입력은 moov가 끝인 MP4(iOS Safari 녹음)를 해석하지 못해 폐기. 디코더 화이트리스트는 demuxer별 기본 디코더만, `-enable_drefs`는 mov demuxer 전용 옵션이라 mov일 때만) → whisper-cli `-m <model> -l <lang> -t 4 -nt -np [--vad -vm <vad model>] -f <tmp>/in.wav`(stdout만 사용, 64 KiB 상한). **VAD:** VAD 모델(Silero, 코드 기본 `ggml-silero-v5.1.2.bin`)이 서버 시작 시 읽기 가능하면 `--vad -vm`을 붙여 비발화 구간을 잘라 무음·잡음 환각(실측: 무음 → 「감사합니다.」, 잡음 → 자막 문구)을 막습니다. 없으면 VAD 없이 동작하며 `available` 판정·응답 계약에는 영향이 없습니다(1회 판정 결과는 서버 내부에만 보관). 사용자 입력은 인자·경로에 들어가지 않습니다.
- **임시 파일:** `mkdtemp(os.tmpdir()/ohmyslack-stt-)` + 0700, 고정 이름 `in.bin`(본문, 0600, `wx`)·`in.wav`만, 성공·실패·타임아웃·연결 종료 모두 `finally`에서 남은 자식 SIGKILL → 자식 `close`를 최대 1초 기다린 뒤 재귀 삭제(`maxRetries: 3`).
- **비발화 토큰 정규화:** stdout 줄마다 앞뒤 공백 제거·빈 줄 제거 후 공백 하나로 잇습니다. 대괄호(`[BLANK_AUDIO]`·`[음악]`)·소괄호(`(음악)`)·별표(`*박수*`)로 감싼 조각과 ♪·♫를 지웠을 때 남는 글자가 없으면 `""`. 발화가 섞여 있으면 이은 텍스트를 그대로 돌려줍니다.
- **설정:** 코드 기본값 = 운영 호스트 실측 경로(`/opt/homebrew/bin/whisper-cli`, `/opt/homebrew/bin/ffmpeg`, 모델 `ggml-large-v3-turbo-q5_0.bin`), 언어 `ko`. env `STT_ENABLED`(기본 true, `false`면 비활성)·`STT_WHISPER_BIN`·`STT_FFMPEG_BIN`·`STT_MODEL_PATH`·`STT_LANGUAGE`(`auto` 또는 2–3자 소문자, 형식 밖은 `ko`)·`STT_VAD_MODEL_PATH`(기본 `~/.local/share/whisper.cpp/models/ggml-silero-v5.1.2.bin` — 모델·VAD 기본 경로는 서버 사용자 홈 기준 `join(homedir(), '.local/share/whisper.cpp/models', <파일명>)`, **빈 값 `STT_VAD_MODEL_PATH=`이면 VAD 끔**)로 덮어씁니다. 운영 `.env` 수정 없이 기본값으로 켜집니다.
- **로그:** `stt_result` 한 줄에 `byte_size`·`duration_ms`·`status_code`·`error_code`만(ops 로거 허용 필드). 전사 텍스트·오디오·stderr 원문은 응답·로그에 싣지 않습니다(500은 고정 코드 `stt_failed`).

### 6-2. Web Push (R3.3, ADR-001 §3-i, PRD FR-CLIENT-05)

- 범위: 사람 계정의 구독 기기에 ① Jarvis DM의 새 최상위 메시지·자기 스레드에 사람이 단 답글 ② 채널 최상위 봇 게시(→ 그 채널의 사람 멤버 전원) ③ 스레드(Jarvis DM·채널)에 봇이 단 **결정 요청·브리핑·점검 보고** 답글 — 원문 작성자가 사람이면 그 사람에게만, 봇(날짜별 브리핑 스레드 등)이면 그 대화의 사람 멤버 전원에게(스레드 읽음 기준) ④ 자기 멘션을 보냅니다. 결정 요청 = 본문의 첫 비어 있지 않은 줄이 `⚠️ **Hermes wants to run a command that needs your OK**`(승인)로 시작하거나, `❓`(clarify)로 시작하거나, `[결정 필요]`를 포함할 때입니다(이모지 VS16 유무 무관, `modules/push/decision.ts` `isDecisionRequest`). 브리핑·점검 보고 = 첫 비어 있지 않은 줄이 `[BR-`(브리핑 레지스트리 ID)로 시작하거나 `[알림]`을 포함할 때입니다(`isNotableReport`, R3.11). 그 밖의 봇 답글(도구 진행 표시·일반 답변·승인 결과 등)은 멘션이 없으면 보내지 않습니다(R3.10). 사람이 채널에 쓴 글(최상위·스레드 답글)은 멘션만 보냅니다. 자기 메시지·이미 읽은 대화는 보내지 않습니다. 생성 후 전송 전에 삭제된 메시지는 보내지 않습니다(대상 질의와 매 전송 직전에 삭제 여부 재확인, 삭제되면 남은 대상 전송 중단). 같은 대화 알림은 60초 안에 1건으로 묶습니다(`Topic` 헤더로 교체).
- **스레드 알림 끄기 필터(R3.16, FR-MSG-15):** 답글(`thread_root_id` 있음)은 위 ①–④로 정한 대상 중 그 원문에 `thread_mutes` 행이 있는 사용자를 뺀다. 예외 두 가지는 뺄 때도 남긴다 — (a) 이 답글의 멘션 대상(④, FR-CLIENT-05 ② P0 유지) (b) 봇 결정 요청 답글(`isDecisionRequest`, 승인 대기를 놓치지 않게). 브리핑·`[알림]` 보고(`isNotableReport`)와 Jarvis DM 사람 답글은 끈다. 최상위 원문 알림은 영향 0. 구현 위치는 대상 질의(`TARGETS_SQL`)의 조건 1개(`$2::uuid IS NULL OR 결정요청 OR 멘션 대상 OR NOT EXISTS(thread_mutes)`) — payload·`Topic`·묶음·SW 변화 0.
- payload: `{v:1, kind:"message", conversation_id, message_id, thread_root_id?, from_bot:boolean}`만 보냅니다(식별자만, 본문 없음). 알림 탭 시 SW는 `message_id`(답글이면 `thread_root_id`의 스레드 안 `message_id`) 위치로 대화를 엽니다 — 알림 뒤 메시지가 더 쌓여도 해당 브리핑을 찾을 수 있게 하기 위함입니다(PRD S8). **본문·대화 이름·작성자 이름 미포함.** 알림 제목은 SW 고정(「ohmyslack」, 봇 발신이면 「Jarvis」)입니다. 알림 본문은 SW가 수신 뒤 로그인 세션(같은 출처 쿠키)으로 `GET /api/messages/{message_id}/preview`(§3)를 3초 타임아웃으로 가져온 평문 미리보기(최대 100 code point)이고, 실패(타임아웃·401/403/404·네트워크 오류·`null`·형식 이상)하면 고정 문구 「새 메시지가 있습니다」입니다(R3.9). 앱 안 미리보기 토글은 두지 않고 잠금 화면 노출은 OS 설정(iOS 「미리보기 표시」, Android 「민감한 알림 내용 숨기기」)으로 통제합니다. iOS는 silent push 금지이므로 SW는 `event.waitUntil(showNotification())`를 반드시 호출합니다.
- **나중에 알림 payload(R3.17 — 서버 payload·shared 스키마 확정(W-34), SW 쪽은 W-35, FR-MSG-16):** `kind`를 `"message" | "reminder"`로 넓힌다(shared `pushPayloadSchema`·SW `toPushPayload` 동시 변경, 키 집합 그대로). 리마인더는 `{v:1, kind:"reminder", conversation_id, message_id, thread_root_id?, from_bot}`(`from_bot` = 대상 메시지 작성자가 봇인지, 표시용). 대상 = 그 사용자 본인의 살아 있는 세션·현재 VAPID 키 구독 전부(읽음 조건 없음, §6-4가 대화·메시지·멤버 재확인). `Topic` 헤더 없음, 대화별 60초 묶음 맵을 쓰지도 갱신하지도 않음(일반 메시지 알림을 교체하거나 그것에 먹히지 않게). SW: 제목 G-159 고정, 본문은 같은 `GET /api/messages/{id}/preview`(실패 시 G-160), `tag` = `reminder:<message_id>`(대화 `tag`와 분리), 탭 URL은 메시지 알림과 같은 규칙. 배포 순서: 웹(SW) 먼저 — 옛 SW는 `kind:"reminder"`를 null로 보고 고정 문구·`/`로 열린다(유실 아님, 표시만 일반).
- VAPID: P-256 키쌍을 로컬 명령 `apps/server/bin/vapid-keygen.ts`로 생성합니다. 개인키는 서버 비밀 파일(600, 저장소 밖)·환경 변수 경로로만 주입하고, 미설정 시 push 기능만 비활성(기동은 계속)하며 `/api/push/vapid-public-key`는 404입니다. `sub`는 `mailto:` 실제 주소(공백·꺾쇠 금지)입니다. 키 회전 = 전 구독 재등록(`vapid_key_id`로 구분).
- **구독 상한·소유(SR-D-05, 정본 `apps/server/src/modules/push/repo.ts` `PUSH_SUBSCRIPTIONS_PER_USER`):** 세션당 1행(같은 세션의 다른 endpoint는 지움), 사용자당 5행(초과분은 오래전에 등록한 순으로 지움). 같은 사용자의 같은 endpoint 재등록은 세션·키·`created_at`을 갱신하고 같은 ID를 돌려줍니다. **다른 사용자 소유 endpoint는 기존 행을 지우고 새 소유자의 새 구독 ID로 만듭니다**(소유 이전, ID 비승계). 로그아웃·원격 로그아웃·비밀번호 재설정·멤버 비활성화는 그 세션·사용자의 구독을 같은 트랜잭션에서 지웁니다(SR-D-06). 등록은 전역 직렬화하며 잠금 순서는 사용자 행 → 구독 행, 교착(40P01)·직렬화 실패(40001)는 최대 3회 재시도, 무효 계정·세션이면 401입니다.
- 전송 직전 대상별 재확인(SR-D2-02): 메시지·대화 삭제 여부, 수신자 활성 계정·대화 활성 멤버십, 구독 세션 폐기·만료(`isLive`) 중 하나라도 어긋나면 그 대상은 보내지 않습니다.
- 전송: 서버 → push service outbound HTTPS. `TTL` 헤더 필수(제안 86400). 404·410 응답 시 구독을 삭제합니다. endpoint는 https + 호스트 허용목록(`*.push.apple.com`, `fcm.googleapis.com`, `updates.push.services.mozilla.com`, 그리고 Chromium 계열 FCM 대체 호스트 `jmt<숫자>.google.com` — 경로 `/fcm/send/<token>`일 때만, 2026-11-16 운영 실측)만 등록합니다.
- 근거 URL: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/ , https://webkit.org/blog/12945/meet-web-push/ , RFC 8030·8291·8292.
- **확인 필요:** tailnet 전용 origin(`*.ts.net`)에서의 iOS 홈 화면 PWA 구독·수신은 공식 근거가 없습니다. 개발설계서 W-23(Web Push)의 선행 조건으로 실기 시험(QA-FR-CLIENT-05)을 먼저 수행합니다(ADR-001 D-3).


### 6-4. 나중에 알림 스케줄러 (R3.17, PRD FR-MSG-16)

- **수단:** 서버 프로세스 안 주기 타이머 1개(`startReminderTimer`) — 첨부 보존 삭제(`attachments/service.ts` `startRetentionTimer`)와 같은 모양: 기동 즉시 1회 + `REMINDER_SCAN_INTERVAL_MS`(30초)마다, 진행 중 스캔 추적으로 겹침 0, `unref()`, `main.ts` `shutdown()`에서 정지 — 정지 함수는 진행 중 스캔이 끝날 때까지 기다리고, 종료 순서는 스캔 정지·완료 대기 → `app.close()`(push drain) → pool 종료(W-34 fix1). 정지 함수는 진행 중 스캔에 정지 신호를 보내 남은 행의 판정·notify를 하지 않게 하고(notify는 판정 뒤 신호 확인을 통과한 것만), 선점·판정 쿼리는 각자 짧은 트랜잭션 안에서 트랜잭션 로컬 `statement_timeout`(서버 상수 `REMINDER_QUERY_TIMEOUT_MS` 5초, pool 전역 설정 불변)을 걸어 잠금에 막혀도 DB가 취소한다 — 종료 대기 상한 ≈ 쿼리 1개 분(W-34 fix2). 잔여 위험: 선점했지만 정지로 판정·발송하지 못한 행은 `fired_at`이 남아 푸시 없이 「지난 알림」이 된다(재시도 0 원칙 유지). Redis·브로커·외부 cron·알림마다 `setTimeout` 0(메모리 타이머는 재시작·잠자기에 유실되므로 단독 정본이 아님 — DB가 정본).
- **선점(at-most-once):** 한 문장으로 선점하고 커밋한 뒤 보낸다.

```sql
UPDATE message_reminders r SET fired_at = $1
 WHERE (r.user_id, r.message_id) IN (
   SELECT user_id, message_id FROM message_reminders
    WHERE fired_at IS NULL AND remind_at <= $1
    ORDER BY remind_at, message_id
    LIMIT $2 FOR UPDATE SKIP LOCKED)
RETURNING r.user_id, r.message_id, r.remind_at
```
  선점과 전송 사이에 프로세스가 죽으면 그 알림은 **푸시 없이** 「지난 알림」으로 남는다(중복 발송 0을 택한 결과). 전송 실패(push service 5xx·시간 초과)도 재시도하지 않는다 — 목록이 대체 경로. 404·410 구독 삭제·`push_send_result` 기록은 §6-2와 같다. 같은 행을 다시 걸면(`PUT`) `fired_at = NULL`로 다시 예정된다.
- **발송 판정(선점 행마다, 전송 직전):** ① 메시지 `deleted_at IS NULL` ② 대화 `deleted_at IS NULL` ③ 그 사용자의 `conversation_members.left_at IS NULL` ④ 사용자 `kind='human' AND status='active'` — 하나라도 아니면 푸시 0(행은 `fired_at`이 찍힌 채 남고 목록 필터가 숨김). ⑤ `now − remind_at > REMINDER_LATE_PUSH_MAX_MS`(12시간)이면 푸시 0(맥이 오래 잠들었다 깬 뒤 묵은 알림이 한꺼번에 울리지 않게 — 목록의 「지난 알림」만). 읽음 위치는 보지 않는다(이미 읽은 메시지를 다시 보려고 거는 기능). 재확인은 선점한 그 행(`fired_at` = 선점 시각)에 대해서만 한다 — 선점과 재확인 사이 `PUT`으로 다시 예정되면 0행이라 보내지 않고 새 시각에 다시 선점된다. 전송 직전에는 메시지 알림과 같은 구독별 `isLive` 재확인과 ⑤(예정 시각 기준 12시간) 재판정을 한 번 더 한다(W-34 fix1 — 판정 뒤 전송 작업 실행 전 잠자기 대비; 발송 작업에 선점 식별·`remind_at`을 넘김). 메시지 삭제는 그 메시지의 알림 행을 같은 트랜잭션에서 지우므로 선점 뒤 삭제는 ①·`isLive`가 막는다.
- **시계:** 서버 서비스 시계(UTC). 시간대 계산(「내일 오전 9시」)은 웹이 기기 시간대로 하고 서버는 절대 시각만 받는다(사용자 시간대 저장 0).
- **정확도:** 예정 시각 뒤 최대 스캔 주기(30초) + 전송 큐 지연. 잠자기 중에는 0 — 깨어난 뒤 첫 스캔에서 처리(⑤ 적용).
- **모듈:** `messages` 모듈 `reminder-{repo,service,routes,scheduler}.ts`. 발송은 `push` 서비스의 새 공개 메서드(`notifyReminder(userId, message)`) 호출 — 다른 모듈 repo 직접 import 0(B1). 커밋 후 발송(B3).

## 7. NFR·운영

| ID | 미측정 제안 목표 |
|---|---|
| NFR-01 | 메시지 `seq` 유일·단조, global `change_id`는 commit 순서와 일치 |
| NFR-02 | 같은 client_message_id/payload 3회에도 메시지 1개; 다른 payload는 충돌 |
| NFR-03 | 60초 단절 중 생성 100건과 edit/delete 후 최종 상태 동일, 누락/중복 0 |
| NFR-04 | 10,000개 합성 이력 paging에서 경계 누락/중복 0 |
| NFR-05 | 20 연결·5 msg/s·10분에서 commit→열린 기기 표시 p95 ≤ 1초 목표 |
| NFR-06 | 열린 기기 읽음 배지 2초 내 일치, 오래된 cursor로 후퇴 없음 |
| NFR-07 | 모바일 5분 복귀 시 변경·읽음 sync 전 stale UI를 최신으로 표시하지 않음 |
| NFR-08 | 개인용 가용성은 Mac·전원·tailnet에 종속; 공용 SLA 없음 |

WebSocket heartbeat 제안은 25초 간격, 2회 연속 미응답 시 dead connection 정리입니다. 이는 모바일 네트워크에서 검증 전인 설정값입니다.

DB 연결 상한(앱 프로세스 pool만, CLI는 각자 기본값): pool 연결 대기·접속 5초(`connectionTimeoutMillis` — 기본 무한 대기라 연결이 정착하지 않으면 요청이 쌓임; 초과 시 HTTP 500 `db_pool_timeout`, 503은 게이트웨이 끊김 판정과 겹쳐 쓰지 않음), 서버측 `idle_in_transaction_session_timeout` 30초(트랜잭션 안에서 외부 I/O를 기다리는 정상 경로가 없으므로 넘긴 세션은 누수로 보고 끊음, 25P03), TCP keepalive 첫 탐침 10초(OS 기본 2시간이면 RST 없는 죽은 소켓을 못 봄). 전역 `statement_timeout`은 두지 않습니다 — 큰 첨부 bytea·긴 snapshot이 실측 전이라 잘릴 위험이 있고, 계측 쿼리만 트랜잭션 로컬 3초를 씁니다.

계측은 로컬 allowlist만 사용합니다: `message_send_result(outcome enum, conv_kind enum, has_thread boolean, duration_ms bucket)`, `sync_result(trigger enum, outcome enum, caught_up_count bucket, duration_ms bucket)`, `read_sync_result(outcome enum, duration_ms bucket)`, `auth_denied(action enum, reason enum, count)`, `client_state(state enum, count)`, `bot_delivery_result(direction enum{in,out}, outcome enum, has_attachment boolean, duration_ms bucket)`, `push_send_result(outcome enum{sent,expired,failed})`(R3.3, 식별자·본문·endpoint 미기록). metric key·enum·7일 보관은 PRD §10 정본을 따릅니다. 1단계 구현은 서버에서 결과가 확정되는 4종(`message_send_result`·`auth_denied`·`bot_delivery_result`·`push_send_result`)만 `metric_daily`에 기록하고(`duration_ms`는 `DURATION_BUCKETS_MS` 구간 하한, 메모리 합산 후 주기·종료 flush — 요청당 DB 쓰기 없음), 2단계는 클라이언트 3종(`sync_result`·`read_sync_result`·`client_state`)을 웹이 메모리에서 합산해 60초마다·`pagehide`/숨김 때 `POST /api/metrics`(§3 표)로 보냅니다(디스크 저장 없음, 실패분은 메모리 상한 안에서 다음 주기 재합산). `count`·`caught_up_count`는 `COUNT_BUCKETS`(0,1,2,5,…,1000 상한) 구간 하한만 허용합니다. PII·본문·식별자·IP·UA·raw error를 금지하며 합성 부하 결과는 환경·실패율과 함께 별도 기록합니다.

SQL migration은 순서형 파일로 관리하고 시작 시 암묵 변경하지 않습니다. 대신 서버는 기동 시 `schema_migrations`에 코드가 기대하는 최신 마이그레이션(`db/schema-check.ts` `REQUIRED_MIGRATION`)이 있는지 확인하고, 없으면(또는 DB에 닿지 못하면 `schema_check_failed` — 원 DB 오류 문장 대신 코드만) 리스너·타이머를 열기 전에 `startup_refused`/`schema_not_migrated` 로그 1줄과 함께 기동을 거부합니다(exit ≠ 0, S2-SEC3-01 — 반영 순서 `docs/runbooks/UPGRADE.md`). 단 연결 계열 오류(ECONNREFUSED·ENOTFOUND·ETIMEDOUT·pool 연결 시간 초과(`db_pool_timeout`)·연결 끊김 `Connection terminated unexpectedly`(`connection_lost`)·SQLSTATE 08xxx·57P03 등 — code 없는 그 밖의 오류(SSL 미지원 등 설정 오류)는 즉시 거부, R3.24 review5 P3-1)는 재부팅 기동 순서 어긋남으로 보고 `SCHEMA_CHECK_RETRY_WINDOW_MS`(60초) 동안 짧은 간격으로 다시 시도한 뒤 거부하며(대기 시작 시 `startup_db_wait` 1줄), 미적용·인증(28P01)·DB 없음(3D000)·권한 오류는 즉시 거부합니다(review4 P2-1). 백업은 승인된 shared-infra 절차를 변경 없이 사용하는 안이며 이번에 실행하지 않았습니다. 복원은 격리 DB에서 message 수, edit/delete 상태, DM membership, seq/change cursor, read cursor를 대조합니다. 백업 보존·삭제 본문의 과거 사본 제거·RPO/RTO·복구 책임자는 확정 필요입니다.

## 8. 사실 / 추정 / 확인 필요

**사실:** PRD v1.2 §7-7은 스레드 unread 대상 자격·초기 cursor·집계 분리와 초기 관리자 운영 선행 증거를, §10은 계측 allowlist와 보관 기간을 정본으로 정했습니다. Round 2 브리프 0절에서 개인 tailnet, PostgreSQL 원장 다기기, 웹+PWA, Redis 미사용, 출시 없음이 확정됐습니다. PRD 정본은 FR ID·수용 기준·시나리오를 소유합니다. 개발설계서 정본은 저장소 구조·게이트·WBS·테스트·CI를, 디자인 레퍼런스 정본은 시각·반응형·IME 계약을 소유합니다. 설치 기록에 Node 26.12.1/pnpm 10.30.2가 적혀 있으나 운영 환경 확인은 하지 않았습니다.

**설계 제안:** 커밋순 전역 cursor로 다기기 복구를 단순화합니다. 본문 snapshot 없는 change log와 현재 상태 projection으로 삭제된 본문 재노출을 막습니다. 제안 수치(본문 4,000자, frame 64 KiB, 로그인 5회/15분, 세션 30일, change 보존 30일 또는 100,000건, heartbeat 25초)는 미측정이며 착수 전 확인할 운영값입니다.

**확인 필요:** PostgreSQL 실제 버전·접속 경계, Node LTS 상태와 package lock/runtime pin, password hash 라이브러리 파라미터, 첫 관리자 복구 절차의 최종 운영 방식, Serve 실제 설정, 백업 보존·삭제/RPO/RTO, 실제 타인 초대 승인, 지원 브라우저·호스트 가용성입니다. 이는 PRD §11의 운영 결정 대기 항목이며 문서 간 계약 충돌은 아닙니다. 이번 R3에서 코드·DB·`.env`·Tailscale 설정을 확인하거나 변경하지 않았습니다.

## 9. 공식 출처

아래 공식 문서 링크는 참고 출처이며, R3에서 페이지 본문·robots.txt·이용 약관을 새로 조회하지 않았습니다. 적용 버전과 운영 설정은 착수 때 검증해야 합니다.

- Tailscale Serve CLI: https://tailscale.com/docs/reference/tailscale-cli/serve
- Tailscale Serve examples: https://tailscale.com/docs/reference/examples/serve
- Node.js release status: https://nodejs.org/en/about/previous-releases
- Node.js LTS/EOL: https://nodejs.org/en/about/eol
- MDN web app manifest: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest
- MDN standalone PWA: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/How_to/Create_a_standalone_app
- MDN Service Worker API: https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API

## 10. 변경 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| R1 초안 | 2026-11-07 | 확정 결정, PRD, 개발설계서와 맞춘 시스템·DB·HTTP/WS·sync·보안·Tailscale·PWA·NFR 제안 |
| R3 최종안 | 2026-11-07 | R2 Must-fix 반영, 정본 문서 참조, 커밋순 전역 sync cursor·P0 API·읽음·삭제 replay·수치·DDL 계약 확정 |
| R3.1 (Jarvis 정합) | 2026-11-07 | 디자인 ⚖️-D1 해소: 전송 응답과 `message.created` projection에 `client_message_id` 추가(저장된 컬럼 노출만, 계약 의미 변경 없음). Node 26.13.0 LTS 확인(nodejs.org dist index, 2026-10-28 배포) — 착수 시 고정값 |
| R3.2 (Jarvis 보안 결정) | 2026-11-07 | 위협 모델 §6 공백 해소: §5-1 S1–S13, TR-SEC-11·12, 초대 폐기 route |
| R3.3 (ADR-001) | 2026-11-08 | Hermes 연동 P0 승격(영환님 결정, ADR-001 D-1–D-7 ★ 채택): `users.kind`·`bot_tokens`·`attachments`·`attachment_blobs`·`push_subscriptions`, 봇 리스너(§5-2), 첨부(§6-1)·Web Push(§6-2) 라우트, `author_kind`·`attachments` projection, 413/415, TR-SEC-13–15, §1·§6 「파일·Push MVP 제외」 문장 정정, 계측 2종 |
| R3.4 (BOT_CHANNEL_SPEC) | 2026-11-10 | 봇 채널 참여 P1 FR(영환님 결정, BOT_CHANNEL_SPEC §10-1 Q1–Q8 ★ 채택): §3 봇 추가·제거 라우트, §4 `membership.changed`, §5-2 (5) 공개 채널·수치 상한 없음·봇 읽기 `joined_seq` 이후, (6) 봇 `/me` 대화 종류·표시 이름 |
| R3.5 (ADR-002 §4) | 2026-11-13 | 문서 첨부 계약 §6-1-1 신설(영환님 결정 §4-3 5개 불변): 허용 형식 9종·ZIP/OLE 목록 판정·단일 일치·판정기 자원 상한·`has_macros`·확장자 일치 415·25 MiB 상수·업로드/봇 리스너 상한·파일명 정규화·`attachment` 다운로드·90일·드릴 측정 항목·Hermes 경계. §2 `attachments` 행에 `0005` 지시. 구현 전 계약(1b 레인) |
| R3.7 (p2s1-attach-order) | 2026-11-14 | 첨부 표시 순서(영환님 결정 2026-11-14): 메시지의 `attachments` 배열 = 전송 요청 `attachment_ids` 순서(응답·이력·답글·sync·WS·봇 경로 공통, 중복 ID 새 요청은 기존대로 400). §2 `attachments.bind_order`(마이그레이션 `0007`, 기존 행 NULL·백필 없음), §3 messages 행, §6-1 결속·projection 정렬. 멱등 비교는 집합 그대로(순서만 다른 재시도 = 원결과) |
| R3.8 (chdel-server) | 2026-11-22 | 채널 삭제(P1 FR FR-CONV-06, 영환님 요청): §3 `DELETE /api/conversations/{id}`(소프트 삭제·마이그레이션 `0008`·이름 재사용), §4 `conversation.deleted` 프레임 |
| R3.9 (push-preview) | 2026-11-26 | push 알림 본문 미리보기(영환님 지시 「미리보기 진행」): §3 `GET /api/messages/{id}/preview`, §6-2 표시 문구(제목 고정·본문 = 세션 조회 미리보기, 실패 시 고정 문구). payload 계약 변화 없음 |
| R3.10 (push-quiet) | 2026-11-28 | 푸시 수신 규칙 축소(영환님 요청): §6-2 봇 스레드 답글은 결정 요청(승인·clarify·`[결정 필요]`)일 때만 원문 작성자에게. 봇 최상위 게시·멘션·payload 계약 변화 없음 |
| R3.11 (push-quiet2) | 2026-11-28 | 브리핑 스레드 푸시(영환님 요청 「아침 브리핑·점검 결과·결정할 건만 푸시」): §6-2 봇 스레드 답글 중 `[BR-` 시작·`[알림]` 포함도 알림. 봇 원문 스레드면 대화 사람 멤버 전원, 사람 원문이면 원문 작성자만. 진행 표시·payload·묶음 변화 없음 |
| R3.12 (file-types-ext) | 2026-11-29 | 텍스트 계열 첨부 7종(3→7): §6-1-1 (1) 표에 HTML(`text/html`)·JSON·XML·YAML 행 추가, `text/plain` 확장자 확대(로그·소스 코드·설정), 명시적 제외 `.svg`·`.xhtml`·`.env`·실행 파일(415 `unsupported_media_type`), (5) 마이그레이션 `0010`(CHECK 2개 DROP/ADD, 기존 행 영향 없음)·텍스트 선언 + 파일명 헤더 없음 400, (6) 사람 다운로드 octet-stream 유지·봇 경로 텍스트 Content-Type을 `ATTACHMENT_TEXT_MIMES` 소속으로 판정(`text/html`·`application/xml`은 `text/plain; charset=utf-8`). 정본 상수 shared `ATTACHMENT_TEXT_EXTENSIONS` |
| R3.13 (rx-server) | 2026-12-01 | 메시지 이모지 반응(P1 FR-MSG-11, 영환님 요청 — ADR-002 보류 해제): §2 `message_reactions`·`conversation_changes.op` `react`(마이그레이션 `0011`), §3 `PUT/DELETE /api/messages/{id}/reactions/{emoji}`·409 `reaction_limit`·400 `invalid_reaction`, §4 `message.reactions_updated`·projection `reactions`(사람 경로만), §5 사람 반응 쓰기 상한. 정본 상수 shared `REACTION_EMOJI`·`QUICK_REACTIONS`·`REACTION_DISTINCT_MAX`·`REACTION_WRITES_PER_MINUTE` |
| R3.14 (saved-server) | 2026-12-02 | 저장된 항목(P1 FR-MSG-12, 영환님 요청 — ADR-002 §3 2단계): §2 `saved_messages`(마이그레이션 `0012`, 추가형), §3 `PUT/DELETE /api/messages/{id}/saved`·`GET /api/saved`·`GET /api/saved/ids`·409 `saved_limit`, §4 `saved.changed`(본인 사람 연결만), §5 저장 상한·쓰기 상한. 정본 상수 shared `SAVED_MAX_PER_USER`·`SAVED_PAGE_LIMIT_MAX`·`SAVED_WRITES_PER_MINUTE` |
| R3.15 (voice-input-server) | 2026-12-03 | 음성 입력(P1 FR-MSG-13, 영환님 요청, ADR-003): §3 `GET /api/stt/status`·`POST /api/stt`와 오류 코드 7종(`stt_*`), §6-3 로컬 whisper.cpp 받아쓰기(허용 형식·매직 판정·상수·자식 프로세스 인자·임시 파일·비발화 토큰 정규화·외부 전송 0). DB 변경 없음. 정본 상수 shared `STT_MAX_BYTES`·`STT_MAX_SECONDS`. fix1(2026-12-03): VAD(`STT_VAD_MODEL_PATH`), `STT_TIMEOUT_MS`를 요청 도착 기준 전체 기한으로, `application/octet-stream` 허용(매직 판정만). fix3: 본문 수신 중 기한 경과도 즉시 504. fix4: 입력 파일화(non-faststart mp4)·ffmpeg 프로토콜/코덱 화이트리스트·계정별 동시 1·연결 종료 중단·정리 대기·홈 기준 모델 경로 |
| R3.16 (msg-next-spec → stage3a-server 확정) | 2026-12-06 | 스레드 알림 끄기(P1 FR-MSG-15 제안, ADR-002 §3 3단계 3a): §2 `thread_mutes`(마이그레이션 `0013` 추가형, SQL 초안 DEV_DESIGN 6-7), §3 `PUT/DELETE /api/threads/{root_id}/mute`·`GET /api/threads/muted`·409 `thread_mute_limit`·`GET /api/conversations` `unread_threads` 필터, §5 상한, §6-2 푸시 대상 필터(멘션·결정 요청 예외). 새 WS 프레임·payload 변화 0 — 계약 축 = 푸시(대상 필터). 정본 상수 shared `THREAD_MUTE_MAX_PER_USER`·`THREAD_MUTE_WRITES_PER_MINUTE`. 2026-12-06 승인(D1-1)·서버 구현(W-32)으로 확정 — 판정 순서는 404 → 400(답글, 버킷 미소비) → 429 → 409, 응답 스키마 shared `threadMuteWriteResponseSchema`·`threadMutedResponseSchema`, 원문 삭제 시 행 유지 |
| R3.17 (msg-next-spec → reminders-server 서버 확정) | 2026-12-06 | 나중에 알림(P1 FR-MSG-16 제안, ADR-002 §3 3단계 3b): §2 `message_reminders`(마이그레이션 `0014` 추가형, SQL 초안 DEV_DESIGN 6-7), §3 `PUT/DELETE /api/messages/{id}/reminder`·`GET /api/reminders`·400 `invalid_reminder_time`·409 `reminder_limit`, §5 상한·시각 범위·스캔 상수, §6-2 payload `kind:"reminder"`(Topic·묶음·SW tag 분리), §6-4 스케줄러(DB 정본·한 문장 선점·최대 1회·12시간 늦은 발송 상한). 새 WS 프레임 0 — 계약 축 = 푸시(payload). 2026-12-07 승인(D1-1 3a→3b)·서버 구현(W-34)으로 서버 범위 확정 — 판정 순서 404 → 400 `invalid_reminder_time`(버킷 미소비) → 429 → 409, 목록 항목 스키마 shared `reminderItemSchema`, 재확인은 선점한 그 행만(다시 걸린 행은 보내지 않음). SW(`toPushPayload`·`notificationFor`)는 W-35 |
| R3.18 (docprev-adr 설계 → R3.19 채택) | 2026-12-09 | 첨부 문서 미리보기(영환님 결정 — 업로드 가능한 전 형식, ADR-005 제안): §6-1-2 신설(형식별 경로·`/preview`·`/preview/pages/{n}`·`/render` API·격리 컨테이너 변환·상수 이름·저장·원본과 함께 삭제·텍스트/CSV/HTML 웹 렌더·매크로 표지·봇 미등록), §2 `attachment_previews`·`attachment_preview_pages`(마이그레이션 ★`0015` 추가형), §3 라우트 3행, §5-1 S6-1 렌더 경로 CSP 예외, §6-1-1 (1) 「미리보기 0」 문장에 개정 예정 주석. (설계 당시 제안 상태 — 스파이크 자리표시는 R3.19에서 실측값으로 치환) |
| R3.19 (docprev-docs, ADR-005 채택) | 2026-12-09 | ADR-005 채택(영환님 승인) + docprev-spike 실측 반영: §6-1-2 상태 「채택」, 격리 인자 확정(`--memory 1g --memory-swap 1g`·`--cpus 2`·`--pids-limit 256`·tmpfs `/work` 512m·`/tmp` 64m·uid 10001), 실행 마감 35초 + 호스트 2차 마감 +20초 + 대기 상한 175초(마감 기준을 「작업 생성부터 대기+실행」에서 「대기 상한·실행 마감 분리」로 변경), 대기열 2 → 5, 페이지 20·긴 변 1600px·`-r 150`·PNG 1쪽 4 MiB, 성공 판정 = PDF 존재 + `pdfinfo` Pages>0, 입력 = 업로드 판정 통과 MIME만(재판정 0), 매크로 안전 프로필 3키·LibreOffice 7.4.7 고정, 외부 링크 빈칸 렌더, 암호 문서 매핑, HWP = H2Orestart 0.9.0 + JRE(GPL-3.0, sha 고정). §6-1-1 (1)·텍스트 계열·(3) PDF 줄을 「서버 프로세스 안 0 + 미리보기 예외」로 개정, §2·§3·§5-1 표의 제안 표기 제거 |
| R3.20 (docprev-docs-fix, Security 리뷰 반영) | 2026-12-09 | docprev-docs-sec SEC-REPORT(PASS_WITH_NOTES) F-01–F-10·D-01–D-04 반영: §6-1-2 (3) 출력 = tmpfs `/work/out` → `tar` stdout(상한)·tar 항목 규칙, 호스트 쓰기 bind 제거(`in/` 읽기 전용 하나), docker 위생(절대 경로·env allowlist·`--name`·금지 플래그·bind 경로 문자 검사·stdout/stderr 상한), `pdfinfo` 컨테이너 안·Pages 클램프·`page_count` = 받은 PNG 수·IHDR 검사, Debian 리비전 고정·월 1회+보안 공지 재빌드·리비전 변경 시 스파이크 재실행, 매크로 필수 키 정정(VBA Load/Executable·링크 갱신, `BlockUntrustedRefererLinks`는 보조)·S3 VBA 표본 게이트, 실행 마감 = 호스트 타이머(기동 포함)·컨테이너 안 30초 보조, 대기 상한 175 → 275초·웹 재조회 중단 235 → 335초, 실행 마감만 10분 기억·대기 상한 초과는 기억 0, 사용자당 작업 2개, §6-1-2 (2) `/render` `X-DNS-Prefetch-Control: off`·Fetch Metadata 404·`unsupported` 설명 정정, §5-1 S6·§6-1 다운로드 헤더·§6-1-1 (6) 첨부 CSP `frame-ancestors 'none'`(S2 구현 항목), §6-1-1 (1) 불변식 「서버 프로세스와 호스트 자식, 파싱 포함」. 새 상수 `PREVIEW_QUEUE_MAX_PER_USER`·`PREVIEW_INNER_TIMEOUT_MS`·`PREVIEW_DOCKER_BIN`·`PREVIEW_OUTPUT_MAX_BYTES`·`PREVIEW_STDERR_MAX_BYTES` |
| R3.21 (docprev-s1-fix3) | 2026-12-09 | 영환님 결정(1번, ADR-005 §7 D1): S1 HTML = 원문 텍스트(§6-1-2 (1)·(6)), `/render`·§5-1 S6-1은 S2로 이동 + 「정화 산출물만 inline, 정화는 격리 컨테이너에서」 요구 추가(§6-1-2 (2)·(7)). 근거 QA docprev-s1 D-1·D-2 실측. `X-DNS-Prefetch-Control`·Fetch Metadata 404·sandbox CSP는 S2 `/render`에 유지 |
| R3.22 (docprev-s2-fix1) | 2026-12-09 | S2 구현 리뷰·Security·QA 반영: §6-1-2 (2) 503 `preview_unavailable` 세 경우(꺼짐 = 캐시 포함·기동 시 Docker 불가 = 캐시 없는 첨부만·실행 중 docker 불가 30초 기억)·429 `preview_quota_exceeded`·페이지 라우트 킬 스위치, (3) 실행 줄 `--pull never`·`--log-driver none`·tmpfs `noexec,nosuid,nodev`·`--name ohmyslack-preview-<hex>`·env `HOME`/`DOCKER_CONFIG` 빈 디렉터리, tar 명령 `--format=ustar … info p-*.png`·보고 항목 `info`·`pdftoppm` 실패 시 `pages=` 빈 값, rc 137 + 유효 tar 없음 → `timeout`·rc 125–127 비저장, 마감·상한 초과 `docker rm -f`·시작 시 비실행 잔여 컨테이너 정리, 판정 순서 「형식 → 캐시 → 가용성」, (4) `PREVIEW_PAGE_MAX_BYTES` 실측 근거(4 MiB 유지)·새 상수 `PREVIEW_UNAVAILABLE_MEMO_MS`·`PREVIEW_DAILY_BYTES_PER_USER`, (5) `unsupported`·`expired` 비저장·삭제를 UPDATE … RETURNING 뒤 별도 문장으로(경합 잔여 해소), (9) 로그 필드(`page_count` 제외). §3 미리보기 2행 |
| R3.23 (docprev-s2-fix2) | 2026-12-09 | QA2·review2·sec2 반영: §6-1-2 (3) 이미지 digest = 실행 플랫폼 매니페스트(`build.sh` `--provenance=false --sbom=false`, 상수와 다르면 비영 종료 — 운영 절차 `docker/docconv/README.md`), 잔여 컨테이너 정리는 생성 후 `PREVIEW_STALE_DIR_MS` 경과분만·임시 디렉터리와 함께 기동 시 + `PREVIEW_SWEEP_INTERVAL_MS`(5분) 주기, (5) `retain` 단계 문구(①·③ 문장 단위, ② 한 트랜잭션 `expireBound`) |
| R3.24 (docprev-s3) | 2026-12-10 | S3 Office 미리보기 구현: §6-1-2 제목·(1) S3 행 「구현」(판정 MIME → 고정 필터 9종), (3) LibreOffice 잠금 키 경로 확정(공유 계층 `zz-ohmyslack-lockdown.xcd` finalized, 7.4.7 `main.xcd` 확인)·Office 암호 문서 ★`conversion_failed` 확정 근거, (10) S3 실측 신설(이미지 digest·구성·크기, 형식별 표, 매크로·외부 링크·폭탄·암호). §7 기동 스키마 확인 재시도 범위 축소(code 없는 오류는 pool 시간 초과·연결 끊김만 재시도, review5 P3-1). 상수·API·마이그레이션 변경 0 |
| R3.25 (docprev-s3-fix1) | 2026-12-10 | S3 리뷰·Security(docprev-s3-sec S3-SEC-01) 반영: §6-1-2 (3) Calc VBA `Load=false`가 7.4.7 xlsm에 무효임을 정정(실효 통제 = `Executable=false` + 공통 매크로 키 + 변환 모드), VBA 게이트 결과(xlsm 유효 대조 차단·docm 코드 미적재·pptm·OLE 바이너리 잔여 — 영환님 수용 결정 대기), Office 명령 줄을 `preview.sh` 실제 순서로(`HOME`·프로필 틀 복사·고정 확장자 사본·`--nolockcheck`), (10) VBA 표본 문장 갱신. 상수·API·마이그레이션·이미지 변경 0 |
| R3.26 (docprev-s3-fix2) | 2026-12-10 | S3 review2 F-1·F-2·Security S3-SEC2-01 반영: §6-1-2 (3) docm 「Writer 코드 미적재」 근거를 적재 대조로 보강(S3 odt 유효 zip·Basic 0 / 잠금 없는 대조 이미지 odt Basic 모듈 적재 — `preview-office-real.unit.test.ts` 「대조」 it, `PREVIEW_CONTROL_IMAGE` 없으면 skipped), 재측정에 대조 이미지 필수(`docker/docconv/README.md`). 상수·API·마이그레이션·이미지 변경 0 |
| R3.27 (docprev-s4) | 2026-12-10 | S4 HWP·HTML 렌더·Q7 수용: §6-1-2 제목 「S1·S2·S3·S4 구현」, (1) HWP 행 「S4 구현」(고정 필터 `hwp`·`hwpx` — 서버 `FILTER_BY_MIME`·`PREVIEW_FILTERS`·`preview.sh`·웹 `PREVIEW_PAGE_MIMES` 4곳 일치)·HTML 행 「S1 원문 텍스트 / S4 격리 PNG 렌더 + 원문 전환」, (3) 이미지 줄 S4 구현(JRE 4패키지 리비전 고정·`ADD --checksum` H2Orestart 0.9.0·`unopkg add --shared`·업스트림 릴리스 자산 일치 확인 — R3.19 「확인 필요」 해소)·명령 줄 Office·HWP·HTML·고정 필터 13종·pptm·OLE 바이너리 VBA 잔여 **수용(2026-12-10 영환님, ADR-005 §7 Q7)**, (4) `PREVIEW_TEXT_MAX_BYTES` 비고(정화 입력 상한 용도 삭제), (6) html 원문은 「원문」 전환, (7) 「HTML 렌더 (S4 — 격리 PNG, D1 개정)」 재작성 — ★`/render`·정화·sandbox iframe 안 **폐기(미구현)**(브라우저에는 이미지만: 새 경로·CSP 예외·정화기 0, `--network none`으로 외부 요청 0 — QA D-1·D-2 원인 제거), (3) HTML 분기 고정 인자 `--infilter="HTML (StarWriter)" --convert-to pdf:writer_pdf_Export`(기본 Writer/Web 경로는 7.4.7에서 빈 쪽 — S4 실측), (8) 렌더 라우트 문장, (11) S4 실측 신설(이미지 digest·크기, HWP·HWPX 표, HTML StarBasic·JRE 스크립트 제공자 대조 needs_validation, HWP `Scripts` 실행 경로 0 — HTML 형식별 표·Office 회귀·`file://` 실측은 자리표시). §3 `/render` 행·§5-1 S6-1·(2) `/render` 행 폐기 표기, (2) `unsupported` 설명 정정, §6-1-1 텍스트 계열 예외 문장. API·상수 값·마이그레이션 변경 0 |
| R3.28 (docprev-s4-fix1) | 2026-12-10 | docprev-s4 리뷰·Security 반영: ADR-005 §7 D1 개정(HTML = 격리 PNG 「미리보기」 + 「원문」 전환, `/render` 0) **영환님 확정**(2026-12-10) — PRD 1.22 AC-7·AC-1, G-195 HWP·HTML 변형·G-196 승인. §6-1-2 HTML 통제 ②·(11) `file://` 정정(S4-SEC-01: `<body background="file://…">`는 그래픽 링크 차단을 우회해 컨테이너 안 이미지 파일을 PNG에 그림 — LibreOffice 7.4.7 설정 키로 차단 불가 실측, 통제 = 이미지에 비밀 이미지 0 불변식 + 회귀 테스트, 결과 PNG는 대화의 다른 참여자가 봄). 이미지·digest 변경 0(`sha256:72d84ae7…28ad` 유지). 서버 `readPrefix`·`bytesPrefix`·`cutUtf8`(사용처 0 — `/render` 폐기) 제거 |
| R3.29 (docprev-html·r2) | 2026-12-10 | ADR-005 §7 D1 원안 복귀(영환님 「2」 — S4 LibreOffice HTML PNG 렌더는 현대 CSS 깨짐으로 폐기) + r2(SVG 안전 부분집합·조각 참조·입력 상한 8 MiB): §2 `attachment_html_renders` 행(마이그레이션 `0016` 추가형, `truncated` 열 없음), §3 `/preview`(`rendered`·`too_large`)·`/render` 행 S5, §5-1 S6-1 S5 구현(R3.27 폐기 문장 무효), §6-1-1 텍스트 계열 예외 문장, §6-1-2 (1) HTML 행 = `sanitize-html`, (2) 응답 `rendered`·`unavailable` `too_large`·`/render` 판정 순서·헤더·Fetch Metadata, (3) 고정 필터 `html` → `sanitize-html`·정화 출력 규칙(`info` 한 줄 `html=1` + `index.html`)·판정 순서 ⓪ `too_large`·이미지 python3.11 계층 `:s5`, (4) 새 상수 `PREVIEW_HTML_MAX_BYTES` 8 MiB·`PREVIEW_HTML_OUTPUT_MAX_BYTES` 16 MiB·`PREVIEW_TEXT_MAX_BYTES` 비고·일일 생성 바이트에 정화 HTML 포함, (5) `0016`·`too_large` 비저장·원본과 함께 삭제·`REQUIRED_MIGRATION`, (6) html 원문, (7) 재작성(정화 규칙 표·mXSS 진술·멱등·잔여 — S4 방식은 폐기 기록), (8) 봇 문장, (11) HTML 항목 폐기 기록. 정화기 실측 수치는 REPORT 참조 |

## 리뷰 반영 기록

| 리뷰어 | 항목 ID | 처리(반영/거절/부분) | 변경 위치 또는 거절 근거 |
|---|---|---|---|
| GPT-Sol | SOL-T1 | 반영 | `docs/03-trd/TRD.md:66`, `:94`, `:124` |
| GPT-Sol | SOL-T2 | 반영 | `docs/03-trd/TRD.md:70`, `:99`, `:118`, `:124` |
| GPT-Sol | SOL-T3 | 반영 | `docs/03-trd/TRD.md:50`–`:62`, `:82`–`:105`, `:141`–`:151` |
| GPT-Sol | SOL-T4 | 반영 | `docs/03-trd/TRD.md:54`, `:69` |
| Claude-Opus 5.5 | M-T1 | 반영 | `docs/03-trd/TRD.md:53`, `:66`, `:94`, `:124` |
| Claude-Opus 5.5 | M-T2 | 반영 | `docs/03-trd/TRD.md:54`, `:69`, `:94` |
| Claude-Opus 5.5 | M-T3 | 반영 | `docs/03-trd/TRD.md:82`–`:96`, `:103` |
| Claude-Opus 5.5 | M-T4 | 반영 | `docs/03-trd/TRD.md:99`, `:118`, `:124` |
| Claude-Opus 5.5 | M-T5 | 반영 | `docs/03-trd/TRD.md:50`, `:52`, `:64` |
| Claude-Opus 5.5 | M-T6 | 반영 | `docs/03-trd/TRD.md:25`, `:134`–`:141`, `:177` |
| Claude-Fable | T-1 | 반영 | `docs/03-trd/TRD.md:53`, `:66`, `:94`, `:124` |
| Claude-Fable | T-2 | 반영 | `docs/03-trd/TRD.md:54`, `:69`, `:94` |
| Claude-Fable | T-3 | 반영 | `docs/03-trd/TRD.md:82`–`:105` |
| Claude-Fable | T-4 | 반영 | `docs/03-trd/TRD.md:118` |
| Claude-Fable | T-5 | 반영 | `docs/03-trd/TRD.md:99`, `:70` |
| Claude-Fable | T-6 | 반영 | `docs/03-trd/TRD.md:25`, `:134`–`:141`, `:177`, `:185` |
| Claude-Fable | T-7 | 반영 | `docs/03-trd/TRD.md:91`–`:92`, `:122` |
