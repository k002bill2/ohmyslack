# ADR-005 첨부 문서 미리보기 — 격리 컨테이너에서 PNG 페이지로 렌더한다 (채택)

- 상태: **채택**(2026-12-09, 영환님 승인). 제안 docprev-adr 레인 → 실측 docprev-spike 레인 → 채택 개정 docprev-docs 레인. 아래 「충돌하는 정본 문장」은 이 채택으로 모두 개정했다(§1-1 처리 열).
- 구현 상태(2026-12-10, docprev-s3 → docprev-s4): S1·S2·**S3(Office — LibreOffice 7.4.7 안전 프로필 이미지, 공유 계층 finalized 잠금)** 구현, **S4(HWP·HWPX — H2Orestart 0.9.0 + JRE, HTML 격리 PNG 렌더 — §7 D1 개정)** 구현(2026-12-10 docprev-s4, TRD R3.27). **S5(HTML = 격리 컨테이너 허용 목록 정화 + `/render` sandbox iframe — §7 D1 원안 복귀, S4 HTML PNG 렌더 폐기)** 문서 개정 2026-12-10 docprev-html(TRD R3.29 — 코드는 같은 레인 병행). S3 실측: 열기 이벤트 매크로 실행 0(위험 사용자 프로필로 열어도 0, 잠금 없는 대조 이미지는 실행). §2-2 VBA 게이트(2026-12-10 docprev-s3-fix1, TRD §6-1-2 (3) R3.25, `PREVIEW_REAL=1` 실측): xlsm `Workbook_Open`·`Auto_Open` 표식 0 + 잠금 없는 대조 이미지는 실행(유효 대조로 차단 입증), docm `Document_Open`·`AutoOpen` 표식 0·S3가 코드 미적재(유효 odt인데 Basic 0, 잠금 없는 대조 이미지는 같은 표본을 적재 — 적재 대조로 입증, 2026-12-10 docprev-s3-fix2 · TRD R3.26; 대조 이벤트 실행 경로는 needs_validation), pptm·OLE 바이너리 VBA는 **잔여 수용(2026-12-10 영환님, §7 Q7)**.
- 개정 2026-12-10(docprev-html-r2): §7 D1 r2 보완(같은 날) — SVG 안전 부분집합·같은 문서 조각 참조(`url("#id")`·`a href="#…"`)·HTML 입력 상한 ★8 MiB(`PREVIEW_HTML_MAX_BYTES`, 초과 = `too_large`·잘라서 그리지 않음)·출력 상한 16 MiB. 근거 = 실사용 문서 1.5 MB(1 MiB 초과)·인라인 svg 도식 다수. §2-6·§4·§5 정합.
- 개정 2026-12-10(docprev-html): §7 D1 개정(2026-12-10 영환님 「2」) — S4 LibreOffice HTML PNG 렌더 **폐기**(현대 CSS 깨짐, 실사용 근거), 원안(격리 컨테이너 정화 + `/render` sandbox iframe) 복귀를 S5로. §1·§2 머리·§2-1·§2-6·§4·§5·§6 정합.
- 개정 2026-12-10(docprev-s4-fix1): §7 D1 개정 **영환님 확정**(2026-12-10 「1, 승인」) 기록·PRD 1.22 AC-7·AC-1 정합, §4 HTML 행 `file://` 잔여 정정(S4-SEC-01 — `<body background="file://…">`는 컨테이너 안 이미지 파일을 그림, TRD R3.28·THREAT_MODEL v0.15)
- 개정 2026-12-10(docprev-s4): §7 D1 개정 ★(2026-12-10 영환님 확정 — 기록 docprev-s4-fix1, S1 원문 텍스트 결정은 그대로) — HTML 렌더를 「S2 `/render` + 격리 컨테이너 정화 + sandbox iframe」(미구현)에서 「같은 격리 파이프라인 PNG 페이지 + 원문 전환」으로. §1·§2 머리·§2-1·§2-6·§2-9·§4·§5 정합. §7 Q7 **수용**(2026-12-10 영환님). H2Orestart `.oxt` sha256 = 업스트림 릴리스 자산 digest 확인(§2-9·§5).
- 개정 2026-12-09(docprev-s1-fix3): §7 D1 — S1 HTML = 원문 텍스트, 렌더는 S2 격리 컨테이너 정화 후(QA docprev-s1 D-1·D-2 실측). §2-6·§4·§5 정합.
- 관련: PRD FR-OPS-09(문서 첨부)·FR-OPS-10(첨부 미리보기) · TRD §6-1·§6-1-1·§6-1-2·§5-1 S6 · DEV_DESIGN B10·2-4·6-8 · THREAT_MODEL TM-ATT-07·TM-ATT-12·TM-ATT-13–22 · ADR-002 §4·§5-6·§5-7 · ADR-003(로컬 바이너리 실행 경계 선례)
- 참고 출처: 일반 관념(문서 미리보기·컨테이너 격리). 상용 메신저 코드·화면 참고 없음(`CLEANROOM.md`).
- 이름 구분: 이 ADR의 「미리보기」는 **첨부 파일 내용 미리보기**다. 푸시 알림 본문 미리보기(`GET /api/messages/{id}/preview`, TRD R3.9, TM-PUSH-01)와 다른 기능이며 서로 영향이 없다.

## 1. 맥락

현재 정본은 「서버는 문서를 실행·변환·미리보기하지 않는다」이다. 문서·텍스트 첨부는 `Content-Disposition: attachment` 다운로드 전용이고, 웹도 내용을 렌더하지 않는다. 영환님이 **업로드 가능한 모든 파일 형식의 미리보기**를 결정했다(2026-12-09 브리프 §2 — 바꾸지 않음):

- 대상: PDF / Word(docx·docm·doc) / Excel(xlsx·xlsm·xls) / PowerPoint(pptx·pptm·ppt) / 한글(hwp·hwpx — H2Orestart 확장 포함, 2026-12-09 영환님 결정 B1) / 텍스트 계열 7 MIME 전부(txt·코드·md·csv·json·xml·yaml) / HTML(.html·.htm)은 S1에서 원문 텍스트, 렌더는 S5에서 격리 컨테이너 허용 목록 정화 HTML을 sandbox iframe으로 + 원문 전환(§7 D1 — 2026-12-10 원안 복귀. S4의 LibreOffice PNG 렌더는 현대 CSS 깨짐으로 폐기).
- 범위 밖: 미디어(png·jpeg·webp·mp3) — 이미 `inline` 표시.
- Office·HWP 변환 엔진: 서버 측 LibreOffice headless(격리 실행).

