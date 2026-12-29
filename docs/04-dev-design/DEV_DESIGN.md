상태: R3 최종안(개정 R3.3, 2026-11-08 ADR-001 채택) / 작성자: Claude-Opus 5.5 (pubkey `7484092c…`) / 입력: `docs/00-research/BUZZ_ROUND3_FINAL.md` §1–3, `docs/02-prd/PRD.md`(GPT-Sol R3, v1.2), `docs/03-trd/TRD.md`(GPT-Luna R3), `docs/05-design-ref/DESIGN_REFERENCE.md`(작성 시점 R1 v0.1 — Claude-Fable R3 병렬 작성 중), R2 리뷰 `docs/06-reviews/{GPT-Sol,GPT-Luna,Claude-Fable}.md`, `CLEANROOM.md`, `~/.claude/rules/verification.md`(브라우저 도구 지시), `~/Work/shared-infra/README.md`(PostgreSQL·`backup.sh`)

# 개발설계서 — ohmyslack (앱 이름, ADR-009)

- 최종 채택: 영환님. 이 문서는 개발 방법의 제안입니다. 코드 작성·설치·Git·DB 접속·테스트 실행은 하지 않았습니다.
- **정본 범위(R3 브리프 §2):** 이 문서는 저장소 구조·단계 게이트·WBS·FR→테스트 매핑·CI 명령·테스트 DB의 정본입니다. FR ID·수용 기준은 PRD, 테이블·API·WS·커서·인증·상태 코드·TR-SEC·수치는 TRD, 토큰·브레이크포인트·폭·컴포넌트명·상태 문구·키맵·IME·아이콘은 디자인 레퍼런스가 정본입니다. 이 문서는 그 값을 새로 정하지 않고 "정본: <문서> §절"로 인용합니다.
- **디자인 레퍼런스 인용 방식:** 작성 시점에 디자인 레퍼런스는 R1이고 R3가 병렬로 작성 중입니다. 그래서 구간 값·폭·컴포넌트명은 이 문서에 복제하지 않고 §번호로만 인용합니다. 테스트는 코드의 토큰 모듈 상수(디자인 정본에서 옮긴 값)를 읽습니다(10절 A5).

## 0. 용어 — "P0"가 두 가지 뜻입니다

| 표기 | 뜻 | 정의한 곳 |
|---|---|---|
| **단계 P0–P4** | 개발 단계(준비 → MVP → v1 → Electron → export 가져오기) | 브리프 0절, 이 문서 3절 |
| **우선순위 P0/P1/P2** | FR의 기능 우선순위(P0 = MVP 필수) | PRD §7, PRD §11 정본·변경 관리 계약 5 |

**우선순위 P0 FR은 단계 P1(MVP)에서 출시합니다.** 이 문서에서 단계는 항상 "단계 P1"처럼, 우선순위는 "P0 FR"처럼 씁니다. 게이트는 `G0–G4`(단계 종료 게이트)로 따로 부릅니다. FR이 아닌 운영 검증 항목은 `BOOT-01`처럼 별도 ID를 씁니다(P0 FR 수 42는 그대로).

## 1. 결론

1. **구조:** pnpm 모노레포 `apps/web`(React+Vite PWA)·`apps/server`(Fastify HTTP+WS 단일 프로세스)·`packages/shared`(zod 계약) 3개 패키지입니다. 서버는 도메인 모듈 9개(auth·conversations·messages·sync·realtime·ops, R3.3 추가 bots·attachments·push)로 나눕니다. 모든 라우트와 WS 동작은 **접근 메타(`access`)를 필수로 선언**하고, 대화 단위 접근은 `conversations.service.assertAccess` 하나로만 통과합니다(B2).
2. **진행:** 단계 P1은 세로 slice 6개로 나눠 TDD로 쌓습니다. G1은 PRD v1.3의 P0 FR 42개 각각에 대해 **지정 테스트 1개 + 필수 보조 증거**가 모두 통과해야 열립니다(6절). `check:fr-coverage`는 PR 게이트에서는 진행 모드, G1에서는 판정 모드로 돌립니다(5-1).
3. **R3에서 바뀐 핵심:** 동기화는 TRD의 계정 전역 `change_id` 커서로 맞췄습니다(2-3). 초기 owner 생성 운영 증거 `BOOT-01`을 G1 선행 조건으로 넣었습니다(PRD §7-7). `check:cleanroom`은 grep 종료 코드를 분기해 실행 오류를 실패로 처리합니다(5-1).
4. **먼저 정해 주셔야 할 것(⚖️, 9절):** ① 통합 테스트 DB를 어디에 둘지 ② 브라우저 자동 E2E 공백을 수동 QA로 메울지 ③ CI 실행 위치.

## 2. 모노레포 구조

### 2-1. 디렉터리 (가정: 패키지 관리자 pnpm 10.30.2, 워크스페이스)

```text
ohmyslack/
├─ apps/
│  ├─ server/                 # Fastify: HTTP API + WebSocket, 단일 프로세스
│  │  ├─ src/
│  │  │  ├─ modules/
│  │  │  │  ├─ auth/          # 초대·로그인·세션·비활성화·출처/CSRF 검증·로그인 제한
│  │  │  │  ├─ conversations/ # 채널·DM·멤버십·접근 검사(유일 진입점)
│  │  │  │  ├─ messages/      # 전송(멱등·seq)·이력·답글·수정/삭제·멘션
│  │  │  │  ├─ sync/          # 전역 change 커서 catch-up·snapshot·읽음 병합·unread 집계
│  │  │  │  ├─ realtime/      # WS 게이트웨이·구독 replay·팬아웃(메모리)
│  │  │  │  ├─ ops/           # health·로그 마스킹·계측 허용 목록·라우트 접근 레지스트리
│  │  │  │  ├─ bots/          # 봇 계정·토큰·봇 리스너 조립(R3.3, 정본: TRD §5-2, B9)
│  │  │  │  ├─ attachments/   # 첨부 메타데이터·바이트(R3.3, 정본: TRD §6-1, B10)
│  │  │  │  ├─ push/          # Web Push 구독·전송(R3.3, 정본: TRD §6-2)
│  │  │  │  ├─ search/        # 메시지 검색 1단계(읽기 전용, 정본: TRD §3 R3.39·ADR-007)
│  │  │  │  └─ status-board/  # 봇 상태판(봇 PUT·DELETE·focus claim/result + owner GET·dismiss·focus·프레임, 정본: TRD §3 R3.42·R3.51·ADR-008)
│  │  │  ├─ db/               # 연결 풀·트랜잭션 헬퍼(쿼리 계층 세부는 TRD 범위 밖, 착수 시 결정)
│  │  │  ├─ app.ts            # 플러그인 등록·라우트 조립
│  │  │  └─ main.ts           # 127.0.0.1 바인드·기동
│  │  ├─ bin/
│  │  │  ├─ bootstrap-owner.ts # 로컬 전용 최초 owner 생성 명령(정본: TRD §5, 5절 BOOT-01)
│  │  │  ├─ bot-admin.ts       # 로컬 전용 봇 계정·토큰 create/rotate/revoke/list(R3.3, 정본: TRD §5-2)
│  │  │  └─ vapid-keygen.ts    # 로컬 전용 VAPID 키쌍 생성(R3.3, 정본: TRD §6-2)
│  │  ├─ migrations/          # 순서형 SQL: NNNN_<설명>.sql (DDL 정본: TRD §2)
│  │  └─ test/                # **/*.int.test.ts (실DB) / **/*.unit.test.ts
│  └─ web/                    # React + TypeScript + Vite, PWA
│     ├─ src/
│     │  ├─ features/
│     │  │  ├─ auth/  ├─ sidebar/  ├─ conversation/   # 타임라인·작성기·attachments/(첨부 표시, R3.3 — 문서 미리보기 열림은 셸 구간 분기 위 `DocumentPreviewHost`가 소유, UI_STATES §2-21)
│     │  │  ├─ thread/  ├─ sync/   # WS 클라이언트·catch-up·가시성 복귀·checkpoint.ts
│     │  │  └─ pwa/                 # manifest·sw.ts·설치 안내
│     │  ├─ ui/               # 디자인 토큰 모듈·공통 컴포넌트(정본: 디자인 레퍼런스 §3·§6)
│     │  └─ main.tsx
│     ├─ public/
│     │  ├─ icons/            # 독자 제작 심볼 source.svg + 아이콘 세트(정본: 디자인 §9)
│     │  ├─ fonts/            # 폰트 공식 웹 빌드 무수정 배치(정본: 디자인 §3-1, 서브셋 금지)
│     │  └─ manifest.webmanifest
│     └─ test/                # **/*.test.ts(x) (컴포넌트·로직)
├─ packages/
│  └─ shared/                 # zod 스키마: API DTO·WS 이벤트·오류 코드·ID 타입
├─ e2e/                       # 프로토콜 E2E: Node 클라이언트 2–3개로 다기기 모사(브라우저 없음)
├─ perf/                      # FR-SYNC-01 부하·지연 측정(단계 게이트 전용)
├─ qa/
│  └─ manual/                 # 수동 체크리스트·증거: QA-<FR ID>.md, QA-BOOT-01.md
├─ tools/                     # check-cleanroom·check-fr-coverage·check-log-leak·check-no-persist-cache·check-design-tokens·restore-drill
│  └─ test/                   # 검사기 자체 테스트(위반·정상·실행 오류 fixture)
├─ integrations/
│  └─ hermes-plugin/          # Hermes 어댑터(Python, R3.3·ADR-001 D-6). pnpm 워크스페이스 밖, check:fr-coverage 탐색 밖
└─ docs/
   └─ runbooks/               # BOOTSTRAP_OWNER.md·TAILSCALE_SERVE.md·RESTORE_DRILL.md
```

- **패키지는 3개만 둡니다(YAGNI).** DB 계층을 별도 패키지로 빼지 않습니다. 서버만 DB를 씁니다. 공용 설정(tsconfig·eslint)은 루트 파일로 둡니다.
- **`integrations/hermes-plugin/`(R3.3):** Python 어댑터 소스이며 pnpm 워크스페이스·`pnpm verify`·`check:fr-coverage` 탐색 범위 밖입니다. 배포(`~/.hermes/plugins/` 복사·링크)와 게이트웨이 재시작은 영환님이 합니다(ADR-001 D-6). 어댑터 측 동작은 수동 증거 `QA-FR-BOT-04`·`QA-FR-BOT-06`으로 판정합니다(5-1).
- **파일 크기:** 함수 50줄·파일 800줄·중첩 4단계 이내, 파일 200–400줄 권장(영환님 전역 규칙).
- **테스트 경로 정본:** 6절 표의 모든 경로는 저장소 루트 기준 전체 경로(`apps/server/test/…`, `apps/web/test/…`, `e2e/…`, `perf/…`, `tools/test/…`)로 씁니다. `check:fr-coverage`의 탐색 범위도 이 다섯 곳입니다.

### 2-2. 모듈 경계 규칙

| # | 규칙 | 이유 | 기계 검증 |
|---|---|---|---|
| B1 | 서버 모듈은 `routes → service → repo` 한 방향만 호출합니다. 다른 모듈의 `repo`를 직접 부르지 않고, 그 모듈의 `service`만 부릅니다. | 접근 검사 우회 경로 차단 | eslint `no-restricted-imports`(`**/modules/*/repo*`는 같은 모듈에서만) |
| B2 | **모든 HTTP 라우트와 WS 동작은 `access` 메타를 필수로 선언합니다.** 값은 `public`·`account`·`admin`·`conversation`·`message`·`attachment`·`bot` 중 하나입니다(정의는 2-4, `attachment`·`bot`은 R3.3). `conversation`·`message` 메타의 처리기는 대화를 해석한 뒤 `conversations.service.assertAccess(userId, conversationId, action)` **하나**로만 접근을 판정합니다. `message` 메타는 `messages.service`가 메시지 ID(또는 원문 ID)로, `attachment` 메타는 `attachments` 서비스가 첨부 ID로 대화를 해석해 같은 함수를 호출합니다. | FR-CONV-04, TR-SEC-01 | 레지스트리 테스트(6절 FR-CONV-04): Fastify `onRoute` 훅과 WS 동작 표에서 **전체** 목록을 수집하고, 메타 누락 1건이라도 있으면 실패. 수집 기준은 경로 변수 이름이 아니라 등록된 전체 라우트입니다 |
| B3 | `realtime`은 DB 커밋 **후** 서비스가 내는 도메인 이벤트만 구독합니다. 커밋 전 전송은 금지입니다. | FR-MSG-02(커밋 후 저장 확인), TRD §2 | 통합 테스트: 롤백된 트랜잭션은 WS 이벤트 0건 |
| B4 | WS는 알림 경로이고 진실의 원천은 DB입니다. 클라이언트는 재접속·전경 복귀 때마다 서버 전역 커서로 따라잡습니다(정본: TRD §4). 예외 1개: 대기 중인 「Orca에서 보기」 요청과 그 결과(수명 12초)는 서버 메모리에만 있습니다(ADR-008 §8). | FR-SYNC-02/07 | E2E: 이벤트를 고의로 유실시켜도 수렴 |
| B5 | `packages/shared`의 zod 스키마가 API·WS 계약의 단일 코드 정의입니다. 필드 이름·형태는 TRD §3–4를 옮긴 것이고, 서버는 입력을 경계에서 검증하고 웹은 수신 이벤트를 같은 스키마로 파싱합니다. JSON 필드는 `snake_case`, 라우트 변수·TS 식별자는 `camelCase`이며 변환은 `shared`의 스키마 경계에서만 합니다. | 경계 입력 검증, 계약 드리프트 방지 | `tsc --noEmit` 전 패키지 + 스키마 단위 테스트 |
| B6 | 로그는 `ops` 모듈의 로거만 씁니다. 로거는 허용 필드 목록 밖의 값을 버립니다(정본: PRD §10). 본문·자격 증명·토큰·쿠키·식별 ID는 직렬화 단계에서 제거합니다. | FR-OPS-03, TR-SEC-09 | 카나리아 문자열 로그 grep(6절) |
| B7 | 웹은 대화 본문·인증 응답을 Cache Storage·IndexedDB·localStorage·sessionStorage에 넣지 않습니다. 예외는 세 파일뿐입니다: `features/pwa/sw.ts`(Cache Storage에 해시된 앱 셸 정적 자원만), `features/sync/checkpoint.ts`(localStorage에 **숫자 sync checkpoint만** — 근거 TRD:103), `features/layout/split-prefs.ts`(localStorage에 **분할선 레이아웃 폭 숫자만** — `{navW, navCollapsed, threadW}`. 인증·본문이 아닌 기기별 UI 선호라 로그아웃 때 지우지 않음). | FR-CLIENT-04, TR-SEC-08 | `check:no-persist-cache`(5-1 정의) |
| B8 | 웹 기능 폴더끼리는 `index.ts` 공개 API로만 참조합니다. | 결합도 제한 | eslint import 규칙 |
| B9 | 봇 리스너는 별도 Fastify 인스턴스로 `/api/bot/v1/**`만 등록하며 서비스 계층(`assertAccess` 포함)은 사람 라우트와 공유합니다. 메인 리스너는 `Authorization` 헤더를 읽지 않습니다(R3.3, 정본: TRD §5-2). | 봇 토큰 경계, 접근 검사 단일화 | FR-BOT-02 지정 테스트·보조 `bot-listener-bind.int.test.ts`(루프백 전용·`/api/bot/v1/**` 외 404), FR-CONV-04 레지스트리에 봇 리스너 포함 |
| B10 | 첨부 바이트는 `attachments` 모듈만 읽고 씁니다. 다른 모듈은 메타데이터만 참조합니다(R3.3, 정본: TRD §6-1). 문서·텍스트 판정기도 `attachments` 모듈 안에 두며 서버 프로세스와 **그 호스트 자식 프로세스**에서는 압축 해제·XML 파싱·형식 파싱·변환이 0입니다(R3.5, TRD §6-1-1). 신뢰할 수 없는 문서 바이트를 읽는 외부 도구(`soffice`·`pdftoppm`·`pdfinfo` 포함)는 격리 컨테이너(ADR-005 채택, TRD §6-1-2)에서만 돌리고, `docker` 호출은 `attachments/preview-worker.ts` 1곳뿐이며, 컨테이너 출력은 신뢰하지 않습니다(R3.14·R3.15). | 형식 판정·응답 헤더·보존 삭제를 한 곳에서 보장 | FR-OPS-05 지정 테스트·보조 `attachment-headers.int.test.ts` |

### 2-3. 요청 흐름 (정본: TRD §3–4. 아래는 구현 순서 요약이며 필드를 새로 정하지 않습니다)

1. **전송:** `POST /api/conversations/{id}/messages {client_message_id, body, thread_root_id?}` → `assertAccess` → 단일 트랜잭션(대화 행 잠금 → `seq` 증가 → `messages`·`message_mentions` insert → `sync_clock` 행 갱신으로 전역 `change_id` 할당 → `conversation_changes` insert) → 커밋 → 응답(생성 메시지·`seq`·`change_id`) → 커밋 후 `message.created`를 참여자의 연결된 기기에 팬아웃합니다(본인 다른 기기 포함). 같은 키·같은 payload 재시도는 원래 결과, 다른 payload는 409입니다(TRD:66).
2. **따라잡기:** 클라이언트는 기기별 **전역 checkpoint 1개**(숫자)만 보관합니다. `GET /api/sync?after=<checkpoint>&limit=`의 첫 응답에서 `through_cursor`(watermark)를 받고, 후속 페이지는 `through=`로 같은 watermark까지만 읽습니다. 응답은 현재 상태로 접힌 메시지 projection이며, 적용 키는 `change_id`입니다. watermark에 도달해 catch-up이 끝난 뒤에만 checkpoint를 전진시킵니다(TRD:94, :101, :124).
3. **만료·새 기기:** 410이거나 checkpoint가 없으면 `GET /api/conversations` → 활성 대화별 `GET /api/sync/snapshot` → `snapshot_cursor` 이후 catch-up → 목록 재조회 순서로 초기화합니다. 이 절차가 끝날 때까지 UI는 최신으로 표시하지 않습니다(TRD:95, :103).
4. **구독:** catch-up 뒤 `conversation.subscribe {conversation_id, after_cursor}` → 서버가 listener 등록 후 `(after_cursor, through_cursor]` replay → `conversation.subscribed` ACK. live·replay 중복은 `change_id`로 제거합니다(TRD:113–114, :124).
5. **읽음:** `PUT /api/read-state {conversation_id, thread_root_id?, last_read_seq}` → 서버가 membership·root 유효성·실제 존재하는 최대 seq 이하인지 검사(범위 밖 400) → `max(기존, 요청)`으로만 갱신 → `read.updated {conversation_id, thread_root_id?, last_read_seq, updated_at}`를 같은 사용자의 다른 기기에 팬아웃합니다(TRD:70, :96, :118). 단절됐던 기기는 복귀 때 `GET /api/conversations`의 읽음 snapshot으로 수렴합니다(TRD:99, :124).
6. **DB 연결 상한(앱 pool만, TRD §7):** `db/pool.ts` `appPoolConfig` — 연결 대기·접속 `POOL_CONNECTION_TIMEOUT_MS` 5초(초과 시 500 `db_pool_timeout`, 같은 `client_message_id` 재시도는 1건으로 수렴), 서버측 `idle_in_transaction_session_timeout` 30초(누수 트랜잭션 세션 종료 25P03 → `release(err)`·pool `'error'` 고정 코드), TCP keepalive 첫 탐침 10초. 전역 `statement_timeout`은 두지 않습니다(첨부·snapshot 실측 전). CLI pool은 각자 기본값. 테스트: 단위 `apps/server/test/db/pool-config.unit.test.ts`, 통합 `apps/server/test/db/pool-timeout.int.test.ts`.

### 2-4. 접근 메타 정의와 대상 라우트 (B2의 매트릭스 입력)

라우트 목록 자체의 정본은 TRD §3–4입니다. 아래는 각 라우트에 붙일 메타와 매트릭스 검증 대상입니다. 기대 상태 코드는 TRD:105를 그대로 씁니다(비멤버의 대화 단위 자원 404, 참여자의 관리자·타인 메시지 쓰기 403, 미인증·비활성 401).

