# ADR-004 「읽지 않음으로 표시」 — 지금은 도입하지 않는다 (★ C)

- 상태: **채택 — ★C 미도입** (2026-12-06 영환님 「진행해」 = DECISIONS D2-1). 요청이 2회 이상 기록되면 B안 설계 레인을 연다. PRD·TRD 변경 없음.
- 관련: PRD FR-SYNC-06(읽음 커서 단조), §7-7, FR-MSG-12(저장), FR-MSG-14(새 글), FR-MSG-16(나중에 알림, 제안) · TRD §2 읽음 문단·§3 `PUT /api/read-state`·§4 `read.updated`·NFR-06 · THREAT_MODEL TM-HTTP-13 · ADR-002 §3 「다음 후보」
- 참고 출처: 일반 관념(읽은 대화를 다시 읽지 않은 상태로 표시하는 기능). 상용 메신저 코드·화면 참고 없음(`CLEANROOM.md`).

## 1. 문제
「읽지 않음으로 표시」는 이미 읽은 메시지(또는 대화)를 다시 안 읽은 것으로 되돌려 배지·「새 글」로 다시 떠오르게 하는 기능이다. 정본은 읽음 위치를 **단조 증가로만** 다룬다.

충돌하는 정본 문장(전수):
1. PRD FR-SYNC-06 — 「최신 맥 읽음 뒤 오래된 휴대폰 읽음이 도착해도 커서 후퇴·배지 재증가 없음」.
2. PRD §7-7 — 「더 오래된 페이지를 다시 열어도 이미 저장한 읽음을 후퇴시키지 않습니다」.
3. TRD §2 읽음 문단 — 「읽음 상태는 계정 기준 `max(current, request)`로만 증가」, 「read cursor가 이미 더 앞서 있으면 뒤로 이동시키지 않습니다」.
4. TRD §3 `PUT /api/read-state` (단조 병합) · TRD §7 NFR-06 「오래된 cursor로 후퇴 없음」.
5. THREAT_MODEL TM-HTTP-13 — read-state 커서 조작 위협의 통제가 「범위 밖 400 + 단조」에 기대고 있다.

## 2. 현행 구조 (사실, file:line — 판독 기록 `dev/active/msg-next-spec/CURRENT.md` §5, 작업 기록·저장소 밖 추적)
- 서버: `PUT /api/read-state`는 사람·봇 공통 `markReadAs`(`apps/server/src/modules/sync/routes.ts:88-124`) → `sync/service.ts:61-67` → `sync/repo.ts:26-48` `GREATEST` 병합. 범위 밖은 0행 → 400. 멤버십 초기화도 `GREATEST`(`conversations/repo.ts:110-113`).
- 집계: `unread_count`·`mention_count`·`unread_threads`는 저장된 커서 하나에서 `LIST_FOR_USER_SQL`(`conversations/repo.ts:122-159`)이 파생한다 — 커서가 낮아지면 SQL 수정 없이 늘어난다.
- 실시간: `read.updated`(`packages/shared/src/realtime.ts:50-56`)는 `change_id` 없음, 본인 연결에만(`realtime/hub.ts:295-310`, 구독 `:331`), 봇 WS 허브에도 같은 `readEvents`가 주입됨(`bots/ws.ts:35,101`).
- 웹 단조 가드: `apps/web/src/data/http-source.ts` `applyRead`(`:1104-1115`, 더 작은 값 폐기)·`toSpace` `Math.max`(`:135-155`)·`readFloor`/`confirmedReadFloor`(`:1259-1272`)·`markReadUpTo`(`:2079-2090`)·메모리 fake(`data/index.ts:380`).
- 푸시: 발송 시점 1회 읽음 판정(`push/repo.ts:76-79`). 읽음이 알림을 닫지 않고 앱 아이콘 배지는 없다.
- 단조를 단언하는 테스트(제목·주석 줄): `apps/server/test/sync/read-merge.int.test.ts:39,53`, `sync-service.unit.test.ts:119,128`, `apps/web/test/sync/http-source-w10d.test.ts:139,152`, `read-visibility.test.tsx:93`, `unreads/unreads-data.test.ts:60`, `unreads/unreads-fix-data.test.ts:53`. 읽음·미읽음 관련 파일 전수: `rg -l "last_read_seq|lastReadSeq|read-state|readState|read\.updated|markRead|applyRead|readFloor|unread_count|unreadCount|unread_threads|unreadThread" apps packages e2e tools` = **97개**(apps/server 40·apps/web 49·packages 3·e2e 2·tools 3, 2026-12-06 base `fd41a6d`). 후퇴(A)는 이 중 읽음 커서를 쓰는 파일 전부가 검토 대상이고, B는 새 표시를 읽는 사이드바·새 글·목록 응답만 대상이다.

