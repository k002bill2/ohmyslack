# ADR-008 봇 상태판 — 진행 현황을 메시지 밖 별도 화면으로

- 상태: **채택** (2026-12-13 영환님 직접 요청 = ADR-002 §3 「사용 증거 후」 조건 충족). 1단계(서버 계약 + 사이드바 행·화면) 범위. 2단계(플로팅 레이어)는 같은 데이터의 웹 전용 후속.
- 관련: PRD FR-BOT-12(P1) · TRD §2 `status_boards`, §3 `GET /api/status-boards`·`PUT`/`DELETE /api/bot/v1/status-board`, §4 `status_board.updated`, §5 상한, §5-2 (6)·(7)(R3.42) · DEV_DESIGN 6-6 FR-BOT-12·6-10 · 마이그레이션 `apps/server/migrations/0020_status_boards.sql` · shared `packages/shared/src/status-board.ts` · UI 명세 `docs/07-ui-spec/`(Designer 레인 병행) · ADR-001(봇 연동) · ADR-002 §3
- 참고 출처: 일반 관념(봇 상태 게시). 상용 메신저 코드·화면 참고 없음(`CLEANROOM.md`).

## 1. 문제
Jarvis는 지금 owner와의 DM 메시지 1건을 5초마다 PATCH해 진행 현황판으로 쓴다. 현황이 대화 흐름 속에 묻히고, 메시지 수정이 대화·sync 변경 로그를 계속 늘린다. 영환님 요청(2026-12-13): 「진행 현황(상태 모니터링)을 Jarvis DM 메시지 안에 두지 말고, 사이드바 『새 글』 아래 별도 항목으로 확인하게 하고, 이어서 완료되지 않은 진행 현황을 항상 보이는 레이어로도 띄워 달라」(선택 2 = 1단계 사이드바 항목+화면, 2단계 플로팅 레이어).

## 2. 결정
봇 1개당 상태판 1개를 서버에 두고, 봇이 통째로 올리며(PUT 전체 교체), 그 봇의 owner 1명만 본다.
- 쓰기: 봇 리스너 `PUT /api/bot/v1/status-board`(본문 = 제목·항목 목록·계산 시각, 전체 교체)와 `DELETE /api/bot/v1/status-board`(멱등 204). 사람용 쓰기 API는 없다.
- 읽기: 메인 리스너 `GET /api/status-boards`(`access: account`) — 요청자가 owner이고 활성인 봇의 상태판만(`bot_user_id` 오름차순). 다른 사람은 빈 목록.
- owner 판정: 봇 워크스페이스의 활성 owner 중 `user_id` 오름차순 첫 행 1명 — `GET /api/bot/v1/me`의 `owner_user_id`와 같은 규칙(같은 출처). 프레임 대상도 같은 판정.
- 내용 비교: `title` + `items`를 키 정렬 정규화 JSON으로 직전 값과 비교한다(`generated_at` 제외). 같으면 `revision`·저장 문서·프레임 변화 0, `updated_at`만 갱신(생존 신호) — 저장 문서는 직전 `generated_at`을 그대로 둔다(퍼블리셔가 주기마다 새 계산 시각만 바꿔 보내도 내용 불변). 다르면 교체·`revision` +1(첫 PUT = 1)·프레임 1회.
- 링크: 항목의 `link.conversation_id`는 봇이 읽을 수 있는 대화여야 한다 — `conversations.service.assertAccess(봇, 대화, 'read')` 단일 경계(B2). 비참여·없는·삭제된 대화는 모두 같은 400 `status_board_link_invalid`(존재 은폐). `message_id`는 형식만 본다. 웹은 접근 가능한 대화일 때만 이동시킨다.
- 실시간: 내용이 바뀐 PUT과 행이 있던 DELETE의 커밋 후 `status_board.updated`(board 또는 null)를 그 봇 owner의 사람 연결에만 보낸다(B3). 웹은 시작·재연결·410 리셋 때 GET으로 다시 맞추고 늦게 온 낮은 `revision`은 버린다(B4 — 진실의 원천은 DB).
- 평문: 모든 문자열은 평문이다. 웹은 텍스트 노드로만 그리고 마크다운·HTML·자동 링크 해석 0.
- 폭주 상한: 봇 user id별 버킷 `status_board` 30회/분(기존 봇 리스너 메모리 limiter `bots/rate-limit.ts` 재사용, 초과 429 + `Retry-After`), 본문 32,768바이트는 라우트 `bodyLimit`(413), 항목 50개. 토큰은 본문을 받기 전(onRequest)에 판정한다.
- 로그: 필드는 `event`(`status_board_put`·`status_board_delete`)와 PUT의 `byte_size`만 — 제목·항목 문구·`revision` 기록 0(B6).
- 상한·오류 코드·판정 순서(401 → 413 → 400 스키마 → 429 → 400 link): TRD §3·§5·§5-2(R3.42) 정본, shared 상수.
- 수명: 봇 비활성화(로컬 CLI `bin/bot-admin.ts` → repo `disableBotRows`)는 같은 트랜잭션에서 행을 지우고, GET은 활성 봇만 거른다. 봇 `users` 행 실삭제는 FK `ON DELETE CASCADE`.