| `access` | 대화 해석 방법 | 해당 라우트·동작(TRD §3–4) | 매트릭스 검증 |
|---|---|---|---|
| `public` | — | `POST /api/auth/login`, `POST /api/invites/accept`, `GET /api/healthz` | 응답에 대화·멤버 정보 0건. `invites/accept`는 `member` 역할만 생성(owner 생성 경로 없음 — BOOT-01) |
| `account` | 대화 없음 또는 서버가 membership으로 필터 | `POST /api/auth/logout`, `GET /api/me`, `GET /api/sessions`, `DELETE /api/sessions/{id}`(R3.5, 1c), `GET /api/members`, `GET /api/conversations`, `GET /api/conversations/discover`, `POST /api/dms`, `GET /api/sync` | `/api/sync`: 비참여 대화의 변경이 payload에 0건(커서는 전진). `discover`: 미참여 공개 채널만, 메시지·멤버 정보 0건(PRD FR-CONV-04 예외는 이것뿐). `/api/conversations`: 나간·비참여 대화 0건 |
| `admin` | — | `POST /api/invites`, `POST /api/admin/members/{user_id}/deactivate`, `POST /api/conversations` | 일반 멤버 403, DB 변화 0 |
| `conversation` | 경로 `{id}`, 쿼리 `conversation_id`, 본문 `conversation_id` 중 선언한 위치 | `POST /api/conversations/{id}/join`·`DELETE …/membership`·`POST …/bots`·`DELETE …/bots/{bot_user_id}`(action `manage_bots`, P1 FR FR-BOT-08)·`DELETE /api/conversations/{id}`(action `delete`, owner만·DM 400, P1 FR FR-CONV-06)·`GET …/members`·`GET …/messages`·`POST …/messages`, `GET /api/sync/snapshot`, `PUT /api/read-state`, WS `conversation.subscribe` | 비참여자·나간 사용자 404·이벤트 0·데이터 변화 0, 비활성 401. `join`은 공개 채널 비참여자가 허용 대상(DM은 404) |
| `message` | 메시지 ID·원문 ID → `messages.service`가 대화 해석 | `GET /api/messages/{root_id}/replies`, `PATCH /api/messages/{id}`, `DELETE /api/messages/{id}` | 비참여자 404, 참여 비작성자의 수정·삭제 403, 비활성 401 |
| `attachment` (R3.3) | 첨부 ID → `attachments` 서비스가 첨부의 대화 해석 → `assertAccess` | `GET /api/attachments/{id}`(Range 지원, 정본: TRD §6-1), 미리보기 `GET /api/attachments/{id}/preview`·`GET /api/attachments/{id}/preview/pages/{n}`(R3.14, ADR-005 — 메인 리스너만, 봇 리스너 등록 0, 정본 TRD §6-1-2 (2). R3.21: `GET /api/attachments/{id}/render`는 폐기·미구현 — ADR-005 §7 D1 개정, HTML 렌더는 같은 PNG 페이지 경로 → R3.22: S5에서 `GET /api/attachments/{id}/render` 복귀(ADR-005 §7 D1 원안 복귀 — 사람 세션·판정 MIME `text/html`만·Fetch Metadata 404, 정본 TRD §6-1-2 (2)). R3.23(단계 S6, ADR-005 §7 D1-a): 좁은 화면 HTML 스냅샷 요청 `POST /api/attachments/{id}/preview/snapshot`(CSRF, 멱등, 정본 TRD §6-1-2 (2)·(8)). 업로드 `POST /api/attachments?conversation_id=`는 `conversation` 메타(onRequest 가드 순서: 세션·동시 2건 → `Content-Length` 411 → 25 MiB 413 → 대화 write 404 → 미결속·분·일 상한 429, 이어 preHandler가 인증·대화 write를 재판정. 정본 TRD §6-1-1 (2)) | 비참여자 404, 비활성 401 |
| `bot` (R3.3) | 봇 리스너 전용. Bearer 토큰 → 봇 계정, 대화 단위 동작은 같은 `assertAccess` | `/api/bot/v1/**` 전체와 WS `/api/bot/v1/ws`(목록 정본: TRD §5-2) | 봇은 참여 대화만(그 밖은 404·이벤트 0), 폐기·회전된 토큰 401, 봇 토큰으로 사람 API·사람 쿠키로 봇 API 401(FR-BOT-02·03) |

- 레지스트리 테스트는 위 표를 하드코딩하지 않습니다. 서버를 띄워 실제 등록된 라우트·WS 동작을 수집하고, ① 메타 누락 ② `conversation`·`message`·`attachment` 메타인데 `assertAccess` 호출 기록이 없는 처리기 ③ 매트릭스 행위자(비참여자 C·나간 사용자·비활성 계정·참여 비작성자, R3.3 추가 봇(참여 대화만)·폐기 토큰 봇) 기대 결과 불일치 중 하나라도 있으면 실패합니다. R3.3 메타 2종은 `apps/server/src/http/access.ts`의 union과 레지스트리 테스트를 같은 PR(W-18)에서 함께 고칩니다.
- TRD에 새 라우트가 추가되면 메타 선언 없이는 서버가 기동하지 않게 합니다(등록 헬퍼가 `access` 누락 시 throw).

## 3. 단계(P0–P4)와 종료 게이트

일정은 달력으로 제시하지 않습니다(합본 4절 정정 4). 각 WBS 항목에 상대 크기 S/M/L만 붙입니다.

| 단계 | 목표 | 종료 게이트 | 게이트 판정자 |
|---|---|---|---|
| **P0 준비** | 문서 4종 R3 채택, 저장소 골격·검사 도구, 테스트 DB 결정 | **G0(도구 smoke 게이트)**: ① PRD·TRD·개발설계서·디자인 레퍼런스 R3 최종안을 영환님이 채택 ② P0 FR ID 동결(이후 변경은 PRD 변경 이력 + 6-2 표 동시 수정, PRD §11 계약 1) ③ 빈 골격에서 `pnpm verify` 통과 — 이때 `check:fr-coverage`는 **진행 모드**라 P0 FR 전부 "미구현" 보고로 통과합니다(G0 당시 33개, R3.3 기준 42개) ④ 검사기 5종의 자체 테스트(위반·정상·실행 오류 fixture)가 Red→Green 확인 ⑤ 9절 ⚖️-1·2·3 결정 | 영환님(Jarvis 정리) |
| **P1 MVP** | P0 FR 42개 전부(v1.3: BOT 6·MSG-10·CLIENT-05·OPS-05 추가) | **G1(완전 FR 게이트)**: ① `pnpm check:fr-coverage --mode=gate` 통과 — 42개 FR 각각 지정 테스트 1개가 발견·실행·통과, skip/todo 0, 필수 보조 증거 통과, 수동 증거 PASS(5-1) ② `BOOT-01` 운영 증거 PASS(PRD §7-7) ③ 커버리지 80% 이상(⚖️-6 범위) ④ Security 리뷰 미해결 Critical·High 0건 ⑤ FR-SYNC-01 측정 결과 기록 ⑥ FR-OPS-02 격리 복원 대조 통과 ⑦ FR-OPS-01 노출 경계 점검 통과 ⑧ PRD §9 파일럿 3개 업무일, 누출·유실·중복 0건 ⑨ Hermes 단계 H1–H3(ADR-001 §7) 테스트 증거와 `QA-FR-BOT-04`·`QA-FR-BOT-06` PASS | QA(검증) → Jarvis → 영환님 |
| **P2 v1** | P1 FR(기기 세션 목록·비공개 채널·일반 파일(FR-OPS-09)·검색·presence·봇 채널 참여(FR-BOT-08–11)) 중 영환님이 고른 것. 최소 첨부·Web Push는 R3.3에서 P1 MVP로 이동 | **G2**: 선택한 P1 FR의 테스트 매핑 추가·통과, 검색·파일은 권한 밖 결과 0건, G1 회귀 0건 | 동일 |
| **P3 Electron** | 웹 앱을 감싸는 데스크톱 셸 | **G3**: Electron 공식 보안 문서 기준 설정 확인 — `contextIsolation`·`sandbox` 켜짐, `nodeIntegration` 꺼짐, fuse `RunAsNode`·`EnableNodeOptionsEnvironmentVariable`·`EnableNodeCliInspectArguments` 꺼짐, `EnableEmbeddedAsarIntegrityValidation`·`OnlyLoadAppFromAsar` 켜짐. 확인은 **우리 패키지에만** REA `inspect_electron_fuses`로 합니다(CLEANROOM 6절). 우리 패키지 대상 CLEANROOM 5절 검사 0건 | 동일 + Security |
| **P4 선택** | 공식 export 파일 1회 가져오기 | **G4**: 별도 승인(약관 확인 포함) 뒤에만 착수합니다. 실시간 브리지·Slack API는 대상이 아닙니다 | 영환님 |

- fuse 이름은 Electron 공식 fuses 문서 표기를 따른다고 가정했습니다. 단계 P3 착수 때 그 시점 문서로 다시 확인합니다(확인 필요).
- **개발 중 적용 상태:** 단계 P1 동안 PR 게이트는 진행 모드로 돌고, 판정 모드는 G1 신청 때 QA가 깨끗한 체크아웃에서 1회 돌립니다. 진행 모드에서 통과해도 G1 통과를 뜻하지 않습니다.

## 4. WBS — 단계 P0·P1

역할은 Hermes 실행 역할 기준입니다. **결과는 모든 역할이 Jarvis에게만 반환합니다.** 역할 간 전달(Designer→Developer, Developer→Security·QA)도 Jarvis를 거칩니다. Git commit·push는 Jarvis 규칙을 따릅니다(브리프 1절: push는 Jarvis만).

- **Developer:** 구현과 **모든 자동 테스트 작성**(TDD)을 맡습니다.
- **QA:** 읽기 전용 독립 검증만 합니다. 테스트를 쓰지 않고, 실행·재현·수동 체크리스트 수행·보고를 합니다.
- **Security(Orca):** 위협 모델·설계/코드 리뷰를 합니다. 인프라·설정을 직접 바꾸지 않습니다.
- **Designer:** 디자인 레퍼런스를 화면·컴포넌트·상태 명세와 독자 제작 에셋으로 바꿔 handoff합니다.

| ID | 작업 | 역할 | 선행 | 완료 조건 | FR | 크기 |
|---|---|---|---|---|---|---|
| W-01 | 모노레포 골격·tsconfig·eslint·vitest(JSON reporter 포함)·`pnpm verify`. Node·pnpm·PostgreSQL 버전은 TRD:35 절차대로 확인한 값으로 `.nvmrc`·`engines`·CI·lockfile에 함께 고정 | Developer | G0 ①② | 빈 골격에서 5-1 명령 전부 exit 0 | — | S |
| W-02 | 품질 스크립트 5종: `check:cleanroom`·`check:fr-coverage`·`check:log-leak`·`check:no-persist-cache`·`check:design-tokens`(정의는 5-1) | Developer | W-01 | 각 스크립트의 `tools/test/` 자체 테스트에서 위반 fixture exit 1·정상 fixture exit 0·실행 오류 fixture exit 1을 확인(Red 후 Green) | OPS-04, OPS-03, CLIENT-04 | M |
| W-03 | 위협 모델(자산·신뢰 경계: tailnet·Serve·쿠키·CSRF·WS·SW·checkpoint) | Security | TRD R3 | 6-3 TR-SEC 표의 테스트 후보를 검토해 누락을 Jarvis에 반환 | AUTH-06, OPS-01 | S |
| W-04 | 화면·컴포넌트 상태 명세(정본 구간별 단수·전송 상태·연결 상태·포커스 순서·S1/S3 화면 흐름) | Designer | DESIGN_REFERENCE R3 | 컴포넌트별 상태표·키보드 순서·구간·클린룸 출처 표기. 이름·문구는 정본 그대로 | CLIENT-01/02/07, MSG-02 | M |
| W-04b | **독자 제작 에셋:** 앱 심볼 `apps/web/public/icons/source.svg`·아이콘 세트·favicon(목록 정본: 디자인 §9), 폰트 공식 웹 빌드 무수정 배치(정본: 디자인 §3-1 — 자체 서브셋은 OFL Modified Version이라 ADR 없이는 금지) | Designer(에셋)·Developer(빌드 연결) | W-04 | 정본 목록의 파일이 모두 존재, PR 본문에 "독자 제작, 참고 출처 없음"(CLEANROOM 4-1), `check:design-tokens`·QA-FR-OPS-04 출처 검토 통과 | CLIENT-03, OPS-04 | S |
| W-05 | 마이그레이션 0001: TRD §2 테이블·제약·인덱스 전부 | Developer | TRD R3, ⚖️-1 | 빈 테스트 DB에 적용, 재실행 시 이미 적용된 파일은 건너뜀. 제약 위반 fixture(교차 대화 root·답글의 답글·DM 쌍 중복·채널명 정규화 중복)가 DB에서 거부됨. 실DB(`ohmyslack`) 미사용 | (기반) | M |
| W-05b | **초기 owner 생성(BOOT-01):** `apps/server/bin/bootstrap-owner.ts`(로컬 전용, 비노출 credential 입력) + `docs/runbooks/BOOTSTRAP_OWNER.md` | Developer(구현·런북)·Security(검토) | W-05 | `BOOT-01` 통합 테스트 통과 + 합성 환경에서 런북 1회 실행 증거 `qa/manual/QA-BOOT-01.md`(5-4) | (AUTH-01 선행) | S |
| W-06 | **Slice A — 인증:** 초대·로그인·로그아웃·세션(정본 TRD §5)·비활성화·관리자 가드·Origin/CSRF 검증·로그인 제한 | Developer | W-05b | 6-2 AUTH-01·02·03·05·06 지정 테스트·보조 증거 통과 | AUTH-* | L |
| W-07 | **Slice B — 대화 공간:** 채널 생성·discover·참여·나가기, DM 시작, 멤버 목록, 접근 레지스트리·`assertAccess` | Developer | W-06 | CONV-01–04 통과, 2-4 레지스트리 매트릭스 통과 | CONV-* | M |
| W-08 | **Slice C — 메시지:** 멱등 전송·seq·원문 이력·답글 이력·수정/삭제(tombstone)·멘션·안전 렌더·상한 | Developer | W-07 | MSG-01·03–07 통과 | MSG-* | L |
| W-09 | **Slice D — 실시간·동기화:** WS 게이트웨이·구독 replay·팬아웃·전역 커서 catch-up·snapshot/410·읽음 병합·unread/스레드 대상 집계 | Developer | W-08 | SYNC-02–06 통과, B3·B4 테스트 통과 | SYNC-* | L |
| W-10 | **Slice E — 웹 UI:** 정본 구간별 레이아웃·작성기(IME·전송 상태)·스레드 패널·키보드·접근성·폰트 연결 | Developer | W-04, W-04b, W-09 | MSG-02·08, CLIENT-01·02·07 컴포넌트 테스트 통과 | CLIENT-*, MSG-02/08 | L |
| W-11 | **Slice F — PWA·모바일 재개:** manifest·아이콘 연결·SW(앱 셸만)·checkpoint·가시성 복귀 동기화·연결 상태 표시 | Developer | W-10 | CLIENT-03·04, SYNC-07 자동 테스트 통과 | CLIENT-03/04, SYNC-07 | M |
| W-12 | Tailscale Serve 노출 런북(127.0.0.1 바인드·Serve HTTPS·Funnel 금지·DB 포트 비노출, 정본 TRD §6)·맥 상시 구동 방식 문서화 | Developer(문서)·Security(검토) | W-06, ⚖️-5 | `docs/runbooks/TAILSCALE_SERVE.md` + Security 검토 의견. 실제 Serve 설정 변경은 영환님 승인 후 | OPS-01 | S |
| W-13 | 백업·격리 복원 드릴 스크립트(공용 `backup.sh` 무수정, 복원 대상은 승인된 임시 DB) | Developer | W-09, ⚖️-4 | 합성 데이터로 대조 항목(TRD:181) 일치 | OPS-02 | M |
| W-14 | 지연 측정 도구: 부하 생성기(20연결·5msg/s·10분) + 같은 시계 표시 지연 수집(6-2 FR-SYNC-01 보조 증거) | Developer | W-10 | p50/p95·실패율·표본 수·환경 기록 형식 확정 | SYNC-01 | M |
| W-15 | Security 리뷰: 인증·세션·CSRF·WS Origin·IDOR(2-4 매트릭스)·XSS·checkpoint 저장·로그 누출 | Security | W-06–W-11, W-18–W-23(G1 P0 FR 42개 반영) | Critical/High 0건 또는 Jarvis에 수정 지시 반환 | AUTH-06, CONV-04, MSG-01, OPS-03 | M |
| W-16 | QA 독립 검증: 깨끗한 체크아웃에서 `pnpm verify` + `check:fr-coverage --mode=gate` 재실행, `qa/manual` 체크리스트 수행(맥 Safari/Chrome, 다른 맥, iPhone Safari·PWA) | QA | W-11–W-15, W-18–W-23(G1 P0 FR 42개 반영) | FR별 증거(명령 출력·스크린샷·기기/버전) 보고서. 실행하지 않은 항목은 "미검증"으로 표시 | 6절 전체 | M |
| W-17 | 파일럿 3개 업무일(PRD §9) | 영환님·QA 기록 | W-16 통과 | 누출·유실·중복 0건, 실패 사례 기록 | S1–S6 | — |
| W-18 | **서버-봇(H1, ADR-001 §7):** 마이그레이션 `0002_bots.sql`(`users.kind`·`bot_tokens`), `modules/bots/`, 봇 리스너(루프백·`/api/bot/v1/**`만, B9)·WS Bearer handshake, `bin/bot-admin.ts`, shared DTO `author_kind`, access 메타 `bot`·`attachment`(2-4), 런북 `docs/runbooks/HERMES_BOT.md` | Developer | R3.3 정본 채택(ADR-001) | BOT-01·02·03·05 지정 테스트·보조 증거 통과, FR-CONV-04 접근 매트릭스에 봇 라우트·봇 리스너 포함, `pnpm verify` 통과 | BOT-01/02/03/05 | L |
| W-19 | **웹-봇 표시·서식(H1):** 봇 작성자 배지(CMP-26 `BotBadge`)·봇 DM 고정 표시, 서식 확장(굵게·인라인 코드·목록·제목, ADR-001 §3-f)·슬래시 원문 전송(컴포넌트 정본: 디자인 §6-2) | Developer | W-18(shared `author_kind`) | MSG-10·BOT-06(웹 측) 지정 테스트·보조 증거 + FR-MSG-01 회귀(XSS·스킴) 통과 | MSG-10, BOT-06 | M |
| W-20 | **Hermes 어댑터(H1, H2에서 첨부 송수신 확장):** `integrations/hermes-plugin/`(Python, ADR-001 D-6) — 연결·재연결 백오프·cursor 따라잡기·owner allowlist·자기 echo 무시·4,000 code point 분할·스레드=세션 매핑·승인 텍스트 명령(D-5)·밀린 메시지 처리 상한 15분(D-7). Hermes 본체 코드는 복사하지 않고 import만 | Developer | W-18 | 가짜 ohmyslack 서버 대상 pytest 통과, 결과를 `QA-FR-BOT-04`·`QA-FR-BOT-06` 수동 증거로 W-24에 전달(pytest는 `pnpm verify` 밖, 5-1). 배포·게이트웨이 재시작은 영환님 | BOT-04, BOT-06 | L |
| W-21 | **서버-첨부(H2):** 마이그레이션 `0003_attachments.sql`, `modules/attachments/`(B10), 메시지↔첨부 결속, 보존 삭제 작업 | Developer | W-18 | OPS-05 지정 테스트(허용목록·내용 판정·상한·권한·Range 206·보존 삭제)·보조 헤더 테스트 통과, 2-4 접근 매트릭스 갱신 | OPS-05 | L |
| W-22 | **웹-첨부(H2):** `features/conversation/attachments/`(CMP-27 `AttachmentList`·CMP-28 `AudioAttachment`·CMP-29 `ImageAttachment`, 이미지 업로드), SW 첨부 경로 우회 확인 | Developer | W-21 | OPS-05 보조 컴포넌트 테스트·`check:no-persist-cache` 통과, `QA-FR-OPS-05`(iPhone PWA mp3 재생)는 W-24 | OPS-05 | M |
| W-23 | **Web Push(H3, ADR-001 D-3):** 마이그레이션 `0004_push.sql`, `modules/push/`, `bin/vapid-keygen.ts`, 웹 구독 설정(CMP-30 `PushSettings`)·SW push 핸들러 | Developer | W-18, **선행 실기 시험: tailnet `*.ts.net` origin에서 iOS 홈 화면 PWA push 수신 확인(D-3, TRD §6-2 확인 필요 항목) — 실패 시 착수 전 Jarvis에 반환** | CLIENT-05 지정 테스트(본문 없는 payload·endpoint 허용목록·404/410 구독 삭제)·보조 SW 테스트 통과, `QA-FR-CLIENT-05`는 W-24 | CLIENT-05 | L |
| W-24 | **QA 병행 운영·전환 판정(H1–H4):** 수동 증거 `QA-FR-BOT-02`·`QA-FR-BOT-04`·`QA-FR-BOT-06`·`QA-FR-OPS-05`·`QA-FR-CLIENT-05`, 전환 기록 `qa/manual/QA-HERMES-CUTOVER.md`. 읽기 전용, 테스트 코드 미작성 | QA | W-20(H1)·W-22(H2)·W-23(H3) 머지 + 영환님의 어댑터 배포·게이트웨이 재시작 | ADR-001 §7 전환 기준 항목별 증거(7일 연속 브리핑 수신·유실 0·승인 왕복·푸시 수신). 실행하지 않은 항목은 "미검증" | BOT-*, OPS-05, CLIENT-05 | M |
| W-25 | **1a standalone 첨부(ADR-002 §3 1a):** 어댑터 standalone 전송 경로에서 첨부 업로드·결속, 실패는 파일마다 `warnings` | Developer | 전환 판정 + G1 | **구현 완료·미배포**(브랜치 `k002bill2/p2s1-standalone-attach`, `ec55851`·`cdde7f9`, 2026-11-13 기준 Codex 리뷰 중). 배포·게이트웨이 재시작은 영환님 | (BOT-05 보강) | S |
| W-26 | **1b-S1 서버 문서 판정기·저장(ADR-002 §3 1b):** `packages/shared` 문서 첨부 상수·스키마(`filename`·`has_macros`), `modules/attachments/` 문서·텍스트 판정기(B10), 415 하위 코드(TRD §3), 마이그레이션 `0005_attachment_documents.sql`, 다운로드 `attachment` 헤더, 드릴 합성 첨부·`check:log-leak` 파일명 카나리아 | Developer | W-25, TRD §6-1-1(R3.5·R3.6) | 6-6 FR-OPS-09 지정·보조 테스트 통과, 2-4 접근 매트릭스 유지, 드릴 측정 기록(TRD §6-1-1 (7)) | OPS-09 | L |
| W-27 | **1b-A1 어댑터 `send_document`·인바운드 문서:** `integrations/hermes-plugin/` — 25 MiB 업로드·`X-Attachment-Filename`, owner 문서만 Hermes 문서 캐시, `message.deleted` 시 캐시 삭제 | Developer | W-26 머지, W-25 | 어댑터 pytest(THREAT_MODEL TM-ATT-09–11 검증 열) 통과(`pnpm verify` 밖). 배포·게이트웨이 재시작은 영환님 | OPS-09 | M |
| W-28 | **1b-W1 웹 문서 표시:** CMP-32 `DocumentAttachment`·작성기 칩·`accept` 확장(UI_STATES §2-13, COPY_GAPS G-53–G-62) | Developer | W-26 shared 스키마 | UI-AC-01–11 컴포넌트 테스트 통과, `QA-FR-OPS-09`(iPhone PWA 저장·열기)는 QA | OPS-09 | M |
| W-29 | **1c 서버 기기 세션:** 마이그레이션 `0006_session_device_label.sql`, 로그인 시 라벨 생성(TRD §5-3 표), `GET /api/sessions` 응답 변경, `DELETE /api/sessions/{id}`(2-4 매트릭스 `account`) | Developer | W-25(1b와 병렬 가능) | 6-6 FR-AUTH-04 지정 테스트 통과, 접근 매트릭스에 새 라우트 포함 | AUTH-04 | S |
| W-30 | **1c 웹 로그인한 기기:** CMP-22 `SessionList`(`/settings/sessions`, UI_STATES §2-14, COPY_GAPS G-63–G-72) | Developer | W-29 shared 스키마 | UI-AC-12–20 컴포넌트 테스트 통과, 두 기기 실기 확인(UI-AC-19)은 QA | AUTH-04 | S |
| W-31 | **첨부 표시 순서(p2s1-attach-order, TRD R3.7):** 마이그레이션 `0007_attachment_bind_order.sql`(열 추가만 — 배포 순서: 새 서버를 올리기 전에 먼저 적용), 결속 때 요청 위치 기록, projection 정렬 `bind_order NULLS LAST, created_at, id`, 작성기 칩 순서 테스트 고정 | Developer | W-28 | 통합 `apps/server/test/attachments/attachment-order.int.test.ts`·컴포넌트 `apps/web/test/conversation/attachments/composer-upload.test.tsx`(칩 순서 ≠ 완료 순서) 통과, `migrate-cli.int.test.ts` 0007 포함 | OPS-05 | S |
| W-32 | **3a 서버 스레드 알림 끄기(TRD R3.16, 구현 2026-12-06 stage3a-server):** 마이그레이션 `0013_thread_mutes.sql`(추가형 — 6-7 초안), shared `thread-mute.ts`(상수·스키마), `messages` 모듈 `thread-mute-{repo,service,routes}.ts`(saved 패턴: 사용자 advisory xact lock, 404→429→409), `conversations/repo.ts` `LIST_FOR_USER_SQL` `unread_threads` 필터, `push/repo.ts` `TARGETS_SQL` 조건 1개 + `PushTargetQuery`에 결정 요청·멘션 대상 전달 | Developer | 승인(DECISIONS D1) | 6-7 3a 테스트 통과, `migrate-cli.int.test.ts` 0013 포함, 6-6 FR-MSG-15 행을 같은 PR에서 추가. **운영 반영 순서: 백업 → `migrate --dry-run`(pending 1) → `migrate` → 그다음 서버 코드 반영·재시작. 0013 없이 새 서버가 기동하면 대화 목록·모든 푸시 대상 질의가 `42P01`로 실패(Postgres는 파싱 단계에서 관계를 해석 — 원문 푸시도 실패). 이전 서버는 테이블을 읽지 않으므로 migrate를 코드 반영보다 먼저 해도 안전.** | MSG-15 | M |
| W-33 | **3a 웹 스레드 알림 끄기(구현 2026-12-07 thread-mute-web):** CMP-40(UI_STATES §2-19, COPY_GAPS G-146–G-155) — 스레드 패널 헤더 토글, 원문 더보기·시트 항목, 스레드 요약 꺼짐 표지, `data/` `GET /api/threads/muted` 수렴(시작·재연결·패널 열기). 원문이 삭제된 스레드는 켜기가 404(TRD:118)이므로 헤더 버튼을 렌더하지 않는다(s3a-qa P3, U §2-19-1). 구현: `features/thread-mute/`(`use-thread-mute.ts`·`ThreadMuteButton.tsx`), `data/thread-mutes.ts`, `ui/icons.tsx` | Developer | W-32 shared 스키마 | TMUTE-AC-01–10 컴포넌트 테스트, 1280·1024·390 ego-browser 확인 | MSG-15 | S |
| W-34 | **3b 서버 나중에 알림(TRD R3.17, 구현 2026-12-07 reminders-server):** 마이그레이션 `0014_message_reminders.sql`(추가형 — 6-7 초안), shared `reminders.ts`(상수·스키마)·`push.ts` `kind` 확장, `messages` 모듈 `reminder-{repo,service,routes,scheduler}.ts`, `push` 서비스 `notifyReminder`(Topic 없음·묶음 맵 미사용), `main.ts` 타이머 시작·정지 | Developer | 승인(DECISIONS D1), W-32 병합 뒤(같은 `push` 모듈) | 6-7 3b 테스트 통과, `migrate-cli.int.test.ts` 0014 포함, 6-6 FR-MSG-16 행 같은 PR. **운영 반영 순서: 웹(W-35 SW) 먼저 → 백업 → `migrate --dry-run`(pending 1) → `migrate` → 서버 코드 반영·재시작. 0014 없이 새 서버가 기동하면 알림 라우트 3개가 `42P01`(500)로 실패하고 스케줄러가 30초마다 `reminder_scan_error`를 남긴다(기존 메시지·대화 목록·메시지 푸시 SQL은 `message_reminders`를 참조하지 않아 영향 0). 이전 서버는 테이블을 읽지 않으므로 migrate를 코드 반영보다 먼저 해도 안전. 롤백 = 이전 서버 코드(DB 유지).** | MSG-16 | M |
| W-35 | **3b 웹 나중에 알림(구현 2026-12-07 reminders-web):** CMP-41(UI_STATES §2-20, COPY_GAPS G-156–G-175) — 메뉴·시트 항목, 시각 선택 Dialog, 메시지 표지, 사이드바 행·`/reminders` 화면, SW `toPushPayload`·`notificationFor` `kind:"reminder"`(제목·tag) | Developer | W-34 shared 스키마. **배포는 W-34보다 먼저**(옛 SW 대비) | REMIND-AC-01–12 컴포넌트·SW 단위 테스트, 1280·1024·390 ego-browser, `QA-FR-MSG-16`(iPhone 홈 화면 PWA 실기 수신·탭 이동) | MSG-16 | M |
| W-36 | **미리보기 S1 텍스트·CSV·HTML 원문(ADR-005 채택, TRD §6-1-2 (6)):** 웹 텍스트·CSV 뷰, HTML은 원문 텍스트(CMP-42, UI_STATES §2-21). 서버 `/render`·S6-1은 S2(W-37)로 이동(R3.16, ADR-005 §7 D1) → R3.21 폐기·미구현(D1 개정 — HTML 렌더는 W-39 S4 격리 PNG) → R3.22 S5 복귀(W-40, D1 원안 복귀) | Developer | ADR-005 채택(2026-12-09), UI_STATES §2-21 | 6-8-3 S1 테스트 통과, 6-6 FR-OPS-10 행 같은 PR, 1280·390 ego-browser | OPS-10 | M |
| W-37 | **미리보기 S2 변환 파이프라인 + PDF:** `/preview`·`/preview/pages/{n}`, 마이그레이션 `0015_attachment_previews.sql`(추가형), 워커·게이트(슬롯 1·대기열 5·사용자당 2·대기 상한 275초·실행 마감 35초 호스트 타이머·2차 마감 +20초)·`child_process` 호출 위치 래칫·저장·원본과 함께 삭제, 변환 이미지(poppler) | Developer | W-36 | 6-8-3 S2 테스트, `migrate-cli.int.test.ts` 0015 포함, 성공 판정(PDF 존재 + Pages>0) 단위 테스트 | OPS-10 | L |
| W-38 | **미리보기 S3 Office:** 변환 이미지에 LibreOffice 7.4.7(버전 고정)·Noto CJK 글꼴·매크로 안전 프로필(공유 계층 finalized) | Developer | W-37, 최종 배치로 매크로 스파이크 재실행 통과 | 6-8-3 S3 테스트, 매크로 실행 흔적 0(`PREVIEW_REAL=1`, 실제 VBA `Document_Open`·`Workbook_Open` 표본 포함 — T-08), 패키지 리비전 고정. 실측(2026-12-10 docprev-s3-fix1): xlsm 유효 대조로 차단 입증, docm은 S3가 코드 미적재(유효 odt·Basic 0 + 대조 이미지 odt 적재로 입증 — docprev-s3-fix2, 이벤트 실행 경로 대조 needs_validation), pptm·OLE 바이너리 VBA는 잔여 — **수용(2026-12-10 영환님, ADR-005 §7 Q7)**: xlsm 실행 차단 입증·docm 적재 0 입증·변환 모드 VBA 미실행·`--network none`·읽기 전용, 실제 Office 저장 표본 확보 시 재측정 | OPS-10 | M |
| W-39 | **미리보기 S4 HWP + HTML 렌더(R3.21, docprev-s4):** 변환 이미지에 JRE 4패키지(Debian 리비전 고정) + H2Orestart 0.9.0(GPL-3.0, Dockerfile `ADD --checksum` sha256 = 업스트림 릴리스 자산 digest → `unopkg add --shared`), 고정 필터 `hwp`·`hwpx`(서버 `FILTER_BY_MIME`·`PREVIEW_FILTERS`·`preview.sh`·웹 `PREVIEW_PAGE_MIMES` 4곳 일치)·`html`(서버 고정 필터 — 웹은 HTML 전용 보기 전환) 추가, HTML 뷰어 「미리보기」·「원문」 전환(UI_STATES §2-21-2, COPY_GAPS G-196)·변환 차이 안내(G-195 `conversionNote`). `/render`(S2 설계)는 폐기·미구현(ADR-005 §7 D1 개정) | Developer | W-38, GPL-3.0 의무 범위 확인(사람)·업스트림 sha 일치 확인(완료 2026-12-10) | 6-8-3 S4 테스트, 이미지 크기 기록(디스크 1.25 GB / 콘텐츠 353 MB), S4 실측 TRD §6-1-2 (12) | OPS-10 | S |
| W-40 | **미리보기 S5 HTML 정화 렌더(R3.22, docprev-html — ADR-005 §7 D1 원안 복귀·r2):** 변환 이미지에 python3.11 계층(Debian 리비전 고정, 표준 라이브러리만) + 허용 목록 정화기 `sanitize_html.py`(`preview.sh sanitize-html`, 고정 필터 `html` 폐기), 서버 `sanitize-html` 작업·정화 출력 판정(HTML 파싱 0)·추가형 마이그레이션 `0016_attachment_html_renders.sql`·`REQUIRED_MIGRATION` 0016, `/preview` `rendered`·`unavailable` `too_large`(`PREVIEW_HTML_MAX_BYTES` 8 MiB, 비저장)·`/render`(TRD §6-1-2 (2)·§5-1 S6-1), 웹 `sandbox=""` iframe·「원문」 전환 유지·8 MiB 초과 「원문」 기본(UI_STATES §2-21-2, COPY_GAPS G-190·G-195·G-197) | Developer | W-39, 영환님 결정(2026-12-10 「2」) | 6-8-3 S5 테스트, T-05·T-06 실측 기록(REPORT), 운영 반영 순서 `docs/runbooks/UPGRADE.md`(migrate 0016 → `build.sh` `:s5` → 재시작) | OPS-10 | M |
| W-41 | **서버 봇 상태판(TRD R3.42, ADR-008, stboard-server):** 마이그레이션 `0020_status_boards.sql`(추가형), shared `status-board.ts`(상수·스키마·타입), 봇 리스너 `PUT`·`DELETE /api/bot/v1/status-board`·메인 `GET /api/status-boards`, 봇 리스너 limiter 버킷 `status_board`, `status_board.updated` owner 사람 연결 팬아웃, 봇 비활성화 트랜잭션 행 삭제 | Developer | ADR-008 채택(2026-12-13) | 6-10-2 STBOARD-S-01–13 통과, 6-6 FR-BOT-12 행, `migrate-cli.int.test.ts` 0020 포함, 접근 매트릭스에 새 라우트 포함, `pnpm verify` 통과. **운영 반영 순서: 백업 → `migrate --dry-run`(pending 1 = 0020) → `migrate` → 서버 코드 반영·재시작(`REQUIRED_MIGRATION` = 0020). 이전 서버는 테이블을 읽지 않으므로 migrate 먼저가 안전. 롤백 = 이전 서버 코드(DB 유지).** | BOT-12 | M |
| W-42 | **웹 봇 상태판 1단계:** 사이드바 「진행 현황」 행(「새 글」 바로 아래, 미완료 배지·실패/주의 강조, 상태판 0개면 숨김)·`/status` 화면(상태판별 제목·`updated_at` 상대 시각·`STATUS_BOARD_STALE_MS` 초과 「갱신 끊김」, `group` 첫 등장 순서 섹션, link는 접근 가능한 대화일 때만 이동), 텍스트 노드만, 시작·재연결·410 리셋 GET 재동기화·낮은 `revision` 버림(`createLatestRequests`). 2단계 플로팅 레이어는 별도 레인 | Developer | W-41 shared 스키마, Designer UI 명세(`docs/07-ui-spec/`) | UI 명세 테스트 ID 컴포넌트 테스트, 1280·1024·390 ego-browser, `check:no-persist-cache` 통과 | BOT-12 | M |
| W-43 | **퍼블리셔 전환(저장소 밖 Jarvis 운영 스크립트):** `--target board·message·both`(기본 `message`), 내용 불변이면 60초에 1회 생존 PUT, 429면 `Retry-After` 존중 | Developer(Jarvis) | W-41 운영 배포 | 서버 배포 후 `board` 전환, 옛 현황 메시지 마지막 1회 이동 안내로 수정 | BOT-12 | S |

- **Slice 순서의 이유:** 초기 owner → 인증 → 접근 검사 → 메시지 → 동기화 → UI입니다. 보안 경계(FR-CONV-04)가 메시지 기능보다 먼저 서야, 이후 추가하는 모든 라우트가 처음부터 레지스트리 매트릭스에 걸립니다.
- **R3.3 Hermes 연동 순서(ADR-001 §7):** W-18 단독 선행 → W-19 ∥ W-20 ∥ W-21 병렬 → W-22·W-23 → W-24. H1 = W-18–W-20, H2 = W-21·W-22(+ W-20 첨부 확장), H3 = W-23, H4 전환 판정은 영환님.
- **Slice 완료 정의(PR 단위):** ① 해당 FR 지정 테스트를 먼저 쓰고 실패(Red)를 확인 ② 구현해 통과(Green) ③ 전 패키지 `pnpm verify` 통과(부분 패키지만 돌린 결과는 증거로 쓰지 않음) ④ 구현자 외 리뷰(QA 또는 Security) 1회 ⑤ PR 본문에 "참고 출처: <공개 문서 또는 '일반 관념'>" 1줄(CLEANROOM 4절).

## 5. 품질 게이트·CI 명령

### 5-1. PR 게이트 — `pnpm verify` (로컬·CI 동일)

```bash
pnpm install --frozen-lockfile
pnpm -r typecheck                    # tsc --noEmit, 전 패키지
pnpm -r lint                         # eslint (B1·B7·B8 포함)
pnpm -r test --coverage              # vitest: unit + 컴포넌트, JSON 결과를 reports/에 기록
pnpm test:int                        # 서버 통합 + e2e/ 프로토콜 E2E, TEST_DATABASE_URL 필요
pnpm -r build
pnpm check:cleanroom                 # CLEANROOM.md 5절의 패턴·제외 목록을 읽어 실행(종료 코드 분기)
pnpm check:no-persist-cache          # B7
pnpm check:design-tokens             # 토큰 출처·대비 규칙(정본: 디자인 §2-3·§7-1)
pnpm check:fr-coverage --mode=progress
pnpm check:log-leak                  # test:int 로그에서 카나리아 문자열 0건(test:int 래퍼가 reports/int/test-int.log 기록, 로그가 없거나 reports/vitest-int.json보다 오래되면 실패)
pnpm audit --prod --audit-level=high
```

**`check:cleanroom` (SOL-V1):**
- 패턴과 제외 디렉터리·파일 목록은 `CLEANROOM.md` 5절 코드 블록에서 읽습니다. 이 문서와 스크립트 본문에는 금지 문자열을 다시 적지 않습니다(복제하면 문서 자체가 검사에 걸리고 두 곳이 어긋남).
- 원문 한 줄(`… && exit 1 || echo CLEANROOM OK`)을 그대로 실행하지 않습니다. 같은 grep을 실행한 뒤 **종료 코드로 분기**합니다: `0` = 위반 발견 → 실패(exit 1), `1` = 일치 없음 → 통과(exit 0), `2` 이상·신호 종료·5절 블록 파싱 실패·대상 경로 없음 → 실행 오류 → 실패(exit 1, 원인 출력).
- 자체 테스트(`tools/test/check-cleanroom.test.ts`): 위반 fixture → 1, 정상 fixture → 0, 존재하지 않는 경로·읽기 권한 없는 파일·5절 블록 누락 → 1.
- CLEANROOM.md 원본은 수정하지 않습니다. 원문 한 줄의 오류 처리 한계는 10절 A7에 기록합니다.

**`check:no-persist-cache` (Fable D-3):**
1. eslint `no-restricted-globals`·`no-restricted-properties`로 `localStorage`·`sessionStorage`·`indexedDB`·`caches` 사용을 `apps/web/src/**`에서 금지합니다. 예외는 B7의 세 파일뿐입니다.
2. 단위 테스트: `sw.ts`가 `/api/**`·`/api/ws` 요청을 캐시 없이 통과시키는지, precache 목록에 해시된 정적 자원만 있는지 단언합니다. `checkpoint.ts`가 음이 아닌 정수 문자열 외 값을 저장하지 않고 로그아웃 때 지우는지 단언합니다. `split-prefs.ts`가 허용 3필드(레이아웃 폭 숫자·접힘) 외 키를 저장하지 않고, 저장 값도 읽기 규칙으로 정규화하며(문자열·비정수·범위 밖 → null/false), 손상·범위 밖 값을 버리는지 단언합니다(`apps/web/test/layout/split-prefs`).
3. 빌드 산출물 검사: `apps/web/dist`의 SW precache manifest에 `/api` 경로가 0건인지 봅니다.
- 스크립트는 1–3을 묶어 실행합니다. 실기기 저장소 확인은 `QA-FR-CLIENT-04`로 남깁니다(브라우저 없는 자동 검사로는 런타임 저장소를 볼 수 없음).

**`check:design-tokens` (Fable D-7, Should-fix 반영):** 토큰 모듈의 각 토큰에 출처·라이선스 필드가 있는지, 디자인 §2-3의 색 금지 규칙과 §7-1 대비 기준을 만족하는지 계산합니다. 규칙 값은 디자인 정본에서 옮긴 상수를 씁니다.

**`check:fr-coverage` (SOL-V4, Luna-1):**
- **입력 원천은 셋뿐입니다:** ① `docs/02-prd/PRD.md` FR 표에서 우선순위 열이 `P0`인 `FR-XXX-nn`(PRD §11 정본·변경 관리 계약 1의 5열 형식) ② 이 문서 6-2 표(형식은 6-2 머리에 고정) ③ 이 문서 6-3 TR-SEC 표(형식은 6-3 머리에 고정, THREAT_MODEL NC-01). 별도 매핑 사본(JSON 등)을 두지 않습니다.
- **6-3 판정:** 참조 행(`→ FR-…`)은 참조한 FR의 판정을 따릅니다(그 FR이 실패하면 해당 TR-SEC 행도 실패로 보고). 자체 지정 행은 6-2 행과 같은 규칙으로 판정합니다(진행 모드 미구현 보고, 판정 모드 발견·실행·통과 필수, "수동" 열 QA PASS). PRD P0 집합 대조는 6-2에만 적용하고, 6-3은 TRD TR-SEC ID 집합(01–15) 완전성을 대조합니다 — 누락·중복·초과 ID나 6-2에 없는 참조 FR은 스캐너 오류입니다.
- **공통 실패 조건(두 모드):** 표 파싱 실패·형식 불일치(스캐너 오류), PRD P0 집합 ≠ 6-2 FR 집합, 6-2·6-3의 지정 테스트 이름 중복, 같은 지정 테스트 이름이 저장소에 2개 이상, 지정 테스트가 `skip`·`todo`·`only` 상태, 발견된 지정 테스트의 실행 결과가 실패.
- **진행 모드(`--mode=progress`, PR 게이트):** 아직 없는 지정 테스트는 "미구현 n개"로 보고만 하고 통과시킵니다. TR-SEC 자체 지정 행은 `TR-SEC 지정 n개 / 미구현 m개` 별도 줄로 보고합니다. G0 빈 골격도 이 모드로 통과합니다.
- **판정 모드(`--mode=gate`, G1):** 위에 더해 ① 42개 지정 테스트와 6-3 자체 지정 테스트 전부 발견·실행·통과 ② 6-2 "필수 보조 증거" 열의 테스트 전부 통과 ③ "수동" 열이 있는 행은 `qa/manual/QA-<FR>.md`가 5-4 필수 필드를 갖추고 결과 `PASS` ④ `QA-BOOT-01.md` PASS — 하나라도 빠지면 실패합니다.
- 실행 결과는 vitest JSON reporter 출력(`reports/*.json`)에서 테스트 전체 이름으로 대조합니다. 탐색 범위는 2-1의 다섯 경로입니다.
- **어댑터 pytest(R3.3):** `integrations/hermes-plugin/`의 pytest는 `pnpm verify`에 넣지 않습니다(Python 툴체인을 PR 게이트에 추가하지 않음 — YAGNI). 탐색 범위 밖이라 지정 테스트가 될 수 없으므로, 어댑터 측 동작은 W-20 완료 기준과 6-2 "수동" 열 `QA-FR-BOT-04`·`QA-FR-BOT-06`(판정 `PASS`)으로 판정합니다.

**테스트 DB 안전장치 (Sol Should-fix 1 반영):**
- `test:int`는 `TEST_DATABASE_URL`의 DB 이름이 `_test`로 끝나지 않거나 호스트가 `127.0.0.1`·`localhost`가 아니면 즉시 실패합니다. 운영 DB `ohmyslack`에는 절대 접속하지 않습니다.
- 접미사 검사는 오접속 방어의 한 겹입니다. 두 번째 겹은 **전용 role**입니다: 테스트 role은 `ohmyslack_test`의 소유자이고 `ohmyslack`에 `CONNECT` 권한이 없습니다(⚖️-1 승인 시 생성).
- 실행마다 실행 ID별 스키마를 만들어 마이그레이션을 적용하고, 끝나면 그 스키마만 지웁니다. 다른 스키마·DB는 건드리지 않습니다.

### 5-2. CI (가정 — ⚖️-3)

- GitHub Actions(비공개 저장소 `k002bill2/ohmyslack`) 1개 job: Node는 TRD:35 절차로 고정한 버전, PostgreSQL 서비스 컨테이너는 **shared-infra 실제 운영 major와 같은 버전**입니다. shared-infra README 기준 15이며, TRD가 운영 버전을 착수 전 확인 항목으로 두었으므로(TRD:35, :189) W-01에서 확인한 값으로 고정합니다. `pnpm verify`만 실행합니다.
- 비공개 저장소의 Actions 사용량·과금 조건은 확인하지 않았습니다(확인 필요). Actions를 쓰지 않으면 같은 `pnpm verify`를 로컬 pre-push 게이트로 두고, QA가 W-16에서 깨끗한 체크아웃으로 다시 실행합니다.

### 5-3. 단계 게이트 전용 (PR마다 돌리지 않음)

| 명령/절차 | 대상 | 이유 |
|---|---|---|
| `pnpm check:fr-coverage --mode=gate` | G1 ① | 수동 증거·실기기 결과까지 요구 |
| `pnpm perf:latency` (10분) + 같은 시계 표시 지연 수집 | SYNC-01 | 시간이 길고 환경 의존 |
| `pnpm gate:g1` (`.env.test` 로드 후) | G1 ①·SYNC-01 | `verify` → `perf:latency` → `check:fr-coverage --mode=gate` 순서 고정·첫 실패에서 중단. `verify`가 시작 때 `reports/vitest-perf.json`을 지우므로 perf를 먼저 돌리면 판정이 FR-SYNC-01 결과 없음으로 실패합니다. perf 부하 가드 env: `PERF_MAX_LOAD`(1분 load 임계값, 기본 floor(코어×0.8)) · `PERF_LOAD_WAIT_S`(조용해지기를 기다리는 최대 초, 기본 600, 15초 간격 연속 3회 미만이면 진행) · `PERF_LOAD_GUARD=0`(가드 끔). 상한 이후 표본은 조용해도 측정 근거로 쓰지 않고 중단. 결과 JSON `environment`에 `loadavg_start`·`loadavg_end`·`load_guard` 기록 |
| `pnpm e2e:realgap` (실제 60초 단절 1회) | SYNC-02 | PR 게이트에서는 시간을 압축한 버전만 돌립니다 |
| `tools/restore-drill.sh` | OPS-02 | 임시 DB 생성이 shared-infra 작업이라 승인 필요 |
| `qa/manual/QA-*.md` | 6-2 "수동" 열, BOOT-01 | 실기기·실네트워크 필요 |

### 5-4. 수동 증거 파일 형식 (`qa/manual/QA-<ID>.md`)

필수 필드: 실행자 · 일시(KST) · 기기·OS·브라우저(버전) · 접속 경로(localhost / tailnet Serve HTTPS) · 절차(번호) · 기대 결과 · 실제 결과 · **판정(`PASS`/`FAIL`/`미검증`)** · 증거 경로(스크린샷·명령 출력). 필드가 비었거나 판정이 `PASS`가 아니면 판정 모드에서 실패합니다. 실행하지 않은 항목을 `PASS`로 적지 않습니다(8절 8).

## 6. 테스트 전략(TDD)과 P0 FR → 테스트 매핑

### 6-1. 계층

| 계층 | 도구(가정) | 대상 | 위치 |
|---|---|---|---|
| 단위 | vitest | 순수 로직: seq·커서 병합·멘션 파싱·렌더 정화·unread 계산·checkpoint | `apps/*/test/**/*.unit.test.ts` |
| 통합 | vitest + Fastify `inject` + 실제 PostgreSQL 테스트 DB + Node WS 클라이언트 | 라우트·트랜잭션·권한·WS 이벤트·서버 재기동 | `apps/server/test/**/*.int.test.ts` |
| 프로토콜 E2E | vitest + 서버 실기동 + Node HTTP/WS 클라이언트 2–3개(기기 A·B, 비참여자 C 모사) | 다기기·재접속·수렴 | `e2e/*.e2e.test.ts` |
| 컴포넌트 | vitest + Testing Library + jsdom | 작성기·IME 이벤트·키보드·상태 표시·배지·SW 라우팅 | `apps/web/test/**/*.test.tsx` |
| 부하·지연 | Node 스크립트 + 같은 시계 표시 지연 수집 | p95 측정 | `perf/` |
| 수동 | ego-browser(데스크톱 브라우저)·실기기(iPhone Safari/PWA) | 레이아웃·IME 실기·설치·페이지 복원·네트워크 경계 | `qa/manual/QA-<ID>.md` |

- **브라우저 자동 E2E는 두지 않습니다.** 근거는 영환님의 직접 지시입니다: `~/.claude/rules/verification.md` "브라우저 검증 도구 (2026-09-15 사용자 지시)" — Playwright·Puppeteer를 저장소는 물론 스크래치패드에도 설치하지 않으며 브라우저 런타임 검증은 ego-browser로만 합니다. 이 문서가 보수적으로 넓힌 해석이 아닙니다. 공백은 프로토콜 E2E(서버 계약)·컴포넌트 테스트(UI 로직)·QA의 ego-browser·실기기 체크리스트로 메웁니다. 규칙 예외 여부는 ⚖️-2에서 영환님만 정합니다.
- **jsdom의 한계:** 레이아웃 계산·실제 IME·SW 설치·bfcache 페이지 복원은 재현하지 못합니다. 그래서 해당 FR은 자동 테스트(이벤트·상태 로직)와 수동 체크(실기기)를 **둘 다** 통과해야 합니다.
- **Red-Green 규칙:** 버그 수정은 회귀 테스트로 ① 통과 ② 수정을 되돌려 실패 ③ 복원해 통과를 확인합니다(영환님 검증 규칙).
- **정본 수치를 복제하지 않습니다.** 상한·로그인 제한·세션 수명·보존 경계는 TRD §5 값을 `packages/shared`의 상수로 옮기고, 테스트는 그 상수를 읽어 상한/상한+1, 허용 횟수/초과 1회, 만료 전/후로 판정합니다(PRD §7-7). 구간·폭·아이콘 목록은 디자인 정본을 옮긴 토큰 모듈 상수를 읽습니다.

### 6-2. 매핑 표 — PRD v1.3 P0 FR 42개

**"1:1 매핑"의 뜻 (Luna Should-fix 1):** FR 1개에 **지정 테스트 1개**가 판정 기준입니다. 한 테스트 이름에 모든 수용 기준을 넣는다는 뜻이 아닙니다. 서버·UI·실기기 증거가 함께 필요한 FR은 "필수 보조 증거"와 "수동" 열에 적고, G1에서는 셋 다 통과해야 합니다. 보조 테스트는 이름 앞에 같은 FR ID를 붙이되 지정 테스트 이름과 겹치지 않게 씁니다.

**표 형식 계약:** 6열(FR / 지정 테스트 이름 / 계층·파일 / 실행 / 필수 보조 증거 / 수동) 순서와 백틱으로 감싼 이름·경로를 유지합니다. 바꾸면 `check:fr-coverage` 파서를 같은 PR에서 고칩니다. "실행" 열: **PR** = 5-1 PR 게이트, **G1** = 단계 게이트(5-3). 파일 경로는 저장소 루트 기준이며 컴포넌트 테스트 파일명은 디자인 정본 컴포넌트명이 확정되면 맞춰 바꿉니다(이름 바꿈은 지정 테스트 이름에 영향 없음).

| FR | 지정 테스트 이름 | 계층·파일 | 실행 | 필수 보조 증거 | 수동 |
|---|---|---|---|---|---|
| FR-AUTH-01 | `FR-AUTH-01 미가입자는 조회·구독이 거부되고 만료·사용 완료·폐기 초대는 계정을 만들지 않으며 동시 수락은 1회만 성공하고 수락 계정은 member다` | 통합 `apps/server/test/auth/invite.int.test.ts` | PR | `BOOT-01` 통과(선행) | — |
| FR-AUTH-02 | `FR-AUTH-02 로그인 세션은 새로고침 후 유지되고 잘못된 자격 증명은 거부되며 로그아웃 세션은 HTTP 401·WS 5초 내 종료이고 다른 기기 세션과 5분 뒤 유효 세션 복귀는 유지된다` | 통합 `apps/server/test/auth/session.int.test.ts` | PR | 컴포넌트 `apps/web/test/auth/session-expired.test.tsx`: 만료·폐기 세션의 401에서만 로그인 안내 | — |
| FR-AUTH-03 | `FR-AUTH-03 비활성화 후 5초 안에 열린 WS가 닫히고 이후 HTTP·재구독은 401이다` | 통합 `apps/server/test/auth/deactivate.int.test.ts` | PR | — | — |
| FR-AUTH-05 | `FR-AUTH-05 일반 멤버의 초대·비활성화·채널 생성 요청은 403이고 DB 상태가 바뀌지 않는다` | 통합 `apps/server/test/auth/admin-guard.int.test.ts` | PR | — | — |
| FR-AUTH-06 | `FR-AUTH-06 미인증 HTTP·WS와 외부 Origin·CSRF 불일치 상태 변경·WS 연결이 거부되고 로그인 제한은 TRD 상수 경계 전후에서 거부·복구되며 성공 시 카운터가 초기화된다` | 통합 `apps/server/test/auth/origin-ratelimit.int.test.ts`(가짜 시계) | PR | — | — |
| FR-CONV-01 | `FR-CONV-01 관리자만 공개 채널을 만들고 정규화 후 같은 이름은 거부되며 활성 멤버만 공개 채널 목록을 본다` | 통합 `apps/server/test/conversations/channels.int.test.ts` | PR | — | — |
| FR-CONV-02 | `FR-CONV-02 참여 후 이력·구독이 가능하고 나가면 이력·쓰기·구독이 거부되며 5초 안에 기존 구독이 끊기고 목록에 남아 재참여할 수 있다` | 통합 `apps/server/test/conversations/membership.int.test.ts` | PR | 같은 파일 보조: 재참여 시 이전 메시지가 새 unread가 되지 않음(TRD:70) | — |
| FR-CONV-03 | `FR-CONV-03 같은 멤버 쌍의 DM 시작은 순서·동시 요청과 무관하게 같은 DM ID를 반환한다` | 통합 `apps/server/test/conversations/dm.int.test.ts` | PR | — | — |
| FR-CONV-04 | `FR-CONV-04 접근 레지스트리의 모든 HTTP 라우트와 WS 동작에서 비참여자·나간 사용자는 내용·멤버십·이벤트 0건이고 데이터가 바뀌지 않으며 공개 채널 discover만 메시지·멤버 정보 없이 예외다` | 통합 `apps/server/test/conversations/access-matrix.int.test.ts`(2-4: 전체 라우트 수집, 메타 누락 시 실패) | PR | 같은 파일 보조: 비멤버 404·비활성 401·참여 비작성자 403(TRD:105), `/api/sync` payload 필터 | — |
| FR-MSG-01 | `FR-MSG-01 한글·줄바꿈·http/https 링크·코드 블록은 표시되고 raw HTML·스크립트·그 외 스킴은 실행되지 않는다` | 컴포넌트 `apps/web/test/conversation/render.test.tsx` | PR | 통합 `apps/server/test/messages/limits.int.test.ts`: 빈 메시지·상한+1 code point 저장 0, 상한은 저장(TRD §5 상수) | — |
| FR-MSG-02 | `FR-MSG-02 HTTP 저장 응답 전에는 저장 확인을 표시하지 않고 HTTP 오류는 실패와 재시도로 표시하며 연결 단절만으로 미저장을 단정하지 않고 지속 전송 큐 없이 오프라인으로 못 보낸 메시지만 복귀 때 한 번 다시 보낸다` | 컴포넌트 `apps/web/test/conversation/send-status.test.tsx`(문구 정본: 디자인 §6) | PR | 통합 `apps/server/test/messages/durability.int.test.ts`: 커밋 후에만 성공 응답, 주입한 롤백은 오류 응답·행 0·WS 0, 서버 앱 종료·재기동 후 확인된 본문 조회 | — |
| FR-MSG-03 | `FR-MSG-03 ACK 유실 후 같은 client_message_id·내용 3회는 메시지 1개이고 다른 내용은 409이며 다른 계정·대화와 결합되지 않는다` | 통합 `apps/server/test/messages/idempotency.int.test.ts` | PR | — | — |
| FR-MSG-04 | `FR-MSG-04 원문·답글 혼합 1만 건을 동시 전송 중 원문 이력을 페이지로 넘기면 누락·중복 0이고 답글은 페이지 크기를 쓰지 않으며 답글 이력은 스레드별로 같고 seq 간격을 유실로 보지 않는다` | 통합 `apps/server/test/messages/paging.int.test.ts` | PR | — | — |
| FR-MSG-05 | `FR-MSG-05 본인만 수정·삭제하고 참여 비작성자는 403·비참여자는 404이며 삭제 본문·멘션은 이력·답글·sync·WS 어디에도 다시 나오지 않고 답글은 남는다` | 통합 `apps/server/test/messages/edit-delete.int.test.ts` | PR | 같은 파일 보조: 삭제 전 커서부터 여러 페이지 sync 재생 시 삭제 본문 0회(TRD:68) | — |
| FR-MSG-06 | `FR-MSG-06 답글의 답글과 다른 대화 원문 답글은 거부되고 답글은 원문 이력에 섞이지 않으며 원문 삭제 후에도 남고 답글 수는 살아 있는 답글만 센다` | 통합 `apps/server/test/messages/thread.int.test.ts` | PR | — | — |
| FR-MSG-07 | `FR-MSG-07 멘션은 mention_user_ids의 참여자만 1회 집계되고 자기 멘션은 제외되며 수정 시 추가·제거되고 이미 읽은 메시지는 새 미읽음이 되지 않으며 읽음으로 해제된다` | 통합 `apps/server/test/messages/mention.int.test.ts` | PR | — | — |
| FR-MSG-08 | `FR-MSG-08 조합 중 Enter와 조합 확정 Enter는 전송하지 않고 확정 후 독립 Enter는 1회 전송하며 조합 중 입력이 훼손되지 않는다` | 컴포넌트 `apps/web/test/conversation/composer-ime.test.tsx`(6-4 사례 전부) | PR | — | `QA-FR-MSG-08`: macOS Safari·Chrome, iOS Safari·홈 화면 PWA 한글 실기(정본 매트릭스: 디자인 §7-4) |
| FR-MSG-10 | `FR-MSG-10 굵게·인라인 코드·목록·제목·http/https 마크다운 링크는 텍스트 노드로 표시되고 그 외 스킴과 닫히지 않은 기호는 원문 그대로이며 HTML을 만들지 않는다` | 컴포넌트 `apps/web/test/conversation/render-format.test.tsx` | PR | 단위 `apps/web/test/conversation/render-linear.test.ts`: 4,000자 최악 입력 선형 시간(F-1 회귀) | — |
| FR-SYNC-01 | `FR-SYNC-01 20연결·5msg/s·10분에서 커밋부터 다른 기기 화면 표시까지 p95가 1000ms 이하이고 오류율·환경이 기록된다` | 지연 `perf/latency.perf.ts` + 6-5 같은 시계 표시 측정 | G1 | 6-5 (a) 프로토콜 지연 결과와 (b) 표시 지연 결과를 둘 다 기록. 수신만으로 표시 통과를 주장하지 않음 | `QA-FR-SYNC-01`: 측정 환경·브라우저·기기 기록 |
| FR-SYNC-02 | `FR-SYNC-02 단절 중 두 대화 이상에서 100건 생성과 수정·삭제 후 복귀하면 전역 커서 catch-up과 실시간 수신 경합에서도 최종 본문·삭제·순서가 같고 누락·중복 0이다` | 프로토콜 E2E `e2e/reconnect.e2e.test.ts`(단절 시간 압축) | PR + G1 | 같은 파일 보조: 여러 페이지 watermark, 410 → snapshot 절차로 같은 결과(TRD:95, :103) | G1에서 실제 60초 단절 1회(`pnpm e2e:realgap`) |
| FR-SYNC-03 | `FR-SYNC-03 본문·스레드 읽음 위치가 따로 저장되고 스레드 대상은 원문·답글 작성·멘션 수신으로만 생기며 본문 열기만으로 답글이 읽음 처리되지 않고 다른 기기에서 같다` | 통합 `apps/server/test/sync/read-state.int.test.ts`(PRD §7-7 합성 A/B/C 6사례) | PR | 컴포넌트 `apps/web/test/sync/read-visibility.test.tsx`: 전경·열린 상태·누락 없이 표시된 위치만 읽음 요청, 백그라운드·미개봉·단순 페이지 로드는 요청 0 | — |
| FR-SYNC-04 | `FR-SYNC-04 기기 A가 본문·스레드 읽음을 저장하면 같은 계정 기기 B에 2초 안에 read.updated가 도착하고 본문·스레드·멘션 수가 일치하며 스레드 수는 본문 수에 더해지지 않는다` | 프로토콜 E2E `e2e/multi-device-read.e2e.test.ts` | PR | 컴포넌트 `apps/web/test/sidebar/badge-sync.test.tsx`: `read.updated` 수신 → 배지 갱신(배지 표현 정본: 디자인 §6) | `QA-FR-SYNC-04`: 맥·iPhone 동시 전경, S6 배지 갱신 |
| FR-SYNC-05 | `FR-SYNC-05 자기 메시지·삭제 메시지·자기 멘션은 본문·스레드 unread와 멘션 집계에서 빠지고 읽지 않은 메시지가 삭제되면 배지가 남지 않으며 재수신해도 중복 집계되지 않는다` | 통합 `apps/server/test/sync/unread-count.int.test.ts` | PR | — | — |
| FR-SYNC-06 | `FR-SYNC-06 오래된 읽음 위치가 늦게 도착해도 커서가 후퇴하지 않고 다른 대화·다른 스레드·실제 최대 seq 초과 위치는 400이며 최대 유효 위치로 수렴한다` | 통합 `apps/server/test/sync/read-merge.int.test.ts` | PR | — | — |
| FR-SYNC-07 | `FR-SYNC-07 전경 복귀 시 유효 세션 확인·재연결·커서 catch-up 후 100건과 수정·삭제·다른 기기 읽음을 반영하고 완료 전과 서버 불가 시에는 최신으로 표시하지 않는다` | 프로토콜 E2E `e2e/resume.e2e.test.ts` | PR | 컴포넌트 `apps/web/test/sync/resume-banner.test.tsx`: 가시성 복귀 → 확인 중 표시 → 완료 후 해제, 서버 불가 시 끊김 표시(문구 정본: 디자인 §6) | `QA-FR-SYNC-07`: iPhone PWA 5분 백그라운드 후 복귀 |
| FR-CLIENT-01 | `FR-CLIENT-01 디자인 정본의 wide와 medium 구간 각각에서 키보드만으로 공간 전환·전송·스레드 닫기를 하고 포커스가 원래 항목으로 돌아온다` | 컴포넌트 `apps/web/test/layout/keyboard.test.tsx`(키맵 정본: 디자인 §7-3) | PR | — | `QA-FR-CLIENT-01`: 데스크톱 실화면 두 구간(ego-browser) |
| FR-CLIENT-02 | `FR-CLIENT-02 디자인 정본의 모든 구간과 경계 전후 폭에서 정본 단수로 렌더되고 compact에서 공간 본문 스레드 뒤로 이동이 된다` | 컴포넌트 `apps/web/test/layout/responsive.test.tsx`(토큰 모듈의 구간 상수로 `matchMedia` 구성) | PR | — | `QA-FR-CLIENT-02`: 정본 §11 QA 폭 목록 전부 가로 넘침 0, iPhone 390px S2·S4·S6, 가상 키보드 가림 0 |
| FR-CLIENT-03 | `FR-CLIENT-03 manifest가 standalone·start_url·scope와 정본 아이콘 세트를 갖고 일반 웹 접근과 설치 안내가 동작한다` | 단위 `apps/web/test/pwa/manifest.test.ts`(아이콘 목록 정본: 디자인 §9) | PR | — | `QA-FR-CLIENT-03`: tailnet HTTPS에서 iOS 홈 화면 추가 → standalone 첫 로그인 → 재실행 시 유효 세션 유지 → S6 |
| FR-CLIENT-04 | `FR-CLIENT-04 SW·Cache Storage·IndexedDB·localStorage에 본문·인증 응답이 없고 숫자 checkpoint·분할선 레이아웃 폭 숫자만 예외이며 API·WS는 SW를 우회하고 로그아웃 시 화면 본문 상태가 지워진다` | 컴포넌트 `apps/web/test/pwa/no-persist.test.ts` | PR | `pnpm check:no-persist-cache`(5-1 정의 1–3. R3.3: SW 우회 목록에 `/api/attachments/**` 포함 확인) | `QA-FR-CLIENT-04`: 실기 저장소 검사, 로그아웃 후 뒤로·앞으로·페이지 복원에서 본문 재노출 0 |
| FR-CLIENT-05 | `FR-CLIENT-05 구독 기기에 본문 없는 payload로 알림이 1건 전송되고 404·410 구독은 삭제되며 허용목록 밖 endpoint는 등록되지 않는다` | 통합 `apps/server/test/push/push.int.test.ts`(가짜 push service) | PR | 컴포넌트 `apps/web/test/pwa/push-handler.test.ts`: SW push 이벤트가 항상 알림을 표시하고 본문을 저장하지 않음; 통합 `apps/server/test/push/thread-mute-push.int.test.ts`: FR-MSG-15 끈 스레드 예외(멘션·봇 결정 요청 유지) | `QA-FR-CLIENT-05`(iOS 16.4+ 홈 화면 PWA·tailnet origin 실기 수신) |
| FR-CLIENT-07 | `FR-CLIENT-07 주요 조작에 접근 가능한 이름과 가시 포커스가 있고 전송 실패·연결 상태를 색 외 텍스트로 표시하며 스레드를 닫으면 원래 답글 버튼으로 포커스가 돌아온다` | 컴포넌트 `apps/web/test/a11y/labels.test.tsx` | PR | — | `QA-FR-CLIENT-07`: 200% 확대에서 주요 조작 가능, 그레이스케일에서 상태 구분 |
| FR-OPS-01 | `FR-OPS-01 서버 기본 바인드 주소는 127.0.0.1이고 tailnet 접근만으로 로그인이 생략되지 않는다` | 통합 `apps/server/test/ops/bind.int.test.ts` | PR | — | `QA-FR-OPS-01`: tailnet 밖·LAN 기기 접속 불가, Serve HTTPS만 허용, Funnel 꺼짐, DB 포트 비노출 |
| FR-OPS-02 | `FR-OPS-02 격리 복원본과 원본의 메시지·수정/삭제 상태·DM 멤버십·읽음 커서·seq·change 커서가 일치한다` | 드릴 `tools/restore-drill.sh`(합성 데이터) | G1 | — | `QA-FR-OPS-02`: 승인 기록·대조 결과 |
| FR-OPS-03 | `FR-OPS-03 합성 본문·자격 증명·토큰 카나리아가 앱·HTTP·WS 로그에 0건이고 허용 계측 필드만 기록된다` | 통합 `apps/server/test/ops/log-redaction.int.test.ts` | PR | `pnpm check:log-leak`(R3.3: 카나리아에 봇 토큰·push endpoint 추가), 단위 `apps/server/test/ops/metrics-allowlist.unit.test.ts`(PRD §10 키만)·`apps/server/test/ops/metrics.unit.test.ts`(메모리 합산·주기 flush·겹침 없음·실패 재합산·키 상한·클라이언트 키 별도 상한 256·종료 flush·쓰기 상한 후 재시도·상한 안 느린 drain 겹침 판별·포기 미정착 상한)·`apps/server/test/ops/metrics-wiring.unit.test.ts`·`apps/server/test/bots/bot-ws-metrics.unit.test.ts`(기록기·서버 4종 배선, 봇 수신 실경로), 통합 `apps/server/test/ops/metric-daily.int.test.ts`(집계·7일 삭제·카나리아 0·서버측 statement_timeout·포기한 쓰기 미반영·포기 미정착 상한으로 기록기 계측 연결 점유 ≤ 2). 2단계(클라이언트 3종 수집): shared `packages/shared/test/metrics.test.ts`(COUNT_BUCKETS 경계·상한, 배치 strict), 단위 `apps/server/test/ops/client-metrics.unit.test.ts`(인증·Origin·CSRF, 클라이언트 3종만·서버 이벤트 위조 거부, allowlist·카나리아 dims 거부, n·records·본문 상한, 분당 상한·창당 서로 다른 키 64 상한, 응답 반향 없음, SEC V1 프로브: 클라이언트 키 홍수·DB 장애 뒤에도 auth_denied 기록), 통합 `apps/server/test/ops/client-metrics.int.test.ts`(metric_daily에 정확히 n), 웹 `apps/web/test/metrics/buffer.test.ts`(메모리 합산·n/키 상한·60초 주기 반복/pagehide/숨김 전송(숨김은 32개씩 최대 2배치)·네트워크·5xx 재합산·4xx 버림)·`apps/web/test/metrics/observation.test.ts`(sync_result·read_sync_result·client_state 관찰 지점, resume(재시도 포함)당 sync_result 1건·timeout 매핑, 저장소 미사용, 기록기 예외 격리) | `QA-FR-OPS-03`: Tailscale Serve 쪽 로그 점검 |
| FR-OPS-04 | `FR-OPS-04 CLEANROOM 5절 패턴 검사가 0건이면 통과하고 위반과 실행 오류는 실패한다` | 스크립트 자체 테스트 `tools/test/check-cleanroom.test.ts` | PR | `pnpm check:cleanroom`, `pnpm check:design-tokens` | `QA-FR-OPS-04`: 디자인 출처 검토(디자인 §2·§15 대조) |
| FR-OPS-05 | `FR-OPS-05 허용목록 밖 형식과 상한+1바이트 첨부는 저장되지 않고 내용으로 형식을 판정하며 비참여자는 404이고 Range 요청은 206이며 보존 만료·메시지 삭제 시 바이트가 지워진다` | 통합 `apps/server/test/attachments/attachments.int.test.ts` | PR | 통합 `apps/server/test/attachments/attachment-headers.int.test.ts`(nosniff·sandbox CSP·no-store), `apps/server/test/attachments/attachment-order.int.test.ts`(첨부 순서 = 요청 순서, R3.7), 컴포넌트 `apps/web/test/conversation/attachments/audio-attachment.test.tsx` | `QA-FR-OPS-05`(iPhone PWA mp3 재생) |
| FR-BOT-01 | `FR-BOT-01 봇 계정은 로컬 명령으로만 생기고 이메일 로그인은 일반 실패와 같은 오류로 거부되며 세션 쿠키가 발급되지 않고 비활성화 후 5초 안에 봇 연결이 닫힌다` | 통합 `apps/server/test/bots/bot-account.int.test.ts` | PR | 통합 `apps/server/test/bots/bot-admin-cli.int.test.ts`: 원격 생성 라우트 0, create가 owner DM 동시 생성 | — |
| FR-BOT-02 | `FR-BOT-02 봇 토큰은 해시로만 저장되고 폐기·회전 후 옛 토큰은 401이며 봇 토큰으로 사람 API와 사람 쿠키로 봇 API를 호출하면 401이고 Origin·Cookie가 붙은 봇 요청은 거부된다` | 통합 `apps/server/test/bots/bot-token.int.test.ts` | PR | 통합 `apps/server/test/bots/bot-listener-bind.int.test.ts`: 봇 리스너 루프백 전용·`/api/bot/v1/**` 외 404 | `QA-FR-BOT-02`(Serve 설정에 봇 포트 없음 확인) |
| FR-BOT-03 | `FR-BOT-03 봇은 owner DM 밖 대화의 이력·이벤트·쓰기·DM 생성이 거부되고 모든 메시지 projection의 author_kind는 서버가 정한다` | 통합 `apps/server/test/bots/bot-scope.int.test.ts` | PR | `FR-CONV-04` 접근 매트릭스에 봇 행위자 포함(`apps/server/test/conversations/access-matrix.int.test.ts` 보조 케이스) | — |
| FR-BOT-04 | `FR-BOT-04 봇 토큰으로 만든 답글도 1단 스레드 규칙과 같은 대화 root만 허용하며 봇 답글은 root_reply_count와 스레드 unread 규칙을 따른다` | 통합 `apps/server/test/bots/bot-thread.int.test.ts` | PR | — | `QA-FR-BOT-04`(어댑터 pytest: 최상위=새 세션·답글=같은 세션 매핑 결과 첨부) |
| FR-BOT-05 | `FR-BOT-05 봇 연결 60초 단절 중 owner 메시지와 수정·삭제가 생겨도 봇 sync·WS 따라잡기에서 누락·중복이 0이고 rate limit 초과 전송·수정은 429로 저장되지 않는다` | E2E `e2e/bot-catchup.e2e.test.ts` | PR | 통합 `apps/server/test/bots/bot-rate-limit.int.test.ts` | — |
| FR-BOT-06 | `FR-BOT-06 슬래시로 시작하는 owner 메시지는 작성기가 가로채지 않고 원문 그대로 전송·표시되며 승인 요청 안의 명령 문구는 인라인 코드로 보인다` | 컴포넌트 `apps/web/test/conversation/slash-text.test.tsx` | PR | — | `QA-FR-BOT-06`(어댑터 pytest: owner 외 작성자 `/approve` 무시 + 실기 승인 왕복 1회) |

- **합계:** AUTH 5 · CONV 4 · MSG 9 · SYNC 7 · CLIENT 6 · OPS 5 · BOT 6 = **42**. PRD v1.3 FR 표에서 우선순위 `P0` 행을 grep으로 센 값과 같아야 합니다(R3.3, ADR-001 D-2: 기존 33 + 신규 BOT-01–06·MSG-10 + 승격 CLIENT-05·OPS-05).

**FR이 아닌 G1 선행 운영 검증:**

| ID | 지정 테스트 이름 | 계층·파일 | 실행 | 수동 |
|---|---|---|---|---|
| BOOT-01 | `BOOT-01 빈 합성 DB에서 owner 최초 생성은 성공하고 재실행은 기존 계정을 바꾸지 않고 실패하며 owner를 만드는 원격 라우트가 없고 이후 초대 발급과 member 수락이 된다` | 통합 `apps/server/test/auth/bootstrap.int.test.ts`(원격 경로 부재는 2-4 레지스트리로 단언) | PR | `QA-BOOT-01`: 합성 환경에서 `docs/runbooks/BOOTSTRAP_OWNER.md` 1회 실행 증거(PRD:142 순서). 실제 계정 생성은 이 문서가 승인하지 않음 |

### 6-3. TRD TR-SEC → 테스트 (보조 표, R1 약속 이행 · NC-01 게이트 편입)

TR-SEC 항목의 정본은 TRD §5 TR-SEC 표(TR-SEC-01–10)와 §5-1 R3.2 추가 행(TR-SEC-11·12), R3.3 추가 행(TR-SEC-13–15, ADR-001)입니다. 아래 표는 `check:fr-coverage` 입력입니다(5-1).

**표 형식 계약:** 5열(ID / 지정 테스트 이름 / 계층·파일 / 실행 / 수동) 순서를 유지하고, 행 ID는 `TR-SEC-01`…`TR-SEC-15`가 빠짐·중복 없이 한 번씩 나옵니다. FR 지정 테스트로 판정하는 행은 "지정 테스트 이름" 칸에 `→ FR-XXX-nn`(참조)만 두고, 그 FR(6-2)의 판정을 따릅니다. 자체 테스트가 필요한 행만 백틱으로 감싼 지정 이름을 두며, 6-2 행과 같은 규칙으로 판정합니다. 바꾸면 `check:fr-coverage` 파서를 같은 PR에서 고칩니다.

| ID | 지정 테스트 이름 | 계층·파일 | 실행 | 수동 |
|---|---|---|---|---|
| TR-SEC-01 | → FR-CONV-04, FR-AUTH-03 | 매 요청 세션·membership(접근 매트릭스) | — | — |
| TR-SEC-02 | `TR-SEC-02 비밀번호·세션·초대 표식 원문이 DB 모든 컬럼과 로그에 0건이다` | 통합 `apps/server/test/auth/secret-storage.int.test.ts`(로그 측면은 FR-OPS-03도 판정. R3.3: 표식에 봇 토큰 omsb_ 원문·VAPID 개인키 추가) | PR | — |
| TR-SEC-03 | → FR-AUTH-06 | CSRF header + Origin | — | — |
| TR-SEC-04 | → FR-AUTH-02, FR-AUTH-03 | revoke·비활성화 WS 전파 | — | — |
| TR-SEC-05 | → FR-MSG-01 | 안전한 입력 표시 | — | — |
| TR-SEC-06 | `TR-SEC-06 WS frame은 TRD 상한에서 처리되고 상한+1 바이트는 저장 없이 거절된다` | 통합 `apps/server/test/realtime/frame-limit.int.test.ts`(HTTP 본문 크기 경계는 FR-MSG-01 보조 `limits.int.test.ts`) | PR | — |
| TR-SEC-07 | → FR-OPS-01 | tailnet 전용 노출 | — | — |
| TR-SEC-08 | → FR-CLIENT-04 | 본문 지속 캐시 금지(+ 5-1 `check:no-persist-cache`) | — | — |
| TR-SEC-09 | → FR-OPS-03 | 개인정보 없는 계측(FR-OPS-03 보조 `metrics-allowlist.unit.test.ts`) | — | — |
| TR-SEC-10 | → FR-OPS-02 | 백업/복원 경계 | — | — |
| TR-SEC-11 | `TR-SEC-11 세션 쿠키는 HttpOnly·Secure·SameSite=Lax·Path=/이고 Domain 속성이 없으며 운영 설정에서 Secure를 끌 수 없다` | 통합 `apps/server/test/auth/cookie-attrs.int.test.ts`(Set-Cookie 단언, THREAT_MODEL NC-08) | PR | — |
| TR-SEC-12 | → FR-AUTH-06 | 로그인 제한(TRD §5-1 S1) | — | — |
| TR-SEC-13 | → FR-BOT-02 | 봇 토큰 경계(TRD §5-2) | — | — |
| TR-SEC-14 | → FR-OPS-05 | 첨부 형식 판정·응답 헤더(TRD §6-1). 문서·텍스트 계열은 FR-OPS-09(6-6, TRD §6-1-1 — 다운로드 헤더 보조 `document-headers.int.test.ts`) | — | — |
| TR-SEC-15 | → FR-CLIENT-05 | push payload 무본문·endpoint 허용목록(TRD §6-2) | — | — |

### 6-4. FR-MSG-08 이벤트 순서 사례 (지정 테스트가 모두 포함)

입력 처리 우선순위와 각 사례의 기대 동작은 **정본: 디자인 레퍼런스 §7-4**입니다. 테스트는 아래 순서를 jsdom 이벤트로 재현하고, 기대값은 정본 규칙에서 가져옵니다.

1. `keydown Enter` + `isComposing=true` → 전송 0.
2. `keydown Enter` + `keyCode=229` → 전송 0.
3. **`compositionend` 직후 같은 틱의 `keydown Enter`(`isComposing=false`)** → 전송 0, 그 다음 독립 Enter → 전송 1(Fable D-2: Safari 실패 경로).
4. 조합 확정 후 시간이 지난 독립 Enter는 버리지 않음 → 전송 1.
5. 조합 중 `Shift+Enter`, 마우스로 조합 확정 후 Enter, 연속 입력, 전송 응답 대기 중 새 조합 시작 → 정본 우선순위대로(입력 훼손 0, 대기 중 초안 보존).
6. 멘션 후보가 열린 상태의 Enter → 정본 우선순위대로(후보 선택과 전송이 동시에 일어나지 않음).

### 6-5. FR-SYNC-01 측정 방법 (SOL-V3)

PRD:89는 "DB 저장 → 다른 기기 **표시**"를 요구합니다. 수신 시각만으로는 통과를 주장하지 않습니다.

- **(a) 프로토콜 지연:** `perf/latency.perf.ts`가 20연결·5msg/s·10분 부하를 만들고, 같은 맥에서 돌므로 서버와 같은 시계로 커밋(`created_at`) → Node 클라이언트 수신 지연 p50/p95를 기록합니다.
- **(b) 표시 지연(같은 시계):** 부하 중 같은 맥의 실제 브라우저 1개(ego-browser)를 관측 기기로 붙입니다. 웹 클라이언트는 측정 빌드에서만 `message.created` 수신 후 해당 항목이 DOM에 그려진 시점(`requestAnimationFrame` 이후)과 메시지 `created_at`의 차이를 **메모리 히스토그램**에만 누적합니다. 서버와 브라우저가 같은 맥이라 시계가 같습니다. 판정은 이 (b) p95 ≤ 1000ms입니다.
- **개인정보:** 상관에 쓰는 메시지 ID는 메모리에서만 쓰고 디스크·로그·계측에 남기지 않습니다. 결과로는 구간값·p50/p95·표본 수만 남깁니다(PRD §10, PRD:171).
- **휴대폰:** 시계가 달라 (b)를 같은 방식으로 재지 않습니다. iPhone은 (a)와 QA 체감 기록만 남기고, (a) p95 + 맥 (b)의 렌더 구간 p95를 더한 값은 **추정치**로만 표기합니다(두 p95의 합은 전체 p95의 보장값이 아님).

### 6-6. P1 선택 FR 매핑 (단계 P2 v1, G2 입력)

단계 P2 v1에서 고른 P1 FR의 지정 테스트 표입니다(BOT_CHANNEL_SPEC §7-3·§10-1 Q7 ★, 2026-11-10 영환님 결정). 6-2는 PRD P0 집합과 양방향으로 같아야 하므로(`tools/check-fr-coverage.ts`) P1 FR 행은 6-2에 넣지 않고 이 절에 둡니다. 기존 6-4·6-5 절 번호는 다른 문서가 참조하므로 바꾸지 않고 이 절을 6-6으로 둡니다.

**표 형식 계약:** 6-2와 같은 6열(FR / 지정 테스트 이름 / 계층·파일 / 실행 / 필수 보조 증거 / 수동) 머리와 같은 셀 규칙을 씁니다. 현재 `check:fr-coverage`는 이 절을 읽지 않습니다. 이 절을 "선택된 P1 FR" 집합으로 읽는 체커 확장과 자체 테스트는 구현 레인(L1)이 같은 PR에서 합니다. 이름을 다듬으면 이 표와 테스트 제목을 같은 PR에서 맞춥니다.

| FR | 지정 테스트 이름 | 계층·파일 | 실행 | 필수 보조 증거 | 수동 |
|---|---|---|---|---|---|
| FR-BOT-08 | `FR-BOT-08 owner만 참여 중인 공개 채널에 활성 봇을 추가·제거하고 일반 멤버·비참여자·DM·사람 대상 요청은 거부되며 제거 후 봇 이력·쓰기는 404이고 기존 구독은 끊긴다` | 통합 `apps/server/test/bots/bot-channel-membership.int.test.ts` | PR | 통합 `apps/server/test/conversations/access-matrix.int.test.ts`: 새 라우트 2개 × {owner, 일반 멤버, 비참여자, 봇 토큰} | — |
| FR-MSG-11 | `FR-MSG-11 추가·멱등 재추가·제거·멱등 재제거, 집계 정렬·count·user_ids, 이벤트는 커밋 후 변경 1건당 1회, edited_at 불변` | 통합 `apps/server/test/messages/reactions.int.test.ts` | PR | 같은 파일: 허용 밖 400·변형 선택자·404·삭제 메시지, 상한 409 `reaction_limit`, 동시 2회 행 1, sync catch-up·봇 excludeOps; 단위 `apps/server/test/messages/reactions.unit.test.ts`(봇 projection 필드 없음·정규화). 웹은 rx-web 레인 | — |
| FR-MSG-12 | `FR-MSG-12 저장·멱등 재저장·해제·멱등 재해제, 원문·답글 모두, saved.changed 이벤트는 변경 1건당 1회, conversation_changes·edited_at 불변` | 통합 `apps/server/test/messages/saved.int.test.ts` | PR | 같은 파일: CSRF 403·404(비참여·없는·삭제 메시지)·삭제 시 행 제거, 동시 2회 행 1, 상한 409 `saved_limit`, 키셋 페이지·동률·잘못된 cursor 400, 탈퇴·재가입·삭제 채널; 통합 `apps/server/test/messages/saved-ratelimit.int.test.ts`(429, 반응 버킷 분리)·`apps/server/test/messages/saved-isolation.int.test.ts`(unread·push·change log 불변)·`apps/server/test/bots/bot-saved.int.test.ts`(본인 두 연결만·봇 라우트 404); 단위 `apps/server/test/messages/saved.unit.test.ts`(cursor). 웹은 다음 레인 | — |
| FR-MSG-13 | `FR-MSG-13 음성 변환 — 허용 형식만 받아 로컬 엔진 텍스트를 돌려준다` | 통합 `apps/server/test/stt/stt.int.test.ts` | PR | 같은 파일(가짜 엔진): 비발화 빈 문자열·401·Origin 403·CSRF 403·413·503 unavailable·429·503 busy·504(ffmpeg·whisper)·500(stderr 미노출)·임시 디렉터리 0700·삭제·로그 무전사; 단위 `apps/server/test/stt/stt.unit.test.ts`(매직 판정표·인자 배열·정규화·가용성·게이트·속도 제한); 실엔진 테스트 stt-real.int(`STT_REAL=1`만, CI 제외 — 보조 증거 아님) | — |
| FR-MSG-13 | `FR-MSG-13 음성 입력 — 변환 텍스트를 캐럿 위치에 삽입한다` | 웹 컴포넌트 `apps/web/test/voice/composer-voice.test.tsx` | PR | — (같은 폴더 편집기·삽입 규칙·녹음기·지원 판정 테스트는 PR 게이트에서 함께 돈다. 보조 증거 지정 아님) | `QA-FR-MSG-13`(iPhone 홈 화면 PWA·macOS Safari·Chrome 실기: 시작·정지·삽입·권한 거부·무음) |
| FR-MSG-14 | `FR-MSG-14 안 읽은 대화별 그룹·오래된→최신·그룹당 20건, 읽음으로 표시는 보인 마지막 seq로 1회` | 웹 `apps/web/test/unreads/unreads-screen.test.tsx` | PR | 같은 파일: 스레드 행·부분 실패 재시도·실시간 추가/제거·compact 뒤로; 단위 `apps/web/test/unreads/unread-loader.test.ts`(동시 4·중복 0); 웹 `apps/web/test/unreads/unreads-data.test.ts`(listUnread·markReadUpTo) | — |
| FR-MSG-15 | `FR-MSG-15 끄기·멱등 재끄기·켜기·멱등 재켜기, 답글 ID 400, 끈 스레드 새 답글은 unread_threads·푸시 0이고 멘션 답글은 남는다` | 통합 `apps/server/test/messages/thread-mute.int.test.ts` | PR | 같은 파일: CSRF 403·미인증 401·404(비참여·없는·삭제 원문·삭제 채널)·원문 삭제 뒤 행 유지, 동시 2회 행 1·답글 0개 원문, 409 `thread_mute_limit`, 탈퇴·재가입·삭제 채널 ids 필터, 켠 뒤 원래 집계 복귀; 통합 `apps/server/test/push/thread-mute-push.int.test.ts`(브리핑·`[알림]` 끈 사람 0·안 끈 사람 1, 봇 결정 요청·멘션 유지, 최상위 원문 영향 0, payload 불변)·`apps/server/test/messages/thread-mute-isolation.int.test.ts`(change log·읽음·`thread_unread_targets`·다른 사용자 집계·이벤트·푸시 예약 불변, 봇 리스너 404)·`apps/server/test/messages/thread-mute-ratelimit.int.test.ts`(429, 저장·반응 버킷 분리, 404→429 순서)·`apps/server/test/ops/migrate-cli.int.test.ts`(0013 추가형); 단위 `apps/server/test/messages/thread-mute.unit.test.ts`·`apps/server/test/push/thread-mute-query.unit.test.ts`. 웹은 W-33 | — |
| FR-MSG-16 | `FR-MSG-16 알림 걸기·같은 시각 재요청 변화 0·시각 바꾸기는 지난 표시 해제·지우기, 시각 범위 밖 400, 원문·답글 모두` | 통합 `apps/server/test/messages/reminders.int.test.ts` | PR | 같은 파일: CSRF 403·미인증 401·404(비참여·없는·형식 밖 id·삭제 메시지·삭제 채널, 범위 밖 시각보다 404 먼저), 동시 2회 행 1, 409 `reminder_limit`(기존 행 시각 바꾸기 200), 목록 투영·정렬·필터(탈퇴·재가입·삭제·지난 알림), 저장과 독립; 통합 `apps/server/test/messages/reminder-scheduler.int.test.ts`(가짜 시계·가짜 sender: 1회 발송·두 번째 스캔 0, 동시 스캔 2개 중복 0, 잠긴 행 `SKIP LOCKED` 건너뛰기, 삭제 메시지·삭제 대화·탈퇴·비활성 → 0, 12시간 초과 → 0·`fired_at`, 읽은 메시지도 발송, 기동 즉시 1회, 스캔 쿼리 `statement_timeout`(테이블 잠금 → 57014·정지 resolve·notify 0), 실제 push 경로 `kind:"reminder"`·Topic 없음)·단위 `apps/server/test/messages/reminder-timer.unit.test.ts`(정지 신호: 판정 중 정지 → 남은 행 판정·notify 0)·`apps/server/test/messages/reminder-isolation.int.test.ts`(change log·읽음·unread·저장·반응·`edited_at`·이벤트·푸시 예약 불변, 봇 리스너 404, 다른 사용자 목록 0)·`apps/server/test/messages/reminder-ratelimit.int.test.ts`(429, 저장·반응·끄기 버킷 분리, 404·400 → 429 순서)·`apps/server/test/ops/migrate-cli.int.test.ts`(0014 추가형); 단위 `apps/server/test/push/reminder-push.unit.test.ts`(payload·키 집합, Topic 없음, 60초 묶음 간섭 0). 웹·SW는 W-35 | — |
| FR-CONV-06 | `FR-CONV-06 채널 삭제 권한 일반 멤버 403(DB 변화 0), 비멤버 404, DM 400, 없는 ID 404, owner 비멤버도 204, 두 번째 삭제 404` | 통합 `apps/server/test/conversations/channel-delete.int.test.ts` | PR | 통합 `apps/server/test/conversations/channel-delete-fix1.int.test.ts`(멤버십 종료·sync/봇/푸시 우회 차단·삭제 경쟁), 웹 `apps/web/test/layout/channel-delete.test.tsx`(describe `FR-CONV-06` 접두) | — |
| FR-CONV-07 | `FR-CONV-07 채널 배치·이동 교체·빼기(멱등), DM 400, 비멤버 대화 404, 폴더 삭제 시 배치 삭제, 나간 채널 제외·재참여 복원, 채널 삭제 시 배치 삭제` | 통합 `apps/server/test/conversations/sidebar-folders.int.test.ts` | PR | 같은 파일: 만들기·이름 바꾸기·접기·삭제·이름 중복(trim+대소문자) 409·잘못된 이름 400·남의·없는 폴더 404·position 재번호, 상한 409·상한 직전 동시 생성 2건 중 1건만 성공, 배치 총수 상한 409 `sidebar_folder_items_limit`·이동 교체 204, 폴더 안 순서(R3.38, DND-AC-22: 앵커 재배치·프레임 1회·폴더 밖·나간 채널 앵커 = 끝·다른 폴더 앵커 이동·구 코드 DEFAULT 0 중복 행 결정적 순서·동시 재배치 마지막 프레임 = 최신; 0019 백필은 `apps/server/test/ops/migrate-cli.int.test.ts`), `sidebar_folders.changed`는 본인 연결에만(다른 사용자·봇 연결 0)·봇 리스너 폴더 라우트 404. 웹은 sidebar-folders 웹 레인 — 웹 `it` 제목은 Designer UI 명세(`docs/07-ui-spec/`)의 FOLDER-AC-nn을 쓰며, 웹 파일을 이 칸에 올릴 때는 `check:fr-coverage` 웹 보조 제목 규칙(FR ID 접두)과 함께 맞춘다 | — |
| FR-BOT-09 | `FR-BOT-09 채널에 추가된 봇은 참여 이후 메시지만 이력·답글·snapshot·sync·WS replay·WS 실시간·첨부로 받고 참여 전 루트에 달린 새 답글과 루트 재전송도 받지 않으며 추가·제거 때 봇 연결에 멤버십 변화 프레임이 한 번 온다` | 통합 `apps/server/test/bots/bot-channel-scope.int.test.ts` | PR | 단위 `apps/server/test/bots/bots.unit.test.ts`: `/me` 대화 종류 projection | — |
| FR-BOT-10 | `FR-BOT-10 채널에서 owner가 봇을 멘션하면 봇이 받는 message.created의 mention_user_ids에 봇 ID가 있고 멘션 없는 글과 비참여 봇에는 없다` | 통합 `apps/server/test/bots/bot-channel-mention.int.test.ts` | PR | — | `QA-FR-BOT-10`(어댑터 pytest `integrations/hermes-plugin/tests/test_channel.py` BOT_CHANNEL_SPEC §5-9 케이스 1–8 결과 첨부 + 실기 채널 멘션 왕복 1회) |
| FR-BOT-11 | `FR-BOT-11 채널 헤더 봇 컨트롤은 owner에게만 보이고 봇을 추가하면 멘션 후보에 봇 배지와 함께 나타난다` | 컴포넌트 `apps/web/test/conv-bots/bot-channel-control.test.tsx` | PR | — | — |
| FR-OPS-09 | `FR-OPS-09 허용 문서 9종은 내용으로 판정해 저장하고 허용목록 밖·다중 형식 일치·암호화·확장자 불일치는 415로 저장되지 않는다` | 통합 `apps/server/test/attachments/documents.int.test.ts` | PR | 단위 `apps/server/test/attachments/doc-sniff.unit.test.ts`, `apps/server/test/attachments/doc-sniff-limits.unit.test.ts`, `apps/server/test/attachments/doc-macro.unit.test.ts`, `apps/server/test/attachments/filename-normalize.unit.test.ts`, 통합 `apps/server/test/attachments/document-limits.int.test.ts`, `apps/server/test/attachments/document-headers.int.test.ts`, 통합 `apps/server/test/attachments/text-types.int.test.ts`·`apps/server/test/db/attachment-text-types-migration.int.test.ts`(텍스트 계열 확장·0010), 컴포넌트 `apps/web/test/conversation/attachments/document-attachment.test.tsx`(텍스트 계열 7종·415 하위 코드 포함), `apps/web/test/conversation/attachments/file-types-ext.test.tsx` | `QA-FR-OPS-09` |
| FR-AUTH-04 | `FR-AUTH-04 본인 세션 목록은 거친 기기 라벨만 싣고 원격 로그아웃은 본인 세션만 폐기해 5초 안에 그 세션의 WS를 닫고 push 구독을 지우며 남의 세션과 없는 세션은 같은 404다` | 통합 `apps/server/test/auth/sessions-remote-logout.int.test.ts` | PR | 통합 `apps/server/test/conversations/access-matrix.int.test.ts`: `DELETE /api/sessions/{id}` × {본인, 다른 계정, 미인증}, 컴포넌트 `apps/web/test/sessions/session-list.test.tsx` | — |
| FR-OPS-10 | `FR-OPS-10 텍스트 계열은 앞 1MiB만 Range로 받아 textContent로만 표시하고 넘치면 일부만 표시이며 CSV는 행·열 상한 안에서 셀을 텍스트로만 그린다` | 웹 컴포넌트 `apps/web/test/conversation/attachments/text-preview.test.tsx` | PR | 단위 `apps/web/test/conversation/attachments/csv-parse.test.ts`(RFC 4180 따옴표·CRLF·빈 셀·BOM·행·열 상한), 같은 파일(Office·HWP 카드 진입 버튼 — S3·S4(R3.21), 상태 8종 `data-state`), 웹 `apps/web/test/ui/dialog-viewer.test.tsx`(Dialog 기본값 회귀 0), `check:no-persist-cache` | — |
| FR-OPS-10 | `FR-OPS-10 HTML 카드는 기본 「미리보기」 — /preview가 rendered면 /render sandbox iframe(허용 토큰 0·no-referrer·lazy·제목)을 붙이고 원문 바이트 요청은 0` | 웹 컴포넌트 `apps/web/test/conversation/attachments/html-preview.test.tsx` | PR | (R3.22 S5 — ADR-005 §7 D1 원안 복귀: R3.21의 「/preview 페이지 이미지만 받고(원문 바이트 요청 0·iframe 0)」 제목을 이 테스트로 교체) 같은 파일(정화 중 iframe 0·「원문」 전환 Range 1건·전환 중 늦은 `/preview` 응답 무시(REVIEW 3.13)·계약 불일치(HTML에 페이지 `ready`·문서에 `rendered`) 결과 미확인·만료 시 전환 숨김·`too_large` → 「원문」 기본·G-195 HTML 정화 안내), 통합 `apps/server/test/attachments/preview-html.int.test.ts`(아래 행), 통합 `apps/server/test/conversations/access-matrix.int.test.ts`(`/render` 자동 수집·비참여자·미인증·봇 토큰), 실측 `apps/server/test/attachments/preview-html-real.unit.test.ts`(`PREVIEW_REAL=1`만, CI 제외 — 보조 증거 아님: T-05 공격 표본), 실브라우저 T-06(ego-browser CDP — 6-8-3 S5) | — |
| FR-OPS-10 | `FR-OPS-10 HTML은 sanitize-html 작업 → rendered, /render는 같은 출처 iframe 요청에만 정화 바이트를 sandbox CSP·no-store·nosniff·no-referrer·DNS prefetch 끔으로 inline 응답한다` | 통합 `apps/server/test/attachments/preview-html.int.test.ts` | PR | (R3.22 S5) 같은 파일(`/render` 미인증 401·비참여 404·최상위·다른 출처·헤더 없음 404·비 HTML 404·오류 응답도 sandbox CSP, S4 HTML PNG 잔여 행 미사용·`/preview/pages` HTML 404, 정화 실패 `conversion_failed` 캐시, 메시지 삭제 때 정화 결과 함께 삭제, 킬 스위치 503, `too_large` 비저장), 단위 `apps/server/test/attachments/preview-html-output.unit.test.ts`(정화 출력 판정 — 항목·`info` 형식·UTF-8·`PREVIEW_HTML_OUTPUT_MAX_BYTES` 경계, 정화기 상수·호출 정본 대조), 통합 `apps/server/test/ops/migrate-cli.int.test.ts`(0016 추가형) | — |
| FR-OPS-10 | `FR-OPS-10 PDF 미리보기는 첫 요청에 202 이후 ready와 페이지 목록을 돌려주고 페이지 상한 초과는 truncated이며 암호 PDF는 encrypted로 캐시된다` | 통합 `apps/server/test/attachments/preview.int.test.ts` | PR | 같은 파일(Docker 불가 — 존재하지 않는 docker 경로 → 503 `preview_unavailable`·캐시 0·다운로드 불변), 가용성 재확인(TRD R3.54) 통합 `apps/server/test/attachments/preview-reprobe.int.test.ts`·단위 `apps/server/test/attachments/preview-reprobe.unit.test.ts`, 단위 `apps/server/test/attachments/preview-worker.unit.test.ts`(T-01 인자 스냅샷·금지 플래그 0·digest, T-02 env allowlist·절대 경로·bind 경로 검사, T-03 출력 불신·stdout 상한 kill, T-04 Pages 클램프·IHDR, 성공 판정·마감 kill·임시 디렉터리 0700·정리); 실변환 테스트 preview-real.unit(`PREVIEW_REAL=1`만, CI 제외 — 보조 증거 아님) | — |
| FR-OPS-10 | `FR-OPS-10 미리보기는 대기열 초과 503 preview_busy·마감 504 preview_timeout을 캐시하지 않고 원본 만료·메시지 삭제 때 같은 문장·트랜잭션에서 지워지며 변환 중 삭제된 원본의 결과는 저장되지 않는다` | 통합 `apps/server/test/attachments/preview-lifecycle.int.test.ts` | PR | 같은 파일(T-07 첨부 다운로드·페이지 PNG CSP `frame-ancestors 'none'`·전역 CSP 회귀 — R3.22: `/render`는 S5에서 등록, 그 헤더는 `apps/server/test/attachments/preview-html.int.test.ts`), 단위 `apps/server/test/attachments/preview-gate.unit.test.ts`(T-09 가짜 시계: 대기 상한 기억 0·실행 마감 10분·사용자당 상한·합류·kill 무응답 슬롯 반환), 통합 `apps/server/test/ops/migrate-cli.int.test.ts`(0015 추가형)·`apps/server/test/conversations/access-matrix.int.test.ts`(T-10 새 라우트 자동 수집 — R3.22: `/render` 포함 3개·봇 리스너 0), `tools/test/eslint-boundaries.test.ts`(`child_process` 래칫) | — |
| FR-OPS-10 | `FR-OPS-10 Office 문서는 매크로를 실행하지 않고 PNG 페이지로 변환되며 has_macros 문서도 미리보기에 매크로 표지가 붙는다` | 통합 `apps/server/test/attachments/preview-office.int.test.ts`(가짜 변환기) | PR | 같은 파일(판정 MIME 9종 → 고정 필터 `docx`·`docm`·`doc`·`xlsx`·`xlsm`·`xls`·`pptx`·`pptm`·`ppt`·ready·페이지 200·매크로 문서 `has_macros` 유지 — R3.21: 같은 파일 S4 it이 HWP·HWPX·HTML → `hwp`·`hwpx`·`html`, 그 밖 텍스트 `unsupported` — R3.22: HTML은 `sanitize-html`(`apps/server/test/attachments/preview-html.int.test.ts`), 고정 필터 `html`은 폐기), 단위 `apps/server/test/attachments/preview-worker.unit.test.ts`(`PREVIEW_FILTERS` = `preview.sh` 화이트리스트, 목록 밖 필터 실행 0), 웹 `apps/web/test/conversation/attachments/pdf-preview.test.tsx`(Office 매크로 문서 뷰어 머리 「매크로 포함」·UI-PV-1 `PREVIEW_PAGE_MIMES` = 문서 MIME 전부(R3.21 S4))·`apps/web/test/conversation/attachments/text-preview.test.tsx`(Office·HWP 카드 버튼 있음). 실변환 `apps/server/test/attachments/preview-office-real.unit.test.ts`(`PREVIEW_REAL=1`만, CI 제외 — 보조 증거 아님: T-08 ① 열기 이벤트 Basic 매크로 변환 표식 0·③ 위험 사용자 프로필 열기 표식 0·대조 이미지 실행, 외부 링크·폭탄·암호·형식별 표). T-08 ② VBA 게이트: xlsm·docm 변환·위험 프로필 열기 표식 0, Calc ods 모듈 `Rem` 주석, docm odt 유효 zip·Basic 0 / 「대조」 it(`PREVIEW_CONTROL_IMAGE` 없으면 skipped): xlsm 실행·docm odt Basic 적재(docm 이벤트 실행 대조는 needs_validation) — pptm·OLE 바이너리 VBA는 잔여(ADR-005 §7 Q7) | — |
| FR-OPS-10 | `FR-OPS-10 한글 문서는 H2Orestart 확장으로 PNG 페이지로 변환되고 변환 실패는 conversion_failed로 원본 받기만 남는다` | 통합 `apps/server/test/attachments/preview-hwp.int.test.ts`(가짜 변환기) | PR | (R3.21 S4 — 6-8-3 S4 제목 그대로 이관) 같은 파일(판정 MIME `application/x-hwp`·`application/hwp+zip` → 고정 필터 `hwp`·`hwpx`·ready·페이지 200, 변환 실패 `conversion_failed` 캐시·재조회 변환 0·페이지 404·원본 다운로드 200), 통합 `apps/server/test/attachments/preview-office.int.test.ts` S4 it(HWP·HWPX 필터 — R3.22: HTML은 `sanitize-html`), 단위 `apps/server/test/attachments/preview-worker.unit.test.ts`(`PREVIEW_FILTERS` = `preview.sh` case 목록), 웹 `apps/web/test/conversation/attachments/pdf-preview.test.tsx`(UI-PV-1 HWP 카드 버튼)·`apps/web/test/conversation/attachments/html-preview.test.tsx`(G-195 한글 안내). 실변환 `apps/server/test/attachments/preview-hwp-html-real.unit.test.ts`(`PREVIEW_REAL=1`만, CI 제외 — 보조 증거 아님: HWPX 생성·HWP 5.x 공개 표본 ready, 암호·잘린 파일 `conversion_failed`, 메모리 피크, Java 스크립트 경로). **T-11** `ADD --checksum` 한 자리만 바꾼 Dockerfile 빌드가 ADD 단계 `digest mismatch`로 실패(docprev-s4 실측) | — |
| FR-OPS-10 | `FR-OPS-10 PDF 카드만 미리보기 버튼이 있고 202는 Retry-After 간격으로 재조회해 ready면 페이지 이미지를 지연 로드하며 닫으면 재조회를 멈춘다` | 웹 컴포넌트 `apps/web/test/conversation/attachments/pdf-preview.test.tsx` | PR | 같은 파일(UI-PV-1 웹 대상 목록 `PREVIEW_PAGE_MIMES`·UI-PV-7 지연 로드 요청 수·UI-PV-8 페이지 n/N·UI-PV-9 truncated·쪽 실패·UI-PV-10 낭독·UI-PV-11 unavailable·expired·UI-PV-12 busy 다시 시도·UI-PV-13 429 `preview_quota_exceeded`·503·504 매핑 표(`PREVIEW_ERROR_CODES` 전부)·UI-PV-14 늦은 응답·닫힘 뒤 재조회 0·재조회 중단 335초·SW `/api` bypass), 웹 `apps/web/test/conversation/attachments/text-preview.test.tsx`(상태 8종 `data-state`, HWP 카드 진입 0). 제목의 「PDF 카드만」은 S2 시점 문구로 fr-coverage 고정 제목이라 그대로 두며, S3부터는 Office 카드도 미리보기 버튼이 있다(Office 행) | — |
| FR-OPS-06 | `FR-OPS-06 SEARCH-SRV-01 비참여 채널·남의 DM 0건, 탈퇴하면 탈퇴 전 메시지도 0건, 재참여하면 다시 보인다, 스레드 답글 포함` | 통합 `apps/server/test/search/search-access.int.test.ts` | PR | 같은 파일(삭제 메시지·삭제 대화 0건, 수정 본문만); 통합 `apps/server/test/search/search-ko.int.test.ts`(한국어 합성 질의 세트·와일드카드 리터럴·정렬·커서·400·total 상한)·`apps/server/test/search/search-limits.int.test.ts`(429 `Retry-After`·401→400→429·봇 리스너 404·로그 카나리아 0건)·`apps/server/test/conversations/access-matrix.int.test.ts`(새 `account` 라우트 자동 수집); 단위 `apps/server/test/search/search-matches.unit.test.ts`(matches 오프셋·cursor·LIKE 이스케이프); 2단계 필터(R3.41) 통합 `apps/server/test/search/search-filters.int.test.ts`·단위 `apps/server/test/search/search-filters.unit.test.ts`·shared `packages/shared/test/search.test.ts`(SEARCH3-SRV-01–14). 성능 search-perf.int(`SEARCH_PERF=1`만, CI 제외 — 보조 증거 아님). 웹은 search 웹 레인(SEARCH-AC-nn) | — |
| FR-BOT-12 | `FR-BOT-12 STBOARD-S-01 PUT 200 + owner GET에만 보인다` | 통합 `apps/server/test/status-board/status-board.int.test.ts` | PR | 같은 파일 STBOARD-S-02–14·`apps/server/test/status-board/status-board-race.int.test.ts` S-15–16(6-10-2: 다른 사람 빈 목록, 봇 아닌 토큰·사람 세션 PUT 불가, 스키마 400·51개 400·413, link 봇 미참여 400 = 없는 uuid, 429 + Retry-After, 내용 불변 revision·프레임 0·updated_at 갱신, 내용 변경 프레임 1회·owner 사람 연결만, DELETE 204 멱등·board null 프레임, 봇 비활성·삭제 후 제외, 로그 label 0, 판정 순서, 푸시·sync·conversation_changes 불변, NUL·짝 없는 서로게이트 400, 비활성화 경합 401, PUT·DELETE 겹침 프레임 순서); 통합 `apps/server/test/status-board/status-board-focus.int.test.ts`·단위 `apps/server/test/status-board/focus.unit.test.ts`(「Orca에서 보기」 SBFOCUS-AC-01–11, 6-10-5); 통합 `apps/server/test/conversations/access-matrix.int.test.ts`(새 `account` 라우트 자동 수집). 웹은 stboard 웹 레인(화면 테스트 ID는 Designer UI 명세 `docs/07-ui-spec/`) | — |

- FR-BOT-03 지정 테스트(6-2)는 바꾸지 않습니다.


### 6-7. 3단계 후보 테스트 목록·마이그레이션 초안 (msg-next-spec 제안, 2026-12-06)

6-6 표에 넣지 않은 이유: 6-6은 `check:fr-coverage`가 읽는 표이고 지정 테스트가 없으면 판정 모드에서 새 실패가 된다. 각 구현 레인이 테스트와 **같은 PR에서** 아래 지정 테스트 이름으로 6-6 행을 추가한다(6-6 표 형식 계약). 아래 SQL은 설계 초안이며 마이그레이션 파일은 승인 후 구현 레인이 만든다(이 레인은 파일 0).

#### 6-7-1. 3a 스레드 알림 끄기 (FR-MSG-15, TRD R3.16 — 서버는 6-6 행으로 이관, 2026-12-06)

마이그레이션 초안 `0013_thread_mutes.sql`(추가형, 기존 테이블 변경·백필 0):

```sql
-- 0013: 스레드 알림 끄기(FR-MSG-15, TRD R3.16). 사용자 개인 상태 — conversation_changes 미기록.
CREATE TABLE thread_mutes (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  root_message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  muted_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, root_message_id)
);
CREATE INDEX thread_mutes_user_muted_idx ON thread_mutes (user_id, muted_at DESC);
-- 푸시 대상 질의의 NOT EXISTS(root_message_id, user_id) 조회는 PK 순서가 반대라
-- 아래 인덱스로 받는다(행 수 ≤ 사용자 수 × 1000).
CREATE INDEX thread_mutes_root_idx ON thread_mutes (root_message_id, user_id);
```

| 지정 테스트 이름(6-6 행 후보) | 계층·파일 | 보조 |
|---|---|---|
| `FR-MSG-15 끄기·멱등 재끄기·켜기·멱등 재켜기, 답글 ID 400, 끈 스레드 새 답글은 unread_threads·푸시 0이고 멘션 답글은 남는다` | 통합 `apps/server/test/messages/thread-mute.int.test.ts` | 같은 파일: CSRF 403·404(비참여·없는·삭제 원문·삭제 채널), 동시 2회 행 1, 409 `thread_mute_limit`, 탈퇴·재가입·삭제 채널 ids 필터, 켠 뒤 원래 집계 복귀 |
| (보조) 푸시 필터 | 통합 `apps/server/test/push/thread-mute-push.int.test.ts` | 브리핑 스레드(봇 원문, `everyone`) 답글 → 끈 사람 0·안 끈 사람 1, 봇 결정 요청 답글 → 끈 사람도 1, 멘션 답글 → 1, 최상위 원문 영향 0 |
| (보조) 격리 | 통합 `apps/server/test/messages/thread-mute-isolation.int.test.ts` | `conversation_changes`·읽음 위치·`thread_unread_targets` 행 수 불변, 다른 사용자 `unread_threads` 불변, 봇 리스너 라우트 404 |
| (보조) 상한 | 통합 `apps/server/test/messages/thread-mute-ratelimit.int.test.ts` | 429, 저장·반응 버킷과 분리 |
| 웹(W-33 구현 2026-12-07) | 컴포넌트 `apps/web/test/thread/thread-mute.test.tsx` | TMUTE-AC-01–09(UI_STATES §2-19-8, 각 `it` 제목에 ID), 데이터 계층 `apps/web/test/thread/thread-mute-data.test.ts`(재조회 요청 수·늦은 응답 버림·실패 조용히·계약 위반 → 미확인). AC-10은 ego-browser QA |

레인 분할(★): 서버 1(W-32) → 웹 1(W-33). 웹은 shared 스키마만 먼저 받으면 병렬 가능하나 같은 `ThreadPanel`·`MessageItem`을 건드리는 다른 레인과 겹치지 않게 순차 권장.

#### 6-7-2. 3b 나중에 알림 (FR-MSG-16, TRD R3.17 — 서버는 6-6 행으로 이관, 2026-12-07)

마이그레이션 초안 `0014_message_reminders.sql`(추가형, 기존 테이블 변경·백필 0):

```sql
-- 0014: 나중에 알림(FR-MSG-16, TRD R3.17). 사용자 개인 상태 — conversation_changes 미기록.
CREATE TABLE message_reminders (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  remind_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  fired_at timestamptz,
  PRIMARY KEY (user_id, message_id)
);
-- 스케줄러 선점 스캔(due = fired_at IS NULL AND remind_at <= now)
CREATE INDEX message_reminders_due_idx ON message_reminders (remind_at) WHERE fired_at IS NULL;
-- 목록(사용자별 remind_at 오름차순)
CREATE INDEX message_reminders_user_idx ON message_reminders (user_id, remind_at, message_id);
```

| 지정 테스트 이름(6-6 행 후보) | 계층·파일 | 보조 |
|---|---|---|
| `FR-MSG-16 알림 걸기·같은 시각 재요청 변화 0·시각 바꾸기는 지난 표시 해제·지우기, 시각 범위 밖 400, 원문·답글 모두` | 통합 `apps/server/test/messages/reminders.int.test.ts` | 같은 파일: CSRF 403·404(비참여·없는·삭제 메시지·삭제 채널), 동시 2회 행 1, 409 `reminder_limit`, 목록 정렬·필터(탈퇴·재가입·삭제), 저장과 독립 |
| (보조) 스케줄러 | 통합 `apps/server/test/messages/reminder-scheduler.int.test.ts` | 가짜 시계·가짜 sender: 기한 도래 1회 발송·두 번째 스캔 0(최대 1회), 동시 스캔 2개(`SKIP LOCKED`) 중복 0, 삭제 메시지·삭제 대화·탈퇴 → 푸시 0, 12시간 초과 지연 → 푸시 0·`fired_at` 기록, 읽은 메시지도 발송, 기동 즉시 1회 스캔 |
| (보조) 푸시 경로 | 단위 `apps/server/test/push/reminder-push.unit.test.ts` | payload `kind:"reminder"`·키 집합, `Topic` 없음, 같은 대화 메시지 알림의 60초 묶음과 서로 간섭 0 |
| (보조) 격리 | 통합 `apps/server/test/messages/reminder-isolation.int.test.ts` | `conversation_changes`·unread·저장·반응 불변, 봇 라우트 404, 다른 사용자 목록 0 |
| 웹(W-35 구현 2026-12-07) | 컴포넌트 `apps/web/test/reminders/reminders.test.tsx`, SW 단위 `apps/web/test/pwa/push-notify-reminder.test.ts` | REMIND-AC-01–11(UI_STATES §2-20-9, 각 `it` 제목에 ID), 시각 계산 단위 `apps/web/test/reminders/reminder-time.test.ts`(TZ Asia/Seoul 고정), 데이터 계층 `apps/web/test/reminders/reminders-data.test.ts`(재조회 요청 수·공유·조회별 오버레이 병합·계약 위반 → 미확인), SW: `kind:"reminder"` 제목·`tag`·옛 키 집합 유지. AC-12는 ego-browser·실기 QA |
| 웹(stboard-web1 구현 2026-12-13) | 컴포넌트 `apps/web/test/status-board/status-board-sidebar.test.tsx`·`status-board-screen.test.tsx`·셸 통합 `status-board-shell.test.tsx` | STBOARD-AC-01·02·04–16 `[1]`(UI_STATES §2-24-13, 각 `it` 제목에 ID), 데이터 계층 `apps/web/test/status-board/status-boards-data.test.ts`(revision 규칙·null 뒤 revision 폐기·GET 시작 뒤 프레임 온 봇 응답 버림·진행 중 GET 공유·계약 위반·WS 프레임 safeParse·resume 재동기화). REMIND-AC-06 순서는 상태판 0개 조건(`reminders.test.tsx`). AC-03·17·18·19는 ego-browser, AC-20은 `check:no-persist-cache` |
| 웹(stboard-web2 구현 2026-12-13) | 셸 통합 `apps/web/test/status-board/status-board-layer.test.tsx`·낭독기 `status-board-announcer.test.tsx`·STF2 `status-board-focus.test.tsx` | STBOARD-AC-21–24·26–28·30 `[2]`(UI_STATES §2-24-20, 각 `it` 제목에 ID — 자리·접힘 텍스트, 렌더 0 조건, 펼침·Esc·접기·바깥 클릭·전체 보기, 세션 숨김·alert 0→≥1 재표시, Tab 순서, all_done·마지막 상태판 삭제·패널 STF3 포커스, 단일 낭독기(AppShell 한 곳·「/status 보임 ∥ 레이어 펼침」), 끊김 글리프), AC-15 낭독 묶음(훅), AC-14 STF2(같은 group 다음 → 이전 → h2 → h1), resume 새 요청(`status-boards-data.test.ts`). AC-25·29·30 높이는 ego-browser, AC-24 저장 0은 `check:no-persist-cache` |

레인 분할(★): 서버 1(W-34) → 웹 1(W-35). 서버는 W-32와 같은 `push` 모듈을 고치므로 3a 병합 뒤 시작. 배포는 웹(SW) 먼저, 서버 나중.

### 6-8. 첨부 미리보기 설계·테스트 목록 (docprev-adr 설계 → 2026-12-09 채택·실측 반영 R3.14, ADR-005·TRD §6-1-2·PRD FR-OPS-10)

6-6에 넣지 않은 이유는 6-7과 같다: 6-6은 `check:fr-coverage`가 읽는 표라 지정 테스트 없이 행을 넣으면 판정 모드에서 새 실패가 된다. 각 구현 레인이 테스트와 **같은 PR에서** 아래 이름으로 6-6 행을 추가한다. ADR-005 채택(2026-12-09)으로 B10·2-4·WBS를 개정했다(6-8-4).

#### 6-8-1. 모듈 구성 (서버 `modules/attachments/` 안 — B10 유지)

| 파일 | 책임 | 경계 |
|---|---|---|
| `preview-routes.ts`(S2) | `GET /api/attachments/{id}/preview`·`/preview/pages/{n}` 등록(메인 리스너만), `access: attachment` 메타, 라우트 onSend CSP(`ATTACHMENT_CSP`). (R3.21) `/render`·`RENDER_CSP`는 폐기·미구현 → (R3.22 S5, ADR-005 §7 D1 원안 복귀) `GET /api/attachments/{id}/render` 등록 — 라우트 onSend `RENDER_CSP`(`sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'`)·`nosniff`·`no-store`·`no-referrer`·`X-DNS-Prefetch-Control: off`, 접근 판정 뒤 Fetch Metadata(`iframe`·`same-origin`) 아니면 404 | 봇 리스너 등록 0. 레지스트리 테스트가 새 라우트를 자동 수집(R3.22: `/render` 포함 3개 → R3.23: `POST /preview/snapshot` 포함 4개 — 서비스 `snapshot()`, 게이트 키 `<id>:snap`) |
| `preview-service.ts` | 상태 판정(캐시 조회 → 대상 형식 판정 → 작업 합류/대기열 투입), 202·503·504 매핑, 결과 저장 전 원본 생존 재확인 | 접근은 기존 `resolveAccess` → `assertAccess(read)` 하나 |
| `preview-worker.ts` | 변환 워커: 임시 디렉터리 0700·`in.bin` 0600 작성, `spawn(PREVIEW_DOCKER_BIN, 고정 인자(`--name <무작위 hex>` 포함), {shell:false, env: allowlist})`, 실행 마감 35초(호스트 타이머, 슬롯 획득부터 기동 포함) → `docker kill`, +20초 무응답이어도 슬롯 반환, 컨테이너 안 `timeout -s KILL` 30초 보조, 출력 = `tar` stdout(`PREVIEW_OUTPUT_MAX_BYTES` 상한)을 메모리에서 읽어 일반 파일·`^p-\d{1,2}\.png$`·개수·크기·PNG 서명·IHDR 검사(위반 시 작업 전체 `conversion_failed`), 성공 판정 = PDF 존재 + 컨테이너 안 `pdfinfo` Pages>0(soffice rc 무시, Pages 클램프·`page_count` = 받은 PNG 수), stderr 상한, `finally` 정리, 시작 시 잔여 정리 | 사용자 입력이 인자·경로에 들어가지 않음. 호스트 쓰기 bind 0. STT `runner.ts` 패턴(단 env PATH로 docker를 찾지 않음 — 절대 경로 상수). TRD §6-1-2 (3) R3.20 |
| `preview-gate.ts`(또는 공용 게이트) | 전역 슬롯 1 + 대기열 5 + 사용자당 2(`PREVIEW_QUEUE_MAX_PER_USER`, 같은 첨부 합류 제외) + 대기 상한 275초(초과는 기억 0) + AbortSignal(실행 마감 — 실행 마감 종료만 10분 기억) | STT `createSttGate`를 범용 게이트로 추출해 재사용할지 구현 레인이 판단(추출 시 STT 테스트 회귀 0) |
| `preview-repo.ts` | `attachment_previews`·`attachment_preview_pages` 읽기·쓰기, (R3.22 S5) `attachment_html_renders`(마이그레이션 `0016`) 읽기·쓰기 — HTML은 이 테이블만 | 다른 모듈 import 금지(B1) |
| `repo.ts`(기존 수정) | `retain` 만료 CTE·안전망 단계와 `purgeMessageBlobsInTx`에 미리보기 삭제 추가(R3.22: 정화 HTML `attachment_html_renders` 포함) | 원본 바이트 삭제와 같은 문장/트랜잭션 |
| 웹 `features/conversation/attachments/`(파일 목록 UI_STATES §2-21-8) | 미리보기 뷰(PNG 페이지 목록·텍스트 `<pre>`(HTML 「원문」 포함)·CSV 표·(R3.22 S5) 정화 HTML `sandbox=""` iframe(`/render`, `rendered` 뒤에만) — HTML 뷰어는 「미리보기」·「원문」 전환, `PREVIEW_HTML_MAX_BYTES` 초과면 「원문」 기본)·202 재조회(`createLatestRequests`로 늦은 응답 무시, REVIEW 3.13)·「일부만 표시」·매크로 표지 | 바이트는 메모리만(B7). 화면 명세는 `docs/07-ui-spec/`(Designer 레인) 확정 후 |
| shared `attachments.ts`(추가) | `PREVIEW_*` 상수·`attachmentPreviewResponseSchema` | B5 단일 정의 |
| `eslint.config.js`(S2 구현 항목, SEC F-07) | `child_process` 사용 위치 래칫: `no-restricted-imports`로 `node:child_process`·`child_process`를 `apps/server/src/modules/stt/runner.ts`·`apps/server/src/modules/attachments/preview-worker.ts` 밖에서 금지(동적 `import()`도 같은 규칙) | 새 호출 위치는 규칙 실패. 규칙이 과거 위반을 잡는지 eslint 경계 테스트로 증명 |

#### 6-8-2. 단계 분할 (ADR-002 §5-6 — 단계별 서버 계약 축 1개)

| 단계 | 범위 | 계약 축(1개) | 선행 | 종료 조건(요지) |
|---|---|---|---|---|
| **S1** 텍스트·CSV·HTML 원문 | 웹 텍스트·CSV 뷰, HTML도 원문 텍스트(R3.16, ADR-005 §7 D1 — iframe 0) | 웹 뷰만(서버 계약 변경 0). DB 변경 0 | ADR-005 채택, UI 명세 | 아래 S1 테스트, ego-browser 1280·390 확인 |
| **S2** 변환 파이프라인 + PDF | `/preview`·`/preview/pages/{n}`(R3.21: R3.16에서 S1 → S2로 옮긴 「HTML 정화 렌더 — `/render`·S6-1 CSP 예외」는 폐기·미구현, HTML 렌더는 S4), 마이그레이션 ★`0015`, 워커·게이트·저장·삭제 결합, 변환 이미지(poppler만) | `/preview` 계약 + 테이블 2개 | S1(스파이크 완료 — docprev-spike 2026-12-09, 값 TRD §6-1-2 (4)) | S2 테스트, TRD §6-1-2 (4) 실측값 적용 |
| **S3** Office | 변환 이미지에 LibreOffice·글꼴 추가, 형식 판정 확장(서비스 내부) | 변환 이미지(API·DB 불변) | S2, 최종 설정 배치(공유 계층 finalized)로 매크로 스파이크 재실행 통과, LibreOffice 7.4.7 고정 | S3 테스트 |
| **S4** HWP + HTML 렌더 | **H2Orestart 0.9.0 + JRE 활성**(이미지 디스크 1.25 GB / 콘텐츠 353 MB, GPL-3.0 의무 범위 확인 필요) — S4 = 「H2Orestart 활성」. (R3.21, ADR-005 §7 D1 개정 ★) HTML도 같은 격리 파이프라인 PNG(고정 필터 `html`, `--infilter="HTML (StarWriter)"`·`pdf:writer_pdf_Export`) + 웹 「미리보기」·「원문」 전환 — **(R3.22) HTML PNG 렌더는 폐기**(현대 CSS 깨짐, S5로 대체) | 변환 이미지·대상 형식 목록(API·DB 불변, 마이그레이션 0 — `0015` 그대로) | S3, `.oxt` sha256 고정·업스트림 일치 확인(완료 2026-12-10) | S4 테스트, TRD §6-1-2 (12) 실측(Office 회귀·HTML(폐기 기록)·JRE 스크립트 제공자·HWP `Scripts`) |
| **S5** HTML 정화 렌더(R3.22, ADR-005 §7 D1 원안 복귀·r2) | 격리 컨테이너 python3.11 허용 목록 정화기(svg 안전 부분집합·조각 참조) → `attachment_html_renders` → `/render` sandbox CSP + 웹 `sandbox=""` iframe, 입력 상한 `PREVIEW_HTML_MAX_BYTES` 8 MiB(`too_large`)·출력 16 MiB, 「원문」 전환 유지 | `/preview` `rendered`·`too_large` + `/render` + 테이블 1개(마이그레이션 ★`0016` 추가형) + 변환 이미지 python3.11 계층(`:s5`) | S4, 영환님 결정(2026-12-10 「2」) | S5 테스트(아래 6-8-3), T-05·T-06 실측(REPORT) |
| **단계 S6** 좁은 화면 HTML 스냅샷(R3.23, ADR-005 §7 D1-a — docprev-snap-impl) | 본문 폭 < 1280에서만 「전체 보기」 = 저장된 정화 HTML → 격리 컨테이너 헤드리스 Chromium `--print-to-pdf`(`--no-sandbox`·CSP meta 주입·정화기 접두 검사 exit 65) → `pdftoppm` 2병렬 → PNG 1920×2700(DPR 1.5 — docprev-sharp R3.24, 이전 1138×1600; TRD §6-1-2 (8)·`PREVIEW_SNAPSHOT_MAX_EDGE_PX`). 웹 「보기 크기」 = 「실제 크기」(기본)/「전체 보기」(`PreviewPages` 재사용), 「화면 맞춤」(transform) 삭제. **이미지 구성:** S5 + `chromium`·`chromium-common` `156.0.8078.129-1~deb12u1`(bookworm-security, 리비전 고정, `chromium-sandbox` 미설치), 고정 태그 `:s6`, 로컬 실측 `ohmyslack-docconv:s6-sharp-dev` digest `sha256:fc14320245abae3d9a9d905af55306901331c68d0d9d9651014544d509c19ad1`(`PREVIEW_IMAGE_DIGEST` — docprev-sharp `preview.sh` 변경으로 재빌드, 이전 `:s6-dev` `sha256:ff60bdf0…`; 운영 호스트 첫 빌드가 다르면 기존 교체 절차), 크기 `docker image inspect .Size` 2,182,658,693 B(S5 1,284,007,763 B 대비 +898,650,930 B ≈ +0.90 GB) | 스냅샷 API(`POST /preview/snapshot` + `rendered.snapshot` + HTML `/preview/pages/{n}`) — 그 구현으로 테이블 2개(마이그레이션 ★`0017` 추가형, `REQUIRED_MIGRATION` 0017)·변환 이미지 Chromium 계층·고정 필터 `html-snap`·킬 스위치 `PREVIEW_HTML_SNAPSHOT_ENABLED` | S5, 영환님 결정(2026-12-10), docprev-snap 스파이크 | 서버·shared·웹 테스트(지정 이름은 구현 레인이 6-6 행과 같은 PR에서), 운영 동일 플래그 실측(TRD §6-1-2 (8)), **Security 독립 검토(`--no-sandbox`) — 2026-12-10 Security 독립 검토 PASS_WITH_NOTES(Low 1 → 마감 실패 고정 비용으로 완화)** |

#### 6-8-3. 지정 테스트 `it` 제목 (구현 레인이 6-6 행으로 이관)

| 단계 | 지정 테스트 이름 | 계층·파일 | 보조 |
|---|---|---|---|
| S1 | `FR-OPS-10 텍스트 계열은 앞 1MiB만 Range로 받아 textContent로만 표시하고 넘치면 일부만 표시이며 CSV는 행·열 상한 안에서 셀을 텍스트로만 그린다` | 웹 컴포넌트 `apps/web/test/conversation/attachments/text-preview.test.tsx` | 단위 `csv-parse.test.ts`(RFC 4180 따옴표·CRLF·빈 셀), `check:no-persist-cache` |
| S1 | `FR-OPS-10 HTML 첨부는 다운로드 Range 1건으로 받아 태그 문자열 그대로 pre에 표시하고 iframe은 0이다` | 웹 컴포넌트 `apps/web/test/conversation/attachments/text-preview.test.tsx` | (R3.16, ADR-005 §7 D1) HTML = 원문 텍스트: `<pre>` 태그 문자열 그대로·iframe 0·요청은 다운로드 Range 1건, 1 MiB 초과 「일부만 표시」, `access-matrix.int.test.ts` 레지스트리 `/render` 0. 실브라우저 프로브로 외부 연결 0 재확인 |
| S2 — **폐기(미구현, R3.21 D1 개정)** → R3.22 아래 S5 행으로 대체 | (폐기 기록 — 만들지 않음) `FR-OPS-10 HTML 렌더 경로는 판정 MIME이 text/html일 때만 200이고 sandbox CSP·frame-ancestors self·nosniff·no-store로 응답하며 비참여자는 404이고 봇 리스너에는 없다` | (폐기) 통합 `apps/server/test/attachments/html-render.int.test.ts` | (R3.21) `/render` 폐기로 이 테스트·T-05·T-06은 만들지 않음 — 유효한 단언은 `access-matrix.int.test.ts` 레지스트리 `/render` 0뿐. (폐기 기록) (R3.16, ADR-005 §7 D1 — S1에서 이동) **정화**: 본문은 격리 컨테이너 정화 산출물만(링크 `href`·외부 리소스 힌트 `link`·`meta`·`base`·`iframe`/`frame`/`object`/`embed`·`form`·스크립트 제거, 외부 URL 0) — 정화 산출물에 링크 `href`·외부 URL 0 단언. 통합 `access-matrix.int.test.ts`(새 라우트 × 비참여자·미인증·봇 토큰), 웹 iframe `sandbox=""`·`referrerpolicy` 속성 테스트. **T-05** `html-render.int.test.ts` 헤더 정확 일치(CSP·`nosniff`·`no-store`·`no-referrer`·`inline`·`X-DNS-Prefetch-Control: off`)·`Sec-Fetch-Dest: document` 404 / `iframe`+`same-origin` 200·봇 경로 `text/plain` 불변·1 MiB 경계 UTF-8. **T-06** ego-browser 네트워크·프로브 기록(QA D-1·D-2 재발 방지 — 링크 활성화 시 iframe URL 불변·TCP 연결 0 포함): 합성 HTML(`<script>`·외부 `<img>`·`@import`·`url()`·`@font-face`·meta refresh·`<link rel=dns-prefetch\|preconnect\|prefetch>`·`<a ping>`·`<form>`·`target=_top`·`<base>`·중첩 iframe) → 외부·같은 출처 요청 0, iframe·최상위 URL 불변 |
| S2 | `FR-OPS-10 PDF 미리보기는 첫 요청에 202 이후 ready와 페이지 목록을 돌려주고 페이지 상한 초과는 truncated이며 암호 PDF는 encrypted로 캐시된다` | 통합 `apps/server/test/attachments/preview.int.test.ts`(가짜 변환기) | 단위 `preview-worker.unit.test.ts`(인자 배열·`--network none`·`--memory 1g --memory-swap 1g`·`--cpus 2`·`--pids-limit 256`·uid 10001 등 플래그 고정·사용자 입력 미포함·마감 kill·임시 디렉터리 0700·정리, 성공 판정: rc 0이어도 PDF 없음·Pages 0이면 `conversion_failed`), 실변환 `PREVIEW_REAL=1`만(CI 제외). **T-01** 인자 스냅샷: 격리 플래그 전부 + `--name` 무작위 + 금지 플래그(`--privileged`·`-v/--volume`·`-e/--env*`·`--device`·`--cap-add`·`seccomp=unconfined`·`docker.sock`) 0 + bind는 `in/`(readonly) 하나 + 이미지 `@sha256:` digest 상수, 파일명에 `,dst=/`·`--privileged`·`$(…)`를 넣어도 인자에 없음. **T-02** 자식 env allowlist(`DATABASE_URL` 카나리아 부재)·docker 절대 경로 상수·bind 경로 문자 검사 실패 시 실행 0. **T-03** 출력: 심볼릭 링크·FIFO·디렉터리·21개·4 MiB+1·이름 위반 → `conversion_failed`, 링크 대상 미열람, FIFO 1초 안 종료, stdout 상한 초과 즉시 kill. **T-04** 보고 Pages 0·음수·32768·문자열 → 실패 또는 자르기, `page_count` = 받은 유효 PNG 수, IHDR 폭·높이 ≤ 1600 |
| S2 | `FR-OPS-10 미리보기는 대기열 초과 503 preview_busy·마감 504 preview_timeout을 캐시하지 않고 원본 만료·메시지 삭제 때 같은 문장·트랜잭션에서 지워지며 변환 중 삭제된 원본의 결과는 저장되지 않는다` | 통합 `apps/server/test/attachments/preview-lifecycle.int.test.ts` | 통합 `migrate-cli.int.test.ts`(0015 추가형), 페이지 라우트 헤더(`image/png`·`inline`·sandbox CSP). **T-07** 첨부 다운로드·페이지 PNG CSP `frame-ancestors 'none'`(`ATTACHMENT_CSP` 변경), HTML·API `'none'` 회귀(R3.21: `/render` 폐기로 `'self'` 예외 0 — 모든 응답 `'none'`). **T-09** 가짜 시계: 대기 상한 초과는 기억 0(다음 요청 새 작업), 실행 마감은 10분 504, 사용자당 상한 초과 503(다른 사용자 202), 같은 첨부 합류, `docker kill` 실패해도 슬롯 반환, 만료 CTE·`purgeMessageBlobsInTx`·안전망 후 미리보기 행 0, 변환 중 삭제 → 저장 0. **T-10** `access-matrix.int.test.ts` 새 3개 라우트 자동 수집, 페이지 `n` = 0·21·`1e3`·`01`·`-1` 404. (R3.17, docprev-s2-fix1) 통합 `preview-delete-race.int.test.ts`(저장 T1이 첨부 행 `FOR UPDATE` + 미리보기 insert 중 메시지 삭제·보존 만료 시작 → T1 커밋 → 미리보기 행 0), `preview-fix1.int.test.ts`(docker 불가 30초 503·새 작업 0 / 판정 순서 형식 → 캐시 → 가용성: Docker 불가여도 캐시 ready·encrypted·페이지 200 / `PREVIEW_ENABLED=false`면 `/preview`·페이지 503 / 일일 생성 바이트 상한 429 `preview_quota_exceeded` + `Retry-After`), 단위 `preview-gate.unit.test.ts`(전역 unavailable 기억)·`preview-worker.unit.test.ts`(rc 137 + 유효 tar 없음 → timeout, 입력 준비 실패 시 임시 디렉터리 0, T-01 `--log-driver none`·tmpfs `noexec,nosuid,nodev`·이름 `ohmyslack-preview-<32hex>`, T-02 env `HOME`=`DOCKER_CONFIG`=빈 디렉터리, 마감·상한 초과 `kill` 뒤 `rm -f`, 잔여 컨테이너 이름 전체 일치 — 공용 인프라 이름 매치 0), `tools/test/eslint-boundaries.test.ts`(래칫 우회: 템플릿·계산된 `import()`·`createRequire`·`module`·`cluster`·`getBuiltinModule`), 실측 `preview-real.unit.test.ts` `PREVIEW_REAL=1`(쪽 크기 표·Created 잔여 정리) |
| S3 | `FR-OPS-10 Office 문서는 매크로를 실행하지 않고 PNG 페이지로 변환되며 has_macros 문서도 미리보기에 매크로 표지가 붙는다` | 통합 `apps/server/test/attachments/preview-office.int.test.ts`(가짜 변환기) + 실변환 `PREVIEW_REAL=1`(합성 매크로 문서 — 실행 흔적 0) | 웹 표지 컴포넌트 테스트. **T-08** 실변환 `PREVIEW_REAL=1` 최종 배치(공유 계층 finalized): ① 열기 이벤트 Basic 매크로 ② 실제 VBA `Document_Open`·`Workbook_Open`·`AutoOpen` 표본 ③ 사용자 프로필 `MacroSecurityLevel=0` 덮어쓰기 시도 → 실행 흔적 0, finalized 키 목록 단언(VBA Load/Executable·링크 갱신 포함), 이미지 패키지 리비전 기록 |
| S4 | `FR-OPS-10 한글 문서는 H2Orestart 확장으로 PNG 페이지로 변환되고 변환 실패는 conversion_failed로 원본 받기만 남는다` | 통합 `apps/server/test/attachments/preview-hwp.int.test.ts` | **T-11** H2Orestart `.oxt` sha256 불일치 시 이미지 빌드 실패(`ADD --checksum`), JRE 포함 이미지에서도 T-08 재통과. (R3.21) HTML 렌더(고정 필터 `html`)·웹 「미리보기」·「원문」 전환·G-195 `conversionNote`(Office·HWP·HTML 미리보기, PDF 0)의 지정 테스트 이름은 구현 레인이 6-6 행과 같은 PR에서 정한다 — 6-6의 기존 HTML 행(「…pre에 표시하고 iframe은 0이다」)은 S1 「원문」 보기 기준이라 기본 = 「미리보기」와 함께 갱신 필요, 텍스트·PDF 행 보조 칸 「HWP 카드 진입 0」도 S4에서 갱신 필요. (R3.22) HTML 렌더는 S5로 옮김 — 고정 필터 `html`(LibreOffice PNG)은 폐기, HTML 지정 테스트는 아래 S5 행 |
| S5 | `FR-OPS-10 HTML 카드는 기본 「미리보기」 — /preview가 rendered면 /render sandbox iframe(허용 토큰 0·no-referrer·lazy·제목)을 붙이고 원문 바이트 요청은 0` | 웹 컴포넌트 `apps/web/test/conversation/attachments/html-preview.test.tsx` | (R3.22, ADR-005 §7 D1 원안 복귀) iframe 속성 `sandbox=""`(허용 토큰 0)·`referrerpolicy="no-referrer"`·`loading="lazy"`·`title` G-190, `rendered` 전에는 iframe 0, 「원문」 전환·늦은 응답 버림(REVIEW 3.13), `byte_size` > `PREVIEW_HTML_MAX_BYTES`면 「원문」 기본·「미리보기」 = `too_large`(G-197), G-195 HTML 변형(정화 안내). UI_STATES UI-PV-17·UI-PV-21 |
| S5 | `FR-OPS-10 HTML은 sanitize-html 작업 → rendered, /render는 같은 출처 iframe 요청에만 정화 바이트를 sandbox CSP·no-store·nosniff·no-referrer·DNS prefetch 끔으로 inline 응답한다` | 통합 `apps/server/test/attachments/preview-html.int.test.ts` | 헤더 정확 일치(CSP·`nosniff`·`no-store`·`no-referrer`·`X-DNS-Prefetch-Control: off`·`inline`)·Fetch Metadata(`Sec-Fetch-Dest: document`·다른 출처·헤더 없음 404 / `iframe`+`same-origin` 200)·비 HTML 404·봇 리스너 0·킬 스위치 503·`too_large` 비저장·S4 PNG 잔여 행 미사용·원본과 함께 삭제. **T-05** 정화 공격 표본(`preview-html-real.unit.test.ts` `PREVIEW_REAL=1`, 운영 실행 줄 그대로): 현대 CSS 목업(flex·grid·position·CSS 변수·dialog/카드), 생성 「실문서 유사」 대시보드(flex·grid·absolute + 인라인 svg 도식·마커 `url(#…)` 화살표, 1 MiB 초과), 공격 표본(`<script>`·외부 `<img>`·`@import`·외부 `url()`·`@font-face`·meta refresh·`<link rel=dns-prefetch\|preconnect\|prefetch>`·`<a ping>`·`<form>`·`target=_top`·`<base>`·중첩 iframe) + svg 새 벡터(`<svg><style>` 안 엔티티로 쓴 `url(`, `<svg><a xlink:href=javascript:…>`, `<svg><foreignObject><img src=http…>`, `<svg><animate attributeName=href values=…>`, `<svg><set>`, `<svg><image href=http…>`, `<svg><use href=http…#x>`, `<svg><feImage href=…>`) + 이름공간 혼동(`<svg><p><style>…`, `</p>` 탈출) + 엔티티·대소문자 변형 + 8 MiB 경계(상한 +1 → 서버 `too_large`·정화기 거부) + 전부 `&` 확장(출력 상한 → `conversion_failed`) → 정화 마크업 외부 URL 0·스크립트 0·멱등(`sanitize(sanitize(x)) == sanitize(x)`)·실행 마감 안·잔여 컨테이너 0, 시간·메모리 기록(REPORT). **T-06** 실브라우저(ego-browser CDP 네트워크 이벤트 — Playwright 0): 같은 표본을 앱 뷰어 iframe으로 열어 외부 요청 0(같은 출처 `/render` 1건 외)·스크립트 실행 0(표식)·조각 링크 활성화 → 같은 문서 조각 이동만(네트워크 0)·최상위 URL 불변·`/render` 최상위 직접 열기 404, 다크 테마에서도 문서 캔버스 밝음. 결과는 REPORT |

#### 6-8-4. 채택 개정 (2026-12-09 docprev-docs 반영 완료)

- B10: 「서버 어디서도 압축 해제·XML 파싱·변환 0」 → 「서버 **프로세스 안에서** 0, 변환은 격리 컨테이너(ADR-005)에서만」 — 반영.
- 2-4 `attachment` 행: 새 라우트 3개(`/preview`·`/preview/pages/{n}`·`/render`) 추가 — 레지스트리 테스트가 등록된 전체 라우트를 수집하므로 구현 PR에서 메타 누락 시 실패한다 — 반영. (R3.21: `/render` 폐기·미구현 — 2개 → R3.22: S5에서 `/render` 복귀 — 3개 → R3.23(docprev-snap-impl): 단계 S6 `POST /preview/snapshot` 추가 — 4개, `access: attachment`·메인 리스너 전용)
- WBS: W-36(S1)·W-37(S2)·W-38(S3)·W-39(S4) 행 추가 — 반영.
- REVIEW.md §3.9: 「서버에서 압축 해제·XML 파싱·변환 금지」의 범위를 「서버 **프로세스 안에서**」로 좁히고 변환은 ADR-005 격리 컨테이너에서만 — 반영. Security 리뷰(F-07, R3.15)로 「서버 프로세스와 그 호스트 자식 프로세스, 형식 파싱 포함, docker 호출 1곳, 컨테이너 출력 불신」으로 다시 정정 — 반영.
- Security 리뷰 반영(R3.15, docprev-docs-fix): 6-8-1 워커·게이트 행(F-01·F-03·F-04·F-10·D-01), `child_process` 래칫 S2 구현 항목(F-07), 6-8-3 보조 칸 T-01–T-11(S1 = T-05·T-06 → R3.16에서 S2로 이동, S2 = T-01·02·03·04·05·06·07·09·10, S3 = T-08, S4 = T-11). R3.22: T-05·T-06은 S5(HTML 정화 렌더)에서 실행 — 정화 산출물 기준(6-8-3 S5).
- (이력 — 「화면 맞춤」은 단계 S6에서 폐기, 아래 다음 항목) 맞춤 보기 성능 근거(docprev-pinch, 2026-12-10 iOS 26.5 시뮬레이터 실측 — 핀치 대신 viewport 배율 z 대리, 합성 대시보드 2.2MB·인라인 svg 1,500, 지표 = WebKit GPU·WebContent 프로세스에 매핑된 IOSurface 합): 「화면 맞춤」 `transform: scale`은 「실제 크기」보다 z=1 +211–221 MB·z=3 +322–371 MB(377 vs 156–166, 720–760 vs 389–398 — iframe 문서를 1280 기준 크기 × 기기 배율로 래스터한 뒤 축소, 확대해도 흐리지 않음). CSS `zoom`은 z=1 279·z=3 608 MB로 초과분을 35–45% 줄이지만 iOS WebKit이 zoom된 iframe 안 미디어 쿼리를 축소 폭(≈386px)으로 판정해 반응형 문서가 1280 레이아웃을 잃으므로 채택 보류(사람 판단) — 당시 `transform` 유지, `apps/web/test/conversation/attachments/html-fit-css.test.ts`가 고정(단계 S6에서 삭제·개정). 시뮬레이터에서 재로드·프로세스 종료 0, 실기기 jetsam 한도 확인은 미실시. **결정(2026-12-10, 실기기 확인): 보기 크기 기본값 = 「실제 크기」, 「화면 맞춤」은 선택(전환 버튼 유지).** 실기기(iPhone)에서 「화면 맞춤」 상태로 핀치하면 재로드되던 것이 「실제 크기」에서는 재현되지 않아, 기본값을 바꿔 메모리 부담을 피한다.
- 좁은 화면 스냅샷 근거(docprev-snap 스파이크 → 단계 S6, ADR-005 §7 D1-a, 2026-12-10): 「화면 맞춤」은 실기기 iOS에서 회전·핀치 시 메모리로 뷰어가 닫혀(강제 종료) **삭제**하고 「전체 보기」(서버 페이지 PNG)로 대체한다. iOS 시뮬레이터 Safari WebKit 프로세스 IOSurface 합(docprev-snap — 같은 세션 기준선 재측정, 합성 대시보드 2.2 MB·인라인 svg 1,500): 「화면 맞춤」 z=1 369–377 / z=3 720 MB, 「실제 크기」 138–166 / 379–397 MB, 페이지 이미지(스파이크 1920폭 19장, 위쪽 화면) 29–47 / 54–72 MB(빈 페이지 28 MB). 19장을 끝까지 스크롤해 모두 적재해도 z=1 84–109 / z=3 345 MB(1회)로 「실제 크기」 z=3보다 낮다. 엔진 비교(운영 제한 1 GiB·2 CPU·30초): A LibreOffice Writer(grid·svg 소실, A4 91쪽) / B WeasyPrint 57.2(`display:grid` 무시, 30초 KILL) / **C Chromium `--print-to-pdf` ★**(1280 레이아웃·svg·한글 유지) / D Chromium 전체 스크린샷(memory.peak 1 GiB 한도·PNG 0). 구현 실측(로컬 `:s6-dev`, 운영 동일 플래그): 대형 표본(정화 후 2.49 MB) 19쪽 벽시계 12.6초·memory.peak 659 MB·PNG 1138×1600 총 8.2 MB(장당 최대 0.48 MB), 소형(정화 후 166 KB) 2쪽 2.0초·353 MB. 웹 정리: `html-fit.ts` `fitScale`·`HtmlFitMode('fit')`, CSSOM `--doc-scale`·`--doc-fit-width`, `.doc-preview-fit` transform CSS 삭제, `html-fit-css.test.ts`의 transform 고정은 삭제·개정(`useContentWidth`는 재사용). 실기기 jetsam 한도 확인은 미실시(시뮬레이터 대리 지표). **docprev-sharp(R3.24, 2026-12-11 — 「전체 보기」 글자 가독성):** 스냅샷 쪽만 긴 변 `PREVIEW_SNAPSHOT_MAX_EDGE_PX` ★2700(1920×2700, DPR 1.5 — PDF·Office·HWP 1600 불변). 운영 동일 플래그 실측(대형 표본 19쪽, 각 2회): 1600 12.1–13.1초·668–672 MB·총 8.23 MB / ★2700 17.3초(마감 58%)·657–662 MB·총 14.58 MB·장당 최대 0.84 MB / 3600(DPR 2) 23.4–24.3초(78–81% — 여유 기준 70% 초과, 탈락). iOS 시뮬레이터(iPhone 17 Pro, iOS 26.4 런타임) WebKit IOSurface 합: 1138 z=1 32 / z=3 36 MB, 1920 z=1 32–42 / z=3 36 MB(빈 페이지 21), 끝까지 스크롤 z=1 1138 82–104 / 1920 82–175, z=3 1138 144 / 1920 108(1회) — 모두 「실제 크기」 z=3(379–397)보다 낮다. 가독성(390 폭 DPR 3 에뮬, ego): 1138은 2·3배 확대에서 글자 번짐(「지표」 획 뭉개짐), 1920은 3배까지 표 숫자·한글 선명.

### 6-9. 메시지 검색 1단계 설계·테스트 목록 (search-server, 2026-12-13 — ADR-007·TRD R3.39·PRD FR-OPS-06)

6-6 FR-OPS-06 행(지정 테스트 `FR-OPS-06 SEARCH-SRV-01 …`)은 서버 구현 레인이 테스트와 같은 커밋에서 추가했다(`check:fr-coverage`가 읽는 표 — 지정 테스트 없는 행은 판정 모드 실패).

#### 6-9-1. 모듈 구성 (서버 `modules/search/` — 새 모듈)

`routes → service → repo` 한 방향(B1). 다른 모듈의 `repo`를 import하지 않는다.

| 파일 | 책임 | 경계 |
|---|---|---|
| `index.ts` | 모듈 공개 API(라우트 등록 함수·서비스 생성) | `app.ts`가 메인 리스너에만 등록(봇 리스너 등록 0, B9) |
| `routes.ts` | `GET /api/search` 등록, `access: account` 메타(`markAccountGuard`), 쿼리 검증(shared `searchQuerySchema` — NFC·trim·공백 분리·검색어 수 — 와 cursor 해석 → 400 `invalid_query`), 서비스의 429 결과에 `Retry-After` 헤더 | 판정 순서 401 → 400 → 429 → 조회(TRD R3.39). 레지스트리 테스트가 새 라우트를 자동 수집 |
| `service.ts` | 계정당 실행 1 + 대기 1(메모리, 대기 ≤ 2초·최신 우선 — 대기 초과·밀려남 429 `search_rate_limited` + `Retry-After: 1`, 버킷보다 먼저 판정 → 실행만 버킷 소비, page·count 모두 끝나면 대기자에게 넘기거나 해제, 끊긴 대기자 미실행 — TRD R3.40 s2-fix), 계정별 레이트리밋(메모리 60초 창, 버킷 `search` — 400 뒤에만 소비 → 429 `search_rate_limited`), 페이지(limit+1)·`total`(cap+1) 조회 병렬, repo 결과에 `matches`를 붙여 응답·다음 cursor 조립 | 접근 판정은 repo SQL의 멤버십 필터 — `account` 메타 + 멤버십 필터 패턴(`GET /api/conversations`와 같음). 다중 대화 검색이라 단건 `assertAccess`를 반복하지 않는다(B2 우회 아님 — 대화 단위 메타가 아님) |
| `repo.ts` | 검색 전용 SQL 1곳: `messages`·`conversations`·`conversation_members` 테이블을 읽는다. 가시성 조건 = `messages/saved-repo.ts` `VISIBLE_FROM`과 같음(메시지·대화 `deleted_at IS NULL`, 요청자 멤버십 `left_at IS NULL`) — 같은 조건을 쓰는 이유를 쿼리 주석으로 남김. 검색어별 `ILIKE … ESCAPE '\'` AND(검색어 하나 = NFC·NFD 형태 OR, 구문 +2도 같은 OR — R3.40), 파라미터 바인딩, `total` = `count(*) FROM (… LIMIT cap+1)` | 읽기 전용, 마이그레이션 0, 다른 모듈 repo import 0(B1) |
| `store.ts` | `SearchStore` 인터페이스(페이지·count) — 서비스 단위 테스트·주입 경계 | 타입만 |
| `cursor.ts` | keyset 커서 인코딩·디코딩(불투명 base64url — 형식·정렬 불일치·범위 위반·19자리 숫자는 400) | 순수 함수(단위 테스트) |
| `matches.ts` | `body`의 UTF-16 오프셋 계산(검색어별 모든 일치 — NFC·NFD 두 형태 모두 원문 오프셋, R3.40 — ·대소문자 무시·겹침 병합·시작 오름차순) | 순수 함수(단위 테스트). HTML 생성 0 |
| `forms.ts` | 검색어 비교 형태 `searchTermForms`(NFC·NFD, 같으면 하나 — R3.40) | 순수 함수. repo·matches가 같은 규칙을 쓴다 |
| shared `packages/shared/src/search.ts` | `SEARCH_*` 상수·오류 코드 상수·`searchResponseSchema` | B5 단일 정의(정본 값 TRD §5 R3.39) |

#### 6-9-2. 서버 테스트 ID (서버 레인 — `it` 제목 앞에 ID)

- **SEARCH-SRV-01** 권한 범위 0건: 비참여 채널·탈퇴 채널(탈퇴 전 메시지 포함)·삭제 대화·삭제 메시지·남의 DM 결과 0, 재참여 시 다시 보임.
- **SEARCH-SRV-02** 한국어 합성 질의 세트(6-9-3) — 질의마다 결과 ID 집합이 기대 집합과 일치.
- **SEARCH-SRV-03** 와일드카드 문자 `%`·`_`·`\` 리터럴 검색.
- **SEARCH-SRV-04** 관련도·최신순 정렬과 커서 페이지 경계 — 페이지 사이 중복·누락 0.
- **SEARCH-SRV-05** 잘못된 커서·19자리 숫자 커서 400.
- **SEARCH-SRV-06** 입력 검증 400 `invalid_query`(빈 `q`·101자·검색어 9개·잘못된 `sort`/`limit`).
- **SEARCH-SRV-07** 수정된 메시지는 새 본문으로만 찾힌다.
- **SEARCH-SRV-08** 레이트리밋 429 + `Retry-After`, 검사 순서 401 → 400 → 429.
- **SEARCH-SRV-09** 봇 리스너에 라우트 없음 404.
- **SEARCH-SRV-10** 로그 카나리 — 검색어 0건.
- **SEARCH-SRV-11** `total` 상한·`total_capped`.
- **SEARCH-SRV-12** `matches` 오프셋(한글·이모지 서로게이트·영문 대소문자·겹침 병합) — 단위.
- **SEARCH-SRV-13** 성능 opt-in `SEARCH_PERF=1`(100k행, p50/p95) — CI 제외, ADR-007 §5 측정 입력.
- **SEARCH2-HARD-01–12** 검색 강화(TRD R3.40): 01–04 계정당 실행 1 + 대기 1(`search-concurrency.int`·`search-queue.unit` — 대기 후 200, 더 새 요청에 밀려남·대기 초과 429·`Retry-After: 1`·버킷 미소비, 끊긴 대기자 실행 0, 503·예외 후 대기자에게 넘김, 다른 계정 무영향) · 05–07 NFD 본문 일치(`search-nfd.int`·matches 단위 — NFD 본문 ↔ NFC 검색어, NFC 본문 ↔ NFD 검색어, 섞인 본문 두 형태 matches) · 08 = SEARCH-SRV-02 합성 세트 불변 · 09 = SEARCH-SRV-13 재측정(ADR-007 §7) · 10 NFD 음절 중간에서 끝나는 강조 버림(matches 단위, s2-fix) · 11 기본 대기 상한 `SEARCH_QUEUE_WAIT_MS` = 실행 상한 + 500ms(`search-queue.unit` 가짜 타이머, search3-fix) · 12 대기 진입 전에 이미 끊긴 요청은 실행·버킷 소비·기존 대기자 밀어내기 0(`search-queue.unit`, search3-fix).

웹 쪽 테스트 ID(SEARCH-AC-nn)는 Designer 레인이 UI 명세(`docs/07-ui-spec/`)에서 정한다.

#### 6-9-2a. 2단계 필터 (search3-server, 2026-12-13 — TRD R3.41, ADR-007 §3, UI_STATES §2-23-15)

- 파일: `filters.ts`(새) — `toSearchFilters`(파싱된 `after`/`before` → KST 반열린 구간 에포크 초, 서버의 날짜 경계 계산 한 곳, uuid 소문자), `searchFingerprint`(정규화 q 구문·정렬·필터 SHA-256 앞 22자). `repo.ts` `scopeFilter` — page·count가 같은 조건을 바인딩으로만 AND(가시성 조건 뒤, 별도 존재 조회 0). `cursor.ts` 선택 필드 `f`(지문) + `SearchCursorBinding`(지문 있는 커서 = 같은 지문만, 없는 1단계 커서 = 필터 없는 요청만). `routes.ts` 오류 분류 = shared `searchQueryErrorCode`(zod issue 경로가 모두 필터 키면 `invalid_filter`). `store.ts` `SearchPageRequest.filters?`·`count(…, filters?)`(기존 호출 하위 호환).
- shared: `SEARCH_ERROR_INVALID_FILTER`·`SEARCH_FILTER_KEYS`·`SEARCH_DATE_OFFSET_MINUTES`·`isSearchDate`·`searchKstDayStartMs`·`SEARCH_DATE_PRESETS`·`searchDateRange(preset, nowMs)`(웹 프리셋 — 기기 시간대 무관). 필터 필드는 기본값 없는 선택이라 필터 없는 요청의 파싱 결과는 1단계와 같다.
- 테스트 ID(`it` 제목 앞): **SEARCH3-SRV-01** shared 스키마·오류 분류 · **02** KST 날짜·프리셋(UTC 날짜와 다른 시각) · **03** 필터 변환·커서 지문(단위) · **04** 단독·조합 결과 집합 · **05** KST 하루 경계 · **06** 400 `invalid_filter`·반복 파라미터·`q` 오류 우선·401 먼저·버킷 미소비 · **07** 비참여·없는·탈퇴·삭제 대화/작성자 200·0건 · **08** `total` 필터 후 · **09** 커서 묶음·1단계 커서 하위 호환 · **10** 필터 중 두 정렬 페이지 경계 · **11** NFD · **12** 봇 리스너 404 · **13** 동시 상한·page·count 같은 필터 · **14** 로그에 필터 값·카나리아 0건 · 성능 SEARCH-SRV-13에 필터 4사례(ADR-007 §5).
- 로그 카나리아: 새 카나리아를 더하지 않는다 — 필터 값은 uuid·날짜 형식이라 정상 요청에 카나리아 문자열을 넣을 수 없다. 잘못된 필터 값 자리에 기존 `search_query` 카나리아를 넣고(400 경로), 정상 필터 값(대화·작성자 id·날짜)은 SEARCH3-SRV-14가 검색 로그 줄에서 0건을 직접 확인한다.

#### 6-9-3. 한국어 합성 질의 세트

정본 목록은 `apps/server/test/search/search-ko.int.test.ts` `CASES`(SEARCH-SRV-02·03 — 기대 = 결과 메시지 ID 집합 완전 일치). 본문: M1 「위젯」 · M2 「새 위젯을 추가했어요」 · M3 「대시보드 위젯화 작업」 · M4 「대시보드위젯 배치 완료」 · M5 「APFS 볼륨 확인」 · M6 「apfs snapshot 정리」 · M7 「할인율 100% 적용」 · M8 「파일명 a_b.txt」 · M9 「경로 C:\temp\x」 · M10 「배포 완료 🎉 축하」 · M11 「위 젯 띄어 쓴 말」 · M12 「abc 100x 적용」 · M13 「파일명 aXb.txt」 · M14 「경로 C:tempx」 · M15 「스레드 답글 위젯」(M1의 스레드 답글).

| q | 기대 결과 | 확인 대상 |
|---|---|---|
| `위젯` | M1 M2 M3 M4 M15 | 2글자 명사, 조사·접미 붙은 형태 포함(「위 젯」 M11 제외) |
| `위젯을` | M2 | 조사 붙은 질의 |
| `위젯화` | M3 | 접미 붙은 질의 |
| `대시보드 위젯` | M3 M4 | 혼합 AND(띄어쓰기 다른 본문 포함) |
| `대시보드위젯` | M4 | 붙여 쓴 구문 |
| `위 젯` | M1 M2 M3 M4 M11 M15 | 띄어 쓴 질의 = 글자별 AND, M11만 구문 일치 +2 → 관련도 첫 행 |
| `APFS` | M5 M6 | 영문 대문자 |
| `apfs` | M5 M6 | 영문 소문자 |
| `ApFs 볼륨` | M5 | 대소문자 혼합 + 한국어 AND |
| `100%` | M7 | `%` 리터럴(M12 「100x」 불일치) |
| `%` | M7 | `%` 단독 |
| `a_b` | M8 | `_` 리터럴(M13 「aXb」 불일치) |
| `_` | M8 | `_` 단독 |
| `C:\temp` | M9 | 역슬래시 리터럴(M14 「C:tempx」 불일치) |
| `🎉` | M10 | 이모지(서로게이트 쌍) |
| `축하 🎉` | M10 | 이모지 + 한국어 AND, matches `[{6,2},{9,2}]` |
| `스레드 답글` | M15 | 스레드 답글 포함 |
| `없는말` | (없음) | 일치 없음 |

### 6-10. 봇 상태판 설계·테스트 목록 (stboard-server, 2026-12-13 — ADR-008·TRD R3.42·PRD FR-BOT-12)

6-6 FR-BOT-12 행(지정 테스트 `FR-BOT-12 STBOARD-S-01 PUT 200 + owner GET에만 보인다`)은 문서 레인 커밋이고, 지정 테스트는 서버 레인(stboard-server) 커밋에 있다. `check:fr-coverage` 판정 모드는 지정 테스트 없는 행을 실패시키므로, 이 문서 변경은 서버 레인 테스트(아래 제목 그대로)와 같은 통합에서 또는 그 뒤에 머지한다.

#### 6-10-1. 구성 (서버 모듈 `apps/server/src/modules/status-board/` — `index`·`routes`·`service`·`repo`·`store`·`normalize`·`dismissed`·`focus`·`events`)

| 구성 | 책임 | 경계 |
|---|---|---|
| shared `packages/shared/src/status-board.ts` | 상수 `STATUS_BOARD_ITEM_STATES`·`STATUS_BOARD_OPEN_STATES`·`STATUS_BOARD_ITEMS_MAX`(50)·`STATUS_BOARD_BODY_MAX_BYTES`(32,768)·`STATUS_BOARD_PUTS_PER_MINUTE`(30)·`STATUS_BOARD_STALE_MS`(600,000)·`STATUS_BOARD_DISMISSED_MAX`(50)·`STATUS_BOARD_DISMISS_TTL_MS`(86,400,000)·`STATUS_BOARD_FOCUS_WAIT_MS`(12,000)·`STATUS_BOARD_FOCUS_PENDING_MAX`(8)·`STATUS_BOARD_FOCUS_WAITERS_MAX`(8)·`STATUS_BOARD_FOCUS_CLAIMS_PER_MINUTE`(120)·`STATUS_BOARD_FOCUS_RESULTS`·`STATUS_BOARD_FOCUS_OUTCOMES`·`STATUS_BOARD_ERROR_CODES`, 스키마 `statusBoardItemSchema`·`statusBoardPutRequestSchema`·`statusBoardSchema`·`statusBoardListResponseSchema`·`statusBoardUpdatedFrameSchema`·`statusBoardDismissRequestSchema`·`statusBoardPutResponseSchema`·`statusBoardFocusRequestSchema`·`statusBoardFocusResponseSchema`·`statusBoardFocusClaimResponseSchema`·`statusBoardFocusResultRequestSchema`(strict, 평문), 타입 `StatusBoardItemState`·`StatusBoardItem`·`StatusBoardPutRequest`·`StatusBoard`·`StatusBoardListResponse`·`StatusBoardUpdatedFrame`·`StatusBoardDismissRequest`·`StatusBoardPutResponse`·`StatusBoardFocusRequest`·`StatusBoardFocusOutcome`·`StatusBoardFocusResponse`·`StatusBoardFocusClaim`·`StatusBoardFocusClaimResponse`·`StatusBoardFocusResultRequest` | B5 단일 정의(정본 값 TRD §5 R3.42). 서버·웹에 같은 필드 손 정의 0 |
| 마이그레이션 `apps/server/migrations/0020_status_boards.sql` | `status_boards` 테이블(TRD §2) — 추가형, 백필 0 | `REQUIRED_MIGRATION` = 0020 |
| 봇 리스너 라우트 `PUT`·`DELETE /api/bot/v1/status-board` | `access: bot`, 라우트 `bodyLimit` 32,768, 판정 순서 401(onRequest) → 413 → 400 → 429 → 400 link, 429에 `Retry-After` | 봇 리스너에만 등록(B9), 상태판 목록 GET 0 |
| 메인 리스너 라우트 `GET /api/status-boards` | `access: account`, owner(봇 워크스페이스 활성 owner)·활성 봇 필터, `bot_user_id` 오름차순 | 메인 리스너에만 등록, 상태 변경 0(사람 쓰기는 아래 dismiss·focus 2개뿐 — R3.50·R3.51). 레지스트리 테스트가 새 라우트를 자동 수집 |
| 메인 리스너 라우트 `POST /api/status-boards/:bot_user_id/dismiss`(R3.50, ADR-008 §7) | `access: account`(계정 가드 = 세션 + CSRF), 라우트 `bodyLimit` 1024바이트(초과 413 `payload_too_large` — 본문 수신 단계라 401·403보다 먼저), 판정 413 → 401 → 403 → 400(경로 uuid·본문 `statusBoardDismissRequestSchema`) → 404 `not_found`(owner 아님·봇 비활성·상태판 없음·항목 없음·플래그 없음 동일) → 204, 보류 중이면 멱등 204 | 사람 리스너의 상태판 쓰기는 이것과 focus 2개뿐(STBOARD-S-03이 라우트 목록 고정) |
| 메인 리스너 라우트 `POST /api/status-boards/:bot_user_id/focus`(R3.51, ADR-008 §8) | 가드·`bodyLimit`은 dismiss와 같음, 판정 400(Host) → 403(Origin, 전역 `onRequest`) → 413 → 401 → 403(CSRF) → 400 → 404(기존 `listForOwner`로 owner·활성 봇·항목·`focus`·`running` 판정 — 새 SQL 0) → 429 → 200 `{outcome}`. 끊김 = `reply.raw` 'close'인데 응답을 다 쓰지 않은 경우만(요청 'close'는 본문을 다 읽어도 난다) | 종료는 `preClose` 훅(`server.close()`보다 먼저) + 응답 `connection: close` |
| 봇 리스너 라우트 `POST /api/bot/v1/status-board/focus/claim`·`…/result`(R3.51) | claim(본문·`Content-Type` 없음) 401 → 429 → 401(재확인) → 200 — 본문·`Content-Type`을 보내면 429보다 먼저 413·400·415. result 401 → 413·415·400 → 404(`isClaimed` 아님, DB 0) → 401(재확인) → 404(그 사이 끝남) → 204. claim(대기가 있을 때만)·result(claim된 자기 id일 때만)는 저장소 `whileTokenLive`(봇 활성 `users` → 토큰 미폐기 `bot_tokens` FOR SHARE 트랜잭션) 안에서 동기로 꺼내고 끝낸다 | 봇 리스너에만 등록(B9), 토큰의 봇 자신만 |
| 대기 `focus.ts`(R3.51) | `createFocusBroker({clock, schedule, createId, onSettled})`: 합류(요청당 대기자 8)·봇당 상한 8·1회 claim(남은 수명 `expiresInMs`)·만료(타이머 + 시계)·끊김 취소·종료. 모든 판정이 동기라 경쟁이 없고, 어느 경로로 끝나도 `finish` 하나가 타이머와 Map 항목을 함께 지운다 | 메모리만(B4 예외 — ADR-008 §8). DB·로그·HTTP를 모른다 |
| 보류 계산 `dismissed.ts`(R3.50) | 순수 함수: 예약 키 `_dismissed` 읽기·제거(`withoutReserved`), PUT 계획(`planPut` 거르기 → 해제 → 만료, `reconcilePut` 거른 문서로 내용 비교), dismiss 계획(`planDismiss` 멱등·404 판정·상한 50) | 저장소는 잠근 행의 doc을 넘기고 결과 doc만 쓴다 — dismiss·PUT 모두 `users` FOR SHARE → `status_boards` 행 FOR UPDATE 같은 순서 |
| 서비스 | 키 정렬 정규화 JSON 비교(`title` + `items`, `generated_at` 제외)·`revision`, link마다 `conversations.service.assertAccess(봇, 대화, 'read')`, 봇 리스너 메모리 limiter(`bots/rate-limit.ts` 재사용) 버킷 `status_board`(봇 user id별 30회/60초 — 401·413·스키마 400 미소비, 불변 PUT·link 400 소비), 커밋 후 프레임(`events.ts` → hub) | B2 link 판정은 `assertAccess` 하나, B3 커밋 후에만 팬아웃, 다른 모듈 repo import 0(B1) |
| 저장소 `repo.ts` | `status_boards` 읽기·쓰기(파라미터 바인딩, PUT은 한 트랜잭션에서 삽입 시도 → `FOR UPDATE` → 비교 → 갱신이라 같은 봇의 동시 PUT 직렬화), 목록 = owner(봇 워크스페이스 활성 owner, `user_id` 오름차순 첫 행 — 봇 `/me`와 같은 규칙)·활성 봇 조건 | 다른 모듈 테이블은 읽기 조건(소유·활성)만 |
| 실시간 `realtime/hub.ts` | `status_board.updated`(board 또는 null) → 그 봇 owner의 사람 연결 전부(연결별 직렬 큐 `enqueue` 안에서 `sessionAlive` 재확인), 봇 허브·다른 사용자 0 | `saved.changed`와 같은 사용자 범위 경로 |
| 봇 비활성화(`bin/bot-admin.ts` → bots 서비스 `disableBot` → repo `disableBotRows`) | 같은 트랜잭션에서 그 봇의 `status_boards` 행 삭제 1문장. 별도 프로세스라 프레임 0(웹은 다음 GET에서 수렴) | 실삭제는 FK `ON DELETE CASCADE` |
| 로그 | 내용이 바뀐 PUT만 `{event: 'status_board_put', byte_size}`, 행을 지운 DELETE만 `{event: 'status_board_delete'}`, 실제로 닫은 dismiss만 `{event: 'status_board_dismiss'}`(항목 id·`label`·`detail` 0), 결과로 끝난 focus 요청마다 `{event: 'status_board_focus', error_code: <outcome>}` 1줄(항목 id·`request_id` 0)(내용 불변 PUT·멱등 dismiss·거절은 이벤트 줄 0) | B6 — 제목·항목 문구·`revision` 미기록. 검증은 기존 `check:log-leak` 카나리 `body`를 쓰는 STBOARD-S-11(새 카나리 추가 0) |

#### 6-10-2. 서버 테스트 ID (서버 레인 — 제목 그대로)

통합 `apps/server/test/status-board/status-board.int.test.ts`(describe 없이 최상위 `it`, 제목 정확히 아래와 같음):

- `FR-BOT-12 STBOARD-S-01 PUT 200 + owner GET에만 보인다`
- `STBOARD-S-02 다른 사람 GET은 빈 목록`
- `STBOARD-S-03 봇 아닌 토큰·사람 세션으로 PUT 불가(사람 리스너 쓰기 = 항목 확인·Orca에서 보기 2개)`
- `STBOARD-S-04 스키마 위반 400·51개 400·본문 상한 413`
- `STBOARD-S-05 link 대화에 봇 미참여 400(없는 uuid와 같은 응답)`
- `STBOARD-S-06 레이트리밋 429 + Retry-After`
- `STBOARD-S-07 내용 불변 PUT은 revision 불변·프레임 0·updated_at 갱신`
- `STBOARD-S-08 내용 변경은 revision+1·owner 사람 연결에만 프레임 1회`
- `STBOARD-S-09 DELETE 204 멱등 + 프레임 board:null`
- `STBOARD-S-10 봇 비활성·삭제 후 GET에서 제외`
- `STBOARD-S-11 로그에 label 원문 0`
- `STBOARD-S-12 판정 순서 401→413→400→429→400(link)`
- `STBOARD-S-13 푸시·sync·conversation_changes 변화 0`
- `STBOARD-S-14 NUL·짝 없는 서로게이트 문자열 400(버킷 미소비)`

경합 통합 `apps/server/test/status-board/status-board-race.int.test.ts`(실제 pg 저장소를 감싼 훅으로 경합 지점을 결정적으로 만든다):

- `STBOARD-S-15 저장 직전 봇 비활성화가 커밋되면 PUT 401·행 0·프레임 0`
- `STBOARD-S-16 PUT 커밋 직후 DELETE가 겹쳐도 owner의 마지막 프레임 = DB 최종 상태`

공용 준비 `apps/server/test/status-board/status-board-harness.ts`(봇·owner·가짜 시계·로그 줄 수집). 이 절의 별도 단위 테스트 파일은 없다 — 스키마 경계(S-04)·정규화 내용 비교(S-07, 키 순서·`generated_at`만 다른 PUT)·프레임 모양(S-08·S-09)은 위 통합 테스트가 고정한다. 보조: `apps/server/test/conversations/access-matrix.int.test.ts`(새 `account` 라우트 자동 수집).

웹 쪽 테스트 ID는 Designer 레인이 UI 명세(`docs/07-ui-spec/`)에서 정한다.

#### 6-10-3. 운영 반영 순서

백업 → `migrate --dry-run`(pending 1 = `0020`) → `migrate` → 서버 코드 반영·재시작(`REQUIRED_MIGRATION` = 0020). 이전 서버는 `status_boards`를 읽지 않으므로 migrate를 코드 반영보다 먼저 해도 안전하다. 퍼블리셔는 서버 배포 뒤 `board` 대상으로 전환한다(기본 `message` — 서버 배포 전 무변경).

#### 6-10-4. 상태판 항목 「확인」(dismiss) 테스트 ID (stbd-server, 2026-12-19 — ADR-008 §7·TRD R3.50, 제목 그대로)

수용 기준 ID SBD-AC-01–06(서버)·07(웹, web 레인)은 공유 계약 정본의 ID를 그대로 쓴다. 운영 반영: 마이그레이션 0 — 서버 코드 반영·재시작만. 봇이 `dismiss` 필드를 보내는 것은 서버 배포 뒤(이전 서버의 strict 스키마는 400).

통합 `apps/server/test/status-board/status-board-dismiss.int.test.ts`(최상위 `it`):

- `SBD-AC-01 dismiss 플래그가 있는 항목만 204, 없는 항목·남의 봇·없는 항목·상태판 없음은 같은 404`
- `SBD-SEC-01 dismiss 본문 1 KiB 초과는 413 payload_too_large(본문 수신 단계라 401보다 먼저)`
- `SBD-AC-02 dismiss 후 저장 문서·GET·프레임에서 그 항목이 빠지고 revision이 1 오른다(updated_at 불변, 프레임 1회)`
- `SBD-AC-02 로그는 이벤트명만(item 문자열·label·detail 0)`
- `SBD-AC-03 봇이 같은 항목을 다시 PUT해도 보류 중이면 저장되지 않고 응답 dismissed에 들어 있다`
- `SBD-AC-04 봇이 그 id를 빼고 PUT하면 보류에서 지워지고 다음 응답 dismissed에 없다`
- `SBD-AC-05 보류는 24h 후 만료, 상한 50`
- `SBD-AC-06 예약 키는 어떤 읽기 응답에도 나오지 않고, 봇 PUT 본문의 예약 키는 400`

경합 통합 `apps/server/test/status-board/status-board-race.int.test.ts`:

- `SBD-AC-03 dismiss 먼저 → PUT(같은 항목 재전송)은 dismissed=[id]·저장 items에 id 0`
- `SBD-AC-03 dismiss ∥ PUT은 같은 행 잠금(FOR UPDATE)으로 직렬화 — 보류 유실·항목 부활 0` — 테스트 트랜잭션이 행을 잠근 동안 PUT(제목 변경 + 같은 항목) → dismiss 순으로 잠금 대기(`pg_stat_activity` 1건 → 2건)시킨 뒤 풀고, PUT 제목 보존(dismiss가 잠그기 전에 읽으면 낡은 doc으로 덮어 유실 — 뮤테이션으로 확인)·저장 items에 항목 0·보류에 id 1을 단언

단위 `apps/server/test/status-board/dismissed.unit.test.ts`(보류 계산 순수 함수 — SBD-AC-01·03·04·05·06 경계: 만료 직전·정각(마지막 거르기)·다음 PUT, 상한 50 초과 시 가장 오래된 것 제거, 거른 문서로 내용 비교, 깨진 보류 무시). shared `packages/shared/test/status-board.test.ts` 「상태판 항목 「확인」(dismiss) 계약」(상수·`dismiss` true만·요청 strict·PUT 응답 상한·예약 키 strict 거부).

#### 6-10-5. 상태판 항목 「Orca에서 보기」(focus) 테스트 ID (lane-orca-focus, 2026-12-23 — ADR-008 §8·TRD R3.51, 제목 그대로)

운영 반영: 마이그레이션 0 — 서버·웹 코드 반영·재시작 → 열린 탭 새로고침 → 발행기의 `focus` 송신 켜기(이전 서버·이전 웹의 strict 스키마는 `focus`를 거부한다). 되돌릴 때는 발행기 송신을 먼저 끈다(ADR-008 §8).

통합 `apps/server/test/status-board/status-board-focus.int.test.ts`(최상위 `it`, 사람 POST는 실제 소켓):

- `SBFOCUS-AC-01 opened·ended·failed가 각각 기다리던 POST의 응답이 된다`
- `SBFOCUS-AC-03 만료된 요청은 claim되지 않고 만료 뒤 result는 404, POST는 no_reply`
- `SBFOCUS-AC-03 claim의 expires_in_ms = claim 순간의 남은 수명(갓 만든 요청 12000, 10초 뒤 2000)`
- `SBFOCUS-AC-04 owner 아님·다른 봇·상태판 없음·항목 없음·focus 없음·running 아님·비활성 봇은 모두 같은 404`
- `SBFOCUS-AC-05 판정 순서 403(Origin) → 413 → 401 → 403(CSRF) → 400`
- `SBFOCUS-AC-05 봇 result 판정: 토큰 없음 401, 본문 초과 413, 스키마 위반 400`
- `SBFOCUS-AC-05 봇 claim은 본문·Content-Type 없이만: 빈 JSON 본문 400, 1 KiB 초과 413, 다른 형식 415 — 요청은 소비되지 않는다`
- `SBFOCUS-AC-06 같은 항목을 동시에 2번 누르면 claim은 1건, 두 POST가 같은 결과`
- `SBFOCUS-AC-07 연결이 끊긴 미수거 요청은 claim되지 않는다(실제 소켓) — 다른 사람이 기다리면 유지`
- `SBFOCUS-AC-07 항목 판정(DB 조회) 중에 끊긴 요청은 대기에 오르지 않는다`
- `SBFOCUS-AC-07 인증(preHandler) 중에 끊긴 요청은 대기에 오르지 않는다`
- `SBFOCUS-AC-08 9번째 대기는 429 + Retry-After, claim 121번째도 429`
- `SBFOCUS-AC-08 같은 항목을 기다리는 9번째 사람은 429 + Retry-After, 앞의 8명은 같은 결과`
- `SBFOCUS-AC-09 다른 봇은 남의 요청을 claim·result할 수 없고, 모르는·끝난 id도 같은 404`
- `SBFOCUS-AC-09 토큰 가드 뒤 봇 비활성화가 커밋되면 claim은 401이고 요청을 받지 못한다`
- `SBFOCUS-AC-09 토큰 가드 뒤 토큰 폐기가 커밋되면 claim은 401이고 요청은 남아 같은 봇의 다른 토큰이 받는다`
- `SBFOCUS-AC-09 진행 중인 토큰 폐기는 claim이 커밋을 기다린 뒤 401(폐기와 직렬화)`
- `SBFOCUS-AC-09 토큰 가드 뒤 토큰 폐기가 커밋되면 result는 401이고 결과로 쓰이지 않는다`
- `SBFOCUS-AC-10 대기 중이거나 항목 판정 중인 POST가 있어도 app.close()는 1초 안에 끝난다(keep-alive 연결)`
- `SBFOCUS-AC-11 로그는 이벤트명과 결과 코드만(항목 id·request_id·label 0)`

단위 `apps/server/test/status-board/focus.unit.test.ts`(가짜 시계 — 실제 12초를 기다리지 않는다):

- `SBFOCUS-AC-01 opened·ended·failed가 기다리던 요청의 결과가 되고 남는 타이머·항목 0`
- `SBFOCUS-AC-02 claim이 없어도, claim 뒤 결과가 없어도 정확히 12초에 no_reply`
- `SBFOCUS-AC-03 타이머가 늦어도 시계로 만료된 요청은 claim·settle되지 않는다`
- `SBFOCUS-AC-03 claim은 그 순간의 남은 수명을 준다(1~12000ms, 시계가 뒤로 가도 상한을 넘지 않음)`
- `SBFOCUS-AC-03 claim 도중 시계가 만료 시각을 지나도 남은 수명 0을 주지 않는다`
- `SBFOCUS-AC-06 같은 항목은 요청 1건을 함께 기다리고, claim은 오래된 것부터 한 번씩만`
- `SBFOCUS-AC-07 기다리는 사람이 모두 끊긴 미수거 요청만 버린다`
- `SBFOCUS-AC-08 봇당 대기 8건, 9번째는 busy + 가장 오래된 만료까지 초(합류는 세지 않음, 봇끼리 독립)`
- `SBFOCUS-AC-08 한 요청을 기다리는 사람은 8명까지, 9번째 합류는 busy + 그 요청의 만료까지 초(한 명이 떠나면 다시 합류)`
- `SBFOCUS-AC-09 다른 봇은 남의 요청을 claim·settle할 수 없고, claim 안 한 요청은 settle되지 않는다`
- `SBFOCUS-AC-10 close는 모두 no_reply로 풀고, 그 뒤 요청은 기다리지 않는다`

단위 `apps/server/test/status-board/focus-service.unit.test.ts`(가짜 저장소 — `whileTokenLive` 호출 수를 센다):

- `SBFOCUS-AC-09 모르는·claim 안 한·남의·만료된 id의 result는 404이고 DB를 읽지 않는다`
- `SBFOCUS-AC-09 폐기된 토큰의 result는 claim된 id면 401, 모르는 id면 404`
- `SBFOCUS-AC-09 DB 확인 중에 만료되면 트랜잭션 안의 최종 판정이 404`

shared `packages/shared/test/status-board.test.ts` 「상태판 항목 「Orca에서 보기」(focus) 계약」 SBFOCUS-AC-12 5건(상수·결과 코드 집합·`focus` true만·요청·응답·claim·result strict·`expires_in_ms` 범위). 라우트 목록은 STBOARD-S-03이 고정한다.

## 7. 위험

| ID | 위험 | 영향 | 대응 | 상태 |
|---|---|---|---|---|
| R-01 | 테스트가 운영 DB `ohmyslack`에 붙음 | 실데이터 파괴 | DB 이름 `_test`·로컬 호스트 강제 + 전용 role의 `ohmyslack` CONNECT 없음 + 실행별 스키마(5-1) | 설계 |
| R-02 | 브라우저 자동 E2E 부재 | UI 회귀가 PR에서 안 잡힘 | 컴포넌트 테스트 + 프로토콜 E2E + 단계 게이트 수동 QA. 범위는 ⚖️-2 | ⚖️ |
| R-03 | iOS PWA 백그라운드에서 WS 끊김 | 복귀 직후 오래된 화면 | `visibilitychange` 복귀 때 항상 catch-up, 완료 전 최신 표시 금지(FR-SYNC-07, TRD:126) | 설계 |
| R-04 | 맥 잠자기·종료 | 모든 기기 접속 불가 | UI 연결 끊김 표시. 상시 구동 방식은 ⚖️-5 | ⚖️ |
| R-05 | 로컬 개발(http://localhost)과 운영(Serve HTTPS)의 쿠키 `Secure`·Origin 차이 | 개발에서는 통과, 운영에서 로그인 실패 | 쿠키·Origin 설정을 환경별로 분리(값 정본: TRD:132–133). G1 QA는 Serve HTTPS 경로에서 수행. 브라우저별 localhost `Secure` 쿠키 처리는 확인 필요 | 확인 필요 |
| R-06 | 문서 간 ID·이름 드리프트 | 테스트 매핑 누락 | `check:fr-coverage`가 PRD↔6-2 집합 불일치를 차단. API·이벤트 이름은 `shared` 스키마 한 곳(B5) | 설계 |
| R-07 | 클린룸 누출(참고 이미지·색·소리) | 상표·트레이드 드레스 위험 | `check:cleanroom` + `check:design-tokens` + W-04b 독자 제작 표기 + QA-FR-OPS-04 | 설계 |
| R-08 | `conversations.last_seq`·`sync_clock` 단일 행 잠금 경합 | 처리량 저하 | 개인 규모에서는 영향이 작다고 추정(미측정). `sync_clock`은 모든 변경 트랜잭션을 직렬화하므로(TRD:66) FR-SYNC-01 측정에서 확인 | 추정 |
| R-09 | 단일 프로세스 메모리 팬아웃은 재시작 시 이벤트 유실 | 일시적 미표시 | 재접속 catch-up이 메움(B4). 다중 프로세스는 범위 밖 | 설계 |
| R-10 | Node·PostgreSQL 버전 확정 | 엔진 고정 오류 | TRD:35 절차(Node 26 LTS 여부 확인 후 고정)와 PG 운영 버전 확인을 W-01 완료 조건에 넣음 | R3 정합 |
| R-11 | 디자인 레퍼런스 R3가 병렬 작성 중 | 구간·컴포넌트명이 이 문서 작성 후 바뀜 | 값을 복제하지 않고 § 인용 + 토큰 모듈 상수로 테스트(10절 A5). 테스트 파일명만 따라 바뀜 | 설계 |
| R-12 | Hermes 게이트웨이·플러그인 API 변경 | 어댑터 파손, Jarvis 대화·브리핑 중단 | 어댑터 계약 테스트를 가짜 ohmyslack 서버로 고정(W-20), Hermes 업데이트 후 `QA-FR-BOT-04` 재실행 | 설계 |

## 8. 하지 말 것 (개발 단계)

1. 운영 DB에 테스트·마이그레이션 실험을 하지 않습니다. `.env` 값을 읽거나 로그·문서에 남기지 않습니다.
2. shared-infra의 compose·`backup.sh`·ACL을 수정하지 않습니다. 테스트 DB·임시 복원 DB 생성은 승인 후 운영 절차로 합니다.
3. Redis·메시지 브로커·마이크로서비스를 넣지 않습니다(확정 결정 0-6).
4. 대화 본문을 기기 저장소에 지속 캐시하지 않습니다(FR-CLIENT-04). 기기에 남기는 것은 숫자 checkpoint와 분할선 레이아웃 폭 숫자(`split-prefs.ts`)뿐입니다.
5. Slack 코드·에셋·스크린샷·색·소리·폰트를 쓰지 않습니다. CLEANROOM 금지 문자열 목록을 다른 파일에 복제하지 않습니다.
6. Playwright·Puppeteer를 설치하지 않습니다(영환님 직접 지시, 6-1). 브라우저 확인은 ego-browser로만 합니다.
7. Tailscale Funnel을 켜지 않습니다. 서버를 `0.0.0.0`에 바인드하지 않습니다.
8. 수동 체크를 실행하지 않고 "PASS"로 표시하지 않습니다. 미검증은 미검증으로 보고합니다.
9. 정본 수치·구간·문구를 이 문서나 테스트 이름에 새로 정하지 않습니다. 상수 모듈을 거칩니다.

## 9. 결정 필요(⚖️) — 위험 순

| ID | 결정 | 권고 | 시점 |
|---|---|---|---|
| ⚖️-1 | 통합 테스트 DB 위치 | (A) shared-infra에 `ohmyslack_test` + 전용 role 생성 — 운영자(영환님) 승인 필요, CI와 같은 버전 / (B) 로컬 전용 별도 PostgreSQL 인스턴스(컨테이너) — shared-infra 무변경, 대신 운영 major와 맞추는 관리 필요. **A 권고**(운영과 같은 서버·버전에서 검증). 통합 테스트를 포기하는 안은 권하지 않습니다 | G0 |
| ⚖️-2 | 브라우저 자동 E2E 수준 | 직접 지시(6-1)를 유지하고 수동 QA(ego-browser·실기기)로 메우는 안 권고. 예외는 영환님만 정할 수 있습니다 | G0 |
| ⚖️-3 | CI 실행 위치 | GitHub Actions + 운영과 같은 PG major 서비스 권고. 비공개 저장소 사용량 조건은 확인 필요. 쓰지 않으면 로컬 게이트 + QA 재실행 | G0 |
| ⚖️-4 | FR-OPS-02 격리 복원 대상 DB | 드릴할 때만 만들고 끝나면 지우는 임시 DB 권고. 생성·삭제는 승인된 운영 절차로. 보존·RPO/RTO는 PRD ⚖️-3 | W-13 전 |
| ⚖️-5 | 맥 상시 구동(launchd 등)과 Tailscale Serve 설정 적용 | 런북 작성(W-12) 후 영환님이 적용. 이 문서는 적용을 승인하지 않습니다 | 파일럿 전 |
| ⚖️-6 | 커버리지 80%의 적용 범위 | 전 패키지 라인 80% 권고(영환님 전역 규칙). 부하·수동·`bin/` 운영 명령은 제외 | G0 |
| ADR-001 | Hermes 연동 D-1–D-7(어댑터·G1 포함·Web Push·첨부 저장·승인·어댑터 위치·토큰 만료) | 2026-11-08 영환님 ★ 전부 채택 — `docs/decisions/ADR-001-hermes-agent-integration.md` §8 | 결정됨(R3.3) |

## 10. 문서 간 정합 (R3 결과)

| # | 항목 | R3 처리 | 정본 |
|---|---|---|---|
| A1 | P0 FR 목록 | PRD v1.2의 33개로 6-2 전 행 재대조. 테스트 이름을 v1.2 수용 기준에 맞춰 갱신. R3.3: PRD v1.3 P0 42개(ADR-001)로 6-2에 9행 추가 | PRD §7 |
| A2 | 테이블 | 이 문서는 이름을 정하지 않음. W-05가 TRD §2를 그대로 구현 | TRD §2 |
| A3 | API·WS·커서 | 전역 `change_id` 커서·watermark·snapshot/410·`read.updated.thread_root_id`·전송 응답 `change_id`로 2-3 갱신 | TRD §3–4 |
| A4 | 수치·상태 코드·Node 버전 | 테스트는 `shared` 상수로 TRD 값을 읽음. 상태 코드는 TRD:105 | TRD §2·§3·§5 |
| A5 | 구간·폭·컴포넌트명·문구·키맵·IME·아이콘 | 값 복제 없이 § 인용. 디자인 R3 확정값을 토큰 모듈로 옮기고 테스트는 그 상수를 읽음. 작성 시점 디자인은 R1이라 최종값 대조는 Jarvis 통합 확인(PRD ⚖️-5) | 디자인 §3·§5–9·§11 |
| A6 | 계측 이벤트·허용 필드 | B6 로거·`metrics-allowlist.unit.test.ts`가 PRD §10 표를 구현 | PRD §10 |
| A7 | CLEANROOM 5절 원문 한 줄은 grep 실행 오류를 통과로 이어 갈 수 있음 | 원본은 수정하지 않고 `check:cleanroom`이 종료 코드를 분기(5-1). 원문 개정 여부는 CLEANROOM 소유자 판단 | CLEANROOM.md(이 문서 범위 밖) |
| A8 | 초기 owner 운영 증거 | `BOOT-01`(6-2 하단)·W-05b·G1 ②로 추적 | 이 문서(PRD:140, :197) |

**남은 ⚖️ 미정합 — 없음(문서 간 계약 충돌 기준).** 단, 디자인 레퍼런스 R3 최종값과의 대조는 이 문서 작성 시점에 불가능했으므로 Jarvis 통합 확인 대상으로 남깁니다(A5). 9절 ⚖️-1–6은 영환님 운영 결정이며 문서 충돌이 아닙니다.

## 사실 / 추정 / 확인 필요

- **사실:** PRD v1.2의 우선순위 P0 FR은 33개였고(PRD 표 grep, PRD:188), R3.3에서 PRD v1.3 P0 42개(ADR-001 D-2)에 맞춰 6-2 표를 42행으로 늘렸습니다. TRD R3는 전역 `change_id` 커서·snapshot/410·`read.updated.thread_root_id`·상태 코드 표·TR-SEC-01–10을 정했습니다(TRD:53–54, :94–105, :118, :141–152). 브라우저 자동화 금지는 `~/.claude/rules/verification.md`의 사용자 지시입니다. 작성 시점 디자인 레퍼런스 파일은 R1(v0.1)이었습니다.
- **추정:** 모듈 6개 분할, slice 순서, 크기 S/M/L, 단일 행 잠금 경합 영향, iPhone 지연 합산치는 설계 판단입니다. 측정이나 구현 결과가 아닙니다.
- **확인 필요:** GitHub Actions 사용 조건, Electron fuse 이름의 착수 시점 표기, 브라우저별 localhost `Secure` 쿠키 처리, Node 26 LTS 여부·PostgreSQL 운영 버전(TRD:35), 디자인 R3 최종 구간·컴포넌트명.

## 변경 이력

| 버전 | 날짜 | 내용 |
|---|---|---|
| R1 | 2026-11-07 | 최초 작성. PRD v1.1(P0 FR 33개)에 매핑. TRD·디자인 레퍼런스는 미도착이라 가정으로 표시 |
| R3 최종안 | 2026-11-07 | R2 Must-fix 13건 반영(거절 0). PRD v1.2·TRD R3 기준으로 6-2 전 행 재작성, 전역 커서 흐름, 접근 메타 레지스트리, `check:cleanroom` 종료 코드 분기, `check:fr-coverage` 진행/판정 모드, `check:no-persist-cache` 정의, 필수 보조 증거 열, 독자 에셋 W-04b, BOOT-01, TR-SEC 보조 표, FR-SYNC-01 같은 시계 표시 측정 추가 |
| R3.2 (NC-01) | 2026-11-07 | THREAT_MODEL NC-01·TRD R3.2 반영: 6-3을 `TR-SEC-01`–`12` 5열 표로 바꾸고(자체 지정 02·06·11, 나머지 `→ FR` 참조), 5-1 `check:fr-coverage` 입력에 6-3 추가 |
| R3.3 (ADR-001) | 2026-11-08 | ADR-001 D-1–D-7 ★ 채택 반영: 모듈 bots·attachments·push, 경계 규칙 B9·B10, access 메타 `attachment`·`bot`, G1 P0 42개·Hermes 증거, 6-2 9행(FR-BOT-01–06·FR-MSG-10·FR-OPS-05·FR-CLIENT-05)·6-3 3행(TR-SEC-13–15, `check:fr-coverage` ID 집합 15), WBS W-18–W-24, R-12 |
| R3.4 (BOT_CHANNEL_SPEC) | 2026-11-10 | 봇 채널 참여 P1 FR(영환님 결정, BOT_CHANNEL_SPEC §10-1 Q1–Q8 ★ 채택): 2-4 `conversation` 메타 예시에 봇 추가·제거 라우트, 단계 P2 v1 후보에 FR-BOT-08–11, 새 절 6-6 P1 선택 FR 매핑(4행). 6-2·6-3·P0 42개 불변 |
| R3.5 (ADR-002 정합) | 2026-11-13 | ADR-002 1단계 정본 정합(p2s1-canon-align): 6-6에 FR-OPS-09·FR-AUTH-04 행, WBS W-25–W-30(1a 구현 완료·미배포, 1b S1·A1·W1, 1c 서버·웹), B10 문서 판정기 한 줄, 6-3 TR-SEC-14에 FR-OPS-09 참조. 6-2·P0 42개 불변 |
| R3.6 (p2s1-attach-order) | 2026-11-14 | TRD R3.7 첨부 표시 순서: WBS W-31(마이그레이션 `0007`), 6-2 FR-OPS-05 보조 증거에 `attachment-order.int.test.ts`. 6-2 지정 테스트·P0 42개 불변 |
| R3.7 (msg-next-spec, 제안) | 2026-12-06 | 3단계 후보 설계: WBS W-32·W-33(3a 스레드 알림 끄기)·W-34·W-35(3b 나중에 알림), 새 절 6-7(3단계 테스트 목록·마이그레이션 SQL 초안 — 6-6 행은 구현 레인이 테스트와 같은 PR에서). 6-2·6-6·P0 42개 불변 |
| R3.8 (stage3a-server) | 2026-12-06 | W-32 구현: 6-6에 FR-MSG-15 행 추가(지정 `thread-mute.int.test.ts`), 6-2 FR-CLIENT-05 보조 증거에 `thread-mute-push.int.test.ts`(끈 스레드 예외), 6-7-1 서버 항목 이관. 6-2 지정 테스트·P0 42개 불변. W-33(웹)·3b(W-34·W-35)는 제안 유지 |
| R3.9 (reminders-server) | 2026-12-07 | W-34 구현: 6-6에 FR-MSG-16 행 추가(지정 `reminders.int.test.ts`, 보조 스케줄러·격리·레이트리밋·push 단위), 6-7-2 서버 항목 이관, W-34 운영 반영 순서(웹 먼저 → 백업 → `migrate --dry-run` → `migrate` → 재시작). 6-2 지정 테스트·P0 42개 불변. W-35(웹)는 제안 유지 |
| R3.9 (g1-gate-order) | 2026-12-06 | 5-3에 `pnpm gate:g1` 행(G1 판정 순서 고정·perf 부하 가드 env). 6-2·P0 42개 불변 |
| R3.10 (sec-low-docs) | 2026-12-06 | 보안 Low 수정 #139–#141 반영: 2-4 `attachment` 행에 사람 업로드 가드 순서(onRequest: 세션·동시 → `Content-Length`(411) → 25 MiB(413) → 대화 write → 미결속·분·일 상한(429), 정본 TRD §6-1-1 (2)) 기록. 코드 변경 없음(문서 정합) |
| R3.11 (thread-mute-web) | 2026-12-07 | W-33 웹 구현: WBS W-33 상태 제안 → 구현, 6-7-1 웹 행에 지정 컴포넌트 테스트·데이터 계층 테스트 경로. 6-2·6-6·P0 42개 불변 |
| R3.12 (reminders-web) | 2026-12-07 | W-35 웹 구현: WBS W-35 상태 제안 → 구현, 6-7-2 웹 행에 컴포넌트·시각 계산·데이터 계층·SW 테스트 경로. 6-2·6-6·P0 42개 불변 |
| R3.13 (docprev-adr 설계 → R3.14 채택) | 2026-12-09 | 첨부 미리보기 설계(ADR-005 제안, TRD R3.18 제안, PRD FR-OPS-10 제안): 새 절 6-8(모듈 구성·단계 S1–S4 축 1개씩·지정 테스트 제목 제안·채택 시 개정 목록). 6-2·6-6·B10·2-4·WBS·P0 42개 불변 |
| R3.14 (docprev-docs, ADR-005 채택) | 2026-12-09 | ADR-005 채택(영환님 승인) 개정: B10 「서버 프로세스 안에서 0, 변환은 격리 컨테이너에서만」, 2-4 `attachment` 행에 미리보기 라우트 3개, WBS W-36–W-39(S1–S4), 6-8 제안 표기 제거·docprev-spike 실측 반영(대기열 5·실행 마감 35초·성공 판정·S4 = H2Orestart 활성), 6-8-3 S4 지정 테스트 제목 개정. 6-2·6-6·P0 42개 불변(6-6 FR-OPS-10 행은 구현 레인이 테스트와 같은 PR에서) |
| R3.15 (docprev-docs-fix, Security 리뷰 반영) | 2026-12-09 | docprev-docs-sec SEC-REPORT 반영(TRD R3.20): B10 「서버 프로세스와 호스트 자식, 형식 파싱 포함, docker 호출 1곳, 출력 불신」(F-07), WBS W-37(사용자당 2·대기 상한 275초·래칫)·W-38(VBA 표본 게이트·리비전 고정), 6-8-1 워커·게이트 행 + `child_process` 래칫 S2 구현 항목, 6-8-3 보조 칸에 T-01–T-11. 지정 테스트 제목·6-2·6-6·P0 42개 불변 |
| R3.16 (docprev-s1-fix3) | 2026-12-09 | 영환님 결정(ADR-005 §7 D1, QA docprev-s1 D-1·D-2): S1 HTML = 원문 텍스트. 6-6 FR-OPS-10 HTML 행 지정 테스트를 `FR-OPS-10 HTML 첨부는 다운로드 Range 1건으로 받아 태그 문자열 그대로 pre에 표시하고 iframe은 0이다`(웹 `text-preview.test.tsx`)로 교체, 6-8-2 S1/S2 행·6-8-3 S1·S2 지정 테스트(`/render` 행과 T-05·T-06을 S2로, 정화 요구 추가)·2-4 `attachment` 행(`/render` S2)·WBS W-36 범위 정합. S1 `/render` 라우트 제거 |
| R3.17 (docprev-s2-fix1) | 2026-12-09 | S2 구현 리뷰·Security·QA 반영(TRD R3.22): 6-8-3 S2 lifecycle 행 보조 칸에 겹침 재현·docker 불가 기억·판정 순서·킬 스위치·일일 생성 바이트 상한·워커 인자/env/잔여 컨테이너·래칫 우회 테스트 추가. 지정 테스트 제목·6-2·6-6·P0 42개 불변 |
| R3.18 (docprev-s3) | 2026-12-10 | S3 Office 미리보기 구현(TRD R3.24): 6-6 FR-OPS-10 Office 행 추가(지정 테스트 = 6-8-3 S3 제목 그대로, 통합 `preview-office.int.test.ts`), 기존 PDF·텍스트 행 보조 칸의 「Office·HWP 카드 진입 0」은 S3부터 「HWP 카드 진입 0」(웹 테스트 갱신). 6-2·P0 42개 불변 |
| R3.19 (docprev-s3-fix1) | 2026-12-10 | S3 리뷰·Security 반영(TRD R3.25): W-38 완료 기준에 VBA 게이트 실측 결과(xlsm 유효 대조·docm 코드 미적재·pptm·OLE 바이너리 잔여), 6-6 FR-OPS-10 텍스트·PDF 행 보조 칸 「HWP 카드 진입 0」·PDF 행 제목 설명 한 줄, Office 행 T-08 ② 갱신. 지정 테스트 제목·6-2·P0 불변 |
| R3.20 (docprev-s3-fix2) | 2026-12-10 | S3 review2·sec2 반영(TRD R3.26): W-38·6-6 Office 행 T-08 ②에 docm 적재 대조(S3 odt 유효·Basic 0 / 대조 odt 적재)와 「대조」 it 분리(대조 이미지 없으면 skipped). 지정 테스트 제목·6-2·P0 불변 |
| R3.21 (docprev-s4) | 2026-12-10 | S4 HWP·HTML 렌더·Q7 수용(TRD R3.27): W-38 VBA 잔여 **수용(2026-12-10 영환님, ADR-005 §7 Q7)**, W-39 범위(JRE 리비전·`ADD --checksum` H2Orestart·고정 필터 `hwp`·`hwpx`·`html`·HTML 「미리보기」·「원문」 전환·G-195), 6-8-2 S4 행(HWP + HTML 렌더 — ADR-005 §7 D1 개정 ★)·S2 행에서 `/render` 제거, 2-4·6-8-1 `/render`·`RENDER_CSP`·정화 iframe 폐기(미구현) 표기, 6-8-3 S2 HTML 렌더 지정 테스트·T-05·T-06 폐기 표기·T-07 `'self'` 예외 0·S4 보조 칸, 6-8-4 라우트 2개. 6-6·6-2·P0 불변(6-6 HTML·HWP 행 갱신은 구현 레인이 테스트와 같은 PR에서) |
| R3.22 (docprev-html·r2) | 2026-12-10 | ADR-005 §7 D1 원안 복귀(영환님 「2」 — S4 LibreOffice HTML PNG 렌더는 현대 CSS 깨짐으로 폐기)·r2(SVG 안전 부분집합·조각 참조·입력 상한 8 MiB), TRD R3.29: 2-4 `attachment` 행 `/render` 복귀, WBS W-36 주석·W-40 신설(S5), 6-6 FR-OPS-10 HTML 행 지정 테스트를 현재 웹 테스트 제목으로 교체 + `/render` 통합 행 추가(`preview-html.int.test.ts`), lifecycle·Office·HWP 행 보조 칸 정합, 6-8-1 `preview-routes.ts`·`preview-repo.ts`·`repo.ts`·웹 행, 6-8-2 S4 행 HTML 폐기 표기·S5 행 신설, 6-8-3 S5 지정 테스트 2행(T-05·T-06 정화 표본·실브라우저), 6-8-4 라우트 3개. P0 42개 불변 |
| R3.23 (docprev-snap-impl) | 2026-12-10 | ADR-005 §7 D1-a(좁은 화면 HTML 「전체 보기」 = Chromium 페이지 PNG, 「화면 맞춤」 폐기)·TRD R3.32: 6-8-2 단계 S6 행(이미지 구성·크기·Chromium 리비전·digest, 계약 축·종료 조건 — Security 독립 검토 미실시), 6-8-4 맞춤 보기 성능 근거를 이력으로 돌리고 스냅샷 근거·수치 추가, TRD 절 번호 이동에 따라 W-39·6-8-2 S4 행의 「TRD §6-1-2 (11)」 → (12). 지정 테스트 제목·6-2·6-6·P0 42개 불변(구현 레인이 같은 PR에서) |
| R3.24 (docprev-sharp) | 2026-12-11 | 「전체 보기」 글자 가독성(영환님 운영 실사용 2026-12-11)·TRD R3.35: 6-8-2 단계 S6 행 PNG 1920×2700·digest(`:s6-sharp-dev` `sha256:fc143202…`), 6-8-4 실측(1600·2700·3600 시간·메모리·바이트, iOS 시뮬레이터, 가독성). 스냅샷 전용 상한 `PREVIEW_SNAPSHOT_MAX_EDGE_PX` 2700 — PDF·Office·HWP 1600 불변, 마이그레이션 0 |
| R3.26 (dnd-server) | 2026-12-12 | 폴더 안 채널 순서(TRD R3.38, UI_STATES §2-22-16 ★1안): 6-6 FR-CONV-07 보조 칸에 DND-AC-22 int 항목 추가. 운영 반영: 백업 → `migrate --dry-run`(pending 1 = `0019`) → `migrate`(이전 서버를 띄운 채 먼저 실행해도 안전 — `DEFAULT 0`) → 서버 코드 반영·재시작(`REQUIRED_MIGRATION` = 0019). 6-2·P0 42개 불변 |
| R3.25 (sidebar-folders-server) | 2026-12-12 | 사이드바 폴더(PRD FR-CONV-07 P1, TRD R3.36, ADR-006): 6-6에 FR-CONV-07 행 추가(지정 `sidebar-folders.int.test.ts`; 웹 `it` 제목은 Designer FOLDER-AC-nn — 웹 레인이 보조 칸 정합). 운영 반영 순서: 백업 → `migrate --dry-run`(pending 1) → `migrate`(`0018`) → 서버 코드 반영·재시작(0018 없이 새 서버가 기동하면 채널 삭제·폴더 라우트가 `42P01`로 실패, 이전 서버는 테이블을 읽지 않으므로 migrate 먼저가 안전). 6-2·P0 42개 불변 |
| R3.28 (search3-server) | 2026-12-13 | 검색 2단계 필터(PRD FR-OPS-06, TRD R3.41, ADR-007 §3): 새 소절 6-9-2a(`filters.ts`·`scopeFilter`·커서 지문·오류 분류, 테스트 ID SEARCH3-SRV-01–14, 로그 카나리아 판단), 6-6 FR-OPS-06 보조 칸에 필터 테스트 파일. 마이그레이션·인덱스 0. 6-2·P0 42개 불변 |
| R3.27 (search-server) | 2026-12-13 | 메시지 검색 1단계(PRD FR-OPS-06 P1, TRD R3.39, ADR-007): 2-1 디렉터리에 `modules/search/`, 새 절 6-9(모듈 구성 `index`·`routes`·`service`·`repo`·`cursor`·`matches`, 서버 테스트 ID SEARCH-SRV-01–13, 한국어 합성 질의 세트 6-9-3 표), 6-6 FR-OPS-06 행(지정 테스트 `apps/server/test/search/search-access.int.test.ts`). 마이그레이션 0. 6-2·6-6·P0 42개 불변 |
| R3.29 (stboard-server) | 2026-12-13 | 봇 상태판(PRD FR-BOT-12 P1, TRD R3.42, ADR-008): 2-1 디렉터리에 `modules/status-board/`, 6-6에 FR-BOT-12 행(지정 `apps/server/test/status-board/status-board.int.test.ts` STBOARD-S-01 — 서버 레인 테스트와 같은 통합에서 머지), 새 절 6-10(구성·서버 테스트 ID STBOARD-S-01–13·운영 반영 순서), WBS W-41(서버)·W-42(웹 1단계)·W-43(퍼블리셔). 운영 반영 순서: 백업 → `migrate --dry-run`(pending 1 = `0020`) → `migrate` → 서버 코드 반영·재시작(`REQUIRED_MIGRATION` = 0020). 6-2·P0 42개 불변 |
| R3.30 (stbd-server) | 2026-12-19 | 상태판 항목 「확인」(dismiss, ADR-008 §7 개정·TRD R3.50·PRD 1.29 FR-BOT-12 하위 항목): 6-10-1 구성표에 shared 새 상수·스키마, 메인 리스너 dismiss 라우트, 보류 계산 `dismissed.ts` 행 추가, 6-10-2 S-03 제목 개정(사람 리스너 쓰기 = 항목 확인 1개), 새 소절 6-10-4(SBD-AC-01–06 테스트 제목·경합 테스트·단위 테스트). 마이그레이션 0, 6-6 FR-BOT-12 지정 테스트·FR 수·P0 불변 |
| R3.31 (stbd-fix2) | 2026-12-19 | 교차 리뷰 P3-2: 6-10-1 dismiss 라우트 행에 `bodyLimit` 1024·413(본문 수신 단계라 401·403보다 먼저), 로그 행에 `status_board_dismiss`, 6-10-4 테스트 목록에 `SBD-SEC-01`·`SBD-AC-03 dismiss 먼저 → PUT` 추가(코드 `5a88b174`와 동기화). 코드 변경 0 |
| R3.32 (lane-orca-focus) | 2026-12-23 | 상태판 항목 「Orca에서 보기」(focus, ADR-008 §8·TRD R3.51·PRD 1.30 FR-BOT-12 하위 항목): 2-2 B4에 메모리 대기 예외 1개, 6-10-1에 메인 focus·봇 claim/result 라우트와 `focus.ts` 행·shared 새 상수·스키마, 사람 쓰기 라우트 1개 → 2개(6-10-2 S-03 제목 개정), 새 소절 6-10-5(SBFOCUS-AC-01–12). 마이그레이션 0, 6-6 지정 테스트·FR 수·P0 불변 |
| R3.33 (lane-orca-focus-sfix) | 2026-12-23 | 「Orca에서 보기」 보안 검토 후속(TRD R3.52): 6-10-1 focus·claim/result 행 판정 순서 정정·`whileBotActive` → `whileTokenLive`(토큰 미폐기 재확인)·`STATUS_BOARD_FOCUS_WAITERS_MAX`, 6-10-5 테스트 제목 1개 개정·통합 6·단위 3·shared 1개 추가. 마이그레이션 0, 6-6 지정 테스트·FR 수·P0 불변 |
| R3.34 (lane-orca-focus-fix2) | 2026-12-23 | 「Orca에서 보기」 검토 후속(TRD R3.53): 6-10-1 claim/result 행에 result의 DB 전 404, 6-10-5 통합 1·단위 3개(`focus-service.unit.test.ts`) 추가. 마이그레이션 0, 6-6 지정 테스트·FR 수·P0 불변 |

### R3.1 Jarvis 정합 (2026-11-07)
- §5-1 `pnpm -r test -- --coverage` → `pnpm -r test --coverage` (pnpm 10.30.2는 `--`를 vitest에 넘겨 커버리지가 꺼짐, G0 레인 실측).
- §2-1·W-04b 폰트: 서브셋 서술을 디자인 §3-1(공식 빌드 무수정)에 맞춤.
- ⚖️-1 결정: (A) 채택 — shared-infra `ohmyslack_test` DB + 전용 role `ohmyslack_test`(운영 `ohmyslack` CONNECT 없음) 생성 완료. 접속 정보는 저장소 루트 `.env.test`(600, git ignore).
- ⚖️-2(자동 E2E 없음)·⚖️-3(GitHub Actions)·⚖️-6(전 패키지 라인 80%): 권고안 채택.

### R3.2 Jarvis 정합 (2026-11-07)
- BOOT-01 지정 테스트 파일 경로를 구현 위치 `apps/server/test/auth/bootstrap.int.test.ts`로 정정(W-05b). 지정 이름 중 "이후 초대 발급과 member 수락" 단언은 W-06b가 같은 `it`에 추가.

## 리뷰 반영 기록

처리 합계: **Must-fix 13건 — 반영 13, 거절 0, 부분 0.** Should-fix는 아래 표에 함께 적었습니다. 줄 번호는 이 파일(R3) 기준입니다.

| 리뷰어 | 항목 ID | 처리(반영/거절/부분) | 변경 위치 file:line 또는 거절 근거 |
|---|---|---|---|
| GPT-Sol | SOL-V1 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:181` — grep 종료 코드 0/1/2+ 분기, 정본 블록 읽기, 자체 테스트 fixture; `:140` W-02 완료 조건; `:284` FR-OPS-04 지정 테스트; `:380` A7(원본 미수정) |
| GPT-Sol | SOL-V2 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:82` B2 — 전 라우트·WS 동작 `access` 메타 필수; `:98` 2-4 메타 정의·대상 라우트(`/api/messages/{id}`·replies·`/api/sync`·`read-state`·subscribe 포함)·비참여/나감/비활성 매트릭스; `:260` FR-CONV-04 |
| GPT-Sol | SOL-V3 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:246` 지정 테스트 + 필수 보조 증거 열; `:262` MSG-02 커밋/롤백·서버 재기동 통합 테스트; `:269`·`:322` SYNC-01 같은 시계 표시 지연 측정; `:272` SYNC-04 배지 컴포넌트·실기기 |
| GPT-Sol | SOL-V4 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:119` G0 도구 smoke 게이트 / `:120` G1 완전 FR 게이트 분리; `:195` 진행·판정 모드, 지정 테스트 유일성·skip/todo/only·실행 결과·수동 증거 필드 대조; `:222` 수동 증거 형식 |
| GPT-Luna | Must-fix 1 (테스트 경로) | 반영 | `docs/04-dev-design/DEV_DESIGN.md:75` 경로 정본·탐색 범위; `:252`–`:284` 6-2 전 행 `apps/server/test/…`·`apps/web/test/…` 전체 경로 |
| GPT-Luna | Must-fix 2 (MSG-02 영속성) | 반영 | `docs/04-dev-design/DEV_DESIGN.md:262` 보조 `durability.int.test.ts`(커밋 후 응답·롤백·재기동 후 조회) — SOL-V3과 같은 변경 |
| GPT-Luna | Must-fix 3 (CLIENT-07) | 반영 | `docs/04-dev-design/DEV_DESIGN.md:280` 지정 테스트에 스레드 닫기 후 답글 버튼 포커스 복귀, 수동 200% 확대 |
| GPT-Luna | Must-fix 4 (커서 범위) | 반영 | `docs/04-dev-design/DEV_DESIGN.md:90` 2-3 — TRD 계정 전역 `change_id` 커서·기기별 checkpoint 1개·watermark·410 snapshot·구독 replay; `:270` SYNC-02 두 대화 이상·410 경로 |
| Claude-Fable | D-1 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:276` CLIENT-01 wide·medium 구간; `:277` CLIENT-02 모든 구간·경계 전후, QA 폭은 디자인 §11 목록 인용(값 복제 없음 — 디자인 R3 병렬) |
| Claude-Fable | D-2 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:311` 6-4 사례 3(`compositionend` 직후 같은 틱 Enter, `isComposing=false`); `:268` FR-MSG-08 |
| Claude-Fable | D-3 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:187` `check:no-persist-cache` 정의(lint·SW/checkpoint 단위 테스트·빌드 산출물 검사); `:87` B7 예외 2파일 — 숫자 checkpoint는 TRD:103 근거 |
| Claude-Fable | D-4 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:143` W-04b 독자 제작 아이콘·심볼·favicon·폰트 서브셋(목록 정본: 디자인 §9·§3-2); 2-1 트리 `public/icons`·`public/fonts` |
| Claude-Fable | D-5 | 반영 | SOL-V2와 같은 변경 — `docs/04-dev-design/DEV_DESIGN.md:82`, `:98`: 경로 변수명 대신 전체 라우트 수집, `message` 메타는 `messages.service`가 대화 해석 후 `assertAccess` |
| GPT-Sol | Should-fix 1 (테스트 DB) | 반영 | `docs/04-dev-design/DEV_DESIGN.md:202` 로컬 호스트·전용 role·실행별 스키마; `:363` ⚖️-1 별도 로컬 인스턴스 대안 비교 |
| GPT-Sol | Should-fix 2 (브라우저 도구 서술) | 부분 | `docs/04-dev-design/DEV_DESIGN.md:239` 금지는 설계상 확대가 아니라 직접 지시(`~/.claude/rules/verification.md` 2026-09-15: 저장소·스크래치패드 설치 금지)임을 근거와 함께 명시. 서술 축소는 하지 않음 |
| GPT-Sol | Should-fix 3 (구간·TR-SEC 표) | 반영 | `docs/04-dev-design/DEV_DESIGN.md:276`–`:277` 구간; `:294` 6-3 TR-SEC 보조 표 |
| GPT-Luna | Should-fix 1 (1:1 의미) | 반영 | `docs/04-dev-design/DEV_DESIGN.md:246` |
| GPT-Luna | Should-fix 2 (API·이벤트 예시) | 반영 | `docs/04-dev-design/DEV_DESIGN.md:90` 전송 응답 `change_id`, `read.updated.thread_root_id` |
| GPT-Luna | Should-fix 3 (PG 버전 조건부) | 반영 | `docs/04-dev-design/DEV_DESIGN.md:207` 5-2 운영 major 확인 후 고정; `:139` W-01 |
| Claude-Fable | D-6 / D-8 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:90` 2-3 전역 커서·전송 응답 TRD 값 |
| Claude-Fable | D-7 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:193` `check:design-tokens`; `:140` W-02 |
| Claude-Fable | D-9 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:255` AUTH-05 403; `:260` CONV-04 보조 404/401/403; `:265` MSG-05 403/404 (정본 TRD:105) |
| Claude-Fable | D-10 | 반영(상대 문서) | PRD:194에서 GPT-Sol이 FR 표 5열 계약 반영. 이 문서는 `docs/04-dev-design/DEV_DESIGN.md:248` 6-2 표 형식 계약을 짝으로 추가 |
| (정합) | PRD ⚖️-5 초기 owner 운영 증거 | 반영 | `docs/04-dev-design/DEV_DESIGN.md:292` BOOT-01; `:145` W-05b; `:120` G1 ② |