### 1-1. 충돌하는 정본 문장(전수 — 2026-12-09 채택으로 개정 완료, 줄 번호는 채택 전 기준)

| # | 위치 | 채택 전 문장(요지) | 처리 |
|---|---|---|---|
| 1 | `docs/decisions/ADR-002-slack-feature-migration-roadmap.md:80` §4-1 | 표시는 다운로드 전용(인라인 미리보기 없음) | **개정 완료**(채택 2026-12-09) — 「다운로드 + 앱 안 미리보기(ADR-005)」 |
| 2 | `ADR-002…:96` §4-3-1 첫 항목 | 서버는 문서를 실행·변환·미리보기하지 않는다(§5-7 유지) | **개정 완료** — 「서버 프로세스 안에서 실행·변환 0, 미리보기 변환은 ADR-005 격리 컨테이너에서만」 |
| 3 | `ADR-002…:120` §5-7 | 문서 인라인 렌더(서버·웹 어느 쪽도 Office/HWP 파싱·변환 안 함) 하지 말 것 | **개정 완료** — 주석을 개정 문장으로 교체 |
| 4 | `docs/02-prd/PRD.md:133` FR-OPS-09 본문·④ | 다운로드 전용(인라인 표시 없음), 서버·웹 미리보기·변환 0 — 텍스트 내용이 HTML이어도 렌더 0 | **개정 완료** — ④에 FR-OPS-10 미리보기 예외 |
| 5 | `docs/03-trd/TRD.md:325` §6-1-1 (1) 읽는 범위 불변식 | 압축 해제·XML 파싱·형식 변환·미리보기·썸네일·텍스트 추출은 서버에서 0(ADR-002 §5-7) | **개정 완료** — 판정기 불변식 유지, 「서버 프로세스 안에서 0」·변환은 판정기 밖 격리 컨테이너(§6-1-2) |
| 6 | `docs/03-trd/TRD.md:329` §6-1-1 텍스트 계열 | 브라우저 렌더는 0 | **개정 완료** — 다운로드 응답 렌더 0 유지 + §6-1-2 (6)·(7) 미리보기 예외 |
| 7 | `docs/03-trd/TRD.md:356` §6-1-1 (3) | PDF 능동 콘텐츠는 다운로드 전용으로만 완화 | **개정 완료** — PDF는 격리 컨테이너 PNG 렌더(브라우저 PDF 파서 0) |
| 8 | `docs/04-dev-design/DEV_DESIGN.md:98` B10 | 서버 어디서도 압축 해제·XML 파싱·변환 0 | **개정 완료** — 「서버 프로세스 안에서 0, 변환은 격리 컨테이너(ADR-005)에서만」 |
| 9 | `docs/08-security/THREAT_MODEL.md:23` §0 결론 6 | 서버는 문서를 열지 않고 내려받기만 → 같은 출처 XSS 면 불변 | **개정 완료** — 결론 6에 ADR-005 예외, 결론 7 채택 |
| 10 | `docs/08-security/THREAT_MODEL.md:234` TM-ATT-07 · `:239` TM-ATT-12 | 서버 실행·변환·미리보기 0 / 서버·웹 미리보기 0 | **개정 완료** — 본행 교체(THREAT_MODEL v0.7) |
| 11 | `REVIEW.md:33` §3.9 | 서버에서 압축 해제·XML 파싱·변환 금지 | **개정 완료**(docprev-docs) — 「서버 **프로세스 안에서**」로 범위 축소, 변환은 ADR-005 격리 컨테이너에서만 |

## 2. 결정 (채택 2026-12-09)

**서버가 격리 컨테이너에서 문서를 PNG 페이지 이미지로 렌더하고, 브라우저는 이미지만 표시한다. 텍스트 계열은 웹이 텍스트로만 그리고, HTML은 S1에서 원문 텍스트로, S5부터 격리 컨테이너가 허용 목록으로 정화한 HTML만 스크립트 0의 sandbox iframe으로 그리고 원문 보기로 전환할 수 있다(§7 D1 — 2026-12-10 원안 복귀, S4 LibreOffice PNG 렌더 폐기).**

1. **렌더 방식(★):** Office·HWP → (격리 컨테이너 LibreOffice headless) PDF → (같은 컨테이너 poppler `pdftoppm`) PNG 페이지. PDF 첨부도 같은 컨테이너에서 `pdftoppm`으로 PNG 페이지. 브라우저는 기존 `img-src 'self'` 경로로 `<img>`만 표시한다.
   - 근거: 신뢰할 수 없는 PDF/Office/HWP 파서를 사용자 브라우저·서버 프로세스가 아닌 **네트워크 없는 일회용 컨테이너 안에서만** 돌린다. PDF.js 번들·`'wasm-unsafe-eval'` 같은 CSP 변경이 없다.
   - 대안: PDF.js 클라이언트 렌더(아래 §3-1).