## 3. 범위
- 1단계(이번): 서버 계약(위 2절) + 웹 사이드바 「진행 현황」 행(「새 글」 바로 아래, 미완료 배지)·전용 화면 `/status` + 퍼블리셔 `board` 대상 추가(기존 메시지 PATCH 모드 유지, 서버 배포 후 전환).
- 2단계(웹만, 같은 데이터): 미완료 항목이 있을 때 항상 보이는 접힌 플로팅 레이어 → 펼침 패널. 서버 계약 변화 0.
- 범위 밖: 푸시 알림, sync·`conversation_changes` 기록, 메시지 본문화, 마크다운·HTML 렌더, 사람이 쓰는 상태판 API(예외: 2026-12-19 §7 개정 — owner의 항목 「확인」 1개), 여러 사람 공유(사용 증거 후 후보).

## 4. 계약 축 (ADR-002 — 단계당 1개)
봇 상태판 API(봇 쓰기 2 + 사람 읽기 1) + owner 프레임 1개(`status_board.updated`). 선례는 `saved.changed`·`sidebar_folders.changed`(사용자 범위 프레임). 푸시·sync(`GET /api/sync`)·`conversation_changes`·메시지·기존 응답 스키마·Hermes 플러그인(`integrations/**`) 변화 0. 기존 테이블 변경 0 — 봇 비활성화 트랜잭션에 행 삭제 1문장만 더한다.

## 5. 기각한 대안
1. **기존 DM 메시지 PATCH 유지:** 요청(메시지 밖 별도 항목)을 충족하지 못한다. 5초마다 수정이 `conversation_changes`·sync 보존 한도(100,000행)를 소모하고(TM-BOT-07과 같은 압력), 대화 unread·스레드·검색 결과에 현황 문구가 섞인다.
2. **sync change(`conversation_changes`)로 싣기:** 상태판은 대화에 속하지 않는 봇 개인 상태다. 전역 변경 로그에 넣으면 대화 멤버십 필터·410 보존 경계·봇 sync 스캔까지 바뀌어 계약 축이 2개 이상이 되고, 내용 불변 생존 신호도 로그를 늘린다. 저장된 항목·폴더와 같이 「목록 조회 + 사용자 범위 프레임」으로 수렴하면 충분하다.
3. **사람도 쓰는 범용 상태 API:** 사용 증거가 봇 진행 현황 하나뿐이다(YAGNI). 사람 쓰기를 열면 CSRF·사람 레이트리밋·여러 작성자 병합 규칙이 더 필요하다. 필요해지면 별도 ADR로 연다.

## 6. 결과·위험
- 마이그레이션 1개(`0020_status_boards`, 추가형·백필 0). 운영 반영: 백업 → `migrate --dry-run`(pending 1 = `0020`) → `migrate` → 서버 코드 반영·재시작(`REQUIRED_MIGRATION` = 0020). 이전 서버는 이 테이블을 읽지 않으므로 migrate를 코드 반영보다 먼저 해도 안전하다.
- 퍼블리셔 전환: 기본 `message`(서버 배포 전 무변경) → 서버 배포 후 `board`, 옛 현황 메시지는 마지막 1회 이동 안내로 수정한다.
- 봇이 쓰는 평문은 사람이 보는 화면에 그려진다 — 텍스트 노드만(XSS 0), 로그에 title·label·detail 기록 0(B6 — 기존 `check:log-leak` 카나리 `body`로 STBOARD-S-11이 확인). 위협·통제는 `docs/08-security/THREAT_MODEL.md` §7-2.
- 링크 위조: 봇이 참여하지 않은 대화 ID를 넣으면 400 — 존재 여부를 드러내지 않는다. `message_id`는 형식만 확인하므로 웹은 접근 가능한 대화일 때만 이동한다.
- 폭주: 봇별 30회/분(429 + `Retry-After`), 본문 32 KiB(413), 항목 50개. 내용 불변 PUT은 프레임 0이라 생존 신호가 실시간 경로를 늘리지 않는다.
- 봇 비활성화는 로컬 CLI(별도 프로세스)라 프레임 0 — 웹은 다음 GET에서 상태판이 사라진다(지연 수용).
- 되돌리기: 이전 서버·웹 코드로 돌리면 기능만 사라지고 테이블은 남는다(DB 유지). 퍼블리셔는 `message`로 되돌린다.

