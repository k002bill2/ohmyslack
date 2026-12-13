# 위협 모델 — 개인 전용 웹 메신저 MVP (W-03)

- 상태: 초안 v0.1 (Security, 개발설계서 W-03 산출물) / 작성일: 2026-11-07
- 개정 v0.2 (2026-11-08): ADR-001(Hermes 봇 연동, D-1~D-7 ★ 채택) 반영 — 자산 AS-09–12, 신뢰 경계 TB-8·TB-9, §4-9 STRIDE 행, §0 결론 5. 표기 `ADR:§` = `docs/decisions/ADR-001-hermes-agent-integration.md`. 새 행의 잔여 위험 등급은 구현 전·미검증 값입니다.
- 개정 v0.3 (2026-11-13, p2s1-attach-contract): ADR-002 §4(문서 첨부, 영환님 결정 §4-3) 반영 — TM-ATT-01·03 개정, TM-ATT-05–11 신규, TM-BOT-06 서술 정정(Claude-Fable §2-3-3). 계약 정본은 TRD §6-1-1(R3.5). 새 행의 잔여 등급·검증 테스트 이름은 구현 전 제안값입니다.
- 개정 v0.4 (2026-11-13, p2s1-canon-align): TRD R3.6 반영 — TM-HTTP-21–23 신규(1c 기기 세션: 세션 ID IDOR·User-Agent 개인정보·revoke 지연), TM-ATT-12 신규(텍스트 계열 첨부 위장). 잔여 등급·검증 테스트 이름은 구현 전 제안값입니다.
- 개정 v0.5 (2026-11-29, file-types-ext): TRD R3.12 반영 — TM-ATT-12 개정(텍스트 계열 7종: HTML·JSON·XML·YAML·코드 추가, 위협 「HTML/XML 다운로드가 활성 콘텐츠로 렌더」와 경로별 응답 타입 완화 추가).
- 개정 v0.6 **제안** (2026-12-09, docprev-adr): ADR-005(제안)·TRD R3.18(제안) 반영 — §4-9-1 신설: 신뢰 경계 TB-10(서버 → Docker → 변환 컨테이너), TM-ATT-07·12 개정 제안 문구, TM-ATT-13–21 신규(변환기 파서·컨테이너 탈출·자원 고갈·변환 결과 캐시 보존·HTML 렌더 CSP 우회·클릭재킹·Docker 가용성·Docker 소켓 권한·미리보기 IDOR). 채택 전까지 v0.5 행이 유효. 잔여 등급·검증 테스트 이름은 제안값입니다.
- 개정 v0.7 (2026-12-09, docprev-docs): ADR-005 **채택**(영환님 승인)·TRD R3.19 반영 — v0.6 제안을 본행으로 확정: §0 결론 6·7 개정, TM-ATT-07·12 본행 교체(§4-9-1의 개정 제안 표 삭제), TB-10·TM-ATT-13–21 확정, docprev-spike 실측값 반영(TM-ATT-13·15 격리 인자·마감·대기열 5), DECISIONS 수용 결정 반영(TM-ATT-14·19·20), TM-ATT-22 신규(H2Orestart 서드파티 확장 공급망·GPL-3.0).
- 개정 v0.8 (2026-12-09, docprev-docs-fix): Security 리뷰(docprev-docs-sec SEC-REPORT, PASS_WITH_NOTES) 반영·TRD R3.20 — TM-ATT-07 매크로 필수 키 정정, TM-ATT-13 컨테이너 출력 불신(tmpfs + `tar` stdout)·Debian 리비전 패치 경로, TM-ATT-14 쓰기 bind 제거, TM-ATT-15 실행 마감 호스트 타이머·대기 상한 275초·실행 마감만 10분 기억·사용자당 작업 2개, TM-ATT-16 대화 삭제 보존 기준, TM-ATT-17 `X-DNS-Prefetch-Control: off`·Fetch Metadata 404, TM-ATT-18 첨부 응답 `frame-ancestors 'none'`(S2), TM-ATT-20 docker 위생·소켓 근거 한 줄. 검증 칸에 DEV_DESIGN 6-8-3 T-01–T-11 ID.
- 개정 v0.9 (2026-12-09, docprev-s1-fix3): 영환님 결정(ADR-005 §7 D1)·TRD R3.21 — TM-ATT-17에 QA docprev-s1 D-1(iframe 안 링크 활성화 시 iframe 자기 탐색 — 같은 출처 요청·상위 CSP 위반)·D-2(`<link rel=preconnect>`·차단된 중첩 iframe이 열기만 해도 외부 TCP 연결 — 열람 추적) 실측 사실과 「sandbox·CSP만으로 불충분 → 정화 필수」 기록, `/render`·T-05·T-06 수용 기준을 S2로 이동(S1 HTML = 원문 텍스트). TM-ATT-12·18·21 검증 칸 정합.
- 개정 v0.11 (2026-12-10, docprev-s3): S3 Office 미리보기 구현·TRD R3.24 — TM-ATT-07 최종 배치(공유 계층 `zz-ohmyslack-lockdown.xcd` finalized) 재측정 결과·실제 VBA 표본 미측정 잔여, TM-ATT-13 LibreOffice 공격면(writer·calc·impress 필터 + Noto CJK)·버전 고정 리비전·재측정 조건, TM-ATT-15 S3 폭탄 입력 실측.
- 개정 v0.12 (2026-12-10, docprev-s3-fix1): docprev-s3-sec SEC-REPORT(PASS_WITH_NOTES) 반영·TRD R3.25 — TM-ATT-07 Calc VBA `Load=false` 무효 정정(S3-SEC-01)·VBA 게이트 실측 결과(xlsm 유효 대조 차단·docm 코드 미적재·pptm·OLE 바이너리 잔여, 영환님 수용 결정 대기), TM-ATT-13 gnupg 공격면(S3-SEC-03), TM-ATT-15 Office ≈1 MB 입력 슬롯 점유 잔여(S3-SEC-02).
- 개정 v0.13 (2026-12-10, docprev-s3-fix2): docprev-s3-sec2 S3-SEC2-01·TRD R3.26 — TM-ATT-07 docm 「Writer 코드 적재 0」에 적재 대조 근거(S3 odt 유효 zip·Basic 0 / 대조 이미지 odt Basic 모듈 적재) 추가. pptm·OLE 바이너리 잔여 수용 여부는 ADR-005 §7 Q7(결정 대기).
- 개정 v0.21 (2026-12-10, docprev-snap-fix2): SNAP-SEC-01 고정 비용 81 MiB를 슬롯을 마감까지 붙잡은 실행 마감 `timeout`에만 한정(TM-ATT-15·23) — 빠른 정상 실패(암호 PDF 등 저장된 실패)는 비용 0(정상 사용자가 7건으로 하루 막히는 피해 방지). TRD R3.34. 참고 출처: docprev-snap-fix1 확인 필요 1.
- 개정 v0.20 (2026-12-10, docprev-snap-fix1): docprev-snap-sec(PASS_WITH_NOTES — High·Medium 0, Low 1)·TRD R3.33 — **SNAP-SEC-01 해소**(TM-ATT-15·23: 저장 없이 끝난 작업(실행 마감·저장된 실패)도 일일 생성 바이트 창에 고정 비용 `PREVIEW_FAILED_JOB_COST_BYTES` = 81 MiB 기록 — PNG·정화·스냅샷 공통, TM-ATT-15 R-1·S3-SEC-02 잔여도 같은 지점으로 해소), TM-ATT-23 ⑤ 약 64 B 입력 → 안쪽 마감 30초 실측·`@page !important` 쪽 모양 잔여(SNAP-SEC-I1, 상한 유지)·Security 독립 검토 **실시**·POST CSRF 확인됨(SNAP-SEC-I4).
- 개정 v0.19 (2026-12-10, docprev-snap-impl): ADR-005 §7 D1-a(좁은 화면 HTML 「전체 보기」 = 격리 컨테이너 헤드리스 Chromium 페이지 PNG, 「화면 맞춤」 폐기)·TRD R3.32 — **TM-ATT-23 신규**(브라우저 엔진 RCE·JS 실행·외부 요청·로컬 파일 읽기·자원 고갈·정화 우회 입력 / 완화 = 정화본만·접두 검사·CSP 주입·컨테이너 격리·마감·출력 불신·킬 스위치 / 잔여 `--no-sandbox`), TM-ATT-14·21 정합(스냅샷 Chromium `--no-sandbox` + 기본 seccomp 유지, 미리보기 라우트 4개 — `POST …/preview/snapshot`), TRD 절 번호 이동에 따른 「TRD §6-1-2 (11)」 → (12). Security 독립 검토 미실시.
- 개정 v0.18 (2026-12-10, docprev-html-fix2): docprev-html-sec2(FAIL — HTML-SEC2-01 Low)·리뷰2 반영·TRD R3.31 — TM-ATT-17 **HTML-SEC2-01 해소**(정화기가 내보낸 `url("data:image/…")` 본문의 `()';` 4글자 퍼센트 인코딩(`"`·`\`·공백류는 `DATA_IMAGE`가 먼저 거부해 `none`), 따옴표 문맥 무시 스캔 불변식을 직접 실행 단위 테스트에 추가). 주석 제거는 빈 문자열(정상 CSS 보존). 잔여 HTML-SEC-N1 유지. (fix3, HTML-SEC3-I1) 정화기 출력 문자열 = 문맥과 무관하게 안전한 글자 집합이라는 불변식이 단 하나의 방어선 — `urlInvariant` 테스트 삭제 · `DATA_IMAGE`·`DATA_UNSAFE` 집합 확대 시 재발.
- 개정 v0.17 (2026-12-10, docprev-html-fix1): docprev-html-sec(FAIL — HTML-SEC-01 Low)·리뷰·QA 반영·TRD R3.30 — TM-ATT-17 **HTML-SEC-01 해소**(CSS 제거 자리 공백·고정점 반복·fail-closed, 재조립 불변식·멱등을 Docker 없는 정화기 직접 실행 단위 테스트로 `pnpm verify`·CI 게이트에 올림, SEC 퍼징 53종 새 이미지 재실행 외부 요청 문법 0), 속성 붙은 raw text 끝 태그 정규화(안전 쪽 충실도), **HTML-SEC-N1 잔여**(대형 정화 결과 렌더 비용 — 열람자 탭 정지 가능성, needs_validation), `/render` 오류 본문 `text/plain` 한 줄(CSP·존재 은닉 그대로).
- 개정 v0.16 (2026-12-10, docprev-html·r2): ADR-005 §7 D1 원안 복귀(영환님 「2」 — S4 LibreOffice HTML PNG 렌더는 현대 CSS 깨짐으로 폐기)·TRD R3.29 — HTML 「미리보기」 = 격리 컨테이너 python3.11 허용 목록 정화 + `/render` sandbox CSP + `sandbox=""` iframe(S5). TM-ATT-12 HTML 행 정리(LibreOffice 0, S4-SEC-01 해당 경로 폐기로 해소), TM-ATT-13 공격면(LibreOffice HTML 가져오기 제거, 정화기 = python3.11 표준 라이브러리 `html.parser`), TM-ATT-15 입력 8 MiB·출력 16 MiB·`too_large`, TM-ATT-17 재활성(정화 우회·mXSS·svg 면), TM-ATT-18 재활성(CSS만의 UI 위장·조각 링크 잔여), TM-ATT-21 라우트 3개, §0 결론 7.
- 개정 v0.15 (2026-12-10, docprev-s4-fix1): docprev-s4-sec(PASS_WITH_NOTES) 반영·TRD R3.28 — TM-ATT-12 `file://` 정정(S4-SEC-01: `<body background="file://…">`는 컨테이너 안 이미지 파일을 그림 — 설정 차단 불가, 비밀 이미지 0 불변식·회귀 테스트, 결과 PNG는 대화의 다른 참여자가 봄 — R-2), TM-ATT-15 HTML timeout 변환의 일일 상한 미소비 잔여(R-1). ADR-005 §7 D1 개정 영환님 확정(2026-12-10).
- 개정 v0.14 (2026-12-10, docprev-s4): S4 HWP·HTML 렌더·TRD R3.27 — TM-ATT-07 pptm·OLE 바이너리 VBA 잔여 **[수용] 2026-12-10 영환님**(ADR-005 §7 Q7)·HTML 가져오기 StarBasic `<script>`·JRE 스크립트 제공자·HWP `Scripts` 실측 자리, TM-ATT-12 HTML 렌더 = 격리 컨테이너 PNG(ADR-005 §7 D1 개정 ★ — `/render`·정화·sandbox iframe 폐기·미구현)·LibreOffice HTML 가져오기 위협(`file://` 잔여 Low), TM-ATT-13 새 공격면(JRE + H2Orestart 파서·HTML 가져오기), TM-ATT-15 HTML·HWP 같은 슬롯·마감, TM-ATT-17·18 폐기(미구현) 정리, TM-ATT-21 라우트 2개, TM-ATT-22 업스트림 sha 일치 확인, §0 결론 7.
- 개정 v0.10 (2026-12-09, docprev-s2-fix1): S2 구현 리뷰·Security(docprev-s2-sec SEC-01·03·R-2·R-4·R-5)·QA 반영·TRD R3.22 — TM-ATT-15 통제에 사용자별 일일 미리보기 생성 바이트 상한 500 MiB(429 `preview_quota_exceeded`)·docker 불가 게이트 전역 30초 기억·rc 137 → timeout과 검증 칸 추가, 쪽 상한 실측 근거(4 MiB 유지).
- 범위: 단계 P1(MVP) 설계 문서 기반 분석. 코드·DB·`.env`·Tailscale 설정·실서비스는 조회하지 않았고 스캔·PoC도 하지 않았습니다.
- 정본: TRD R3.1(`docs/03-trd/TRD.md`, 아래 `T:행`), 개발설계서 R3.1(`docs/04-dev-design/DEV_DESIGN.md`, `DD:행`), PRD v1.2(`docs/02-prd/PRD.md`, `P:행`), 화면 상태 명세(`docs/07-ui-spec/UI_STATES.md`, `U:행`), 디자인 레퍼런스(`docs/05-design-ref/DESIGN_REFERENCE.md`, `D:행`), `CLEANROOM.md`.
- 이 문서는 값(수치·정책)을 새로 정하지 않습니다. 정본에 값이 없으면 "결정 필요"로 남기고 선택지만 적습니다.
- 사용자 대상 반환처: Jarvis. 이후 W-06–W-11 구현 레인과 W-15 Security 리뷰가 이 문서의 §7을 보안 수용 기준으로 씁니다.

## 0. 결론

1. **잔여 High 0건.** 조건: 정본의 기존 통제와 6-2·6-3의 기존 테스트가 구현·통과한다는 전제입니다(신규 후보 미구현 상태 기준). 잔여 Medium은 13건이고 §5 신규 후보는 이 Medium을 낮추기 위한 것입니다. Medium은 대부분 **정본에 값이나 통제가 없는 곳**에서 나옵니다(§6).
2. 가장 먼저 정해야 할 것 3가지:
   - **로그인 제한의 "출처" 정의.** Serve가 127.0.0.1로 프록시하므로 앱이 보는 출처 IP는 모두 같습니다(T:137 vs T:26, T:158). 지금 문구대로 구현하면 출처별 제한이 전역 1개로 줄어듭니다.
   - **초대 토큰 수명 값과 폐기 경로.** `expires_at`·`revoked_at` 컬럼은 있으나(T:48) 수명 값과 폐기 route가 없습니다(T:80).
   - **API 응답의 HTTP 캐시 금지.** TRD는 Cache API·IndexedDB·localStorage만 막습니다(T:160). 브라우저 HTTP 디스크 캐시는 통제 밖입니다.
3. 구조 문제 1건: 6-3에만 있는 테스트 2개(`secret-storage.int.test.ts`, `frame-limit.int.test.ts`)는 `check:fr-coverage` 입력(DD:196)에 없어서, G1에서 빠져도 게이트가 통과합니다(§5 NC-01).
4. 6-3 누락 후보 27건(§5), 정본 간 불일치·확인 필요 16건(§6)을 Jarvis에 반환합니다.
5. **ADR-001 봇·첨부·푸시(v0.2, §4-9).** 잔여 Medium 신규 5건(TM-BOT-01·04·05·07, TM-ATT-03). 그중 **TM-BOT-04(다른 멤버 메시지 → Jarvis 지시)**가 가장 중요하며, 서버 멤버십 상한 + 어댑터 owner allowlist 이중 통제를 출시 게이트로 둡니다. 네트워크 자세 변화: Web Push 도입 시 서버가 **처음으로 outbound 인터넷 요청**을 합니다(TB-9). 인바운드 노출은 변하지 않습니다(봇 리스너는 별도 루프백 포트, Serve 대상 아님).
6. **ADR-002 문서 첨부(v0.3, §4-9 TM-ATT-05–11).** 서버 **프로세스**는 문서를 열지 않고(목록 판정만) 원본은 내려받기만 시키므로 같은 출처 XSS 면은 늘지 않습니다(v0.7: 미리보기 예외는 결론 7). 잔여 Medium 신규 3건: **TM-ATT-07 매크로 문서**(여는 기기의 매크로 설정 의존, 영환님 수용 결정), **TM-ATT-09 사람→Jarvis 문서의 간접 프롬프트 인젝션**, **TM-ATT-10 Hermes 쪽 추출기 자원 소진**(Hermes 문서 캐시는 크기 검사를 하지 않음 — 어댑터 상한이 유일한 크기 통제). TM-ATT-03은 25 MiB로 값이 커져 M 유지.
7. **ADR-005 첨부 미리보기(v0.6 → v0.7 채택 2026-12-09, §4-9-1).** 서버가 처음으로 신뢰할 수 없는 문서를 **파싱**합니다(격리 컨테이너 안에서만). 잔여 Medium 신규 5건: **TM-ATT-13 변환기 파서 취약점**, **TM-ATT-14 컨테이너 탈출**, **TM-ATT-15 자원 고갈**(timeout 미캐시로 반복 요청 시 슬롯 점유), **TM-ATT-20 Docker 소켓 권한**, **TM-ATT-22 H2Orestart 확장 공급망**(HWP 변환용 GPL-3.0 서드파티 확장). 같은 출처 XSS 면은 HTML 렌더 경로 1개만 늘며 CSP sandbox + iframe sandbox 이중 차단으로 L(TM-ATT-17). (v0.9) 그 경로는 S2이고 격리 컨테이너 정화가 필수 통제로 추가됐다 — S1에는 렌더 경로가 없다(HTML도 원문 텍스트). (v0.14) 그 경로는 **폐기(미구현)** — S4부터 HTML도 격리 컨테이너 PNG라 같은 출처 XSS 면 증가는 0이고(브라우저가 업로드 HTML을 해석하지 않음), TM-ATT-17·18은 대상 경로가 없다. (v0.16) **다시 S5로 그 경로를 연다** — S4 LibreOffice PNG가 현대 CSS 문서를 깨뜨려 실사용 불가라 원안(격리 컨테이너 정화 산출물만 `/render` sandbox CSP + `sandbox=""` iframe)으로 돌아갔다. 같은 출처 XSS 면 증가는 이 경로 1개이고 정화(1차) + sandbox CSP·iframe sandbox(2차, opaque origin·스크립트 0·외부 요청 0)로 L(TM-ATT-17), 새 파서(정화기)는 격리 컨테이너 안(TM-ATT-13). HWP용 JRE·H2Orestart는 TM-ATT-13·22. 결론 6의 「서버는 문서를 열지 않음」은 「서버 프로세스는」으로 좁혀졌습니다.

## 1. 배포 전제 (확정, 브리프)

- 개인 전용. 실제 사용자 1명(owner) + 합성 계정(A/B/C). 실제 타인 초대는 별도 승인(P:181 ⚖️-2).
- 맥 1대. Fastify 단일 프로세스가 `127.0.0.1:<port>`에만 바인드(T:158, DD:43).
- Tailscale Serve HTTPS로 내 tailnet 기기만 접근. Funnel·라우터 포워딩·LAN 바인드·`0.0.0.0` 금지(T:158, DD:355).
- PostgreSQL은 shared-infra 컨테이너. **호스트 포트 바인드 범위(루프백 한정 여부)는 확인 필요**(이 문서는 조회하지 않음).
- Redis 없음. WebSocket은 best-effort 알림 경로이고 DB가 단일 원장(T:17, T:126).

## 2. 자산 목록과 C·I·A 요구

C=기밀성, I=무결성, A=가용성. 등급은 H/M/L.

| ID | 자산 | 저장 위치(정본) | C | I | A | 요구 근거 |
|---|---|---|---|---|---|---|
| AS-01 | 세션 토큰 | 브라우저 쿠키(원문), `sessions.token_hash`(해시) — T:49, T:132 | H | H | M | 원문은 쿠키에만. 탈취 = 계정 사칭. 폐기·비활성화가 5초 안에 HTTP·WS에 반영돼야 함(T:132, T:146) |
| AS-02 | 비밀번호 해시 | `users.password_hash` — T:46, T:131 | H | H | L | 원문 미저장(T:144). 해시 알고리즘·파라미터는 착수 시 고정(T:131, 미정) |
| AS-03 | 초대 토큰 | 링크 프래그먼트(원문, 1회 표시), `invites.token_hash` — T:48, D:200 | H | H | L | 1회 사용·만료·폐기. 원문은 URL 경로·로그·Web Storage에 두지 않음(D:19, U:260) |
| AS-04 | 메시지 본문(멘션 포함) | `messages.body`, 화면 메모리 — T:52, T:160 | H | H | M | 참여자에게만(T:135). 기기 지속 저장 금지(T:150). 삭제 후 재노출 금지(T:68) |
| AS-05 | 읽음 상태 | `conversation_read_state`·`thread_read_state` — T:55–56 | M | M | L | 본인 기기에만 팬아웃(DD:96). 단조 증가·범위 검사(T:70) |
| AS-06 | sync checkpoint | 기기 localStorage(숫자 1개) — T:103, DD:87 | L | M | L | 숫자 외 저장 금지, 로그아웃 시 삭제(DD:189). 값이 틀리면 누락이 생김(무결성) |
| AS-13 | 분할선 레이아웃 폭 | localStorage `oms.split.v1`(정수 2·불리언 1, 계정 무결속) — DD §2-2 B7 | L | L | L | 3필드 외 저장 금지(쓰기도 읽기 규칙으로 정규화), 로그아웃 후 잔존 수용(기기별 UI 선호) |
| AS-07 | 백업 | shared-infra `backup.sh` 산출물 — T:181 | H | H | M | AS-01–05 전부의 사본 + 삭제 전 본문. 보존·삭제·RPO/RTO 미정(T:181, P:182) |
| AS-08 | 로그·계측 | 앱/HTTP/WS 로그, Serve 로그, PG 서버 로그, 로컬 계측 7일 — T:139, P:160–170 | M | L | L | 본문·자격 증명·토큰·식별자·IP·UA 0건(T:139, P:115) |
| AS-09 | 봇 토큰 | 원문: Hermes 쪽 설정(`~/.hermes/.env` 계열, 600) 1곳, DB `bot_tokens.token_hash`(SHA-256) — ADR:§3 | H | H | M | 탈취 = Jarvis 사칭(owner DM에 지시처럼 보이는 메시지 게시). 원문은 1회 표시, 로그·URL 금지 |
| AS-10 | 첨부 파일 바이트 | `attachment_blobs`(PG bytea, ADR:§3-g, D-4 ★) | H | H | L | 대화 참여자에게만. 지속 캐시 금지(T:150 확장), 보존 기한 후 삭제 |
| AS-11 | Web Push 구독·VAPID 개인키 | `push_subscriptions`(endpoint·키), VAPID 개인키는 서버 비밀 파일(600) | M | H | L | endpoint는 기기 식별자 성격. 개인키 유출 = 임의 알림 발송 |
| AS-12 | Hermes 세션 지시 권한 | owner의 DM 메시지가 Hermes 도구 실행으로 이어지는 경로 | H | H | M | 맥 로컬 권한으로 명령 실행 가능한 에이전트 → **무결성 최상위** |

보조 자산: CSRF 토큰(`GET /api/me` 응답, T:133, C=M), `.env`·`.env.test` DB 자격 증명(DD:401, C=H), 로컬 owner 생성 명령(DD:45, I=H).

## 3. 신뢰 경계

```mermaid
flowchart LR
  subgraph DEV["내 기기 (맥·다른 맥·iPhone)"]
    UA["브라우저 / PWA 페이지<br/>(화면 메모리: 본문·CSRF 토큰)"]
    SW["Service Worker<br/>(앱 셸 정적 자원만)"]
    LS["localStorage<br/>(숫자 checkpoint·분할선 폭 숫자만)"]
    UA --- SW
    UA --- LS
  end
  subgraph TN["tailnet (내 기기만)"]
    SERVE["Tailscale Serve HTTPS<br/>TLS 종단 → 127.0.0.1 프록시"]
  end
  subgraph MAC["맥 호스트 (로컬 사용자 = 신뢰 루트)"]
    APP["Fastify 단일 프로세스<br/>HTTP REST + WS /api/ws<br/>bind 127.0.0.1"]
    PG[("PostgreSQL<br/>shared-infra 컨테이너")]
    LOG["로그·계측 파일<br/>Serve 로그 · PG 로그"]
    BAK["백업 파일<br/>(backup.sh)"]
    LOCAL["같은 맥의 다른 프로세스·사용자"]
    APP --> PG
    APP --> LOG
    PG --> BAK
    PG --> LOG
  end
  UA -- "TB-1: HTTPS + 쿠키 / WSS" --> SERVE
  SERVE -- "TB-2: HTTP 평문 루프백" --> APP
  LOCAL -. "TB-6: 루프백 직접 접속 · 파일 읽기" .-> APP
  LOCAL -. "TB-6" .-> PG
  LOCAL -. "TB-6" .-> BAK
```

| 경계 | 사이 | 넘는 데이터 | 이 경계의 핵심 통제(정본) |
|---|---|---|---|
| TB-1 | 브라우저·PWA SW ↔ tailnet·Serve | 쿠키, CSRF 헤더, 본문, WS 프레임 | Serve HTTPS(T:158), 쿠키 속성(T:132), 앱 셸만 캐시(T:160) |
| TB-2 | Serve ↔ Fastify HTTP·WS | 위와 같음(평문 루프백), 프록시 헤더 | 루프백 바인드(T:149), 앱 인증이 tailnet 인증과 독립(T:17, T:131), Origin·CSRF(T:133), WS handshake 검사(T:109) |
| TB-3 | Fastify 내부: 라우트 → 서비스 → 저장소 | 사용자 ID, 대화 ID | `access` 메타 필수 + `assertAccess` 단일 경계(DD:82, DD:98–111) |
| TB-4 | Fastify ↔ PostgreSQL | SQL, 해시, 본문 | 단일 트랜잭션·FK 제약(T:64–66), 테스트 DB 안전장치(DD:202–205) |
| TB-5 | 앱·DB ↔ 로그·백업 | 로그 줄, 덤프 | 로거 허용 목록(DD:86), 백업 무수정 사용·격리 복원(T:152, T:181) |
| TB-6 | 맥 로컬 사용자·프로세스 ↔ 앱·DB·파일 | 루프백 소켓, 파일 | 앱 인증(T:131), `.env.test` 600(DD:401). **그 밖의 로컬 통제는 없음 — 맥 사용자 계정이 신뢰 루트** |
| TB-7 | 의존성 레지스트리·CI ↔ 저장소·맥 | 패키지, 빌드 스크립트 | `--frozen-lockfile`·`pnpm audit --prod`(DD:167, DD:178), `onlyBuiltDependencies: esbuild`(`pnpm-workspace.yaml`) |
| TB-8 | Hermes 게이트웨이(어댑터) ↔ ohmyslack 봇 리스너 | Bearer 봇 토큰, 메시지 본문, 첨부, WS 이벤트 | **별도 루프백 포트**(Serve 대상 아님), Bearer 전용(쿠키 무시), 봇 전용 라우트 prefix, 봇 계정의 멤버십 상한(owner DM) — ADR:§3·§6 |
| TB-9 | ohmyslack 서버 → Web Push 서비스(Apple 등) | 암호화 push payload, VAPID JWT | outbound HTTPS만, payload에 본문 미포함(★), endpoint 호스트 허용목록 — ADR:§3-i |

## 4. STRIDE 위협 표

- **잔여 위험**은 "기존 통제가 정본대로 구현됐다"고 가정한 뒤 남는 위험입니다. H=통제를 완전히 우회해 실제 피해(계정 탈취·참여자 밖 본문 노출), M=통제가 약하거나 정본에 없음, L=경계 위반 영향이 작거나 전제가 드묾.
- **검증 열 표기:** `[기존 6-2: …]`·`[기존 6-3: …]`는 개발설계서에 이미 있는 테스트, `[신규 NC-nn]`은 §5의 새 후보, `[수용]`은 테스트 대신 위험 수용을 제안하는 행입니다.
- 통제 열의 "통제 없음"은 정본 어디에도 해당 통제가 없다는 뜻입니다.

### 4-1. TB-1 브라우저·PWA·SW

| ID | S/T/R/I/D/E | 위협 | 기존 통제(정본) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-WEB-01 | I | 본문·인증 응답이 SW Cache Storage·IndexedDB·Web Storage에 남아 로그아웃 뒤나 기기 분실 시 읽힘 | T:150 TR-SEC-08, T:160, DD:87 B7(예외 파일은 DD §2-2 B7), DD:187–191 | L | [기존 6-3: TR-SEC-08 → FR-CLIENT-04 + `check:no-persist-cache`] |
| TM-WEB-02 | I | SW를 우회한 `/api/**` 응답이 **브라우저 HTTP 디스크 캐시**에 저장됨(본문 목록·`/api/me`의 CSRF 토큰) | **통제 없음** — T:160은 Cache API·IndexedDB·localStorage만, `Cache-Control` 정의 없음. P:104 "API·WS 캐시 제외"가 의도는 포함 | M | [신규 NC-02] |
| TM-WEB-03 | I | 로그아웃·401 뒤 뒤로·앞으로·bfcache 복원으로 본문이 다시 보임 | P:104, U:65·U:444 C9(메모리 비움 → `/login`) | L | [기존 6-2: FR-CLIENT-04 지정 + `QA-FR-CLIENT-04`] |
| TM-WEB-04 | T | checkpoint가 계정에 묶이지 않아, 401(만료·비활성) 뒤 다른 계정이 같은 기기에서 로그인하면 앞 계정의 커서로 catch-up을 건너뜀(누락) | DD:189 "로그아웃 때 지움". **401 경로·계정 결속은 통제 없음**(U:444는 "메모리 비움"만) | L | [신규 NC-14] |
| TM-WEB-05 | E | 메시지 본문의 HTML·스크립트·위험 스킴 링크 실행(저장형 XSS) | T:136, T:147 TR-SEC-05, D:311(`rel="noopener noreferrer"`), U:186 | L | [기존 6-3: TR-SEC-05 → FR-MSG-01] |
| TM-WEB-06 | E | **본문 밖** 사용자 입력(채널 이름, 초대 수락 때 넣는 표시 이름, 멘션 칩 `@이름`, DM 상대 이름)의 XSS | T:136은 "메시지"만 규정. 이름류 렌더 규칙은 **통제 없음**(프레임워크 기본 이스케이프에 기댐) | M | [신규 NC-11] |
| TM-WEB-07 | E/T | XSS 1건이 세션 권한 전체로 번짐. 다른 출처가 앱을 iframe에 넣어 클릭을 유도함 | **통제 없음** — CSP·`frame-ancestors`·`nosniff`가 TRD에 없음. `Referrer-Policy`는 디자인 문서에만(D:200) | L | [신규 NC-13] |
| TM-WEB-08 | S | 로그인 뒤 `?next=` 값으로 외부 사이트로 이동(열린 리다이렉트 → 피싱) | D:199·U:256 "경로만" | L | [신규 NC-12] |
| TM-WEB-09 | I | 초대 토큰이 URL 경로·Referer·서버/Serve 로그·방문 기록에 남음 | D:19·D:200(프래그먼트 `#t=`, 읽은 즉시 `replaceState`, `no-referrer`), U:260, U:517(메모리 재시도) | L | [기존 6-3: TR-SEC-02 `secret-storage`(DB·로그)] + [신규 NC-15] |
| TM-WEB-10 | I | CSRF 토큰·초대 토큰이 Web Storage·DOM 속성에 저장됨 | T:134(인증 token은 URL·localStorage·로그 금지), DD:87 B7 lint | L | [기존 6-2: FR-CLIENT-04] + [신규 NC-15] |
| TM-WEB-11 | T | 이전 빌드의 SW가 패치 전 앱 셸을 계속 제공함(업데이트 정책 없음) | T:160은 캐시 범위만 정함. 갱신·활성화 정책은 **통제 없음** | L | [신규 NC-24] |

### 4-2. TB-1·TB-2 tailnet·Serve·바인드

| ID | S/T/R/I/D/E | 위협 | 기존 통제(정본) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-NET-01 | I/E | Funnel이 켜지거나 라우터 포워딩으로 앱이 공인 인터넷에 노출됨 | T:149 TR-SEC-07, T:158, DD:355, DD:152 W-12 런북 | L | [기존 6-3: TR-SEC-07 → FR-OPS-01 + `QA-FR-OPS-01`(Funnel 꺼짐)] |
| TM-NET-02 | E | 환경 변수·설정 실수로 앱이 `0.0.0.0`·LAN 주소에 바인드됨 | T:158 금지, DD:43. 단 FR-OPS-01 지정 테스트는 **기본값**만 확인(DD:281) | L | [기존 6-2: FR-OPS-01] + [신규 NC-05] |
| TM-NET-03 | S | tailnet 접근을 앱 인증으로 착각함. Serve가 붙이는 신원 헤더나 `X-Forwarded-For`를 권한 판정에 씀 | T:17·T:131(앱 인증은 tailnet과 독립), T:74(권한은 서버 세션만), P:113 | L | [기존 6-2: FR-OPS-01 "tailnet 접근만으로 로그인 생략 불가"] + [신규 NC-06] |
| TM-NET-04 | S/I | tailnet 안의 다른 노드(공유 노드, 향후 승인된 타인 기기)가 Serve 주소에 닿음 | 앱 인증(T:131), Serve hostname은 비밀 아님(T:158). tailnet ACL은 정본 밖 → **확인 필요** | L | [기존 6-2: `QA-FR-OPS-01`] + 확인 필요(§6 #12) |
| TM-NET-05 | S/T | 맥에서 연 다른 출처 페이지가 루프백 앱 포트로 요청(DNS 재바인딩 포함) | 상태 변경은 정확한 Origin + CSRF(T:133), 쿠키는 Serve 호스트 전용(T:132)이라 루프백 요청에 실리지 않음. **Host 헤더 허용 목록은 통제 없음** | L | [기존 6-3: TR-SEC-03 → FR-AUTH-06] + [신규 NC-04] |
| TM-NET-06 | D | 맥 잠자기·전원·tailnet 단절로 전체 불가 | T:175 NFR-08(공용 SLA 없음), U:429 끊김 표시 | L | [수용] — 가용성 보장 없음이 정본 |

### 4-3. TB-2·TB-3 Fastify HTTP (인증·세션·CSRF·권한)

| ID | S/T/R/I/D/E | 위협 | 기존 통제(정본) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-HTTP-01 | S/I | 세션 토큰 추측·DB 유출로 세션 사칭 | 무작위 토큰, DB엔 해시만(T:132, T:144) | L | [기존 6-3: TR-SEC-02 `secret-storage.int.test.ts`] |
| TM-HTTP-02 | S | 세션 고정: 로그인 전에 심어 둔 쿠키 값이 로그인 뒤에도 유효 | **통제 없음**(로그인 시 새 토큰 발급 규칙이 명시되지 않음) | L | [신규 NC-07] |
| TM-HTTP-03 | S/I | 쿠키 속성 오설정: 개발용 `Secure` 해제가 운영 빌드에 섞임, `Domain` 지정으로 다른 호스트에 전송됨 | T:132(`HttpOnly`·`Secure`·`SameSite=Lax`·`Path=/`·host-only), DD:339 R-05(환경별 분리) | M | [신규 NC-08] — 쿠키 속성은 6-2·6-3 어느 테스트 이름에도 없음 |
| TM-HTTP-04 | T | CSRF: 다른 출처가 로그인된 브라우저로 상태 변경 요청 | T:133(세션 결속 `X-CSRF-Token` + 정확한 Origin, GET/HEAD 부작용 금지), T:145 TR-SEC-03 | L | [기존 6-3: TR-SEC-03 → FR-AUTH-06] + [신규 NC-03](Origin 없음·`null`·포트 차이 경계) |
| TM-HTTP-05 | S | 로그인 무차별 대입. Serve 뒤에서는 출처 IP가 전부 127.0.0.1이라 **출처별 제한이 전역 1개로 퇴화**하거나, 프록시 헤더를 믿으면 위조 가능 | T:137(계정·출처 IP별 5회/15분), P:59. 출처 정의는 **통제 없음** | M | [기존 6-2: FR-AUTH-06] + [신규 NC-18](결정 후) |
| TM-HTTP-06 | D | 계정 제한을 일부러 채워 owner를 15분 잠금 | T:137(차단 후 복구 조건). tailnet 기기만 닿음 | L | [기존 6-2: FR-AUTH-06] |
| TM-HTTP-07 | I | 계정 열거: 로그인 오류 문구·응답 시간, 초대 수락의 "이미 있는 이메일" 응답 | T:137(로그인 동일 오류), D:322(구체 원인 미노출). 응답 시간·초대 수락 경로는 **통제 없음** | L | [신규 NC-17], [신규 NC-20] |
| TM-HTTP-08 | S/E | 초대 링크 유출 시 오래 유효함, 발급자가 회수할 방법이 없음, 수락 시도에 제한 없음 | T:48(`expires_at`·`revoked_at`·`token_hash`), T:80(원자적 1회 교환), P:54. **수명 값·폐기 route·수락 시도 제한은 통제 없음** | M | [기존 6-2: FR-AUTH-01(만료·사용·폐기·동시 수락)] + [신규 NC-16](결정 후) |
| TM-HTTP-09 | E | 초대 수락이나 원격 경로로 owner 계정이 생김 | DD:104(`invites/accept`는 member만), T:130, DD:292 BOOT-01 | L | [기존 6-2: FR-AUTH-01, BOOT-01] |
| TM-HTTP-10 | E/I | IDOR: 비참여자가 대화 ID·메시지 ID·root ID로 목록·이력·답글·snapshot·read-state·쓰기 접근, 존재 여부 추론 | DD:82 B2, DD:98–111 2-4 매트릭스(전체 라우트 수집), T:105(404 은폐), T:135, T:143 TR-SEC-01 | L | [기존 6-3: TR-SEC-01 → FR-CONV-04 접근 매트릭스] |
| TM-HTTP-11 | E | 일반 멤버가 초대·비활성화·채널 생성 호출 | T:80·T:82·T:85, DD:106 | L | [기존 6-2: FR-AUTH-05] |
| TM-HTTP-12 | T | 참여 비작성자의 타인 메시지 수정·삭제 | T:92–93, T:105(403) | L | [기존 6-2: FR-MSG-05] |
| TM-HTTP-13 | T/I | `thread_root_id`·read-state에 다른 대화의 ID를 넣어 교차 대화 쓰기·커서 조작 | T:64(복합 FK), T:70(범위 밖 400) | L | [기존 6-2: FR-MSG-06, FR-SYNC-06] |
| TM-HTTP-14 | S/T | body의 `user_id`나 `mention_user_ids`로 다른 사용자 행세, 비참여자 멘션으로 알림 유도 | T:74(body `user_id` 권한 판정 금지), T:122(멘션 집계는 ID 배열 기준) | L | [기존 6-2: FR-MSG-07, FR-CONV-04] |
| TM-HTTP-15 | D/E | owner가 자기 자신이나 마지막 owner를 비활성화해 관리 불능, 로컬 복구만 남음 | T:82는 owner 전용만 규정. 자기·마지막 owner 규칙은 **통제 없음** | L | [신규 NC-19](결정 후) |
| TM-HTTP-16 | S | 자격 증명 복구 후에도 기존 세션이 살아 있음(분실 기기 세션 유지) | P:142가 "TRD 정본으로 시험"이라 했으나 T:130은 "착수 전 확정"으로 미정. **통제 없음** | M | [신규 NC-21](결정 후) |
| TM-HTTP-17 | S | 30일 sliding 세션이 매일 쓰면 무기한 연장됨(절대 상한 없음) | T:132(30일 sliding). 절대 상한은 **통제 없음** | L | 결정 필요(§6 #9). 결정 전 테스트 없음 |
| TM-HTTP-18 | I | 오류 응답에 stack·SQL·token·본문 포함 | T:74(`{error:{code,request_id}}`만) | L | [기존 6-2: FR-OPS-03(로그)] + [신규 NC-17](오류 본문 동일성 포함) |
| TM-HTTP-19 | D | 큰 payload·큰 limit·잘못된 스키마로 메모리·DB 부하 | T:105(모든 route schema·payload 상한), T:74(최대 100), T:101(1–500) | L | [기존 6-3: TR-SEC-06 → `limits.int.test.ts`] |
| TM-HTTP-20 | E | SQL 인젝션: 문자열 결합 쿼리 | DD:85 B5(경계 zod 검증). 파라미터 바인딩은 정본 미명시(DD:41 "쿼리 계층 착수 시 결정") → **통제 없음** | L | [신규 NC-25] |
| TM-HTTP-21 | E/I | (v0.4, 1c) **세션 ID IDOR·존재 오라클** — 다른 계정(합성 멤버)이 `DELETE /api/sessions/{id}`에 남의 세션 UUID를 넣어 그 기기를 로그아웃시키거나, 404/403 차이로 세션 ID 존재를 추론 | `access: account` + 본인 `user_id` 조건으로만 조회, 남의·없는 ID 모두 같은 404·같은 처리 경로, 현재 세션 ID 400, 이미 폐기된 본인 세션 204(멱등), CSRF·Origin 통제 동일, 세션 UUID는 목록 응답에서 본인 것만 노출(TRD §3·§5-3) | L | `FR-AUTH-04` 지정 테스트(DD 6-6) + `FR-CONV-04` 접근 매트릭스에 새 라우트 포함 |
| TM-HTTP-22 | I | (v0.4, 1c) **User-Agent 개인정보** — 기기 라벨을 위해 원문 UA·IP·OS/브라우저 버전을 저장·로그하면 기기 지문이 DB·백업·로그에 남음 | 로그인 시 서버가 고정 표(TRD §5-3 2)로 「{기기 종류} · {브라우저}」만 만들어 저장, 원문 UA·IP·버전 저장 0, 64자 상한·표 밖은 NULL, 로그에 라벨·세션 ID 0(B6, `check:log-leak`) | L | `FR-AUTH-04` 지정 테스트(라벨 표 단언 + DB에 원문 UA 표식 0) + `TR-SEC-02` 표식 검사 확장(합성 UA 표식) |
| TM-HTTP-23 | S | (v0.4, 1c) **revoke 지연** — 분실 기기를 원격 로그아웃해도 열린 WS가 계속 이벤트를 받거나 push 알림이 계속 감 | 폐기 커밋 후 `sessionRevoked` 이벤트로 WS 즉시 1008 close(`apps/server/src/modules/realtime/hub.ts:276-279`) + 세션 sweep 4초(`hub.ts:71`) → 5초 상한(TR-SEC-04), 같은 저장소 문장에서 그 세션 push 구독 삭제(`apps/server/src/modules/auth/repo.ts:91-97`), 다음 HTTP 401. 잔여: push service에 이미 넘어간 알림 1건은 회수 불가 | L | `FR-AUTH-04` 지정 테스트(5초 close·구독 0) + 기존 `TR-SEC-04` |
| TM-HTTP-24 | I | (FR-MSG-12) **개인 상태 노출** — 다른 사용자·봇이 누가 어떤 메시지를 저장했는지 알게 되거나, 탈퇴한 대화·삭제된 메시지의 본문이 저장 목록으로 계속 노출됨 | 저장 쓰기는 `message` 메타 + `assertAccess`(read) 후 트랜잭션 안 재확인(살아 있는 메시지·대화·현재 참여자), 그 밖 404 존재 은폐. `saved.changed`는 그 사용자 본인의 사람 연결에만(봇 허브 무시), 메시지 projection·sync·봇 API에 저장 필드 0. 목록·ids는 현재 활성 멤버·살아 있는 메시지·살아 있는 대화만(행은 남기고 조회에서 거름), 메시지 삭제 트랜잭션이 저장 행 삭제(`apps/server/src/modules/messages/saved-repo.ts`, `repo.ts` removeIn) | L | `FR-MSG-12` 지정 테스트 + `saved.int.test.ts`(탈퇴·재가입·삭제 채널·삭제 메시지) + `bot-saved.int.test.ts`(본인 두 연결만, 다른 사용자·봇 0, 봇 라우트 404) |
| TM-HTTP-25 | I/D | (FR-MSG-16) **나중에 알림 개인 상태 노출·오발송** — 누가 어떤 메시지에 알림을 걸었는지 다른 사용자·봇이 알게 되거나, 삭제·탈퇴·삭제 채널·비활성 계정·오래 잠든 뒤의 묵은 알림이 push로 나가거나, 삭제된 메시지의 숨은 행이 사용자 상한을 차지해 새 알림을 막음 | 쓰기는 `message` 메타 + `assertAccess`(read) 후 트랜잭션 안 재확인(살아 있는 메시지·대화·현재 참여자), 그 밖 404 존재 은폐, 메인 리스너 전용(봇 라우트 404). 상한 사용자당 `REMINDER_MAX_PER_USER`(200)·계정별 분당 `REMINDER_WRITES_PER_MINUTE`(60). 메시지 삭제 트랜잭션이 알림 행 삭제(`apps/server/src/modules/messages/repo.ts` removeIn). 발송은 선점한 그 행만 전송 직전 재확인 ①–⑤(메시지·대화 살아 있음, 현재 참여자, 활성 사람 계정, 예정 시각 12시간 이내 — `reminder-repo.ts` DELIVERABLE_SQL), push 작업 안에서 구독별 `isLive`와 ⑤ 재판정(`push/service.ts` remind). push 대상은 본인 세션·현재 VAPID 키 구독만, payload는 식별자만 | L | `reminders.int.test.ts`(「메시지 삭제 → 그 메시지의 알림 행 0(모든 사용자), 이어 새 알림이 상한에 막히지 않는다」·404 존재 은폐·상한) + `reminder-isolation.int.test.ts` + `reminder-ratelimit.int.test.ts` + `reminder-scheduler.int.test.ts`(「발송 시점에 메시지 삭제·채널 삭제·탈퇴·비활성 계정이면 푸시 0…」·「12시간 넘게 늦으면 푸시 0…」) + `reminder-push.unit.test.ts`(「…시계가 12시간을 넘기면(잠자기) 보내지 않는다…」) |

### 4-4. TB-2·TB-3 WebSocket·sync

| ID | S/T/R/I/D/E | 위협 | 기존 통제(정본) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-WS-01 | S | 다른 출처 페이지가 로그인된 브라우저로 WS 연결(CSWSH) | T:109(쿠키 세션·정확한 Origin·활성 사용자), T:134 | L | [기존 6-3: TR-SEC-03 → FR-AUTH-06(WS 연결 거부)] |
| TM-WS-02 | E/I | 비참여 대화 `conversation.subscribe`, replay로 이전 변경 수신 | T:134(구독마다 멤버십), DD:107 | L | [기존 6-3: TR-SEC-01 → FR-CONV-04] |
| TM-WS-03 | I | 나가기·비활성화·로그아웃 직후 5초 유예 동안 열린 연결에 새 `message.created`가 팬아웃됨. `read.updated`가 다른 사용자에게 감 | T:124(나간 대화 구독 즉시 닫음), T:132(5초 안 close), DD:96(`read.updated`는 같은 사용자). 팬아웃 시점의 멤버십 재확인은 **통제 없음** | L | [기존 6-2: FR-CONV-02, FR-AUTH-02·03] + [신규 NC-09] |
| TM-WS-04 | S | 세션이 만료(30일)돼도 열린 WS가 계속 이벤트를 받음. WS 트래픽이 세션을 연장함 | T:132는 로그아웃·revoke·비활성화 때만 close 규정. 만료 처리는 **통제 없음** | L | [신규 NC-10] |
| TM-WS-05 | T/D | 스키마 밖 프레임·알 수 없는 이벤트·큰 프레임으로 구독 상태 오염·메모리 부하 | T:136(frame 64 KiB), DD:85 B5(같은 zod 스키마) | L | [기존 6-3: TR-SEC-06 → `frame-limit.int.test.ts`] + [신규 NC-26] |
| TM-WS-06 | I | sync replay·snapshot이 삭제된 본문·멘션을 다시 내보냄 | T:68, T:138(본문 snapshot 없음) | L | [기존 6-2: FR-MSG-05 보조(여러 페이지 replay)] |
| TM-WS-07 | I | `/api/sync`의 `after`·`through` 조작으로 비참여 대화 변경 수신 | T:101(현재 멤버십 대화만 payload), DD:105 | L | [기존 6-2: FR-CONV-04 보조 `/api/sync` payload 필터] |

### 4-5. TB-4 PostgreSQL

| ID | S/T/R/I/D/E | 위협 | 기존 통제(정본) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-DB-01 | I/T | 컨테이너 PG 포트가 맥의 LAN 인터페이스에 바인드돼 LAN·tailnet에서 직접 접속 | T:158("DB port는 Serve하지 않음")은 Serve만 다룸. 호스트 포트 바인드는 정본 밖 → **확인 필요** | M | [기존 6-2: `QA-FR-OPS-01`(DB 포트 비노출)] + 확인 필요(§6 #11) |
| TM-DB-02 | I | DB 사본에서 비밀번호·세션·초대 원문 획득 | T:144 TR-SEC-02(원문 미저장) | L | [기존 6-3: TR-SEC-02 `secret-storage.int.test.ts`] |
| TM-DB-03 | T | 테스트가 운영 DB에 접속해 실데이터 변경 | DD:202–205(`_test` 접미사·로컬 호스트·전용 role에 운영 CONNECT 없음·실행별 스키마), DD:335 R-01 | L | [기존: DD 5-1 안전장치, `tools/bin/assert-test-db.ts`] |
| TM-DB-04 | I | PG 서버 로그의 제약 위반 상세(`DETAIL: Key (email_norm)=…`)·느린 쿼리 로그에 이메일·본문이 남음 | T:139는 앱 로그·계측만. PG 로그 설정은 **통제 없음** | M | [신규 NC-22] |

### 4-6. TB-5 로그·계측·백업·복원

| ID | S/T/R/I/D/E | 위협 | 기존 통제(정본) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-LOG-01 | I | 앱·HTTP·WS 로그에 본문·비밀번호·토큰·쿠키·URL 쿼리 기록 | T:139, DD:86 B6(허용 필드 외 버림), T:151 TR-SEC-09 | L | [기존 6-3: TR-SEC-09 → `metrics-allowlist.unit.test.ts`] + [기존 6-2: FR-OPS-03, `check:log-leak`] |
| TM-LOG-02 | I | 로거를 거치지 않는 출력: 처리되지 않은 예외의 raw stack, 의존성의 `console`, 상시 구동 시 표준 출력 파일 | DD:86 B6는 "ops 로거만 씀" 규칙. 우회 출력 수집은 **통제 없음** | M | [신규 NC-22] |
| TM-LOG-03 | I | Tailscale Serve 쪽 접근 로그에 경로·쿼리 | P:115(프록시 로그 포함) | L | [기존 6-2: `QA-FR-OPS-03`] |
| TM-LOG-04 | I | 계측에 식별자·해시·원시 URL | P:160(식별자 해시 금지 포함), P:170 | L | [기존 6-3: TR-SEC-09] |
| TM-LOG-05 | T/I/D | **클라이언트 계측 수집(`POST /api/metrics`, PRD §10 2단계)** — 위조 이벤트로 서버 집계 오염, dims에 ID·URL·본문 주입, 큰 n·대량 요청으로 집계 왜곡·버퍼·DB 부하 | account 가드(쿠키 세션·Origin·CSRF) + 메인 리스너 전용, 클라이언트 3종만(서버 4종 거부·dims 안 `event` 거부), `toMetricRecord` allowlist(enum·구간값만), n 1..100·records 32·본문 8KB, 사용자별 분당 증분 300·서로 다른 키 64 초과분 버림(카운터 키 256 상한), 기록기 버퍼에서 클라이언트 3종 키는 별도 상한 256(서버 4종 자리 보장, `metric_client_buffer_full`), 202 고정 응답·로그에 dims 없음 | L | `apps/server/test/ops/client-metrics.unit.test.ts`·`client-metrics.int.test.ts`(FR-OPS-03 보조). 잔여: 로그인한 사용자는 상한 안에서 자기 클라이언트 3종 집계를 부풀릴 수 있음(개인용·자기 계정 한정이라 수용). 클라이언트·서버 이벤트가 기록기 버퍼를 공유하던 자리 점유(SEC V1)는 클라이언트 키 별도 상한으로 분리됨 |
| TM-BAK-01 | I | 백업 파일이 맥 디스크·외부 매체에 남아 삭제 전 본문·해시가 장기 보존됨. 파일 권한·암호화 미정 | T:181(보존·삭제 확정 필요), P:182 ⚖️-3(과거 백업 물리 소거를 약속하지 않음). 권한·암호화는 **통제 없음** | M | 결정 필요(§6 #10) + [기존 6-3: TR-SEC-10 → FR-OPS-02(경계만)] |
| TM-BAK-02 | S/E | 오래된 백업을 복원하면 그 뒤에 폐기한 세션·사용한 초대·비활성화한 계정이 되살아남. 세션·초대를 모두 폐기해도 `users.status`가 `active`로 돌아온 계정은 기존 비밀번호로 다시 로그인함 | **통제 없음** — T:181은 복원 대조 항목만 정함 | M | [신규 NC-23] |
| TM-BAK-03 | T/D | 복원 드릴이 공용 DB·볼륨을 바꾸거나 운영 DB에 덮어씀 | T:152 TR-SEC-10, DD:153 W-13(공용 `backup.sh` 무수정, 승인된 임시 DB), DD:366 ⚖️-4 | L | [기존 6-3: TR-SEC-10 → FR-OPS-02 + `QA-FR-OPS-02`] |
| TM-BAK-04 | I | 드릴에 실제 대화 데이터를 써서 임시 DB·드릴 출력에 실데이터가 남음 | P:114(합성 데이터), DD:282(합성 데이터) | L | [기존 6-2: FR-OPS-02] |
| TM-REP-01 | R | 초대 발급·비활성화 같은 관리 행위를 나중에 부인하거나 추적 못 함 | P:146(감사 기능은 명시적 제외), `auth_denied` 계측만(P:167) | L | [수용] — 단일 사용자, 감사는 범위 밖 |

### 4-7. TB-6 맥 로컬 사용자·프로세스

| ID | S/T/R/I/D/E | 위협 | 기존 통제(정본) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-MAC-01 | S | 같은 맥의 다른 프로세스가 Serve를 거치지 않고 루프백 앱 포트에 접속. Origin·CSRF는 브라우저가 아닌 클라이언트에는 효과가 없음 | 모든 비공개 route에 세션 필요(T:131, DD:104–108), 로그인 제한(T:137) | L | [기존 6-2: FR-AUTH-06(미인증 거부)] + [신규 NC-06] |
| TM-MAC-02 | I/T/E | 맥 사용자 권한의 악성 프로세스가 `.env`·브라우저 쿠키 저장소·PG 데이터 디렉터리·백업을 읽음 | `.env.test` 600(DD:401). 그 밖은 앱 계층에서 막을 수 없음 — 맥 계정이 신뢰 루트 | M | [수용] — 앱 범위 밖. 권고: 맥 FileVault·자동 잠금·백업 파일 권한을 W-12·W-13 런북에 적기 |
| TM-MAC-03 | I | 1회 표시한 초대 링크가 클립보드·클립보드 관리자에 남음 | U:246·U:291(1회 표시, "다시 볼 수 없습니다"). 클립보드 잔존은 **통제 없음** | L | [수용] — 실제 타인 초대는 별도 승인(P:181). 짧은 수명(NC-16 결정)으로 완화 |
| TM-MAC-04 | E | 로컬 owner 생성 명령을 재실행해 기존 owner를 덮어씀 | T:130(빈 DB에서만 성공, 덮어쓰기 거부), DD:292 | L | [기존: BOOT-01] |

### 4-8. TB-7 의존성 공급망·CI

| ID | S/T/R/I/D/E | 위협 | 기존 통제(정본) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-SUP-01 | T | lockfile 밖 버전 설치, 설치 스크립트로 맥에서 임의 코드 실행 | DD:167 `--frozen-lockfile`, `pnpm-workspace.yaml` `onlyBuiltDependencies`(esbuild만 빌드 스크립트 허용) | L | [기존: `pnpm verify` install 단계] |
| TM-SUP-02 | T/E | **개발 의존성**(빌드·테스트·lint 도구)의 알려진 취약점. 이 도구들은 운영 DB·`.env`가 있는 같은 맥에서 사용자 권한으로 실행됨 | DD:178 `pnpm audit --prod --audit-level=high` — 개발 의존성은 제외 | M | [신규 NC-27] |
| TM-SUP-03 | T | CI 외부 action이 태그(`@v4`)로만 고정돼 태그가 바뀌면 다른 코드가 실행됨 | `.github/workflows/ci.yml:8` `permissions: contents: read`(토큰 범위 축소). SHA 고정은 **통제 없음**(`ci.yml:33–35`) | L | [신규 NC-27] |

### 4-9. TB-8·TB-9 봇·첨부·푸시 (v0.2, ADR-001)

- 통제는 ADR-001 채택안(★)과 TRD R3.3 §5-2·§6-1·§6-2 계약입니다. 잔여 등급은 구현 전·미검증 값이고, 검증 열의 FR·TR-SEC는 개발설계서 R3.3 6-2·6-3 행입니다. 어댑터 pytest는 `integrations/hermes-plugin/`(D-6) 소관으로 `check:fr-coverage` 탐색 범위 밖입니다.

| ID | S/T/R/I/D/E | 위협 | 기존 통제(정본) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-BOT-01 | S | 봇 토큰 탈취(로그·셸 히스토리·설정 파일·백업)로 Jarvis 사칭 메시지 게시 | 해시 저장, 1회 표시, 접두사 `omsb_`로 로그 마스킹·유출 스캔, 루프백 전용 리스너(원격 사용 불가), 회전·폐기 CLI, 폐기 후 5초 내 WS close | M | `FR-BOT-02` 지정 테스트 + `TR-SEC-02` 표식 확장 |
| TM-BOT-02 | E | 봇 토큰으로 사람용 라우트(`/api/**`) 호출, 또는 사람 세션 쿠키로 봇 라우트 호출 | 봇 리스너는 `/api/bot/v1/**`만 등록, 메인 리스너는 Bearer를 무시하고 쿠키만 인정, 봇 라우트는 쿠키·`Origin` 동봉 요청 거부 | L | `FR-BOT-02` |
| TM-BOT-03 | S | 봇 계정으로 로그인 시도·세션 발급(사람 로그인) | `users.kind='bot'`은 `password_hash` NULL(CHECK), 로그인 서비스가 kind=bot을 일반 실패와 같은 오류로 거부, `sessions`에 bot 행 생성 금지 | L | `FR-BOT-01` |
| TM-BOT-04 | E | **프롬프트 인젝션 — 다른 멤버의 메시지가 Jarvis 지시로 들어감**(봇이 채널에 참여했거나 다른 멤버가 owner–봇 DM에 들어올 수 있는 경우) | ① 서버: 봇 멤버십은 owner와의 DM 1개 + owner가 웹에서 명시적으로 추가한 공개 채널(P1 FR FR-BOT-08)로 제한, 봇 DM에 제3자 추가 경로 없음(DM은 2인 고정, T:64) ② 서버 이벤트에 서버가 정한 `author_id`·`author_kind` ③ 어댑터: owner `user_id` allowlist 밖 작성자 메시지는 세션 생성·지시 처리 0 ③-2 어댑터: 채널은 owner의 봇 멘션만(P1 FR FR-BOT-10, 서버 `mention_user_ids` 기준). 봇 스레드의 owner 비멘션 답글은 통과(BOT_CHANNEL_SPEC §10 Q5 변경 2026-11-13) — owner 판정 유지 → 다른 멤버 인젝션 위험 변화 없음. 잔여 위험: 봇 스레드에서 owner가 다른 이에게 한 말도 지시로 갈 수 있음(답글이 다른 사용자를 멘션하면 제외) ④ Hermes 게이트웨이 사용자 허용목록(ADR:§3-c) ⑤ 봇 제거 → 재추가: `joined_seq`가 갱신돼 첫 참여 기간 스레드는 숨김이 되며, 봇이 캐시한 그 루트 UUID로 답글 쓰기·read-state(`thread_root_id`)·자기 글 수정을 해도 없는 ID와 같은 404·저장 0(BOT_CHANNEL_SPEC §4-5, 2026-11-10) | M | `FR-BOT-03`(서버) + 어댑터 pytest `test_ignores_non_owner` + `FR-BOT-08`(6-6) + `QA-FR-BOT-10` + `bot-channel-p3fix.int.test.ts` "FR-BOT-09 F-1 F-5" |
| TM-BOT-05 | T | owner가 붙여넣은 외부 텍스트·링크·이미지 안의 지시(간접 인젝션). 채널에서 owner가 인용·전달한 다른 멤버 글 포함 | 범위 밖(Hermes 에이전트 정책 소관). 승인 게이트(명령 실행 전 approve)가 마지막 방어선 | M | [수용] Hermes 쪽 승인 설정 유지 |
| TM-BOT-06 | T/R | 승인(approve/deny) 위조 — owner 아닌 사람 또는 봇 자신의 메시지가 승인으로 해석됨 | (v0.3 정정, Claude-Fable §2-3-3) ① 어댑터는 `/approve`·`/deny`를 **해석하지 않고** 텍스트로 넘김(`integrations/hermes-plugin/ohmyslack/adapter.py:6`). 어댑터의 통제는 owner 판정(서버 `author_id`)과 자기 echo·비owner 메시지 폐기뿐(`adapter.py:3-4`) ② **스레드 결속은 Hermes 세션 키**가 함(DM 키에 `thread_id` 포함, `~/.hermes/hermes-agent/gateway/session.py:712-734`) — 다른 스레드의 `/approve`는 다른 세션으로 감 ③ 요청 결속 없음: `/approve`는 해당 세션 대기열의 가장 오래된 요청을 승인(Claude-Fable §3-1-3) | L | 어댑터 pytest `test_approve_text_passes_through_and_non_owner_approve_ignored`(`integrations/hermes-plugin/tests/test_inbound.py:172-181`, 비owner 무시·텍스트 통과). 「다른 스레드의 `/approve`는 승인하지 않는다」를 직접 확인하는 테스트는 **없음** → 1d 레인 후보: 어댑터 pytest `test_approve_in_other_thread_maps_to_other_session`(세션 키 매핑 검증) |
| TM-BOT-07 | D | 어댑터 폭주(재연결 루프·스트리밍 edit 남발)로 change log 보존 한도(100,000행, T:139) 소진 → 사람 기기 cursor 410 | 봇 토큰별 rate limit(전송·수정), edit 스트리밍 기본 꺼짐(ADR:§3-f ★), 재연결 지수 백오프, **봇 WS 토큰당 동시 연결 3(초과 close 1013 `too_many_connections` — 1008이 아니라 어댑터가 재연결을 멈추지 않음)**, `bot_tokens.last_used_at` 갱신은 분 단위(요청마다 UPDATE 없음, SR-D-07, #141). 잔여 위험: **봇 읽기 경로(history·replies·sync·snapshot·read-state)에는 상한이 없음**(루프백·owner 발급 토큰이라 자기 서버 부하 한정) — 어댑터 429 처리 후 재도입(SECURITY_REVIEW_P1 후속) | M | `FR-BOT-05` 보조 `bot-rate-limit.int.test.ts` |
| TM-ATT-01 | E | 악성 첨부(HTML/SVG/JS를 이미지로 위장)가 같은 출처에서 렌더돼 XSS | MIME 허용목록(오디오 mp3·이미지 png/jpeg/webp만, SVG 금지), 서버 매직바이트 판정(클라이언트 MIME 무시), 응답 `X-Content-Type-Options: nosniff`, 첨부 응답 전용 `Content-Security-Policy: sandbox; default-src 'none'`, 비미디어는 `Content-Disposition: attachment`. (v0.3) 문서 9종은 항상 `attachment`, `inline` 금지, 응답 MIME은 판정값(TRD §6-1-1 (6)) | L | `FR-OPS-05` 지정 테스트(`TR-SEC-14`) + `FR-OPS-09 문서 첨부 다운로드는 항상 Content-Disposition attachment와 판정 MIME·no-store·nosniff·sandbox CSP로 응답하고 inline이 0건이다`(통합 `apps/server/test/attachments/document-headers.int.test.ts`) |
| TM-ATT-02 | I | 첨부 ID 추측으로 비참여 대화 파일 다운로드(IDOR) | `access: attachment` 메타 → 첨부의 대화로 `assertAccess`, 비멤버 404 | L | `FR-CONV-04` 접근 매트릭스에 첨부 라우트 포함 |
| TM-ATT-03 | D | 큰 파일·반복 업로드로 DB·디스크 소진(공용 PG). (v0.3) 문서 25 MiB로 단건 크기 2.5배, 90일 보존 누적, 백업·복원 시간 증가 | (v0.3 값 갱신) 파일당 상한: 문서 **26,214,400B(25 MiB)**·이미지·음성 10,485,760B, 메시지당 4개, 업로드 라우트·봇 리스너 업로드 body 상한 = 26,214,400(그 밖 64 KiB 유지), 봇 10건/분·100 MiB/일(TRD §5-2 (7)), **사람 사용자별 30건/분·500 MiB/24h**(`Content-Length` 선언 길이 기준·본문 전 기록·환불 없음, `Content-Length` 없으면 411, 단건 25 MiB 초과 413, 초과 429 `rate_limited`+`retry-after`; 메모리·단일 프로세스라 재시작 시 초기화), **사람 미결속 20건·200 MiB**(초과 429), ★사람 동시 업로드 2건(`ATTACHMENT_HUMAN_CONCURRENT_UPLOADS`), 대화 write 판정은 본문 전(onRequest), 보존 오디오 30일·이미지·문서 90일 후 바이트 삭제, 미결속 1시간 삭제. 상수 정본 `apps/server/src/modules/attachments/upload-limits.ts`(SR-D-02 해소, #139) | M | `FR-OPS-05` 보조 `attachment-limits.int.test.ts` + 사람 상한 `human-upload-limits.int.test.ts`·`human-upload-limit.unit.test.ts`·본문 전 판정 `human-upload-early.int.test.ts` + `FR-OPS-09 문서는 26214400바이트까지 저장되고 1바이트 초과는 413이며 미디어로 판정된 10485760바이트 초과는 413으로 저장되지 않는다`(통합 `apps/server/test/attachments/document-limits.int.test.ts`) + 드릴 측정(TRD §6-1-1 (7)) |
| TM-ATT-04 | I | 첨부가 SW·브라우저 HTTP 캐시에 남음 | `/api/**` no-store 유지(T §5-1 S5), SW 우회 목록에 첨부 경로 포함 | L | NC-02 확장 |
| TM-ATT-05 | S/T | **문서 위장·폴리글랏** — HTML·스크립트·실행 파일을 `.pdf`/`.docx`로 이름만 바꿔 올림, `%PDF-` 앞부분 + 끝 ZIP(PDF 판정에 끝 EOCD 서명 부재 조건), `word/`와 `xl/`를 함께 가진 ZIP, 암호 걸린 OOXML(OLE `EncryptedPackage`)로 판정 회피 | 내용 판정만(선언 MIME·확장자 불신), 오프셋 0 매직 바이트, ZIP EOCD 위치·`cd_offset+cd_size` 정합·잔여 바이트 0, **단일 일치 규칙**(판정기 2개 이상 일치 415), 형식별 주 파트 1개, 암호화·ZIP64·분할 415, 확장자-형식 일치 415, 응답 MIME은 판정값 + `attachment` + `nosniff` + sandbox CSP(TRD §6-1-1 (1)·(6)) | L | `FR-OPS-09 허용 문서 9종은 내용으로 판정해 저장하고 허용목록 밖·다중 형식 일치·암호화·확장자 불일치는 415로 저장되지 않는다`(단위 `apps/server/test/attachments/doc-sniff.unit.test.ts`, 테스트 안에서 합성한 최소 컨테이너만 사용) + 통합 `documents.int.test.ts` |
| TM-ATT-06 | D | **zip bomb·판정기 DoS** — 압축 폭탄, 엔트리 수백만 개 중앙 디렉터리, 거짓 `cd_size`, OLE FAT·DIFAT·디렉터리 체인 순환, 거대 섹터 번호로 업로드 처리 스레드 점유 | 서버는 압축 해제 0(목록만), 자원 상한 ★ 엔트리 5,000·중앙 디렉터리 2 MiB·엔트리 이름 1,024B·EOCD 탐색 65,557B·OLE 디렉터리 섹터 1,024·엔트리 4,096·체인 단계 ≤ 파일 섹터 수·방문 표식 순환 차단·벽시계 1,000ms 보조 상한, 선언값을 읽기 전에 상한과 비교(TRD §6-1-1 (2)) | L | `FR-OPS-09 문서 판정기는 엔트리 수·중앙 디렉터리 크기·OLE 체인 순환·섹터 범위 상한을 넘으면 압축 해제 없이 415로 끝나고 판정 시간이 상한 안이다`(단위 `doc-sniff-limits.unit.test.ts`, 가짜 시계) |
| TM-ATT-07 | E | **매크로 문서** — 영환님 또는 Jarvis가 받은 `.docm/.xlsm/.pptm/.doc/.xls/.ppt/.hwp` 매크로가 여는 기기(Mac Office·한컴)에서 실행. `.docx`로 위장해 경고 회피. PDF 능동 콘텐츠도 같은 축 | 영환님 결정(ADR-002 §4-3-1, 받음) + 가드: 서버 **프로세스 안** 실행·변환 0(v0.7). 미리보기 변환은 격리 컨테이너(TM-ATT-13)에서만 하고 매크로는 실행하지 않음 — 안전 프로필(필수 키 — v0.8 정정) `MacroSecurityLevel=3`·`DisableMacrosExecution=true` + Writer·Calc·Impress `Filter/Import/VBA/Load=false`·`Executable=false`(v0.12 정정, SEC S3-SEC-01: Calc `Load=false`는 7.4.7 xlsm에 효과 없음 — VBA가 문서 Basic 라이브러리에 `Rem` 주석으로 적재됨. Calc 실효 통제 = `Executable=false` + 공통 매크로 키 + 변환 모드) + 링크 갱신 「안 함」, 보조 `BlockUntrustedRefererLinks=true`(링크 차단 — 매크로 키 아님), 정확한 키 경로는 S3 스파이크 확인(TRD §6-1-2 (3)) + LibreOffice 7.4.7 고정(업그레이드 시 매크로 스파이크 재실행 의무), 외부 링크·OLE 갱신 금지, `--network none`(매크로가 돌아도 외부 통신 0), 일회용 `--rm`·읽기 전용 루트(지속 0), `has_macros=true` 문서는 미리보기에도 같은 표지, `has_macros` 목록 감지(OOXML `vbaProject.bin`·`xl/macrosheets/`, OLE `Macros`·`_VBA_PROJECT_CUR`·`VBA`, ★HWP `Scripts` — 일반 HWP도 기본 포함이면 사실상 항상 `true`, 확인 필요), ★`.xls`·`.ppt`는 목록으로 부재 증명 불가 → 항상 `true`, 매크로 OOXML은 `m` 확장자만(불일치 415), 웹 텍스트 표지(색 외), `attachment` 다운로드만, Hermes는 텍스트 추출만 | M | `FR-OPS-09 매크로 저장소가 있는 문서는 has_macros true로 저장되고 매크로 OOXML이 docx·xlsx·pptx 확장자면 415이며 xls·ppt는 항상 has_macros true다`(단위 `doc-macro.unit.test.ts`) + 웹 표지 컴포넌트 테스트(UI 명세 확정 후) + (v0.7) `FR-OPS-10 Office 문서는 매크로를 실행하지 않고 PNG 페이지로 변환되며 has_macros 문서도 미리보기에 매크로 표지가 붙는다`(실변환 `PREVIEW_REAL=1`: 합성 매크로 실행 흔적 0). 실측(docprev-spike): 안전 프로필로 열기 이벤트 매크로 실행 0(대조 프로필은 실행). 잔여: 기기 매크로 보안 설정 의존 — [수용] 영환님 결정. (v0.7) 실제 VBA `.docm` 변환 미측정·최종 설정 배치(공유 계층 finalized)는 S3 재측정 전 — 잔여 위험으로 기록. (v0.8) 실제 VBA `Document_Open`·`Workbook_Open` 표본 실행 흔적 0을 S3 종료 조건으로 전환(T-08). (v0.11 S3 실측, `preview-office-real.unit.test.ts` `PREVIEW_REAL=1`) 최종 배치 = 이미지 공유 계층 `share/registry/zz-ohmyslack-lockdown.xcd`(모든 키 finalized — 매크로 2키·Writer·Calc VBA Load/Executable·Impress VBA Load·Writer/Calc 링크 갱신 never·`BlockUntrustedRefererLinks`, 키 경로 7.4.7 `main.xcd` 확인): ① 열기 이벤트(dom:load) Basic 매크로 문서를 서버 변환 경로(고정 필터 docx)로 변환 → ready 1쪽·표식 0 ③ 같은 문서를 **위험 사용자 프로필**(`MacroSecurityLevel=0`·`DisableMacrosExecution=false`)로 「열기」 모드 → 표식 0, 잠금 없는 대조 이미지(docprev-spike)에서는 같은 조합이 **실행** — finalized가 사용자 계층을 이김(L1). ② (v0.12 — docprev-s3-sec 실측을 `preview-office-real.unit.test.ts` VBA 게이트로 고정, 표본은 MS-OVBA 형식 결정적 생성 `fixtures/vba-builder.ts`) **xlsm** `Workbook_Open`·`Auto_Open`: S3 변환·위험 사용자 프로필(VBA Load·Executable 켬) 열기 표식 0, 잠금 없는 대조 이미지는 같은 조합에서 표식 2개 생성(**유효 대조 → 차단 입증**), S3 ods 내보내기 모듈은 `Rem` 주석·`Option VBASupport` 없음(대조는 `Option VBASupport 1`) / **docm** `Document_Open`·`AutoOpen`: S3 표식 0·Writer 코드 적재 0(odt Basic 0 — v0.13: 유효 odt 단언 + 잠금 없는 대조 이미지·위험 프로필은 같은 표본을 `Basic/Project/{ThisDocument,Module1}.xml`로 적재 → 적재 대조로 S3 미적재 입증), 대조 이미지에서도 7.4.7 Writer가 이벤트를 부르지 않아 실행 경로 대조는 needs_validation / **pptm·OLE 바이너리(doc·xls·ppt) VBA**: 미측정(대조 이미지로 저장한 doc·xls 표본은 대조에서도 실행되지 않아 무효). S3 종료 조건 판정: xlsm 충족·docm 조건부(코드 미적재), pptm·OLE 바이너리는 **잔여 — 운영 반영 전 영환님 수용 결정 대기** → (v0.14) **[수용] 2026-12-10 영환님(ADR-005 §7 Q7)** — 근거: xlsm 실행 차단 입증(유효 대조)·docm 적재 0 입증(적재 대조)·변환 모드는 잠금 없는 대조 설정에서도 VBA 미실행(7.4.7)·컨테이너 `--network none`·읽기 전용. 실제 Office 저장 표본을 확보하면 재측정. (v0.14 S4) LibreOffice HTML 가져오기가 `<script language="StarBasic">`를 문서 Basic 모듈로 적재할 수 있음 → 같은 공통 매크로 잠금(finalized)·변환 모드가 통제, 실측: StarBasic `<script>`+`onload` 표본 S4 변환·위험 프로필 열기 표식 0, 잠금 없는 대조 이미지도 변환 모드 0 → 실행 경로 대조 needs_validation(docm과 같음). JRE는 `ScriptProviderForJava.jar`·Java 예제 스크립트를 더해 실행 경로를 늘린다 — Java 예제를 열기 이벤트에 묶은 fodt 변환이 S4 운영·위험 프로필 모두 실행 0, 잠금 없는 JRE 대조 이미지도 변환 모드 0 → needs_validation. HWP 5.x `Scripts` 저장소(JScript): `Scripts/DefaultJScript` 포함 표본 ready, H2Orestart jar에 스크립트 엔진·`Scripts` 참조 0(정적, L2) — 실행 경로 없음(TRD §6-1-2 (12)) |
| TM-ATT-08 | T/I | **파일명 헤더 인젝션·경로 탈출·표시 위장** — CR·LF·`"`·`;`로 `Content-Disposition`·응답 분할, `../`·`\`로 저장 위치 탈출(어댑터·Hermes 캐시), U+202E로 확장자 표시 위장, 긴 이름으로 헤더·UI 폭주, 파일명이 로그·push로 유출 | 서버 정규화(퍼센트 디코드·NFC·basename·C0/C1/양방향 제어 제거·앞뒤 공백·점 제거·확장자 정규형 교체·200 code point/255B), 헤더는 `filename*=UTF-8''` 퍼센트 인코딩 + ASCII 대체만(원문 미삽입), 서버는 파일명으로 경로를 만들지 않음, Hermes 캐시는 무작위 접두사 + basename + `is_relative_to` 검사(`~/.hermes/hermes-agent/gateway/platforms/base.py:1417-1430`), 파일명은 로그·계측·push 0 + `check:log-leak` 합성 파일명 카나리아 | L | `FR-OPS-09 문서 파일명은 제어문자·양방향 제어·경로 구분자가 제거되고 NFC·길이 상한으로 정규화되며 Content-Disposition에는 RFC 5987 인코딩 값만 들어간다`(단위 `filename-normalize.unit.test.ts` + 통합 `document-headers.int.test.ts`) |
| TM-ATT-09 | T | **사람→Jarvis 문서의 간접 프롬프트 인젝션** — 문서 본문·메타(제목·주석·숨은 텍스트) 안 지시문이 Jarvis 입력이 됨(TM-BOT-05 확장). 영환님이 외부에서 받은 문서를 그대로 전달하는 경우 포함 | owner 작성 메시지의 첨부만 인바운드(TM-BOT-04 allowlist), 세션에는 파일 경로 안내만 전달하고 추출 텍스트는 신뢰 불가 입력으로 표시, 명령 실행 전 승인 게이트(TM-BOT-05·06)가 마지막 방어선. Hermes 정책(추출 텍스트 취급)은 이 저장소 밖 | M | 어댑터 pytest `test_inbound_document_only_from_owner_and_path_note_only`(1b 어댑터) + [수용] Hermes 승인 설정 유지 |
| TM-ATT-10 | D | **Hermes 쪽 추출기 자원 소진** — 25 MiB OOXML이 Hermes 추출 단계(`zipfile`·외부 추출 패키지)에서 수 GB로 풀림, 거대 PDF 텍스트 추출 | 서버는 무관(풀지 않음). Hermes 문서 캐시 저장(`cache_document_from_bytes`)은 **크기 검사를 하지 않으므로**(`base.py:1417-1430`; 일반 인바운드 상한 128 MiB `base.py:502`은 문서 바이트에 미적용) 어댑터 다운로드 상한 25 MiB가 유일한 크기 통제. 추출 입력 상한 50 MiB·xlsx 5,000행(`~/.hermes/hermes-agent/tools/read_extract.py:35-38`; 해제 후 크기 상한 유무는 확인 필요) | M | 어댑터 pytest `test_inbound_document_over_limit_is_not_cached`(1b 어댑터). Hermes 추출 해제 크기 상한은 확인 필요(Hermes 측 소관) |
| TM-ATT-11 | I | **어댑터·Hermes 문서 캐시 잔존** — 사람이 메시지를 지워도(서버는 즉시 바이트 삭제) Mac 디스크의 Hermes 문서 캐시에 사본이 남음. 문서 캐시 파일은 이미지 캐시와 달리 0600 쓰기 함수를 쓰지 않음(`write_bytes`) | 캐시 디렉터리 0700(`base.py:567-598`), Hermes 미디어 캐시 정리 약 24시간(`~/.hermes/hermes-agent/agent/provider_media.py:25`), ★어댑터가 `message.deleted` 수신 시 해당 캐시 파일 즉시 삭제, 어댑터 자체 캐시 디렉터리 0 | L | 어댑터 pytest `test_deleted_message_removes_cached_document`(1b 어댑터). 잔여: 정리 주기 사이·삭제 이벤트 유실 시 최대 약 24시간 잔존 |
| TM-ATT-12 | S/T/I | (v0.4) **텍스트 계열 위장** — HTML·SVG·스크립트를 `.txt`·`.md`·`.csv`로 올려 같은 출처에서 렌더·실행 유도, CSV 수식 인젝션(`=`·`+`·`-`·`@` 시작 셀이 받은 기기의 스프레드시트에서 수식 실행), UTF-16·이진 파일을 텍스트로 위장. (v0.14) **LibreOffice HTML 가져오기(S4 렌더)** — HTML 안 `<script language="StarBasic">`가 문서 Basic 모듈로 적재·실행 시도, `file://` 참조(`<img src="file:///…">`·iframe)로 변환 컨테이너 안 파일 읽기 시도, 외부 리소스 참조로 열람 추적(v0.16 — S5에서 이 경로 폐기, HTML은 LibreOffice를 타지 않음). (v0.16) **정화 HTML 렌더(S5)** — 정화 우회·mXSS는 TM-ATT-17, iframe 안 UI 위장은 TM-ATT-18. (v0.5) **HTML/XML 다운로드가 활성 콘텐츠로 렌더** — 허용된 `.html`·`.htm`·`.xml` 첨부를 브라우저가 `text/html`·`application/xml`로 받아 같은 출처에서 스크립트 실행 | 텍스트 판정은 이진 판정기 13종 0개 일치일 때만, 유효 UTF-8·NUL 0·확장자가 텍스트 계열 7종의 허용 목록과 일치(TRD §6-1-1 (1), v0.5), `has_macros=false`, 원본 다운로드 응답은 항상 `attachment` + `nosniff` + sandbox CSP(렌더 0). (v0.7) 미리보기 예외: 텍스트 계열은 웹이 `textContent`·텍스트 노드로만(CSV 수식 해석 0), (v0.9) S1은 HTML도 텍스트 노드(원문 텍스트). (v0.14, ADR-005 §7 D1 개정 ★) HTML 렌더는 **격리 컨테이너 PNG 페이지**(고정 확장자 사본 `in.html` → LibreOffice Writer(`--infilter="HTML (StarWriter)"` 고정) → PDF → `pdftoppm`, TRD §6-1-2 (7)) — 브라우저에는 이미지만 가고 업로드 HTML을 해석하는 경로 0, 「원문」 보기는 텍스트 노드. StarBasic `<script>`는 공통 매크로 잠금(finalized)·변환 모드(TM-ATT-07), `file://`는 컨테이너 안 파일만(이미지에 비밀 0, 호스트 bind는 입력 읽기 전용 1개 — 그 첨부 자신). (v0.15 정정, S4-SEC-01) 다만 `<body background="file://…">`(배경 이미지)는 그래픽 링크 차단을 우회해 컨테이너 안 이미지 파일을 PNG에 그린다(LibreOffice 7.4.7 설정으로 차단 불가) — 통제는 **이미지에 비밀 이미지 0 불변식**(`docker/docconv/README.md`). 외부 참조는 `--network none`이라 빈칸. 이전 S2 설계(`GET /api/attachments/{id}/render` 정화 산출물 `text/html` + 응답 CSP sandbox + iframe `sandbox=""` 이중, TM-ATT-17·18)는 **폐기(미구현)**. **(v0.16, ADR-005 §7 D1 원안 복귀 — 바로 위 S4 PNG 방식은 폐기)** HTML 「미리보기」는 S5에서 그 S2 설계를 구현한다: 격리 컨테이너 허용 목록 정화 산출물만(TRD §6-1-2 (7)) `/render` `text/html` + 응답 CSP sandbox + iframe `sandbox=""` 이중(TM-ATT-17·18), 「원문」은 텍스트 노드, `PREVIEW_HTML_MAX_BYTES`(8 MiB) 초과는 `too_large`(잘라서 그리지 않음). 서버 프로세스는 HTML을 파싱하지 않음. 봇 경로 불변. (v0.5) 응답 타입: 사람 경로는 문서·텍스트 모두 `application/octet-stream`, 봇 경로는 `ATTACHMENT_TEXT_MIMES` 소속 판정으로 `text/html`·`application/xml` → `text/plain; charset=utf-8`(그 밖 텍스트 계열은 `<mime>; charset=utf-8`) — 다운로드 경로는 어느 쪽도 `text/html`로 내보내지 않음(렌더 전용 `/render` 예외 1개, v0.7 — v0.14: 그 예외도 폐기·미구현, `text/html` 응답 0 — v0.16: S5에서 그 예외 1개 복귀(정화 산출물만, 사람 세션·Fetch Metadata 404)). `.svg`·`.xhtml`(스크립트 가능 형식)·`.env`·실행 파일은 허용 목록 밖(415). CSV 수식은 받은 기기의 스프레드시트 설정 의존 — 서버는 내용을 바꾸지 않음(수용). (v0.5) 받은 `.html`을 로컬에서 열면 `file://` 출처로 렌더 — 앱 출처·쿠키와 무관(수용, 기존 `.txt` 이름 변경과 같은 수준). (v0.14, v0.15 정정) S4 렌더의 `file://` 읽기는 컨테이너 안 파일만 — 배경 이미지로 컨테이너 안 이미지 파일이 그려질 수 있고, 결과 PNG는 업로더만이 아니라 **대화의 다른 참여자**가 본다. 잔여 Low(이미지에 비밀 이미지 0 불변식·호스트 bind 입력 1개 — 그 첨부 자신). (v0.16) HTML은 LibreOffice를 타지 않으므로 이 HTML `file://` 잔여는 **해당 경로 폐기로 해소**(S4-SEC-01 — 정화기는 `background` 속성을 허용하지 않음), Office·HWP 연결 이미지에는 비밀 이미지 0 불변식 유지 | L | `FR-OPS-09` 지정 테스트(텍스트 계열 판정 — v0.5 7종·HTML 내용 `.txt`도 `attachment`) + 통합 `document-headers.int.test.ts` + (v0.7→v0.9) `FR-OPS-10 HTML 첨부는 다운로드 Range 1건으로 받아 …`(웹 `text-preview.test.tsx`, S1 — iframe 0)·S2 `/render` 지정 테스트(DEV_DESIGN 6-8-3 S2)·`FR-OPS-10 텍스트 계열은 …`(웹 `text-preview.test.tsx`)·기존 `text-types.int.test.ts`(봇 경로 `text/plain` 불변) + (v0.14 S4) HTML 실변환 보안 실측(TRD §6-1-2 (12) — StarBasic 표식 0·대조 needs_validation, `file://` iframe 내용 0·`<img src=file://>` 0(수동 실측)·(v0.15) `body background=file://` 타일 > 0 사실 고정(`preview-hwp-html-real.unit.test.ts` 「S4-SEC-01 잔여」, 속성 없는 대조 0)) + (v0.16 S5) 통합 `preview-html.int.test.ts`(`rendered`·`/render` 헤더·Fetch Metadata·킬 스위치·S4 PNG 잔여 행 미사용)·실측 `preview-html-real.unit.test.ts`(`PREVIEW_REAL=1` — 공격 표본 마크업 외부 URL 0·스크립트 0·멱등, 「S4-SEC-01 해소」 — DEV_DESIGN 6-8-3 T-05·T-06) |
| TM-PUSH-01 | I | 알림 미리보기(잠금 화면)·Apple 경유로 본문 노출 | payload 본문·대화 이름 미포함 유지(push service는 식별자만 봄). 알림 본문은 SW가 수신 뒤 로그인 세션(같은 출처 쿠키)으로 `GET /api/messages/{id}/preview`(messageGuard `read` = `assertAccess`, 서버 평문화 최대 100 code point, `no-store`, 로그·계측 0)에서 3초 안에 가져오고, 실패하면 고정 문구 「새 메시지가 있습니다」로 폴백. 잠금 화면 노출은 앱 토글 없이 OS 설정(iOS 「미리보기 표시: 잠금 해제 시」, Android 「민감한 알림 내용 숨기기」)으로 통제(2026-11-26 영환님 지시 「미리보기 진행」) | M | `FR-CLIENT-05` 지정 테스트(payload 필드 allowlist, `TR-SEC-15`) + 보조 `apps/server/test/messages/preview.int.test.ts`(접근 판정·삭제 null·no-store)·`preview.unit.test.ts`(평문화)·`apps/web/test/pwa/push-handler.test.ts`(폴백·1회 표시). 잔여 L→M 근거: 본문 앞 100자가 잠금 화면·알림 센터에 남아 기기를 물리적으로 본 사람에게 노출될 수 있고, 통제가 앱이 아닌 OS 설정(기기별 기본값은 확인 필요)에 의존한다. 서버 경계는 그대로(새 라우트도 기존 `assertAccess`), Apple·Google로 가는 데이터는 변화 없음. 확인 필요: iOS 실기에서 SW fetch에 세션 쿠키 동봉(실패 시 고정 문구로 안전하게 폴백) |
| TM-PUSH-02 | S | VAPID 개인키 유출로 임의 알림 발송 | 개인키는 600 파일·로그 금지, 회전 시 재구독 절차 | L | `TR-SEC-02` 표식에 VAPID 개인키 추가 |
| TM-PUSH-03 | I | push endpoint를 SSRF 표적으로 등록(내부 주소로 POST 유도) | 구독 등록 시 endpoint 호스트 허용목록(`*.push.apple.com`, `fcm.googleapis.com`, `*.push.services.mozilla.com`) + https만. **구독 수 상한 세션당 1·사용자당 5**(`PUSH_SUBSCRIPTIONS_PER_USER`, 초과분은 오래된 순 삭제, SR-D-05)와 **다른 사용자 소유 endpoint 재등록은 기존 행 삭제 후 새 구독 ID로 소유 이전**, **로그아웃·원격 로그아웃·비밀번호 재설정·멤버 비활성화 때 구독 삭제**(SR-D-06, #140) | L | `FR-CLIENT-05` 보조 `push-endpoint-allowlist.int.test.ts`(`TR-SEC-15`) |
| TM-PUSH-04 | I | 생성 → 비동기 전송 사이 삭제된 메시지의 알림이 나감(대상별 순차 전송 창) | 대상 질의가 살아 있는 메시지만 대상으로 삼고, **전송 직전 대상별 재확인**(`isLive`: 메시지·대화 삭제 여부, 수신자 활성 계정·대화 멤버십, 구독 세션 폐기·만료 — SR-D2-02, #140)에서 실패한 대상은 건너뜁니다(메시지 삭제면 남은 전송 중단). 잔여: 이미 push service에 넘어간 알림은 회수 불가(payload 본문 없음) | L | `FR-CLIENT-05` `push-channel-root.int.test.ts`(전송 전 삭제) |

### 4-9-1. 첨부 미리보기 (v0.6 설계 → v0.7 채택, ADR-005·TRD §6-1-2 R3.18·R3.19)

- 상태: **채택**(2026-12-09 영환님 승인, v0.7). 수치는 docprev-spike 실측값(TRD §6-1-2 (4), 측정 호스트 M1 Max·Docker Desktop arm64 — 운영 호스트가 다르면 재측정)입니다. 잔여 등급·검증 테스트 이름은 구현 전 값입니다.
- 새 신뢰 경계 **TB-10**: 서버 프로세스 → Docker 데몬 → 일회용 변환 컨테이너(신뢰할 수 없는 문서를 파싱하는 유일한 곳). 컨테이너 → 호스트는 Docker Desktop VM·네임스페이스·읽기 전용 bind로만 닿습니다.
- 이름 구분: 이 절의 「미리보기」는 첨부 내용 미리보기이며 TM-PUSH-01(알림 본문 미리보기)과 무관합니다.

- TM-ATT-07·TM-ATT-12 개정은 v0.7에서 위 §4-9 본행에 반영했습니다(v0.6 제안 문구 + 실측 반영 — 제안 표는 삭제, 원문은 git 이력 `1bedd7a`).

**신규 행(v0.7 채택)**

| ID | S/T/R/I/D/E | 위협 | 통제(정본 TRD §6-1-2) | 잔여 | 검증 |
|---|---|---|---|---|---|
| TM-ATT-13 | E/T | **변환기 파서 취약점** — 조작된 PDF·Office·HWP·HTML(v0.14 — v0.16: HTML은 LibreOffice가 아니라 정화기)이 LibreOffice·poppler의 메모리 오류·필터 취약점으로 컨테이너 안 코드 실행, 이웃 첨부 읽기·결과 위조 시도 | 요청마다 일회용 컨테이너(`--rm`, 첨부 1개 = 컨테이너 1개 → 다른 첨부 바이트 접근 0), `--network none`, `--read-only` + tmpfs, `--cap-drop ALL`, `--security-opt no-new-privileges`, 비루트 uid 10001, `--pids-limit 256`·`--memory 1g --memory-swap 1g`·`--cpus 2`·tmpfs `/work` 512m·`/tmp` 64m(실측 조건), 성공 판정 = PDF 존재 + `pdfinfo` Pages>0(soffice rc 0을 믿지 않음), 입력은 고정 파일명 읽기 전용 bind(호스트 bind는 이것 하나 — 쓰기 bind 0), 이미지 digest 고정 + 정기 갱신(운영 기록), **컨테이너 출력은 신뢰 불가(v0.8, SEC F-01)** — 출력은 tmpfs `/work/out` → `tar` stdout(`PREVIEW_OUTPUT_MAX_BYTES` 상한), 일반 파일·이름 `^p-\d{1,2}\.png$`·개수 ≤ `PREVIEW_MAX_PAGES`·크기 ≤ `PREVIEW_PAGE_MAX_BYTES`만 수락, 링크·장치·FIFO·디렉터리 항목은 작업 전체 `conversion_failed`(호스트 파일 링크 추종·FIFO 대기·호스트 디스크 채우기 0), `pdfinfo` 보고 Pages는 클램프·`page_count` = 받은 유효 PNG 수(F-10), 서버는 출력 PNG를 `PREVIEW_MAX_EDGE_PX`(IHDR 폭·높이)·`PREVIEW_PAGE_MAX_BYTES`·PNG 서명으로 재검증 후 저장(위조 출력이 다른 형식으로 나가지 않게 `image/png` + `nosniff` + sandbox CSP) | M | 단위 `preview-worker.unit.test.ts`(인자 배열에 격리 플래그 전부·`--privileged`·`docker.sock`·추가 `-v` 0, 사용자 입력 미포함 스냅샷 — T-01) + 출력 처리 T-03(링크·FIFO·디렉터리·21개·4 MiB+1·이름 위반 → `conversion_failed`, 링크 대상 미열람, FIFO 1초 안 종료, stdout 상한 초과 즉시 kill)·T-04(Pages 클램프·IHDR) + 실변환 스파이크 기록(`docker inspect`로 NetworkMode=none·ReadonlyRootfs·CapDrop 확인). 잔여: 0-day 파서 취약점 자체는 남음(폭발 반경만 축소). 패치 경로(v0.8, SEC F-02) = Debian 패키지 리비전 고정·★월 1회 + 보안 공지 시 재빌드·리비전 변경 시 매크로·HWP 스파이크 재실행 후 digest 교체, 배포판 보안 지원 종료(정규·LTS) 시 새 배포판으로 재스파이크(TRD §6-1-2 (3) 이미지 줄) — bookworm LTS의 libreoffice 지원 여부는 확인 필요. (v0.11 S3) LibreOffice 공격면: writer·calc·impress(+ 의존 draw) 7.4.7 가져오기 필터(OOXML·OLE 바이너리·ODF 내용 감지 — 고정 필터 이름은 확장자일 뿐 LibreOffice는 내용으로 형식을 다시 감지한다(ODF 평문 XML을 `.docx`로 넣어도 열림, 실측) → 실질 면은 「LibreOffice가 여는 모든 형식」), `fonts-noto-cjk`, (v0.12, SEC S3-SEC-03) **gnupg 일체**(`gpg`·`gpg-agent`·`gpgsm`·`gpg-wks-server` 2.2.40 — `libreoffice-core` → `libgpgmepp6` → `libgpgme11` 의존으로 `--no-install-recommends`여도 설치)가 이미지에 있고 **문서 로드 중 실제로 실행**된다(docm 변환 중 `gpg`·`gpgconf`·`gpgsm` 프로세스 관찰 — 서명 확인 경로로 추정) → 문서 바이트가 닿을 수 있는 추가 실행 파일·파서(gpgsm X.509/CMS 등). 폭발 반경은 위 격리 통제와 같고, 이미지는 바꾸지 않음(digest 유지). 고정: `libreoffice-{core,common,writer,calc,impress}=4:7.4.7-1+deb12u14`·`poppler-utils`·`libpoppler126=22.12.0-2+deb12u3`·`fonts-noto-cjk=1:20220127+repack1-1`·기반 digest(`docker/docconv/Dockerfile`), JRE 없음(S4 전). (v0.14 S4) **새 공격면:** JRE(`default-jre-headless=2:1.17-74`·`openjdk-17-jre-headless=17.0.21.1+2-1~deb12u1`·`libreoffice-java-common`·`ure-java` `4:7.4.7-1+deb12u14`) + **H2Orestart 0.9.0 파서**(HWP 5.x OLE·HWPX ZIP/XML을 Java로 파싱하는 GPL-3.0 서드파티 확장 — 공급망은 TM-ATT-22) + LibreOffice HTML 가져오기(`HTML (StarWriter)` 필터 — v0.16 S5에서 제거, HTML은 LibreOffice를 타지 않음). 통제는 위 격리 그대로(`--network none`·`--read-only`·일회용·비루트·cap 0·finalized 매크로 잠금) — 폭발 반경 변화 0, 확장은 `unopkg add --shared`로 이미지 빌드 때만 설치(실행 중 설치·네트워크 0). JRE 스크립트 제공자(`ScriptProviderForJava.jar`·Java 예제) 실측: 열기 이벤트 Java 예제 fodt 실행 0(대조도 0 — needs_validation, TRD §6-1-2 (12)). H2Orestart `.oxt` 13개 파일 sha256 = 스파이크 설치본 = S4 설치본. 재측정 조건에 JRE·H2Orestart 리비전·sha 변경 포함. (v0.16 S5) **새 파서 면 = HTML 정화기**: python3.11 `3.11.2-6+deb12u9`(Debian 리비전 고정, 별도 계층) 표준 라이브러리 `html.parser`·`codecs`·`re`(pip 0)를 `-I -S -B`로 실행 — 같은 격리(네트워크 0·읽기 전용·일회용·비루트·cap 0·안쪽 30초·메모리 1g) 안. 출력 불신: 항목 정확히 `info`(한 줄 `html=1`)·`index.html`(≤ `PREVIEW_HTML_OUTPUT_MAX_BYTES`·유효 UTF-8)만, 그 밖 `conversion_failed`, 서버는 HTML을 파싱하지 않음. 재측정 조건에 python3.11 리비전·`sanitize_html.py` 변경 포함(`preview-html-real` 공격 표본·멱등 통과 후 digest 교체). **재측정 조건:** 패키지 리비전·Dockerfile·`lockdown.xcd`가 바뀌면 `PREVIEW_REAL=1` 실측(`preview-real`·`preview-office-real` — 매크로 표식·위험 프로필 열기·외부 링크·폭탄·암호·형식별)을 통과해야 digest 교체, LibreOffice 메이저·마이너가 바뀌면 잠금 키 경로를 새 `main.xcd`에서 다시 확인(경로가 틀린 키는 오류 없이 무시됨) |
| TM-ATT-14 | E | **컨테이너 탈출** — 변환기 코드 실행 뒤 커널·런타임 취약점으로 Docker VM·호스트 탈출 | TM-ATT-13 통제 + 기본 seccomp·AppArmor 프로파일 유지(해제 옵션 0), 호스트 경로 bind는 요청별 임시 `in/`(읽기 전용) 하나만(v0.8 — 쓰기 bind 0, 홈·저장소·소켓 bind 0), macOS Docker Desktop은 Linux VM 안에서 컨테이너를 돌려 호스트 맥과의 사이에 VM 경계가 하나 더 있음, Docker Desktop 정기 갱신 | M | 단위 인자 스냅샷(위) + 운영 기록(Docker Desktop 버전·갱신일). 잔여: VM·런타임 0-day — [수용(M)] 영환님 결정(ADR-005 §7 Q5). (v0.19) 단계 S6 스냅샷 Chromium은 `--no-sandbox`로 돈다 — 기본 seccomp·AppArmor는 그대로(해제 0), 내부 샌드박스 부재 잔여는 TM-ATT-23 |
| TM-ATT-15 | D | **자원 고갈** — zip bomb OOXML(LibreOffice가 실제로 풀어 읽음), 페이지 폭탄(수천 쪽 PDF), 거대 캔버스·고해상도 이미지, 무한 레이아웃 루프, 같은 파일 반복 미리보기 요청 | 전역 슬롯 1·대기열 5(초과 503 `preview_busy`), ★사용자당 대기·실행 작업 2개 `PREVIEW_QUEUE_MAX_PER_USER`(초과 503 `preview_busy`, 같은 첨부 합류 제외 — v0.8, SEC F-03), 실행 마감 35초(호스트 타이머가 슬롯 획득부터 기동 포함으로 재고 `docker kill`, 컨테이너 안 `timeout -s KILL` ★30초 보조)·2차 마감 +20초(`docker kill` 무응답이어도 슬롯 반환), 대기 상한 275초 = 5 × (35 + 20)(넘으면 실행 없이 종료 — v0.8 재계산, SEC D-01), 변환 입력은 업로드 판정 통과 MIME만(무작위 바이트 `.docx`가 텍스트로 해석돼 52초 쓰는 경로 차단), 컨테이너 `--memory 1g --memory-swap 1g`·`--cpus 2`·`--pids-limit 256`·tmpfs 512m/64m 상한, `pdftoppm -l PREVIEW_MAX_PAGES`·`-scale-to PREVIEW_MAX_EDGE_PX`, 업로드 25 MiB 상한(TM-ATT-03), 같은 첨부 동시 요청은 작업 1개에 합류, `ready`·`failed` 캐시. (v0.10, SEC-01) ★사용자별 일일 미리보기 생성 바이트 `PREVIEW_DAILY_BYTES_PER_USER` 500 MiB(저장 PNG 합, 업로드 일 바이트와 같은 24시간 이동 창 — 넘으면 새 작업 없이 429 `preview_quota_exceeded`, 캐시 조회 무관)·쪽 상한 4 MiB 유지(실측 고엔트로피 잡음 쪽 5.14 MiB는 실패, 일반 문서 쪽 0.61 MiB) — 업로드 바이트만 세던 저장 증폭 경로(쪽 상한 × 20쪽 × 반복)를 묶음. (v0.10, review P3-2) 작업이 docker를 띄우지 못하면 게이트 전체 ★30초 기억(`PREVIEW_UNAVAILABLE_MEMO_MS`) — 데몬 정지 중 폴링마다 원본 읽기·임시 쓰기·spawn 반복 0. (v0.10, review P2-1) 컨테이너 안 보조 마감 rc 137 + 유효 tar 없음은 실행 마감과 같은 timeout(10분 기억·504·저장 0). GET이라 Origin·CSRF 대상 아님 — 슬롯·대기열·일일 생성 바이트가 통제. (v0.14 S4) HTML·HWP·HWPX도 **같은** 전역 슬롯·대기열·사용자당 2·실행 마감·메모리·페이지 상한·일일 생성 바이트 아래에서 돈다(형식별 별도 경로 0). HTML 렌더 입력 = 첨부 상한 25 MiB 그대로(이전 `/render` 정화 입력 1 MiB 상한은 경로 폐기로 삭제) — 큰 HTML도 마감·메모리가 통제, 형식별 실측은 TRD §6-1-2 (12). (v0.16 S5) HTML 정화 입력 상한 ★8 MiB(`PREVIEW_HTML_MAX_BYTES` — 넘으면 컨테이너 0·200 `too_large`, 정화기도 거부), 출력 16 MiB(전부 `&` 같은 이스케이프 확장 폭탄은 `conversion_failed`), 정화 HTML 바이트도 일일 생성 바이트에 셈, 같은 슬롯·마감 아래. 정화기 시간·메모리 실측: REPORT 참조 | M | 통합 `preview-lifecycle.int.test.ts`(가짜 변환기·가짜 시계 — T-09: 대기열 초과 503·실행 마감 504 10분·대기 상한 초과는 기억 0(다음 요청 새 작업)·사용자당 상한 초과 503·합류·`docker kill` 실패해도 슬롯 반환·일시 상태 미캐시) + docprev-spike 실측(10,000쪽 PDF 1.7초에 20쪽만, 압축 폭탄 docx 즉시 거부·피크 172 MB, `--memory 128m` OOM rc 137, 마감 `timeout -s KILL` rc 137, 잔여 프로세스·/work 0). **실행 마감**으로 끝난 작업만 메모리에 ★10분 기억해 그동안 재조회는 재변환 없이 504 — 대기 상한 초과는 혼잡이 원인이라 기억 0(남의 혼잡으로 정상 파일이 10분 504가 되는 경로 차단, v0.8). 잔여: timeout은 DB에 캐시하지 않으므로 기억 기간이 지나거나 재시작하면 같은 병적 파일이 다시 마감까지 슬롯 점유(사람 세션 필요·참여 대화 한정) — 기억 기간 10분 확정(ADR-005 §7 Q4). (v0.12, SEC S3-SEC-02) **Office 경로는 공격 비용이 낮다** — ≈1 MB 입력(쪽 나눔 2만 개 docx 1.4 MB·1,048,576행 × 16열 xlsx 1.15 MB — xlsx의 업로드 판정 통과는 정적 확인만, 추정)을 변환기에 넣으면 매번 안쪽 마감 30.5초(rc 137, 실측 30,505·30,546 ms, 피크 167·349 MB·OOM 0)까지 유일 슬롯을 점유한다(PDF는 10,000쪽도 ≈1.2초). timeout 기억은 첨부 단위라 서로 다른 첨부로 반복할 수 있다(설계상 추론 — 실측 아님). 완화 = 참여자 한정(사람 세션·참여 대화)·사용자당 작업 2·timeout 10분 기억. 사용자 단위 누적 제한은 현재 없음(SEC 최소 수정안은 별도 결정). (v0.15, docprev-s4-sec R-1) **S4에서 HTML이 서버 변환을 쓰면서 이 입구가 넓어짐** — HTML은 텍스트 계열이라 만들기 쉽다(실측: 약 1 MB 13만 문단 17.9초 ready 20쪽, 8 MiB 한 줄·4.8 MB 60만 문단은 안쪽 마감 30.5초 안팎 KILL). timeout·`conversion_failed` 변환은 일일 생성 바이트를 소비하지 않으므로(`quota.record`는 `ready`만) 서로 다른 느린 HTML로 반복하면 일일 상한에 걸리지 않고 유일 슬롯을 점유할 수 있다. 코드 수정(실패 변환에도 고정 비용 기록 또는 일일 변환 건수 상한)은 S3-SEC-02와 같은 별도 결정. (v0.20, SNAP-SEC-01 — R-1·S3-SEC-02 해소; v0.21 범위 한정) **마감 실패는 고정 비용을 기록한다** — 슬롯을 마감까지 붙잡은 실행 마감 `timeout`(호스트 마감·안쪽 rc 137)만 작업을 만든 사용자의 일일 생성 바이트 창에 ★`PREVIEW_FAILED_JOB_COST_BYTES` = `PREVIEW_OUTPUT_MAX_BYTES`(81 MiB — 규칙: 실패는 가장 큰 성공보다 싸지 않다)를 기록한다(PNG·정화·스냅샷 작업 공통 기록 지점 `preview-service.ts` `job`·`snapshotJob`). 사용자당 하루 마감 실패 7건 뒤 429 `preview_quota_exceeded` → 첨부를 바꿔 가며 유일 슬롯을 마감까지 점유하는 반복이 사용자당 하루 ≈ 4분(7 × 35초, 진행 중 작업 2건만큼 더)으로 묶인다. docker 불가(`unavailable`)·원본 삭제로 버린 결과·대기 상한 초과·합류는 기록 0(사용자 책임 아님). 검증: 통합 `preview-fix1.int.test.ts`·`preview-snapshot.int.test.ts` 「SNAP-SEC-01 …」(timeout·실패 뒤 같은 사용자 새 작업 429, 버린 결과 비용 0). 잔여: 정상 사용자도 하루 7건이 넘는 실패(암호 PDF 다수 등)면 그날 미리보기 새 작업이 429(캐시 조회·원본 받기는 그대로) — 값 조정은 TRD §6-1-2 (4) 규칙으로. (v0.10) 검증 추가: 통합 `preview-fix1.int.test.ts`(docker 불가 30초 503·새 작업 0, 일일 상한 429 + `Retry-After`·캐시 조회 무관·다른 사용자 창 분리), 단위 `preview-gate.unit.test.ts`(전역 unavailable 기억·대기 작업 폐기)·`preview-worker.unit.test.ts`(rc 137 → timeout), 실측 `preview-real.unit.test.ts` `PREVIEW_REAL=1`(쪽 크기 표). 잔여: 일일 상한은 메모리라 재시작하면 초기화, 진행 중 작업만큼(사용자당 2건) 초과 가능. (v0.11 S3 실측, `preview-office-real.unit.test.ts` `PREVIEW_REAL=1`) 압축 폭탄 docx(≈1.5 GB) `conversion_failed` 1.3초, 무작위 바이트 docx(변환기 직접) 안쪽 마감 → `timeout` 30.3초, 10,000쪽 PDF 20쪽 truncated 1.3초, 매 건 잔여 컨테이너·임시 디렉터리 0 |
| TM-ATT-16 | I | **변환 결과 내 민감정보 캐시 보존** — 원본이 만료·메시지 삭제로 지워져도 PNG 페이지 사본이 `attachment_preview_pages`에 남음, 변환 중 삭제된 원본의 결과가 나중에 저장됨, 텍스트 미리보기 바이트·PNG가 브라우저 저장소·HTTP 캐시에 남음 | 원본 바이트 삭제와 **같은 문장/트랜잭션**에서 미리보기 삭제(만료 CTE·`purgeMessageBlobsInTx`·안전망 단계 — `retain`이 문장 단위이고 만료가 `deleted_at`만 찍어 FK CASCADE가 발화하지 않기 때문), 결과 저장 트랜잭션에서 원본 행 `FOR UPDATE` + 생존 재확인 후에만 저장, 응답 `no-store`, 웹은 메모리만(B7·`check:no-persist-cache`), SW 우회(`/api/attachments/**`), 임시 디렉터리 `finally` 삭제·기동 시 잔여 정리, 로그에 파일명·ID·stderr 0 | L | 통합 `preview-lifecycle.int.test.ts`(만료·메시지 삭제 후 미리보기 행 0, 변환 중 삭제 → 저장 0) + `check:no-persist-cache` + `check:log-leak`. 잔여: 백업 파일에는 원본과 같은 기간 남음(TM-BAK-01과 같은 수준). 대화 삭제(FR-CONV-06)는 첨부 바이트를 즉시 지우지 않으므로(기존 동작, 접근은 `assertAccess` 404) 미리보기도 원본과 같이 보존 스위퍼 기준으로 지워짐(v0.8 명시 — 새 위험 아님) |
| TM-ATT-17 | E/I | **(v0.18) HTML-SEC2-01 해소** — 정화기가 내보낸 `url("data:image/…;background:url(//…);")` 문자열이 호출 밖 짝 없는 `"` 때문에 브라우저에서 선언으로 풀려 외부 `url()`이 살아나던 결함(SEC 실측 CSP 없는 하네스 3회, 실제 `/render` CSP는 0 — Low)을 data URL 본문 퍼센트 인코딩으로 닫음(TRD R3.31). **(v0.17) HTML-SEC-01 해소** — 정화기 CSS 단계가 지운 자리를 빈 문자열로 이어 붙여 `@im@import ;port "…"`가 `@import "…"`로 재조립되던 결함(SEC 실측: CSP 없는 하네스 외부 요청 2회, 실제 `/render` CSP는 0 — Low)을 공백(토큰 경계)·고정점 반복·fail-closed로 막음(TRD §6-1-2 (7) R3.30). 잔여 **HTML-SEC-N1**: 8 MiB 이하라도 깊은 중첩·대량 요소 정화 결과(최대 16 MiB)를 그리는 열람자 탭 정지 가능성 — 열람자가 직접 열어야 하고 닫으면 끝남, needs_validation. **(fix3, HTML-SEC3-I1) 잔여 불변식**: 정화기는 호출 밖 따옴표 문맥을 추적하지 않으므로, 정화기 출력 문자열이 문맥과 무관하게 안전한 글자 집합이라는 불변식(`urlInvariant` 테스트·`DATA_IMAGE`/`DATA_UNSAFE` 집합)이 유일한 방어선이다 — 테스트를 지우거나 집합을 넓히면 같은 계열이 재발한다(CSP가 막아 등급은 Low). **(v0.16) 재활성 — S5 구현(ADR-005 §7 D1 원안 복귀, 2026-12-10 영환님 「2」)**: v0.14의 「폐기(미구현)」는 무효(폐기된 것은 S4 LibreOffice PNG 쪽). 아래 v0.9 설계가 S5의 통제다. (v0.16) 새 위협 **정화기 우회** — `html.parser`와 브라우저의 구조 해석 차이(mXSS·이름공간 혼동 `<svg><p><style>`·`</p>` 탈출), svg 면(`<svg><style>` 안 엔티티로 `url(` 재구성, `<svg><a xlink:href=javascript:>`, `foreignObject` 안 외부 `<img>`, `animate`·`set`으로 `href` 바꾸기, `image`·`use`·`feImage` 외부 참조), CSS 이스케이프·대소문자 변형, 조각 링크 남용. **HTML 렌더 경로 CSP 우회**(v0.9: **S2** — S1은 렌더 0, HTML도 원문 텍스트) — (v0.9 실측, QA docprev-s1) **D-1** iframe 안 링크를 활성화하면 sandbox iframe이 자기 탐색(같은 출처 요청 발생·iframe URL 변경·상위 CSP 위반) **D-2** `<link rel=preconnect>`·CSP로 차단된 중첩 iframe이 열기만 해도 외부 호스트로 TCP 연결(HTTP 요청 0이어도 열람 추적 신호). 업로드한 HTML의 스크립트가 같은 출처에서 실행돼 세션 API 호출, 외부 이미지·CSS·글꼴·프리페치로 열람 추적·데이터 유출, `<meta http-equiv>`로 CSP 완화 시도, 폼 제출, `/render`를 최상위 탭으로 직접 열기 | (v0.16 S5) 정화 = 격리 컨테이너 python3.11 표준 라이브러리 허용 목록 정화기(TRD §6-1-2 (7) 표 — 서버 프로세스 파싱 0): 허용 태그·속성만 재직렬화·모든 값 이스케이프(큰따옴표)·텍스트와 CSS에 날것 `<` 0, svg 안전 부분집합(`script`·`foreignObject`·`use`·`image`·`feImage`·필터·애니메이션 제거, svg `href`·`xlink:href` 0), svg 문맥 CSS `&` → `\26`(엔티티 재구성 차단), URL 규칙은 이름공간과 무관하게 같음(img `data:image/*`만, CSS·svg `url()`은 `#id`·`data:image/*`만, `a[href]`는 같은 문서 조각만), 멱등. **mXSS 진술**: 해석이 갈려도 구조만 바뀌고 새 마크업·외부 요청은 생기지 않음 → 남는 오판은 아래 sandbox CSP가 2차로 막음. 입력 8 MiB 상한·잘라서 그리지 않음. (v0.9) **sandbox·CSP만으로 불충분 → 정화 필수**: S2 `/render`는 격리 컨테이너가 정화한 산출물만 inline(링크 `href`·외부 리소스 힌트 `link`·`meta`·`base`·`iframe`/`frame`/`object`/`embed`·`form`·스크립트 제거, 외부 URL 0), 서버 프로세스 파싱 0. 그 위에 응답 CSP `sandbox`(allow-* 0 → 스크립트·폼·팝업·최상위 이동 0, opaque origin이라 쿠키·같은 출처 API 0) + `default-src 'none'; img-src data:; style-src 'unsafe-inline'`(외부 요청 0, HTML 안 meta CSP는 헤더 CSP를 완화하지 못함), iframe `sandbox=""` 이중, `nosniff`, `no-store`, `Referrer-Policy: no-referrer`, `X-DNS-Prefetch-Control: off`(v0.8, SEC F-05), 판정 MIME `text/html`만 200, 서버는 HTML을 파싱·수정하지 않음, `assertAccess` 뒤 `Sec-Fetch-Dest: iframe`·`Sec-Fetch-Site: same-origin`이 아니면(헤더 없음 포함) 404 — 최상위 직접 열기·링크형 위장 차단(v0.8, SEC F-06), 그래도 헤더 CSP `sandbox`가 이중 적용, 봇 경로는 `text/plain` 불변 | L | (v0.16 S5) 통합 `preview-html.int.test.ts`(헤더 정확 일치·Fetch Metadata 404·미인증 401·비참여 404·비 HTML 404·킬 스위치 503) + `access-matrix.int.test.ts`(`/render` 자동 수집) + **T-05** 공격 표본 실측(`preview-html-real.unit.test.ts` `PREVIEW_REAL=1` — 정화 마크업 외부 URL 0·스크립트 0·멱등, svg 새 벡터·이름공간 혼동·엔티티·대소문자 변형 포함) + **T-06** 실브라우저(ego-browser CDP — 외부 요청 0·스크립트 실행 0·조각 링크는 같은 문서 이동만, 실측 REPORT 참조). v0.14 「T-05·T-06 폐기」는 무효. (설계 기록) (v0.9) **수용 기준 S2로 이동**: S2 `/render` 통합 테스트(T-05: 정화 산출물 링크 href·외부 URL 0 + 헤더 정확 일치·`Sec-Fetch-Dest: document` 404 / `iframe`+`same-origin` 200·비 HTML 첨부 404·봇 리스너 404·UTF-8 경계) + 웹 iframe 속성 테스트(`sandbox=""`·`referrerpolicy="no-referrer"`) + ego-browser 확인(T-06, S2: 합성 HTML의 스크립트·외부 이미지·meta refresh·dns-prefetch·preconnect·`<a ping>` 요청 0·TCP 연결 0·링크 활성화 시 iframe URL 불변 — 네트워크·프로브 기록). S1 확인: HTML 첨부 = `<pre>` 원문, iframe 0, 프로브 연결 0(docprev-s1-fix3). 잔여: meta refresh·DNS prefetch 차단은 브라우저 구현 의존(needs_validation, S2 ego-browser) |
| TM-ATT-18 | S/T | **(v0.16) 재활성 — S5 구현**: `/render`가 다시 있어 렌더 경로만 `frame-ancestors 'self'`(v0.14 「부분 폐기」는 무효). (v0.16) 남는 위협: 정화가 허용하는 CSS(flex·grid·position·dialog)만으로 앱 UI(로그인 폼·버튼)를 흉내 낸 화면, 같은 문서 조각 링크(`#…`)로 iframe 안 스크롤 위치 조작. 아래는 이전 설계 기록 포함. **iframe 클릭재킹·UI 위장** — 다른 출처가 `/render`·미리보기를 iframe에 넣어 클릭 유도, 업로드한 HTML이 앱 UI(로그인 폼·버튼)를 흉내 내 입력 유도, iframe 안 링크로 외부 페이지 이동 | 렌더 경로만 `frame-ancestors 'self'`(다른 출처 삽입 0 — TRD §5-1 S6-1), HTML·API 응답은 `'none'` 유지, 첨부 응답(다운로드·미리보기 PNG `ATTACHMENT_CSP`)은 현재 `frame-ancestors` 미지정이라 ★S2 구현 항목으로 `sandbox; default-src 'none'; frame-ancestors 'none'`으로 바꿈(v0.8, SEC F-09 — 그때까지는 정적 이미지·다운로드라 실익 낮고 `SameSite=Lax` 쿠키가 교차 사이트 iframe에 실리지 않음), 메인 앱은 기존 `frame-ancestors 'none'`, 폼 제출 0(sandbox), 웹은 iframe을 파일명·「첨부 미리보기」 표지가 있는 고정 틀 안에만 두고 앱 조작 요소와 겹치지 않게 배치(UI 명세), 최상위 이동 0 | L | (v0.16 S5) 유효: `preview-html.int.test.ts`(`/render`만 `frame-ancestors 'self'`) + T-07 + 기존 `security-headers.int.test.ts`(HTML·API `'none'` 회귀). 잔여(v0.16): CSS만의 UI 위장 — 폼 제출·스크립트·최상위 이동 0이라 입력이 나갈 경로 0, 뷰어 틀(파일명·보조 줄 G-195)이 문서 영역임을 표시. 조각 링크(`#…`)는 클릭·Enter·조각 이동 모든 경로에서 네트워크 0(실측 — REPORT 참조, 뷰어 안 스크롤 동작은 미확인). (v0.14) 유효: T-07(첨부 다운로드·페이지 PNG `ATTACHMENT_CSP` = `sandbox; default-src 'none'; frame-ancestors 'none'` — S2 구현, `apps/server/src/modules/attachments/routes.ts`)·기존 `security-headers.int.test.ts`(HTML·API `'none'`). `/render` 관련 단언은 폐기(v0.16: S5에서 재활성). (설계 기록) (v0.9 S2) S2 `/render` 통합 테스트(`frame-ancestors 'self'`는 렌더 경로에만, 다른 응답은 `'none'` 회귀) + T-07(첨부 다운로드·페이지 PNG 응답 `frame-ancestors 'none'`) + 기존 `security-headers.int.test.ts`. 잔여: 사용자가 iframe 안 링크를 직접 누르면 iframe만 외부 페이지로 이동(사용자 동작 한정, 최상위·쿠키 영향 0) |
| TM-ATT-19 | D | **Docker 데몬 의존(가용성)** — Docker Desktop 정지·업데이트·이미지 삭제로 미리보기 불가, 변환 중 데몬 장애로 작업이 매달림 | 기동 시 1회 이미지 확인 → 실패면 503 `preview_unavailable`(캐시 0), 마감 타이머가 데몬 응답과 무관하게 504로 끝내고 `docker kill` 실패도 슬롯 반환, 다운로드·메시지·sync 경로는 Docker와 무관(영향 0), 기능 플래그 ★`PREVIEW_ENABLED=false`로 끔. 공용 Postgres가 이미 Docker 컨테이너라 호스트 의존 자체는 기존과 같음 | L | 통합 `preview.int.test.ts`(가짜 변환기 `unavailable`·멈춤 → 504·슬롯 반환). [수용] 영환님 결정(ADR-005 §7 Q3) |
| TM-ATT-20 | E | **Docker 소켓 권한** — 서버 프로세스 사용자가 Docker 데몬을 호출할 수 있게 되면 그 권한은 사실상 Docker VM의 root(임의 이미지·bind·`--privileged` 실행 가능). 서버가 탈취되거나 인자 주입이 있으면 호스트 파일 bind로 이어질 수 있음 | 서버 코드가 docker를 부르는 곳은 `preview-worker.ts` 1곳(호출 위치 래칫 — S2 eslint `no-restricted-imports`로 `node:child_process`를 `stt/runner.ts`·`attachments/preview-worker.ts` 밖에서 금지, DEV_DESIGN 6-8-1), 인자는 상수 배열 + 서버가 만든 임시 경로·`--name <무작위 hex>`뿐(사용자 문자열 0, `shell:false`), 실행 파일은 절대 경로 상수 `PREVIEW_DOCKER_BIN`, 자식 env는 allowlist(서버 env·`DATABASE_URL` 미상속), bind 경로 문자 검사, 이미지는 digest 상수, `-e`/`--env*`·`--privileged`·`-v`/`--volume`·`--device`·`--cap-add`·`seccomp=unconfined`·`docker.sock` bind 금지를 단위 테스트로 고정(v0.8, SEC F-04), 서버는 `127.0.0.1` 바인드(외부 노출 0). 별도 사용자·rootless 데몬 분리는 운영 결정 | M | 단위 `preview-worker.unit.test.ts` 인자 스냅샷(T-01)·env allowlist·절대 경로(T-02) + 호출 위치 래칫(S2 eslint, REVIEW 3.9 — 우회 차단: `module`·`cluster`·비리터럴 `import()`·`createRequire`·`getBuiltinModule`(이름·문자열)·`process.binding`·`no-eval`/`no-implied-eval`/`no-new-func`; 별칭(`const p = process; p.binding`)·`Reflect.get` 등 그 밖의 경로는 **래칫 범위 밖·수용**, sec2-02). 수용 근거(v0.8): macOS Docker Desktop에서는 서버와 같은 사용자가 이미 소켓에 접근할 수 있다 — 이번 변경은 새 권한이 아니라 서버 코드 안의 **새 호출 경로**이고, 그래서 통제는 인자 고정(T-01)과 호출 위치 1곳(래칫)이다. 잔여: 서버 프로세스 탈취 시 권한 상승 경로 — [수용(M)] 영환님 결정(ADR-005 §7 Q5) — 별도 사용자·rootless 분리는 운영 결정으로 남김 |
| TM-ATT-21 | I | **미리보기 라우트 IDOR·경로 노출** — 첨부 ID·페이지 번호 추측으로 비참여 대화의 미리보기·PNG·HTML 렌더를 열람, 봇 토큰으로 사람 미리보기 경로 호출 | 미리보기 라우트 3개(`/preview`·`/preview/pages/{n}`·`/render` — v0.14에서 `/render` 폐기·2개였다가 v0.16 S5에서 복귀) + (v0.19) `POST /preview/snapshot`(4개 — 같은 `access: attachment`, HTML 쪽 PNG는 스냅샷 테이블에서) 모두 `access: attachment`(v0.9: S1은 0개 — 전부 S2) → 기존 `resolveAccess` → `assertAccess(read)`(비참여·없는 ID·미결속 남의 첨부 404 존재 은닉), 페이지 범위 밖 404, 메인 리스너 전용(봇 리스너 등록 0) | L | 통합 `access-matrix.int.test.ts`(레지스트리가 새 라우트를 자동 수집 — 비참여자·미인증·봇 토큰 행) |
| TM-ATT-22 | T/E | **H2Orestart 서드파티 확장 공급망**(v0.7) — HWP 변환용 LibreOffice 확장(GPL-3.0, Java)이 변조·악성 갱신되거나 받은 `.oxt`가 바뀌어 변환 컨테이너 안에서 임의 코드 실행, JRE 추가로 파서 면 확대 | 버전 고정 0.9.0(https://github.com/ebandal/H2Orestart), `.oxt` sha256 고정(`3d7e14753931e3d775e6b6bb2346dcf6c79386cf7eaf6360d12825cb58514708` — 스파이크 로컬 사본 값 = 업스트림 릴리스 자산 digest, v0.14 확인) 다운로드 줄만 저장소에 두고 불일치 시 이미지 빌드 실패, 이미지 digest 고정, 확장은 이미지 안 별도 프로세스로만 실행(우리 코드와 링크 0)·TM-ATT-13 격리(네트워크 0·일회용) 안에서만 동작, 갱신은 사람이 새 버전·sha를 운영 기록에 남기고 매크로·HWP 스파이크 재실행 후 교체, 이미지 외부 배포 0 | M | S4 이미지 빌드 sha 검증 줄 + `FR-OPS-10 한글 문서는 …`(통합 `preview-hwp.int.test.ts`). (v0.14 S4) 업스트림 릴리스 자산 URL·sha 일치 **확인 완료** — GitHub 릴리스 API 자산 digest = 고정 sha256, Dockerfile `ADD --checksum=sha256:… https://github.com/ebandal/H2Orestart/releases/download/v0.9.0/H2Orestart.oxt`(불일치 시 빌드 실패) → `unopkg add --shared`. 잔여: (해소) 업스트림 sha 일치, GPL-3.0 의무 범위 확인 필요(사람·법률), JRE 취약점은 이미지 정기 갱신으로만 |
| TM-ATT-23 | E/I/T/D | **(v0.19) 좁은 화면 HTML 스냅샷 렌더러(헤드리스 Chromium, 단계 S6 — ADR-005 §7 D1-a)** — ① 브라우저 엔진 RCE(Blink·V8·Skia·PDF 출력 경로 취약점 — 공격 면이 큰 엔진, 보안 리비전 잦음) ② JS 실행(정화 전 원본이면 실행됨 — 스파이크 실측, `--blink-settings=scriptEnabled=false`로는 막히지 않음) ③ 외부 요청(`link`·`@import`·`url()`·`@font-face`·img·iframe·svg `image` — 원본이면 모두 요청) ④ 로컬 파일 읽기(원본의 `file:///etc/hostname` iframe 내용이 PDF에 찍힘 — 컨테이너 안 파일이 결과 PNG로 대화의 다른 참여자에게 보임) ⑤ 자원 고갈(거대 레이아웃·svg 다수 — 래스터가 지배, 대형 표본 12.6초·memory.peak 659 MB. (v0.20, SNAP-SEC-01 실측) 약 64 B 정화 통과 HTML(`height:30000000px` 블록 하나 — `s15_tall_max`)이 안쪽 마감 30초 rc 137 → `timeout`, 문서 `@page{size:50px 50px !important}` 쪽 폭증도 30초 마감. 문서 `@page … !important`는 주입 쪽 규칙을 이겨 쪽 모양만 바뀐다 — `s06` 20쪽 truncated·긴 변 1600으로 상한 유지(SNAP-SEC-I1)) ⑥ 정화 우회 입력(정화기 누락, 정화본이 아닌 바이트가 `html-snap`에 들어옴) | **입력 = 저장된 정화본만**(`attachment_html_renders` `ready` — 원본 바이트 컨테이너 투입 0, 고정 필터 `html-snap`은 서버가 정함), `preview.sh` **정화기 고정 접두 검사**(아니면 exit 65 → `conversion_failed`), 렌더 직전 **CSP `<meta>` 주입**(`default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:` — 원본 탐침에서도 요청 0·JS 0·`file://` iframe 미표시, PNG 바이트 동일), TM-ATT-13 격리 그대로(`--network none`·`--read-only` + tmpfs `noexec`·`--cap-drop ALL`·`no-new-privileges`·비루트 uid 10001·`--pids-limit 256`·`--memory 1g --memory-swap 1g`·`--cpus 2`·일회용 `--rm`), 실행 마감 35초(호스트)·안쪽 30초·20쪽·장당 4 MiB·stdout 상한, **출력 tar 불신 판정**(기존 PNG 규칙 — 일반 파일·이름·개수·크기·PNG 서명·IHDR ≤ `PREVIEW_MAX_EDGE_PX`), 같은 게이트·사용자당 2·일일 생성 바이트 상한(TM-ATT-15 — v0.21: 마감 스냅샷만 고정 비용 81 MiB 기록(빠른 실패 0)), 좁은 화면 뷰어 열기당 1회만 요청(데스크톱 요청 0 — 노출 빈도 축소), Chromium 리비전 고정(`156.0.8078.129-1~deb12u1`)·★월 1회·보안 공지 시 재빌드, **킬 스위치** `PREVIEW_HTML_SNAPSHOT_ENABLED=false`(`snapshot` 필드 생략·POST 503·HTML 쪽 503 — 저장된 PNG도 숨김, 「실제 크기」 영향 0). POST는 쿠키 세션 + Origin·CSRF(TRD §5 — 다른 상태 변경과 동일) | M | **잔여 — `--no-sandbox`:** Chromium 내부 샌드박스(렌더러 프로세스 격리)가 없다 — 비루트 컨테이너에서 Docker 기본 seccomp가 user namespace를 막아 쓸 수 없음. 렌더러 취약점 하나가 곧 컨테이너 안 코드 실행(폭발 반경 = 입력 정화본 1개·출력 tar, 네트워크 0·쓰기 bind 0 — 그 뒤 탈출은 TM-ATT-14). 기본 seccomp는 유지(`seccomp=unconfined` 0). 대안 맞춤 seccomp 프로필(user namespace만 허용)은 미작성·미검증 — 확인 필요. **Security 독립 검토 실시**(docprev-snap-sec 2026-12-10, PASS_WITH_NOTES — 격리·CSP·접두 검사 탐침 통과, High·Medium 0, Low 1 SNAP-SEC-01은 v0.20 해소, `--no-sandbox` 잔여는 영환님 승인으로 수용). 검증: 스파이크 보안 탐침(docprev-snap — 원본·정화본·CSP 주입·JS 플래그·`--network none` 비교, 요청 기록 리스너), 운영 동일 플래그 실측(TRD §6-1-2 (8)), 구현 레인 테스트(POST 판정 순서·킬 스위치·HTML 쪽 503/404·원본과 함께 삭제·출력 판정 — 지정 이름은 구현 레인). (v0.20) POST CSRF 확인됨 — 통합 `preview-snapshot.int.test.ts`(쿠키만 있고 `X-CSRF-Token` 없음 → 403 `csrf_rejected`), Origin은 상태 변경 메서드 전역 훅(`apps/server/src/http/security.ts`). 보안 회귀 표본 `preview-snapshot-real.unit.test.ts`(`PREVIEW_REAL=1` — `s15_tall_max` timeout·`s06` 20쪽·1600px) |


## 5. 6-3 누락 테스트 후보 (Jarvis 반환)

### 5-1. 6-3에 이미 있는 것 (변경 제안 없음)

| TR-SEC | 기존 판정 테스트(DD:298–309) | 이 문서의 위협 |
|---|---|---|
| 01 | FR-CONV-04 접근 매트릭스, FR-AUTH-03 | TM-HTTP-10, TM-WS-02, TM-WS-07 |
| 02 | `secret-storage.int.test.ts` + FR-OPS-03 | TM-HTTP-01, TM-DB-02, TM-WEB-09 |
| 03 | FR-AUTH-06 | TM-HTTP-04, TM-WS-01, TM-NET-05 |
| 04 | FR-AUTH-02, FR-AUTH-03 | TM-WS-03(일부) |
| 05 | FR-MSG-01 | TM-WEB-05 |
| 06 | `limits.int.test.ts` + `frame-limit.int.test.ts` | TM-HTTP-19, TM-WS-05 |
| 07 | FR-OPS-01 | TM-NET-01·02 |
| 08 | FR-CLIENT-04 + `check:no-persist-cache` | TM-WEB-01·03·10 |
| 09 | `metrics-allowlist.unit.test.ts` | TM-LOG-01·04 |
| 10 | FR-OPS-02 | TM-BAK-03·04 |

### 5-2. 신규 후보

- **이름 형식:** 6-2 관례(DD:246–248)를 따릅니다. 백틱으로 감싼 한 문장이고, 앞에 ID를 붙입니다. TR-SEC 행을 보강하는 테스트는 `TR-SEC-0n`, FR의 보조 증거로 넣을 것은 그 FR ID, 둘 다 맞지 않는 운영 검사는 BOOT-01과 같은 별도 ID(`SEC-nn`, DD:16)를 씁니다. 기존 지정 테스트 이름과 겹치지 않습니다.
- **경로**는 `check:fr-coverage` 탐색 범위 다섯 곳(DD:75) 안입니다.
- **"결정 후"** 표시는 정본에 값·정책이 없어서, Jarvis가 §6 결정을 받은 뒤에만 쓸 수 있는 후보입니다. 테스트는 결정된 상수를 `packages/shared`에서 읽습니다(DD:242).
- 대상 슬라이스: 브리프 범위 W-06–W-11. 그 밖의 레인(W-02·W-05b·W-12·W-13)은 "(슬라이스 범위 밖)"으로 표시합니다.

| NC | 위협 ID | 제안 테스트 이름 | 계층·파일 | 대상 |
|---|---|---|---|---|
| NC-01 | (구조) | 6-3 전용 테스트를 게이트에 넣기: `secret-storage`·`frame-limit` 두 테스트 파일에 지정 이름을 주고(아래 NC-01a·b) `check:fr-coverage --mode=gate`가 6-3 표도 입력으로 읽게 하거나, 두 테스트를 6-2 해당 FR의 "필수 보조 증거" 열로 옮김. 방식 선택은 Jarvis | 도구 `tools/test/check-fr-coverage.test.ts` 보강 | W-02 (슬라이스 범위 밖) |
| NC-01a | TM-HTTP-01, TM-DB-02 | `TR-SEC-02 비밀번호·세션·초대 표식 원문이 DB 모든 컬럼과 로그에 0건이다` | 통합 `apps/server/test/auth/secret-storage.int.test.ts`(기존 파일, 이름 부여) | W-06 |
| NC-01b | TM-WS-05 | `TR-SEC-06 WS frame은 TRD 상한에서 처리되고 상한+1 바이트는 저장 없이 거절된다` | 통합 `apps/server/test/realtime/frame-limit.int.test.ts`(기존 파일, 이름 부여) | W-09 |
| NC-02 | TM-WEB-02 | `TR-SEC-08 모든 /api 응답은 Cache-Control no-store이고 브라우저 HTTP 캐시에 본문·CSRF 토큰이 남지 않는다` | 통합 `apps/server/test/ops/cache-headers.int.test.ts`(등록 라우트 전체 수집, DD:110과 같은 방식) + `QA-FR-CLIENT-04` 보강(실기 HTTP 캐시 확인) | W-06(헤더 훅), W-11(실기 QA) |
| NC-03 | TM-HTTP-04, TM-WS-01 | `TR-SEC-03 Origin이 없거나 null이거나 허용 출처와 스킴·호스트·포트 중 하나라도 다르면 상태 변경 HTTP·로그인·WS 업그레이드가 거부되고 데이터가 바뀌지 않는다` | 통합 `apps/server/test/auth/origin-edge.int.test.ts` | W-06 |
| NC-04 | TM-NET-05 | `TR-SEC-07 Host 헤더가 허용 목록 밖이면 모든 HTTP·WS 요청이 거부된다` | 통합 `apps/server/test/ops/host-allowlist.int.test.ts` | W-06 |
| NC-05 | TM-NET-02 | `TR-SEC-07 바인드 주소 설정이 루프백이 아니면 서버가 기동을 거부하고 리스너를 열지 않는다` | 통합 `apps/server/test/ops/bind-guard.int.test.ts` | W-06 |
| NC-06 | TM-NET-03, TM-MAC-01 | `TR-SEC-01 Tailscale 신원 헤더와 X-Forwarded-For를 붙여도 세션 없는 HTTP·WS는 401이고 권한·제한 판정에 그 헤더가 쓰이지 않는다` | 통합 `apps/server/test/auth/proxy-headers.int.test.ts` | W-06 |
| NC-07 | TM-HTTP-02 | `TR-SEC-04 로그인은 매번 새 세션 토큰을 발급하고 로그인 전 쿠키 값은 로그인 뒤에도 401이다` | 통합 `apps/server/test/auth/session-fixation.int.test.ts` | W-06 |
| NC-08 | TM-HTTP-03 | `TR-SEC-03 세션 쿠키는 HttpOnly·Secure·SameSite=Lax·Path=/이고 Domain 속성이 없으며 운영 설정에서 Secure를 끌 수 없다` | 통합 `apps/server/test/auth/cookie-attrs.int.test.ts` + `QA-FR-AUTH-02`(Serve HTTPS 실기 쿠키 속성 기록, DD:339 R-05) | W-06 |
| NC-09 | TM-WS-03 | `TR-SEC-01 팬아웃 직전에 수신자의 현재 멤버십과 세션을 다시 확인해 나간 사용자·비활성 계정·로그아웃 세션의 열린 연결에는 close 전에도 새 이벤트가 0건이고 read.updated는 같은 계정에만 간다` | 통합 `apps/server/test/realtime/fanout-acl.int.test.ts` | W-09 |
| NC-10 | TM-WS-04 | `TR-SEC-04 세션 만료 시각이 지나면 열린 WS가 닫히고 WS 트래픽만으로는 세션이 연장되지 않는다` | 통합 `apps/server/test/auth/session-expiry-ws.int.test.ts`(가짜 시계) | W-09 |
| NC-11 | TM-WEB-06 | `TR-SEC-05 채널 이름·표시 이름·멘션 칩·DM 상대 이름에 넣은 합성 HTML·스크립트가 실행되지 않고 글자 그대로 표시된다` | 컴포넌트 `apps/web/test/conversation/render-names.test.tsx` | W-10 |
| NC-12 | TM-WEB-08 | `TR-SEC-05 로그인 뒤 next 값은 같은 출처의 경로만 허용하고 스킴·이중 슬래시·역슬래시·외부 호스트 값은 루트로 바뀐다` | 단위 `apps/web/test/auth/next-path.test.ts` | W-10 |
| NC-13 | TM-WEB-07 | `TR-SEC-05 HTML 응답에 결정된 CSP·frame-ancestors·nosniff 헤더가 있고 초대 페이지는 Referrer-Policy no-referrer다` (결정 후: 헤더 값은 TRD에 먼저 정의) | 통합 `apps/server/test/ops/security-headers.int.test.ts` | W-10 |
| NC-14 | TM-WEB-04 | `TR-SEC-08 checkpoint는 계정에 묶이고 로그아웃·401·다른 계정 로그인 때 지워져 다른 계정의 catch-up 시작점으로 쓰이지 않는다` | 컴포넌트 `apps/web/test/sync/checkpoint-account.test.ts` | W-11 |
| NC-15 | TM-WEB-09, TM-WEB-10 | `TR-SEC-08 CSRF 토큰과 초대 토큰은 화면 메모리에만 있고 Web Storage·DOM 속성·URL·주소 기록에 남지 않는다` | 컴포넌트 `apps/web/test/auth/token-memory.test.tsx` | W-06(웹 인증 화면), W-10 |
| NC-16 | TM-HTTP-08 | `FR-AUTH-01 초대는 결정된 수명이 지나면 거부되고 발급자가 폐기할 수 있으며 수락 실패는 원인과 무관하게 같은 응답이고 반복 실패는 결정된 제한으로 차단된다` (결정 후) | 통합 `apps/server/test/auth/invite-lifecycle.int.test.ts` | W-06 |
| NC-17 | TM-HTTP-07, TM-HTTP-18 | `FR-AUTH-06 없는 계정·비활성 계정·틀린 비밀번호 로그인은 같은 상태 코드·같은 오류 본문이고 비밀번호 해시 검증을 같은 횟수로 거친다` | 통합 `apps/server/test/auth/login-uniform.int.test.ts` | W-06 |
| NC-18 | TM-HTTP-05 | `FR-AUTH-06 로그인 제한의 출처 키는 결정된 정책대로 계산되고 프록시 뒤에서도 계정 제한과 독립적으로 경계 전후 거부·복구된다` (결정 후) | 통합 `apps/server/test/auth/ratelimit-source.int.test.ts`(가짜 시계) | W-06 |
| NC-19 | TM-HTTP-15 | `FR-AUTH-03 owner는 자기 자신과 마지막 활성 owner를 비활성화할 수 없고 DB 상태가 바뀌지 않는다` (결정 후) | 통합 `apps/server/test/auth/owner-guard.int.test.ts` | W-06 |
| NC-20 | TM-HTTP-07 | `FR-AUTH-01 초대 수락은 결정된 비밀번호 정책에 못 미치거나 이미 있는 이메일이면 계정을 만들지 않고 이메일 존재 여부를 응답으로 드러내지 않는다` (결정 후) | 통합 `apps/server/test/auth/invite-accept-input.int.test.ts` | W-06 |
| NC-21 | TM-HTTP-16 | `BOOT-02 로컬 자격 증명 복구 명령은 대상 계정의 모든 세션을 폐기하고 열린 WS를 TRD 시간 안에 닫으며 원격 경로가 없다` (결정 후) | 통합 `apps/server/test/ops/credential-reset.int.test.ts` + `QA-BOOT-02` | W-05b (슬라이스 범위 밖), W-06 |
| NC-22 | TM-DB-04, TM-LOG-02 | `TR-SEC-09 처리되지 않은 예외 출력·상시 구동 표준 출력 파일·PG 서버 로그에 합성 본문·이메일·토큰 카나리아가 0건이다` | `QA-FR-OPS-03` 보강(PG 로그·표준 출력 파일 점검) + `check:log-leak` 입력에 프로세스 stderr 추가(`tools/test/check-log-leak.test.ts`) | W-02·W-12 (슬라이스 범위 밖) |
| NC-23 | TM-BAK-02 | `TR-SEC-10 복원 뒤 서비스 재개 전 절차가 모든 세션을 폐기하고 미사용 초대를 무효화하며 백업 뒤에 비활성화한 계정을 다시 비활성화해 폐기 세션·초대와 비활성 계정의 재로그인이 모두 거부된다` (결정 후: 백업 뒤 비활성화 목록을 어디서 얻을지 — 운영 기록 또는 복원 전 원본 대조 — 를 W-13 런북에서 정함) | 드릴 `tools/test/restore-drill.test.ts`(합성 데이터) + `QA-FR-OPS-02` 보강 | W-13 (슬라이스 범위 밖) |
| NC-24 | TM-WEB-11 | `FR-CLIENT-04 새 빌드 배포 뒤 재실행하면 새 SW가 활성화되고 이전 빌드의 앱 셸 캐시가 지워진다` | 컴포넌트 `apps/web/test/pwa/sw-update.test.ts` + `QA-FR-CLIENT-03` 보강 | W-11 |
| NC-25 | TM-HTTP-20 | `SEC-01 서버 소스의 SQL은 모두 파라미터 바인딩이고 문자열 결합 SQL이 0건이다` | eslint 규칙 + 자체 테스트 `tools/test/check-sql-binding.test.ts` | W-02 (슬라이스 범위 밖), W-07 |
| NC-26 | TM-WS-05 | `TR-SEC-06 스키마에 맞지 않는 WS 프레임과 알 수 없는 이벤트는 거절되고 구독·연결 상태·DB가 바뀌지 않는다` | 통합 `apps/server/test/realtime/frame-schema.int.test.ts` | W-09 |
| NC-27 | TM-SUP-02, TM-SUP-03 | `SEC-02 개발 의존성 audit 결과가 보고되고 CI 외부 action이 커밋 SHA로 고정돼 있다` | 도구 자체 테스트 `tools/test/check-supply-chain.test.ts`(정상·위반·실행 오류 fixture, DD:140 관례) | W-02 (슬라이스 범위 밖) |

## 6. 정본 간 보안 불일치·확인 필요

정본 4종과 `CLEANROOM.md`는 수정하지 않았습니다. 위치만 적습니다. "선택지"는 Jarvis·영환님 결정용이며 이 문서가 고르지 않습니다.

| # | 종류 | 위치 | 내용 | 선택지 |
|---|---|---|---|---|
| 1 | 불일치 | `docs/03-trd/TRD.md:137` vs `:26`, `:158`; `docs/02-prd/PRD.md:59` | 로그인 제한이 "source IP별"인데 앱은 Serve 뒤 127.0.0.1 루프백에서만 요청을 받음. 출처 정의 없음. T:139는 IP 로깅도 금지 | (a) 출처 제한을 빼고 계정 제한만 (b) Serve가 붙이는 tailnet 신원 헤더를 루프백 피어일 때만 신뢰해 키로 사용(메모리에만, 로그 금지) (c) 전역 제한을 추가로 둠 |
| 2 | 정본 공백 | `docs/03-trd/TRD.md:48`, `:80`, `:130–139`; `docs/02-prd/PRD.md:54` | 초대 만료는 필수인데 수명 값이 TRD §5에 없음. 초대 토큰 엔트로피도 미정 | 값은 TRD §5에 추가. 이 문서는 값을 정하지 않음 |
| 3 | 불일치 | `docs/03-trd/TRD.md:48`(`revoked_at`) vs `:80`(route 표); `docs/04-dev-design/DEV_DESIGN.md:252`("폐기 초대" 테스트) | 폐기 상태와 테스트는 있는데 폐기 route가 없음. 유출된 링크를 회수할 방법이 없음 | (a) `POST /api/invites/{id}/revoke`(owner, admin 메타) 추가 (b) 폐기 없이 짧은 수명으로 대체하고 `revoked_at`·테스트 문구 정리 |
| 4 | 불일치 | `docs/02-prd/PRD.md:142` vs `docs/03-trd/TRD.md:130` | PRD는 "자격 증명 복구 후 기존 세션 처리는 TRD 정본으로 시험"이라 하지만 TRD는 "상세 방법은 착수 전 확정"으로 비어 있음 | TRD §5에 "복구 시 대상 계정 전 세션 revoke + WS close" 같은 규칙 추가 후 NC-21 |
| 5 | 정본 공백 | `docs/03-trd/TRD.md:160` vs `docs/02-prd/PRD.md:104` | TRD는 Cache API·IndexedDB·localStorage만 금지. PRD "API·WS 캐시 제외"는 HTTP 캐시도 포함하는 뜻으로 읽힘. `Cache-Control` 규칙 없음 | TRD §6에 "`/api/**` 응답 `Cache-Control: no-store`" 추가 후 NC-02 |
| 6 | 소유 위치 | `docs/05-design-ref/DESIGN_REFERENCE.md:200` vs `docs/04-dev-design/DEV_DESIGN.md:6` | 보안 응답 헤더(`Referrer-Policy: no-referrer`)가 디자인 문서에만 있음. 보안 정본은 TRD인데 TRD §5–6에 CSP·`frame-ancestors`·`nosniff`·`Referrer-Policy`가 없음 | TRD §6에 보안 헤더 집합 정의 후 NC-13 |
| 7 | 정본 공백 | `docs/03-trd/TRD.md:132`, `:134` | WS close 조건이 로그아웃·revoke·비활성화뿐. 세션 만료 시 열린 WS 처리, WS 트래픽의 sliding 연장 여부가 없음 | TRD §5에 "만료 시 close, WS는 연장 안 함" 같은 규칙 후 NC-10 |
| 8 | 구조 | `docs/04-dev-design/DEV_DESIGN.md:196` vs `:301`, `:305` | `check:fr-coverage` 입력은 PRD P0 표와 6-2 표뿐. 6-3에만 있는 두 테스트는 지정 이름이 없어 G1 판정 모드가 강제하지 않음 | NC-01 |
| 9 | 정본 공백 | `docs/03-trd/TRD.md:132` | 30일 sliding만 있고 절대 수명 상한이 없음 | (a) 상한 없음을 명시적으로 수용 (b) 절대 상한 값을 TRD에 추가 |
| 10 | 확인 필요 | `docs/03-trd/TRD.md:181`; `docs/02-prd/PRD.md:182` | 백업 파일 위치·파일 권한·암호화·보존 기간과 복원 후 세션·초대 처리가 없음 | ⚖️-3 결정 때 함께 정함. 복원 후 처리는 NC-23 |
| 11 | 확인 필요 | `docs/03-trd/TRD.md:158`, `:189`; `docs/04-dev-design/DEV_DESIGN.md:209` | PG 컨테이너의 호스트 포트가 루프백에만 바인드됐는지 정본에 없음(Serve 비노출만 규정). 이 레인은 shared-infra를 조회하지 않음 | `QA-FR-OPS-01`에서 영환님 승인하에 확인 |
| 12 | 확인 필요 | `docs/03-trd/TRD.md:158`; `docs/02-prd/PRD.md:113` | tailnet ACL·공유 노드 여부("허용 tailnet 기기만")의 판정 기준이 정본에 없음 | W-12 런북에 ACL 확인 항목 추가 |
| 13 | 정본 공백 | `docs/03-trd/TRD.md:131`; `docs/07-ui-spec/UI_STATES.md:260` | 비밀번호 해시 알고리즘·파라미터와 비밀번호 정책(최소 길이 등)이 없음 | 착수 전 보안 결정 기록(T:131) + NC-20 |
| 14 | 정본 공백 | `docs/03-trd/TRD.md:82` | owner의 자기 비활성화·마지막 owner 비활성화 규칙이 없음 | 금지 규칙 추가 후 NC-19 |
| 15 | 불일치(경미) | `docs/07-ui-spec/UI_STATES.md:444` vs `docs/04-dev-design/DEV_DESIGN.md:189` | 401(C9)은 "메모리 비움"만, checkpoint 삭제는 "로그아웃 때"만. 401·계정 전환 때 checkpoint 처리가 없음 | NC-14 |
| 16 | 정본 공백 | `docs/03-trd/TRD.md:141–152` vs `:132`, `:137` | TR-SEC 표에 쿠키 속성·로그인 제한 행이 없음. 6-3도 없음(로그인 제한은 FR-AUTH-06이 대신 판정) | TR-SEC-11·12 추가 여부를 TRD 소유자가 판단. 추가하지 않으면 NC-08·NC-17·NC-18이 보조 증거 역할 |

## 7. 구현 레인별 보안 수용 기준 요약

각 레인은 아래 항목이 테스트로 통과해야 W-15 Security 리뷰에 들어갈 수 있습니다. `NC-`는 §5, `TM-`는 §4.

| 레인 | 수용 기준 |
|---|---|
| W-06 인증 | 기존: FR-AUTH-01·02·03·05·06, `secret-storage`(NC-01a). 신규: 쿠키 속성(NC-08), 세션 고정(NC-07), Origin 경계(NC-03), Host 허용 목록(NC-04), 바인드 거부(NC-05), 프록시 헤더 불신(NC-06), `/api` no-store(NC-02), 로그인 동일 응답(NC-17), 토큰 메모리 전용(NC-15). 결정 후: 초대 수명·폐기·수락 제한(NC-16), 출처 키(NC-18), owner 보호(NC-19), 수락 입력(NC-20) |
| W-07 대화 공간 | 기존: FR-CONV-01–04, 2-4 레지스트리 매트릭스(메타 누락 시 기동 실패, DD:111). 신규: SQL 바인딩 검사(NC-25)가 이 레인 저장소 코드부터 적용 |
| W-08 메시지 | 기존: FR-MSG-01·03–07, `limits.int.test.ts`. 메시지 저장소의 교차 대화 FK 거부(T:64)와 tombstone(T:68)은 기존 테스트로 충분 |
| W-09 실시간·동기화 | 기존: FR-SYNC-02–06, FR-AUTH-02·03의 WS 5초 close, `frame-limit`(NC-01b). 신규: 팬아웃 직전 재확인(NC-09), 만료 시 WS close(NC-10), 스키마 밖 프레임 거절(NC-26) |
| W-10 웹 UI | 기존: FR-MSG-01 렌더. 신규: 이름류 렌더(NC-11), `next` 경로 검증(NC-12), 보안 헤더(NC-13, 결정 후), 토큰 메모리 전용(NC-15) |
| W-11 PWA·재개 | 기존: FR-CLIENT-04·`check:no-persist-cache`·`QA-FR-CLIENT-04`. 신규: checkpoint 계정 결속(NC-14), SW 갱신(NC-24), HTTP 캐시 실기 확인(NC-02 QA) |
| 슬라이스 범위 밖 | W-02: NC-01·NC-22(도구)·NC-25·NC-27. W-05b: NC-21. W-12: TM-NET-01·02·04, TM-DB-01 런북 항목과 NC-22(PG·표준 출력 로그). W-13: NC-23, TM-BAK-01 결정 |

### 7-1. 사이드바 폴더(FR-CONV-07, TRD R3.36, ADR-006) — 2026-12-12 Security 리뷰 PASS 반영

| ID | 위협 | 통제 | 검증 |
|---|---|---|---|
| SF-1 | 남의 폴더 id 조회·수정·배치(IDOR) | 모든 쓰기 `WHERE user_id = 세션 사용자`, 남의 폴더 404(존재 은폐), 복합 FK `(folder_id,user_id)`로 남의 폴더 배치 구조적 불가 | 통합 `sidebar-folders.int.test.ts` 「남의 폴더 404」 |
| SF-2 | 대화 id 배치로 존재 탐지 | `assertAccess(read)` + 트랜잭션 안 활성 멤버 재확인, 없는·비멤버·삭제 대화 동일 404, 404는 쓰기 버킷 미소비 | 통합 「비멤버 대화 404」, 단위 「404 버킷 미소비」 |
| SF-3 | 폴더 이름 저장형 XSS·로그 유출 | 제어문자 거부(shared `normalizeSidebarFolderName`), 웹은 텍스트 노드·속성으로만 렌더, 서버 로그 미기록 | `check:log-leak`, 웹 `folders.test.tsx`, QA 실렌더(`<img onerror>` 텍스트 표시) |
| SF-4 | 대량 쓰기 자원 소모 | 폴더 30·이름 40자·계정별 60/분·사용자 advisory 잠금. **수용 위험(SEC-SF-L1, 2026-12-12 Jarvis):** 404 경로는 버킷 미소비라 로그인한 본인이 임의 id로 반복 요청 가능 — 영향은 본인 계정의 DB 풀 점유뿐(1인 사용·인증 필요). 필요 시 404 전용 탐색 카운터(응답은 404 유지) | 통합 상한·동시성, 단위 429 |
| SF-5 | 개인 상태의 봇·타인 노출 | 봇 리스너 라우트 미등록, `sidebar_folders.changed`는 본인 사람 연결만, sync·`conversation_changes` 기록 0 | 통합 「봇 404」·「프레임 0」·「change 불변」 |

### 7-2. 봇 상태판(FR-BOT-12, TRD R3.42, ADR-008) — 2026-12-13 stboard-server

봇이 쓰는 평문이 메시지 본문 밖에서 owner 화면에 그려지는 경로입니다. 서버 검증은 `apps/server/test/status-board/status-board.int.test.ts`(STBOARD-S-nn, DEV_DESIGN 6-10-2), 웹 렌더 검증은 stboard 웹 레인(UI 명세 `docs/07-ui-spec/` 테스트 ID)입니다.

| ID | 위협 | 통제 | 검증 |
|---|---|---|---|
| SB-1 | 봇이 쓴 `title`·`group`·`label`·`detail`의 저장형 XSS(봇 토큰 탈취·어댑터 오동작 포함 — TM-BOT-01) | 모든 문자열은 평문(shared `statusBoardPutRequestSchema` strict, 길이 상한), 서버는 HTML·마크다운을 만들지 않음, 웹은 텍스트 노드로만 렌더(마크다운·HTML·자동 링크 해석 0, `innerHTML` 0) | 서버 S-04(스키마·strict). 웹 텍스트 노드 렌더는 웹 레인 컴포넌트 테스트(`<img onerror>` 문자열이 텍스트로 보임) |
| SB-2 | link 위조·존재 오라클 — 봇이 참여하지 않은 대화 ID를 넣어 owner를 다른 대화로 유도하거나, 응답 차이로 대화 존재를 탐지 | link 대화마다 `conversations.service.assertAccess(봇, 대화, 'read')`(B2 단일 경계), 비참여·없는·삭제 대화는 모두 같은 400 `status_board_link_invalid`(존재 은폐). `message_id`는 uuid 형식만(존재·접근 판정 0) — 웹은 사람이 접근 가능한(사이드바 목록에 있는) 대화일 때만 이동, 아니면 비활성 텍스트 | 서버 S-05(비참여 채널 = 없는 uuid 같은 응답, 봇 DM + 임의 `message_id` 통과). 웹 이동 조건은 웹 레인 |
| SB-3 | 폭주 — 잦은 PUT·큰 본문·항목 남발로 서버 메모리·DB·owner WS 소진 | 봇 user id별 30회/분(버킷 `status_board`, 429 + `Retry-After`), 라우트 `bodyLimit` 32,768바이트(413), 항목 50개(400), 토큰 판정은 본문 수신 전(onRequest — 미인증 대형 본문도 401), 내용 불변 PUT은 프레임 0·`revision` 불변, 봇당 1행(전체 교체 — 누적 0), WS 프레임은 64 KiB(`WS_FRAME_MAX_BYTES`) 안 | 서버 S-04(51개 400·413)·S-06(429 + `Retry-After`)·S-07(불변 PUT 프레임 0)·S-12(판정 순서 401 → 413 → 400 → 429 → 400 link) |
| SB-4 | 로그 유출 — 제목·항목 문구(작업 이름·요청 요약)가 서버 로그에 남음 | 로그 필드는 `event`(`status_board_put`·`status_board_delete`)와 PUT의 `byte_size`만, 제목·항목 문구·`revision` 기록 0(B6) | 서버 S-11(기존 `check:log-leak` 카나리 `body`를 제목·항목·`detail`에 넣고 로그 줄에 0, `status_board_put` 키 = `byte_size`·`event`) |
| SB-6 | 봇 비활성화 경합(SEC SB-F1, TOCTOU) — 토큰 가드를 통과한 PUT이 비활성화 커밋 뒤 비활성 봇의 행을 다시 만들고 owner에게 프레임을 보냄. 같은 봇의 PUT·DELETE가 겹치면 COMMIT 뒤 별도 owner 조회 때문에 프레임이 COMMIT 역순으로 나가 삭제된 상태판이 되살아남 | PUT·DELETE 저장 트랜잭션 첫 문장에서 봇 활성 FOR SHARE 재확인(비활성화의 FOR UPDATE와 직렬화) — 비활성이면 저장·프레임 0으로 401 `unauthenticated`. owner는 같은 트랜잭션에서 읽고 COMMIT 직후 await 없이 프레임 발행(프레임 순서 = COMMIT 순서). 삽입·잠금은 `INSERT … ON CONFLICT DO UPDATE` 한 문장(동시 DELETE 뒤 0행 500 없음) | 서버 `status-board-race.int.test.ts` S-15(저장 직전 비활성화 커밋 → 401·행 0·프레임 0)·S-16(PUT 커밋 직후 DELETE가 겹쳐도 마지막 프레임 = DB 최종 상태) |
| SB-7 | NUL·짝 없는 서로게이트 문자열(SEC SB-F2) — jsonb 저장 실패로 500·버킷 소비, 같은 내용 재시도도 계속 실패 | shared 상태판 문자열 필드(`id`·`group`·`label`·`detail`·`title`)에 U+0000·짝 없는 서로게이트 거부 refine → 스키마 단계 400 `invalid_request`(버킷 미소비, 검색 SS-02와 같은 방식). 웹은 같은 shared 스키마로 목록·프레임을 파싱 | shared `status-board.test.ts`(NUL·단독 서로게이트 거부, 이모지 허용)·서버 S-14(400·버킷 미소비) |
| SB-5 | 다른 사람·봇 연결에 상태판 노출, 사람 세션의 상태판 위조 | 읽기는 owner(봇 워크스페이스 활성 owner, `GET /api/bot/v1/me`와 같은 판정)·활성 봇만, 프레임은 그 owner의 사람 연결만(세션 재확인 후, 봇 허브 0), 사람 리스너에 쓰기 라우트 0·봇 리스너에 목록 GET 0, 봇 비활성화 트랜잭션에서 행 삭제 + 읽기 필터, 푸시·sync·`conversation_changes` 기록 0 | 서버 S-02(다른 사람 빈 목록·미인증 401)·S-03(사람 세션 PUT 404·봇 아닌 토큰 401·라우트 목록)·S-08(다른 사용자·봇 연결 프레임 0)·S-10(비활성·삭제 후 제외)·S-13(푸시·sync·change 불변) |

## 8. 브리프 필수 주제 추적표

| 주제(브리프 산출물 4) | 위협 ID |
|---|---|
| 쿠키 속성(Secure·HttpOnly·SameSite, localhost와 Serve 출처 차이) | TM-HTTP-02·03, TM-NET-05 |
| CSRF·Origin 검증 | TM-HTTP-04, TM-NET-05 |
| WS 업그레이드 Origin·인증·구독 권한(IDOR) | TM-WS-01·02·03·07, TM-HTTP-10 |
| 초대 토큰 수명·재사용 | TM-HTTP-08·09, TM-WEB-09, TM-MAC-03 |
| 로그인 제한 | TM-HTTP-05·06·07 |
| 세션 폐기·비활성화 즉시 반영(WS 포함) | TM-WS-03·04, TM-HTTP-16·17 |
| XSS(메시지 렌더·멘션) | TM-WEB-05·06·07 |
| SW 캐시 범위·checkpoint 저장 | TM-WEB-01·02·04·11 |
| 로그 누출 | TM-LOG-01·02·03·04, TM-DB-04 |
| 백업·복원 드릴 데이터 | TM-BAK-01·02·03·04 |
| Tailscale Serve 설정 실수(Funnel·`0.0.0.0` 바인드) | TM-NET-01·02·04, TM-DB-01 |
| 의존성 공급망(pnpm audit·lockfile) | TM-SUP-01·02·03 |
| 맥 로컬의 다른 프로세스 | TM-MAC-01·02·03·04, TM-NET-05 |

## 9. 사실 / 추정 / 확인 필요

- **사실(문서 대조):** 위 행 번호는 이 브랜치 기준 정본 파일에서 직접 확인했습니다. `pnpm audit --prod --audit-level=high`·`--frozen-lockfile`·`onlyBuiltDependencies: esbuild`·CI action 태그 고정은 저장소 파일(`tools/verify.ts:24`, `:35`, `pnpm-workspace.yaml`, `.github/workflows/ci.yml:33–35`)에서 확인했습니다.
- **추정:** 브라우저 HTTP 캐시가 `Cache-Control` 없는 JSON 응답을 디스크에 남길 수 있다는 것, Serve 뒤에서 앱이 보는 피어 주소가 루프백이라는 것은 일반 웹·프록시 지식에 따른 추정입니다. 이번에 공식 문서를 다시 조회하지 않았습니다. 구현 레인이 NC-02·NC-18로 실측합니다.
- **확인 필요:** PG 호스트 포트 바인드, tailnet ACL·공유 노드, Serve 실제 설정, 백업 파일 위치·권한. 모두 이 레인에서 조회하지 않았습니다(문서 기반 분석만).
- 잔여 위험 등급은 설계 판단이며 보안 감사·침투 테스트 결과가 아닙니다.