2. **격리(★):** `docker run --rm --network none --read-only --tmpfs /work:rw,size=512m,mode=1777 --tmpfs /tmp:rw,size=64m,mode=1777 --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 1g --memory-swap 1g --cpus 2 --user 10001:10001`(docprev-spike 실측 조건 그대로 — tmpfs는 같은 메모리 cgroup에 과금되므로 `--memory-swap`도 1g로 묶는다), 비루트 사용자(uid 10001), tmpfs 작업 디렉터리, 입력은 호스트 임시 디렉터리(0700)의 고정 파일명 `in.bin`(0600)을 읽기 전용 bind로만, 출력은 컨테이너 tmpfs `/work/out`에서 `tar` stdout(상한)으로만 받고 서버는 그 내용을 신뢰하지 않는다(일반 파일·`^p-\d{1,2}\.png$`·개수·크기 규칙, 위반 시 작업 전체 `conversion_failed` — 호스트 쓰기 bind 0, Security 리뷰 F-01). 사용자 입력(파일명·MIME 문자열)은 인자·경로에 들어가지 않는다(`spawn` 인자 배열, `shell:false` — ADR-003과 같은 원칙). LibreOffice는 매크로 실행 금지(매크로 보안 최고 + 문서 매크로 비활성)·외부 링크·OLE 갱신 금지 설정을 이미지의 공유 설정 계층에 finalized로 굽고(문서·프로필이 덮어쓸 수 없음), 사용자 프로필은 읽기 전용 루트 대신 tmpfs에 매번 새로 만든다. 이미지는 태그가 아니라 **고정 digest**로 참조한다. 매크로 필수 키 = `MacroSecurityLevel=3`·`DisableMacrosExecution=true` + Writer·Calc·Impress `Filter/Import/VBA/Load=false`·`Executable=false` + 링크 갱신 「안 함」, 보조 `BlockUntrustedRefererLinks=true`(링크 차단 — 매크로 키 아님, Security 리뷰 F-08 정정 — 정확한 키 경로는 S3 스파이크 확인). LibreOffice는 **7.4.7로 버전 고정**(실측 버전)하되 Debian 패키지 리비전까지 기록하고, ★월 1회·보안 공지 시 재빌드, 리비전·버전이 바뀌면 매크로·HWP 스파이크를 다시 돌려 통과해야 digest를 교체한다(의무, F-02). docker 호출은 절대 경로 상수·env allowlist·`--name <무작위 hex>`·금지 플래그 0(F-04). 실측(L1)은 사용자 프로필 `registrymodifications.xcu` 배치로 열기 이벤트 매크로 차단을 확인한 것이라, 최종 배치(공유 계층 finalized)는 S3에서 같은 스파이크로 다시 확인하고, 실제 VBA `Document_Open`·`Workbook_Open` 표본 실행 흔적 0을 S3 종료 조건으로 둔다(F-08). (2026-12-10 정정, TRD R3.25: Calc `Load=false`는 7.4.7 xlsm에 무효 — Calc 실효 통제는 `Executable=false` + 공통 매크로 키 + 변환 모드, 7.4.7 Impress 스키마에는 `Executable` 키 없음)
   - 근거: ADR-003의 「요청마다 자식 프로세스 + 인자 배열 + 0700 임시 디렉터리 + 시간·동시성 상한」 경계를 그대로 확장하고, 파서 취약점의 폭발 반경을 컨테이너(네트워크 0·쓰기 0·권한 0)로 줄인다.
   - 대안: 호스트 LibreOffice + `sandbox-exec`(§3-3).
3. **생성 시점(★):** 업로드 경로·지연은 그대로 두고 **최초 미리보기 요청 시(lazy) 변환 + 결과 캐시**. 모든 `GET /preview`는 즉시 응답하는 폴링 모델(캐시 200 · 작업 중 202 · 대기열 초과 503 `preview_busy`). 전역 변환 슬롯 1 + 대기열 **5**(실측 p50 8.6초 × 5 ≈ 43초 평균 대기) + ★사용자당 대기·실행 작업 **2개**(`PREVIEW_QUEUE_MAX_PER_USER`, 초과 503 `preview_busy`, 같은 첨부 합류 제외 — F-03). 마감은 둘로 나눈다: ① 실행 마감 **35초** — **호스트 타이머가 슬롯 획득 시점부터** 컨테이너 기동 + soffice + pdftoppm 합계를 잰다(실측 전체 p95 10,788 ms × 3 = 32.4초 → 올림). 만료 시 `docker kill`, 20초 안에 끝나지 않아도 슬롯 반환(2차 마감). 컨테이너 안 `timeout -s KILL`은 ★30초 보조 상한(D-01) ② 대기 상한 **275초** = 대기열 5 × (35 + 20초) — 넘으면 실행 없이 종료. **실행 마감**으로 끝난 작업만 종료 상태를 메모리에만 ★10분 기억해 그동안의 재조회는 504 `preview_timeout`(재변환 0, DB 미저장). 대기 상한 초과는 혼잡이 원인이라 기억하지 않는다(다음 조회는 새 작업, 차 있으면 503 `preview_busy` — F-03).
   - 근거: 미리보기를 열지 않는 첨부(대부분의 봇 브리핑 문서)에 변환 비용 0. 업로드 경로 계약(TRD §6-1-1 (2))을 건드리지 않는다.
   - 대안: 업로드 직후 백그라운드 변환(첫 열람 지연 0, 대신 모든 문서에 변환 비용·저장량).
4. **저장(★):** 새 테이블 `attachment_previews`(상태·페이지 수·잘림 여부) + `attachment_preview_pages`(PNG `bytea`) — 원본 `attachment_blobs`처럼 바이트 분리(B10). 원본 바이트 삭제(보존 만료·메시지 삭제)와 같은 문장/트랜잭션에서 함께 삭제. 실패도 캐시(재변환 폭주 방지), 단 `preview_busy`·timeout은 캐시하지 않음. 마이그레이션 `0015`(현재 최대 `0014_message_reminders.sql`).
   - 근거: 단일 원장·백업 일관성(ADR-001 D-4 ★), 보존 규칙 재사용.
   - 대안: 디스크 캐시 디렉터리(백업·삭제 일관성이 깨짐).
5. **텍스트 계열(★):** 서버 변환 없음. 웹이 기존 다운로드 경로에서 바이트를 받아(Range로 앞부분만) 메모리에서만 렌더. txt·코드·json·xml·yaml·md = 고정폭 `<pre>` 텍스트(`textContent`만), csv = 표(행 ★500·열 ★50 상한, RFC 4180 자체 파서, 셀은 텍스트로만). 미리보기 상한 ★1 MiB(초과분은 잘라서 표시 + 「일부만 표시」).
   - 근거: 텍스트는 파서 위험이 낮고 서버 자원이 필요 없다. md를 원문 그대로 두면 렌더러 경로가 늘지 않는다.
   - 대안: md에 기존 메시지 렌더러(`apps/web/src/features/conversation/MessageBody.tsx` + `render.ts` `parseBody`, `innerHTML`·`dangerouslySetInnerHTML` 0건 확인) 재사용 — DECISIONS 질문으로 남김.