## 7. 개정 (2026-12-19) — 소유자 항목 「확인」(dismiss): 사람 쓰기 라우트 1개 도입

- 상태: **채택** (2026-12-19 소유자 요청 = 사용 증거). 계약 TRD R3.50, PRD FR-BOT-12 하위 항목(새 FR 번호 없음), DEV_DESIGN 6-10-4, THREAT_MODEL §7-2 SB-8.
- 사용 증거: 소유자 요청(2026-12-19) 「진행 현황의 『실패 · 미확인』 항목에 무엇 때문에 실패했는지 사유를 보여 주고, 『확인』 버튼으로 그 항목을 닫게 해 달라」. 지금은 실패 항목을 닫으려면 봇 쪽 도구에서 따로 확인 처리를 해야 하고, 그 전까지 같은 항목이 상태판에 계속 남는다.
- 결정: §3 「범위 밖: 사람이 쓰는 상태판 API」와 §5-3(사람 쓰기 기각)을 **항목 단위 확인 1개에 한해** 개정한다. 사람은 상태판 내용을 쓰지 않는다 — 봇이 `dismiss: true`로 표시한 항목을 owner가 닫는 것만 허용한다. 새 라우트 `POST /api/status-boards/{bot_user_id}/dismiss`(메인 리스너, `access: account`, 기존 사람 POST와 같은 Origin·CSRF)가 사람 리스너의 유일한 상태판 쓰기 라우트다. 상태판 내용 PUT·DELETE는 계속 봇 리스너만.
- 저장(마이그레이션 0): 기존 `status_boards.doc` jsonb의 예약 최상위 키 `_dismissed`에 보류 `[{id, at}]`를 둔다. 모든 읽기 경로는 이 키를 지우고, 봇 PUT 본문의 같은 키는 strict 스키마가 400으로 막는다. 새 테이블·컬럼을 만들지 않으므로 운영 반영은 서버 코드 반영·재시작뿐이다(되돌릴 때의 주의는 아래 위험).
- 봇과의 수렴: 봇 PUT 응답에 `dismissed`(아직 반영하지 않은 보류 id)를 돌려준다. 봇이 그 항목을 빼고 보내면 보류는 해제된다. 봇이 반영하지 못해도 24시간 뒤 만료되어 항목이 다시 보인다(실패를 영영 숨기지 않음). 보류 상한 50 = 항목 상한.
- 동시성: dismiss와 봇 PUT은 같은 잠금 순서(봇 활성 `users` FOR SHARE → `status_boards` 행 FOR UPDATE)로 직렬화한다 — 보류 유실(PUT이 보류를 덮어써 항목 부활)·교착 0. 경합 테스트가 두 요청이 같은 행 잠금을 기다리는지 고정한다.
- 존재 숨김: owner 아님·봇 비활성·상태판 없음·항목 없음·`dismiss` 플래그 없음은 모두 같은 404 `not_found`. 이미 보류 중이면 204(멱등) — owner 판정 뒤에 본다.
- 레이트: 새 버킷을 두지 않는다. 사람 쪽에는 일반 HTTP 제한이 없고(로그인·클라이언트 계측 제한만), 효과는 owner 1명·항목 50·보류 50으로 묶이며 닫을 항목은 봇 PUT(30회/분)으로만 생긴다.
- 로그: `{event: 'status_board_dismiss'}`만 — 항목 id·`label`·`detail` 기록 0(B6).
- 계약 축(ADR-002): 기존 상태판 API에 사람 쓰기 1 + PUT 응답 필드 1을 더하는 같은 축의 확장이다. 새 프레임·오류 코드·푸시·sync·`conversation_changes` 변화 0.
- 위험·되돌리기: 이전 서버 코드로 되돌리면 저장 doc에 `_dismissed`가 남은 행은 이전 서버의 strict `statusBoardSchema` 파싱에서 실패해, 그 봇의 다음 PUT이 doc을 통째로 교체하기 전까지(이전 서버는 직전 doc 파싱 실패를 「내용 변경」으로 보고 교체한다) GET이 500이 될 수 있다. 바로 풀려면 봇 DELETE 후 다시 PUT한다(운영 DB를 직접 고치는 일은 사람이 런북대로). 봇은 `dismiss` 송신을 플래그 뒤에 두고(기본 끔) 서버 배포 뒤에 켠다 — 이전 서버는 그 필드를 strict 400으로 거부한다.