## 3. 대안

| 기준 | A. 커서 후퇴 허용 | B. 커서와 별개의 「수동 미읽음」 표시 | **C ★ 미도입** (저장·나중에 알림으로 대체) |
|---|---|---|---|
| 모양 | 새 전용 라우트(예 `POST /api/read-state/rewind`)로 커서를 낮추고 `read.updated`에 「후퇴」 표식. 일반 `PUT /api/read-state`는 그대로(사람·봇 공통 `GREATEST`라 섞을 수 없음) | 새 개인 상태 테이블(사용자, 대화[, 원문]) + 「수동 미읽음」 점. 커서는 단조 유지. 그 대화를 다음에 실제로 읽으면(읽음 저장 성공) 자동 해제 | 변경 없음. 「다시 볼 것」은 저장(FR-MSG-12), 「정한 시각에 다시」는 나중에 알림(FR-MSG-16, 제안) |
| 동기화·다중 기기 | 기기 A 후퇴 직후 기기 B의 오래된 `PUT`이 도착하면 다시 전진 — 「후퇴가 이겼는지」를 판정할 순서 정보(버전) 필요. FR-SYNC-06 문장을 바꿔야 함 | 커서 경합 없음. 표시 행은 저장처럼 본인 연결 프레임 또는 목록 수렴 | 영향 0 |
| 배지 | 숫자가 실제 미읽음 수로 다시 늘어남(가장 자연스러움) | 숫자 대신 점(「표시됨」) — 숫자는 커서 기준 그대로 | 영향 0 |
| 「새 글」(FR-MSG-14) | 다시 그룹으로 나타남(쿼리 그대로) | 별도 그룹 규칙 필요(원글 0인데 표시된 대화) | 영향 0 |
| 푸시 | 커서가 낮아진 대화의 다음 새 메시지는 원래대로 판정 — 이미 보낸 알림은 되살리지 못함 | 영향 0 | 영향 0 |
| 봇 | `markReadAs` 공유 — 사람 전용으로 분리해야 함 | 영향 0 | 영향 0 |
| blast radius | 위 97개 파일 검토 대상 — 서버 `GREATEST` 3곳·서비스·WS 프레임 스키마, 웹 데이터 계층 단조 가드 6곳 이상, 단조 단언 테스트 8개 이상 수정, 정본 문장 5곳 개정, TM-HTTP-13 재검토 | 마이그레이션 1(추가형), 라우트 2–3, 목록 응답 필드 또는 프레임 1, 웹 사이드바·새 글 표시 규칙, 정본 개정 0(새 절만) | 0 |
| 마이그레이션 | 0(컬럼 그대로) 또는 버전 열 추가 | 1(추가형) | 0 |
| 위험 | **고** — P0 FR 의미 변경, 다기기 수렴 규칙 재설계 | 중 — 새 개인 상태 4번째(반응 제외 저장·끄기·알림 다음) | 없음 |

## 4. 결정 (제안)
**★ C — 지금은 도입하지 않는다.** 사용 증거가 생기면 **B**로 간다(A는 택하지 않는다).

근거:
1. 「나중에 다시 보려고 안 읽은 상태로 남겨 두기」라는 목적은 저장(이미 운영)과 나중에 알림(3b 제안)이 더 정확히 채운다 — 둘 다 개인 상태이고 읽음 커서를 건드리지 않는다.
2. A는 P0 FR-SYNC-06의 의미를 바꾸고 사람·봇이 공유하는 읽음 경로를 쪼개야 한다. 1인 사용 규모에서 이 비용을 정당화할 사용 증거가 없다(ADR-002 「사용 증거 후」 원칙).
3. B는 커서를 지키지만 배지가 숫자가 아니라 점이 되는 등 「읽지 않음」의 기대와 어긋날 수 있어, 실제로 필요하다는 증거(저장·알림으로 부족했던 사례)를 먼저 모은다.

## 5. 결과
- PRD·TRD·DEV_DESIGN 변경 0(★이 「미도입」이라 초안 절을 추가하지 않는다 — 브리프 조건).
- ADR-002 §3 「다음 후보」에서 이 항목을 「ADR-004 제안: 미도입(★C), 재검토 조건 = 사용 증거」로 바꾼다.
- 재검토 조건: 저장·나중에 알림을 쓴 뒤에도 「읽음을 되돌리고 싶다」는 요청이 2회 이상 기록될 때 B로 설계 레인을 연다.