6. **HTML(★, S5 — §7 D1 원안 복귀 2026-12-10, r2 같은 날):** S1은 텍스트 계열과 같은 원문 텍스트(`<pre>`, `textContent`만 — S5에서도 「원문」 보기로 남는다). S5부터 「미리보기」는 **격리 컨테이너가 허용 목록으로 정화한 HTML을 sandbox iframe으로** 그린다. LibreOffice는 HTML에 쓰지 않는다.
   - 파이프라인: `GET /api/attachments/{id}/preview`가 판정 MIME `text/html`이면 기존 미리보기 게이트(같은 슬롯·대기열·사용자당 상한·일일 생성 바이트 상한 500 MiB, 실행 마감 `PREVIEW_DEADLINE_MS` 35초·안쪽 30초, §2-2 격리 플래그 그대로 — `--network none`·`--read-only`·cap 0·`no-new-privileges`·uid 10001·메모리 1g·pids 256·tmpfs `noexec`)에 `sanitize-html` 작업을 만든다. 컨테이너 `preview.sh sanitize-html` → python3.11(Debian 리비전 고정 `3.11.2-6+deb12u9`, 표준 라이브러리 `html.parser`만, pip 0) 허용 목록 정화기 `sanitize_html.py` → stdout ustar(`info` = 한 줄 `html=1` + `index.html` UTF-8). 서버 프로세스는 HTML을 파싱하지 않는다 — tar 항목·크기(≤ `PREVIEW_HTML_OUTPUT_MAX_BYTES`)·UTF-8 유효성만 보고 새 추가형 테이블 `attachment_html_renders`(마이그레이션 `0016`)에 저장하고, 완료는 200 `{status:"rendered"}`. S4가 남긴 HTML PNG 행(`attachment_previews`)은 읽지 않고(`/preview/pages`는 HTML 404) 원본과 함께 지운다.
   - 본문: `GET /api/attachments/{id}/render` — 사람 세션만·`access: attachment`·판정 MIME `text/html`만(그 밖 404), 접근 판정 뒤 `Sec-Fetch-Dest: iframe` + `Sec-Fetch-Site: same-origin`이 아니면 404(최상위 직접 열기 차단, F-06), 킬 스위치 503. 응답 CSP `sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'` + `nosniff`·`Cache-Control: no-store`·`Referrer-Policy: no-referrer`·`X-DNS-Prefetch-Control: off`(F-05)·`Content-Disposition: inline`·`text/html; charset=utf-8`. 웹 iframe `sandbox=""`(allow-* 0)·`referrerpolicy="no-referrer"`·`loading="lazy"`. 봇 리스너에는 라우트 0(§2-8).
   - 정화 규칙(정본 = TRD §6-1-2 (7) 표): 허용 목록 태그·속성만 다시 직렬화(모든 텍스트·속성 값 이스케이프, 주석·PI·CDATA 버림), 스크립트·외부 문서·raw text 요소는 내용째 제거, `on*`·외부 URL 속성 제거(img `src`는 `data:image/(png|jpeg|gif|webp)`만), CSS `@import`·`@font-face`·외부 `url()`·`image-set()`류 무력화. (r2) **SVG 안전 부분집합**(도형·텍스트·그라디언트·마커·클립·마스크·패턴, svg `style`은 CSS 정화 + `&` 이스케이프) — `script`·`foreignObject`·`use`·`image`·`feImage`·필터 원소·애니메이션 원소는 제거하고 svg `a`는 태그만 버림, svg에서 `href`·`xlink:href`는 내보내지 않는다. (r2) **조각 참조**: CSS·svg 속성의 `url()`은 `url("#id")`(같은 문서 조각)·`data:image/…`만, HTML `a[href]`는 같은 문서 조각 `#…`만 남긴다(외부·상대·`javascript:` 제거, 텍스트 유지). 정화 결과를 다시 정화해도 같은 바이트(멱등).
   - 입력·출력 상한(r2): ★`PREVIEW_HTML_MAX_BYTES` = 8 MiB(8,388,608 B — 텍스트 보기 상한 `PREVIEW_TEXT_MAX_BYTES` 1 MiB와 별개). 첨부가 이보다 크면 서버가 컨테이너 없이 200 `{status:"unavailable", code:"too_large"}`(DB 캐시 0, `unsupported`·`expired`처럼 매 요청 계산)로 답하고, 정화기도 상한 초과 입력을 거부한다(비영 종료 → `conversion_failed`, 이중 방어). **잘라서 그리지 않는다**(태그 중간 절단으로 구조가 바뀔 위험). 웹은 상한 초과 HTML을 「원문」 보기로 연다(처음 1 MiB + G-184). 출력 상한 ★`PREVIEW_HTML_OUTPUT_MAX_BYTES` = 16 MiB(입력 상한 × 2 — 보통 문서는 줄거나 비슷, 전부 `&` 8 MiB → 40 MiB 같은 병적 이스케이프 확장은 `conversion_failed`).
   - 근거: S4 LibreOffice HTML 가져오기는 HTML 3.2 + CSS1 수준이라 현대 CSS(flex·grid·position·CSS 변수·dialog/카드 목업) 문서가 겹치거나 깨져 실사용에서 읽을 수 없었고, 설정으로 고칠 수 없다(2026-12-10 실사용 — 영환님 「2」). 브라우저 렌더라 배치·글꼴·텍스트 선택이 원본에 가깝다. QA docprev-s1 D-1(iframe 안 링크 활성화 시 자기 탐색)·D-2(`<link rel=preconnect>`·중첩 iframe 외부 TCP 연결)는 sandbox·CSP만으로 막지 못하므로 정화가 필수 통제다 — 외부·상대 링크 `href`·`link`·`meta`·`base`·중첩 frame을 없애 원인을 제거하고, 응답 CSP sandbox·iframe sandbox는 정화 누락 때의 2차 방어(스크립트 0·외부 요청 0·opaque origin)다. (r2) 실사용 문서는 1.5 MB(1 MiB 초과)이고 인라인 svg 도식(마커 `url(#…)` 화살표)이 많아 svg 통째 제거·1 MiB 절단으로는 핵심 내용이 빠졌다. 정화기 시간·메모리 실측: REPORT 참조.
   - 대가·잔여: 새 파서(정화기)와 `/render`의 전역 CSP 예외(`frame-ancestors 'self'`) 1개가 늘고, 정화 누락이 곧 열람 추적·UI 위장 면이 된다 → 통제 = 허용 목록 직렬화·멱등 + 공격 표본 회귀(DEV_DESIGN 6-8-3 T-05·T-06) + sandbox CSP 이중. iframe 안 CSS만으로 만든 UI 위장과 같은 문서 조각 이동은 남는다(THREAT_MODEL TM-ATT-18).
   - 대안(폐기 — S4 구현 후 2026-12-10): 같은 격리 파이프라인에서 LibreOffice Writer `HTML (StarWriter)` → PDF → PNG(브라우저 HTML 해석 0, 새 경로·CSP 예외·정화기 0) — 현대 CSS가 깨져 실사용 불가. 이전 S4 문안은 git 이력(`94e7b04`).
7. **매크로:** `has_macros=true` 문서는 미리보기 화면에도 같은 「매크로 포함」 표지. 변환은 매크로를 실행하지 않는다(안전 프로필 + 네트워크 0 + 일회용 컨테이너, THREAT_MODEL TM-ATT-07). 실측: 안전 프로필로 문서 열기 이벤트 매크로 실행 0(대조 프로필은 실행됨), `--convert-to` 경로는 대조 프로필에서도 이벤트를 실행하지 않음(7.4.7 동작 — 버전 의존). 실제 VBA `.docm` 표본은 미측정(잔여 위험, §5). (2026-12-10 정정, TRD R3.25·R3.26: VBA 게이트로 측정됨 — 상태 줄 참조, 잔여 수용 여부는 §7 Q7)
8. **Hermes 플러그인·봇 계약 변경 없음.** 미리보기 라우트는 메인 리스너(사람 세션)에만 등록하고 봇 리스너(`/api/bot/v1/**`)에는 없다. 어댑터·Hermes 쪽 코드·설정 변경 0.
9. **실측으로 정한 변환 계약(docprev-spike 2026-12-09, TRD §6-1-2 (3)):**
   - 성공 판정 = soffice 종료 코드가 아니라 **PDF 존재 + `pdfinfo` `Pages` > 0**. soffice는 로드 실패(손상·잘린 파일·압축 폭탄·암호)에도 rc 0을 돌려준다.
   - 변환 입력은 업로드 판정(TRD §6-1-1, doc-sniff)을 통과해 저장된 MIME만 — 재판정하지 않는다. 0바이트는 업로드 단계에서 400(`attachments/service.ts` `judge`), 무작위 바이트·잘린 OOXML은 415라 변환기에 오지 않는다(무작위 바이트 `.docx`를 LibreOffice에 직접 넣으면 텍스트로 해석돼 40쪽·52초를 쓴다 — 실측).
   - 외부 링크 이미지는 `--network none`이라 빈칸으로 렌더되고 변환은 성공한다.
   - 암호 문서: LibreOffice는 프롬프트 없이 즉시 로드 실패(매달림 0). 암호 PDF는 `pdfinfo`로 `encrypted`, 암호 OOXML은 업로드 단계 415, 그 밖(구형 OLE·HWP 암호)은 다른 로드 실패와 신호가 같아 판별 근거가 생길 때까지 `conversion_failed`(확인 필요 — S3).
   - HWP(B1): LibreOffice 7.4.7 내장 hwp 필터는 HWP 5.x·HWPX를 열지 못한다(실측). 변환 이미지에 **H2Orestart 0.9.0**(https://github.com/ebandal/H2Orestart, GPL-3.0, `.oxt` sha256 고정)과 JRE를 넣는다 — 우리 코드와 링크하지 않고 이미지 안 별도 프로세스(LibreOffice 확장)로만 실행, 이미지는 외부 배포하지 않음, 저장소에는 sha 고정 다운로드 줄만. S4 = 「H2Orestart 활성」. (2026-12-10 docprev-s4 구현: Dockerfile `ADD --checksum=sha256:…` — 이 sha256 = GitHub 릴리스 API 자산 digest로 업스트림 일치 확인, `unopkg add --shared`, JRE 4패키지 Debian 리비전 고정 — TRD §6-1-2 (3)·(11))
   - 측정 호스트 = Apple M1 Max·Docker Desktop arm64. 운영 호스트가 다르면 수치를 다시 잰다.

## 3. 검토한 대안

| 대안 | 장점 | 기각·보류 사유 |
|---|---|---|
| 3-1. **PDF.js 클라이언트 렌더**(Office·HWP는 서버가 PDF까지만) | 텍스트 선택·검색·확대 품질 우수, 서버는 PNG 래스터화 비용 0 | 신뢰할 수 없는 PDF를 사용자 브라우저의 같은 출처에서 파싱. 번들 +수백 KB(`frontend-bundle-budget` 검토 필요), worker·`'wasm-unsafe-eval'` 등 CSP 검토(TRD §5-1 S6). 보류 — 품질 요구가 생기면 재검토 |
| 3-2. **macOS `qlmanage` 썸네일** | 설치 0, 빠름 | 첫 페이지 썸네일 위주(전체 페이지 미리보기 불가), Quick Look 플러그인이 호스트 사용자 권한으로 파싱(격리 없음), 출력·동작이 OS 버전에 의존, HWP 미지원 |
| 3-3. **호스트 LibreOffice + `sandbox-exec`** | Docker 불필요, 기동 빠름 | `sandbox-exec`는 Apple이 사용 중단(deprecated) 표시한 도구라 프로파일 유지보수 위험, 네트워크·파일 차단을 프로파일로 직접 증명해야 함, LibreOffice 사용자 프로필이 호스트에 남음. 격리 강도가 컨테이너보다 약함 |
| 3-4. **외부 온라인 뷰어**(클라우드 문서 뷰어 등) | 변환 품질 | **부적합** — 첨부 바이트가 외부로 나감(외부 전송 0 원칙·개인 전용 전제 위반, ADR-003 기각 사유와 같음), 공개 URL 필요 |
| 3-5. 업로드 시 선변환 | 첫 열람 지연 0 | 모든 문서에 변환 비용·저장량, 업로드 경로 지연·실패 모드 증가. lazy + 캐시로 충분(1인 규모) |

## 4. 결과

- 새 실행 의존: Docker Desktop 상시 실행(★ 수용 — 결정 기록 Q3). Docker 데몬(공용 Postgres가 이미 컨테이너로 운영 중이라 호스트 의존 자체는 기존과 같음 — `tools/restore-drill.sh`의 `docker exec` 참고) + 변환 이미지 1개(LibreOffice 7.4.7·poppler·Noto CJK 글꼴·JRE·H2Orestart, 고정 digest, 실측 디스크 ≈1.25 GB — S4 이미지 실측 디스크 1.25 GB / 콘텐츠 353 MB). S5는 같은 이미지에 python3.11 계층(Debian 리비전 고정, 표준 라이브러리만)과 HTML 정화기를 더한다(고정 태그 `:s5` — 크기 실측: REPORT 참조). 새 npm·pip 의존성 0.
- Docker를 쓸 수 없으면(데몬 정지·이미지 없음) 미리보기만 `unavailable`(`conversion_failed`가 아니라 캐시하지 않는 503 `preview_unavailable`)로 꺼지고 다운로드는 그대로다 — ADR-003의 「파일이 없으면 기능만 꺼짐」과 같은 원칙.
- DB 증가: PNG 페이지(20쪽 × 긴 변 1600px, 실측 쪽당 최대 ≈0.5 MB)가 원본 보존 기간 동안 함께 남는다. 백업·복원 드릴 측정에 `attachment_preview_pages` 바이트 합을 추가한다(TRD §6-1-2 (7)). S5 정화 HTML(`attachment_html_renders`, 첨부당 ≤ 16 MiB)도 같은 보존·삭제 규칙이다.
- 단계 분할(ADR-002 §5-6 「한 단계에 서버 계약 축 1개」): S1 텍스트·CSV·HTML 원문 텍스트(축 = 웹 뷰, 서버 계약 변경 0 — §7 D1) → S2 서버 변환 파이프라인 + PDF(축 = `/preview` 계약·테이블) → S3 Office(축 = 변환 이미지에 LibreOffice 추가, API 불변) → S4 HWP + HTML 렌더(축 = 변환 이미지 — H2Orestart 확장 활성·고정 필터 `hwp`·`hwpx`·`html` 추가, API 불변). 세부 DEV_DESIGN 6-8. (2026-12-10 개정: S2에 두었던 「HTML 정화 렌더(`/render`)」는 폐기·미구현 — HTML 렌더는 S4 격리 PNG, §7 D1) → (2026-12-10 docprev-html, §7 D1 원안 복귀) **S5 HTML 정화 렌더**(축 = `/preview` `rendered`·`too_large` 응답 + `/render` 라우트 + 추가형 테이블 `attachment_html_renders`(마이그레이션 `0016`), 변환 이미지에 python3.11 정화기). S4의 HTML 필터 `html`(LibreOffice PNG)은 폐기 — S4 단계 축은 HWP만 남는다.
- HWP·HWPX: LibreOffice 7.4.7 내장 hwp 필터는 HWP 5.x·HWPX 표본 4개 모두 로드 실패, H2Orestart 0.9.0 설치 시 4개 모두 변환 성공(1.7–2.4초, 화질 「보통」 — 한글 본문 글꼴 품질은 미측정). 영환님 결정 B1로 H2Orestart를 포함한다.

## 5. 위험

| 위험 | 완화 | 잔여 |
|---|---|---|
| 변환기(LibreOffice·poppler) 파서 취약점 | 일회용 컨테이너·네트워크 0·읽기 전용·권한 0·비루트·digest 고정 + Debian 리비전 고정·★월 1회·보안 공지 시 재빌드(F-02), 컨테이너 출력 불신(tmpfs + `tar` stdout 규칙, 호스트 쓰기 bind 0 — F-01) | 컨테이너 탈출 취약점(커널·런타임)은 남음 — Docker Desktop VM 경계가 추가 완화 |
| 자원 고갈(zip bomb·페이지 폭탄·거대 이미지) | 슬롯 1·대기열 5·사용자당 작업 2개·실행 마감 35초(호스트 타이머)·대기 상한 275초·메모리 1 GiB/CPU 2/pids 256 상한·페이지 상한 20·해상도 1600px(10,000쪽 PDF 1.7초, 압축 폭탄 docx 즉시 거부 — 실측) | 실행 마감 종료만 기억(대기 상한 초과는 기억 0). timeout은 DB에 캐시하지 않으므로 메모리 기억(★10분)이 지나거나 서버가 재시작되면 같은 병적 파일이 다시 마감까지 슬롯을 점유(기억 기간 10분 — §7 Q4) |
| 변환 결과(PNG)에 원본 민감정보가 별도 사본으로 남음 | 원본 바이트 삭제와 같은 문장/트랜잭션에서 삭제, 변환 저장 시 원본 생존 재확인 | 백업에는 보존 기간 동안 함께 남음(원본과 같은 수준) |
| HTML 렌더(S5 `/render`)의 정화 우회·CSP 우회·클릭재킹·열람 추적(2026-12-10 D1 원안 복귀) | 격리 컨테이너 허용 목록 정화(허용 태그·속성만 재직렬화·이스케이프, 스크립트·`on*`·외부 URL 0, `link`·`meta`·`base`·중첩 frame·`form` 제거, svg 안전 부분집합·조각 참조만 — TRD §6-1-2 (7)) + 응답 CSP `sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'` + iframe `sandbox=""` 이중, `X-DNS-Prefetch-Control: off`, Fetch Metadata 404, 서버 프로세스 HTML 파싱 0, 입력 8 MiB 상한(잘라서 그리지 않음)·출력 16 MiB 상한 | 정화기 버그(파서 불일치·mXSS)는 sandbox CSP(opaque origin·`default-src 'none'`)가 2차로 막음 — 남는 것은 iframe 안 CSS만의 UI 위장(앱 화면 흉내)·같은 문서 조각 이동(네트워크 0 — 실측 REPORT 참조). 정화 누락은 공격 표본 회귀(DEV_DESIGN 6-8-3 T-05·T-06)와 실브라우저 외부 요청 0 확인으로 막음. THREAT_MODEL TM-ATT-17·18 |
| (폐기 기록, 2026-12-10) HTML 렌더의 LibreOffice HTML 가져오기(S4 격리 PNG) | (S4) 브라우저 렌더 경로 없음 — HTML도 격리 컨테이너 PNG, StarBasic `<script>` 적재는 공통 매크로 잠금·변환 모드 | S5에서 경로 폐기(HTML은 LibreOffice를 타지 않음) — `<body background="file://…">` 컨테이너 안 이미지 그리기(S4-SEC-01)는 **해당 경로 폐기로 해소**(정화기는 `background` 속성을 허용하지 않음). Office·HWP 문서의 연결 이미지는 같은 LibreOffice 경로라 비밀 이미지 0 불변식 유지 |
| 매크로 실행(변환 중) | 안전 프로필(매크로·VBA 가져오기·링크 갱신 키, F-08) + LibreOffice 7.4.7 고정 + 네트워크 0 + 일회용 컨테이너 | 실제 VBA 표본 실행 흔적 0은 S3 종료 조건(출시 게이트), 최종 설정 배치(공유 계층)는 S3 재측정 전 — 리비전·업그레이드마다 매크로 스파이크 재실행. (2026-12-10 정정, TRD R3.24·R3.25: 공유 계층 finalized 배치로 S3 재측정 완료 — VBA 잔여는 §7 Q7, 2026-12-10 영환님 **수용**) |
| H2Orestart(GPL-3.0·서드파티 확장) 공급망·라이선스 | `.oxt` sha256 고정(`3d7e14753931e3d775e6b6bb2346dcf6c79386cf7eaf6360d12825cb58514708` — 스파이크 로컬 사본 값 = GitHub 릴리스 API 자산 digest, 2026-12-10 일치 확인, Dockerfile `ADD --checksum`), 버전 0.9.0 고정, 갱신은 사람이 새 sha를 기록하고 매크로·HWP 스파이크 재실행, 링크 0·별도 프로세스·이미지 외부 배포 0 | GPL-3.0 의무 범위 **확인 필요**(사내 전용 실행·비배포 전제), 업스트림 릴리스 자산 sha 일치는 확인 완료(2026-12-10 docprev-s4), JRE 추가로 이미지 +≈280 MB·JRE·H2Orestart 파서 공격면(THREAT_MODEL TM-ATT-13·22) |
| 측정값의 호스트 의존 | 측정 호스트(M1 Max·Docker Desktop arm64) 명시 | 운영 호스트가 다르면 마감·메모리 재측정 |
| Docker 데몬 의존(가용성) | 미리보기만 꺼지고 다운로드·메시지 경로 영향 0 | Docker Desktop 정지 시 미리보기 불가 |

## 6. 롤백

- 기능 플래그 ★`PREVIEW_ENABLED=false`(env)로 라우트는 남기되 항상 `unavailable` — 웹은 기존 다운로드 행만 표시.
- 코드 롤백 = 이전 서버·웹 코드. 마이그레이션 `0015`는 추가형이라 DB는 유지(이전 서버는 새 테이블을 읽지 않음). S5 `0016`(`attachment_html_renders`)도 추가형이라 같다 — 단 S4 이하 코드는 이 테이블을 지우지 않으므로 롤백 중 만료·삭제된 원본의 정화 HTML이 남는다(S5로 다시 올리면 안전망이 지움, S4에 머물면 사람이 런북대로 정리 — `docs/runbooks/UPGRADE.md`). 저장된 미리보기를 지우려면 사람이 `TRUNCATE attachment_preview_pages, attachment_previews`(운영 DB 작업은 런북 절차, 사람 승인).
- 변환 이미지 제거는 `docker image rm <digest>`(사람).
- 채택을 철회하면 docprev-docs 레인 커밋(채택 개정)을 revert하고, 그다음 docprev-adr 제안 절(TRD §6-1-2·PRD FR-OPS-10·DEV_DESIGN 6-8·THREAT_MODEL §4-9-1)을 되돌린다.

## 7. 결정 기록 (영환님 2026-12-09 — 확정)

docprev-adr 레인의 질문 Q1–Q6은 모두 ★로 확정했다(원문 docprev-adr `DECISIONS.md`, 커밋 대상 아님 — 이 절이 정본).

| # | 질문 | 결정 | 반영 위치 |
|---|---|---|---|
| A1 | ADR-005 채택 | **채택**(2026-12-09) | 이 문서 머리·§1-1, 각 정본 문서 개정 이력 |
| B1 | HWP 포함 | **포함** — H2Orestart 0.9.0(GPL-3.0) + JRE를 변환 이미지에만, 링크 0·외부 배포 0·sha 고정. GPL 의무 범위 확인 필요 | §2-9, §5, TRD §6-1-2 (1)·(3), DEV_DESIGN 6-8-2 S4, THREAT_MODEL TM-ATT-22 |
| Q1 | md 렌더 | ★ **원문 텍스트**(고정폭 `<pre>`, `textContent`만) | §2-5, TRD §6-1-2 (6) |
| Q2 | 변환 캐시 보존 | ★ **원본과 동일**(원본 바이트 삭제 시 함께 삭제) | §2-4, TRD §6-1-2 (5) |
| Q3 | Docker Desktop 상시 의존 | ★ **수용** — Docker 불가 시 미리보기만 503 `preview_unavailable`, 다운로드 영향 0 | §4, THREAT_MODEL TM-ATT-19 |
| Q4 | 마감 종료 메모리 기억 | ★ **10분**(`PREVIEW_TIMEOUT_MEMO_MS`, DB 미저장) | §2-3, TRD §6-1-2 (4) |
| Q5 | Docker 소켓 권한·탈출 잔여 | ★ **수용(M)** + 인자 고정 테스트·정기 갱신·digest 기록 | THREAT_MODEL TM-ATT-14·20 |
| Q6 | 상수 접두사 | ★ **`PREVIEW_*`** 유지 | TRD §6-1-2 (4) |
| Q7 | pptm·OLE 바이너리(doc·xls·ppt) VBA 잔여 수용 여부(docm 이벤트 실행 경로 대조 needs_validation 포함) | **수용**(2026-12-10 영환님) — 근거: xlsm 실행 차단 입증(유효 대조)·docm 적재 0 입증(적재 대조)·변환 모드(`--convert-to`)는 잠금 없이도 VBA 미실행(7.4.7)·컨테이너 `--network none`·읽기 전용. 실제 Office 저장 표본을 확보하면 재측정 | 상태 줄, TRD R3.25·R3.26·R3.27, THREAT_MODEL TM-ATT-07(v0.14), DEV_DESIGN W-38(R3.21) |
| SEC | **Security 리뷰 반영**(docprev-docs-sec SEC-REPORT PASS_WITH_NOTES, 2026-12-09 docprev-docs-fix — 영환님 사전 승인 범위: 설계 채택 후속 보안 보완, 모두 ★권장안) | F-01 출력 tmpfs + `tar` stdout·호스트 쓰기 bind 제거 · F-02 Debian 리비전 고정·★월 1회+보안 공지 재빌드 · F-03 실행 마감만 10분 기억·★사용자당 작업 2개 · F-04 docker 위생 · F-05 `X-DNS-Prefetch-Control: off` · F-06 Fetch Metadata 404 · F-07 불변식 「서버 프로세스와 호스트 자식, 파싱 포함」 · F-08 매크로 키 정정·S3 VBA 게이트 · F-09 첨부 CSP `frame-ancestors 'none'`(S2) · F-10 `pdfinfo` 컨테이너 안·Pages 클램프 · D-01 실행 마감 호스트 타이머·대기 상한 275초 | §2-2·§2-3·§2-6·§5, TRD R3.20, THREAT_MODEL v0.8, DEV_DESIGN R3.15, REVIEW 3.9 |
| D1 | HTML 미리보기 단계(영환님 2026-12-09 확정, 1번) | **S1 HTML = 원문 텍스트**(고정폭 `<pre>`, `textContent`만, 1 MiB 상한·「일부만 표시」 동일). **렌더는 S2**: 격리 컨테이너가 정화(링크 `href`·외부 리소스 힌트 `link`·`meta`·`base`·`iframe`/`frame`/`object`/`embed`·`form`·스크립트 제거, 외부 URL 0)한 결과만 `/render`로 inline. 근거: QA docprev-s1 D-1(iframe 안 링크 활성화 시 iframe 자기 탐색 — 같은 출처 요청·상위 CSP 위반)·D-2(`<link rel=preconnect>`·차단된 중첩 iframe이 열기만 해도 외부 TCP 연결 — 열람 추적) — sandbox iframe·응답 CSP만으로는 막을 수 없음이 실측됨. S1 `/render` 라우트는 제거(사용처 0인 보안 표면을 남기지 않음). **개정 2026-12-10(docprev-s4, 2026-12-10 영환님 확정 — docprev-s4-fix1 기록):** 렌더 방식을 「S2 `/render` + 격리 컨테이너 정화 + sandbox iframe」(**폐기·미구현**)에서 「S4 같은 격리 파이프라인 PNG 페이지 + 「원문」 전환」으로 바꿈 — 브라우저에는 이미지만(새 경로·CSP 예외·정화기 0, 외부 요청 0 — D-1·D-2 원인 제거), 대가 CSS 충실도(G-195 HTML 변형). S1 원문 텍스트 결정은 그대로. **개정 2026-12-10(docprev-html, 영환님 「2」 — 원안 복귀):** S4 LibreOffice PNG 렌더를 **폐기** — 근거: 실사용에서 현대 CSS(flex·grid·position·CSS 변수·dialog/카드 목업) 문서가 겹치거나 깨짐(LibreOffice HTML 가져오기 = HTML 3.2 + CSS1 수준, 설정으로 고칠 수 없음). 2026-12-09 원안(격리 컨테이너 정화 + `/render` sandbox CSP + `sandbox=""` iframe + Fetch Metadata 404 + `X-DNS-Prefetch-Control: off`)으로 돌아가 **S5**로 구현: 정화 = python3.11 표준 라이브러리 허용 목록 정화기(서버 프로세스 파싱 0), 저장 = 추가형 `attachment_html_renders`(`0016`), 응답 = 200 `rendered`, 「원문」 전환(G-196) 유지. **r2(같은 날 보완):** 실사용 문서 근거(1.5 MB — 1 MiB 초과, 인라인 svg 도식 다수)로 ① SVG 안전 부분집합(스크립트·`foreignObject`·`use`·`image`·`feImage`·필터·애니메이션 제거, svg `href` 0) ② 같은 문서 조각 참조(`url("#id")`·`a href="#…"` — 실측: sandbox iframe 안에서 눌러도 이동하지 않고 네트워크 요청 0, 링크 모양만 원본과 같게 유지 — REPORT 참조) ③ 입력 상한 ★`PREVIEW_HTML_MAX_BYTES` 8 MiB(초과 = `too_large`, 잘라서 그리지 않음, 웹은 「원문」으로 열림)·출력 상한 16 MiB | §2-6·§4·§5, TRD R3.21·R3.27·R3.29, THREAT_MODEL v0.9 TM-ATT-17·v0.14·v0.16, DEV_DESIGN R3.16·R3.21·R3.22, UI_STATES §2-21, COPY_GAPS G-189·G-195·G-196·G-197, PRD 1.22·1.23 AC-7(개정 — docprev-s4-fix1·docprev-html) |
| C | 그 밖 ★ | 뷰어 = 큰 모달 + compact 전체 화면 시트(UI_STATES §2-21 ★A), 용어 = 「받기」 통일, 변환 = 요청마다 새 컨테이너(`docker run --rm`, 상주 exec 대비 이득 2% 미만 실측) | UI_STATES §2-21, COPY_GAPS §23 |
