# ADR-005 첨부 문서 미리보기 — 격리 컨테이너에서 PNG 페이지로 렌더한다 (제안)

- 상태: **제안** (2026-12-09, docprev-adr 레인). 채택은 Jarvis가 영환님 승인 후 확정한다. 채택 전까지 아래 「충돌하는 정본 문장」은 그대로 유효하다.
- 관련: PRD FR-OPS-09(문서 첨부)·FR-OPS-10(첨부 미리보기, 제안) · TRD §6-1·§6-1-1·§6-1-2(제안)·§5-1 S6 · DEV_DESIGN B10·2-4·6-8(제안) · THREAT_MODEL TM-ATT-07·TM-ATT-12·TM-ATT-13–20(제안) · ADR-002 §4·§5-6·§5-7 · ADR-003(로컬 바이너리 실행 경계 선례)
- 참고 출처: 일반 관념(문서 미리보기·컨테이너 격리). 상용 메신저 코드·화면 참고 없음(`CLEANROOM.md`).
- 이름 구분: 이 ADR의 「미리보기」는 **첨부 파일 내용 미리보기**다. 푸시 알림 본문 미리보기(`GET /api/messages/{id}/preview`, TRD R3.9, TM-PUSH-01)와 다른 기능이며 서로 영향이 없다.

## 1. 맥락

현재 정본은 「서버는 문서를 실행·변환·미리보기하지 않는다」이다. 문서·텍스트 첨부는 `Content-Disposition: attachment` 다운로드 전용이고, 웹도 내용을 렌더하지 않는다. 영환님이 **업로드 가능한 모든 파일 형식의 미리보기**를 결정했다(2026-12-09 브리프 §2 — 바꾸지 않음):

- 대상: PDF / Word(docx·docm·doc) / Excel(xlsx·xlsm·xls) / PowerPoint(pptx·pptm·ppt) / 한글(hwp·hwpx — 변환 품질 스파이크 통과 시, 실패 시 다운로드만 유지) / 텍스트 계열 7 MIME 전부(txt·코드·md·csv·json·xml·yaml) / HTML(.html·.htm)은 sandbox iframe 렌더.
- 범위 밖: 미디어(png·jpeg·webp·mp3) — 이미 `inline` 표시.
- Office·HWP 변환 엔진: 서버 측 LibreOffice headless(격리 실행).

### 1-1. 충돌하는 정본 문장(전수, 채택 시 개정 대상)

| # | 위치 | 현재 문장(요지) | 이 레인 처리 |
|---|---|---|---|
| 1 | `docs/decisions/ADR-002-slack-feature-migration-roadmap.md:80` §4-1 | 표시는 다운로드 전용(인라인 미리보기 없음) | 그대로 — 채택 시 개정 |
| 2 | `ADR-002…:96` §4-3-1 첫 항목 | 서버는 문서를 실행·변환·미리보기하지 않는다(§5-7 유지) | 그대로 — 채택 시 개정 |
| 3 | `ADR-002…:120` §5-7 | 문서 인라인 렌더(서버·웹 어느 쪽도 Office/HWP 파싱·변환 안 함) 하지 말 것 | **「ADR-005(제안)로 개정 예정」 주석 1줄 추가**(삭제 안 함) |
| 4 | `docs/02-prd/PRD.md:133` FR-OPS-09 본문·④ | 다운로드 전용(인라인 표시 없음), 서버·웹 미리보기·변환 0 — 텍스트 내용이 HTML이어도 렌더 0 | 그대로 — FR-OPS-10(제안)이 예외를 정의, 채택 시 ④ 개정 |
| 5 | `docs/03-trd/TRD.md:325` §6-1-1 (1) 읽는 범위 불변식 | 압축 해제·XML 파싱·형식 변환·미리보기·썸네일·텍스트 추출은 서버에서 0(ADR-002 §5-7) | **「ADR-005(제안)로 개정 예정」 주석만**(판정기 불변식 자체는 유지 — 변환은 판정기 밖 격리 컨테이너) |
| 6 | `docs/03-trd/TRD.md:329` §6-1-1 텍스트 계열 | 브라우저 렌더는 0 | 그대로 — §6-1-2(제안)가 예외 |
| 7 | `docs/03-trd/TRD.md:356` §6-1-1 (3) | PDF 능동 콘텐츠는 다운로드 전용으로만 완화 | 그대로 — PDF도 컨테이너 렌더(PNG)로 브라우저 파서 0 |
| 8 | `docs/04-dev-design/DEV_DESIGN.md:98` B10 | 서버 어디서도 압축 해제·XML 파싱·변환 0 | 그대로 — 채택 시 「서버 프로세스 안에서 0, 변환은 격리 컨테이너만」으로 개정(DEV_DESIGN 6-8 제안) |
| 9 | `docs/08-security/THREAT_MODEL.md:23` §0 결론 6 | 서버는 문서를 열지 않고 내려받기만 → 같은 출처 XSS 면 불변 | 그대로 — v0.6(제안) 행이 새 면을 기술 |
| 10 | `docs/08-security/THREAT_MODEL.md:234` TM-ATT-07 · `:239` TM-ATT-12 | 서버 실행·변환·미리보기 0 / 서버·웹 미리보기 0 | 그대로 — v0.6 개정 제안을 같은 문서 §4-9-1에 병기 |
| 11 | `REVIEW.md:33` §3.9 | 서버에서 압축 해제·XML 파싱·변환 금지 | **확인 필요**(이 레인 수정 금지 파일) — 채택 시 Jarvis가 「서버 프로세스 안에서」로 범위를 좁힘 |

## 2. 결정 (제안)

**서버가 격리 컨테이너에서 문서를 PNG 페이지 이미지로 렌더하고, 브라우저는 이미지만 표시한다. 텍스트 계열은 웹이 텍스트로만 그리고, HTML은 스크립트 0의 sandbox iframe으로만 그린다.**

1. **렌더 방식(★):** Office·HWP → (격리 컨테이너 LibreOffice headless) PDF → (같은 컨테이너 poppler `pdftoppm`) PNG 페이지. PDF 첨부도 같은 컨테이너에서 `pdftoppm`으로 PNG 페이지. 브라우저는 기존 `img-src 'self'` 경로로 `<img>`만 표시한다.
   - 근거: 신뢰할 수 없는 PDF/Office/HWP 파서를 사용자 브라우저·서버 프로세스가 아닌 **네트워크 없는 일회용 컨테이너 안에서만** 돌린다. PDF.js 번들·`'wasm-unsafe-eval'` 같은 CSP 변경이 없다.
   - 대안: PDF.js 클라이언트 렌더(아래 §3-1).
2. **격리(★):** `docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit <!-- SPIKE: pids 상한(★256) --> --memory <!-- SPIKE: 메모리 상한(★1g) --> --cpus <!-- SPIKE: CPU 상한(★1) -->`, 비루트 사용자(고정 UID), `--tmpfs` 작업 디렉터리, 입력은 호스트 임시 디렉터리(0700)의 고정 파일명 `in.bin`(0600)을 읽기 전용 bind로만, 출력은 별도 디렉터리. 사용자 입력(파일명·MIME 문자열)은 인자·경로에 들어가지 않는다(`spawn` 인자 배열, `shell:false` — ADR-003과 같은 원칙). LibreOffice는 매크로 실행 금지(매크로 보안 최고 + 문서 매크로 비활성)·외부 링크·OLE 갱신 금지 설정을 이미지의 공유 설정 계층에 finalized로 굽고(문서·프로필이 덮어쓸 수 없음), 사용자 프로필은 읽기 전용 루트 대신 tmpfs에 매번 새로 만든다. 이미지는 태그가 아니라 **고정 digest**로 참조한다.
   - 근거: ADR-003의 「요청마다 자식 프로세스 + 인자 배열 + 0700 임시 디렉터리 + 시간·동시성 상한」 경계를 그대로 확장하고, 파서 취약점의 폭발 반경을 컨테이너(네트워크 0·쓰기 0·권한 0)로 줄인다.
   - 대안: 호스트 LibreOffice + `sandbox-exec`(§3-3).
3. **생성 시점(★):** 업로드 경로·지연은 그대로 두고 **최초 미리보기 요청 시(lazy) 변환 + 결과 캐시**. 모든 `GET /preview`는 즉시 응답하는 폴링 모델(캐시 200 · 작업 중 202 · 대기열 초과 503 `preview_busy`). 전역 변환 슬롯 1 + 대기열 ★2. 작업 생성(첫 요청 도착)부터의 전체 마감 <!-- SPIKE: p95 변환 시간 × 3 --> 초과 시 컨테이너 강제 종료(`docker kill`), 그 종료 상태를 메모리에만 ★10분 기억해 그동안의 재조회는 504 `preview_timeout`(재변환 0, DB 미저장).
   - 근거: 미리보기를 열지 않는 첨부(대부분의 봇 브리핑 문서)에 변환 비용 0. 업로드 경로 계약(TRD §6-1-1 (2))을 건드리지 않는다.
   - 대안: 업로드 직후 백그라운드 변환(첫 열람 지연 0, 대신 모든 문서에 변환 비용·저장량).
4. **저장(★):** 새 테이블 `attachment_previews`(상태·페이지 수·잘림 여부) + `attachment_preview_pages`(PNG `bytea`) — 원본 `attachment_blobs`처럼 바이트 분리(B10). 원본 바이트 삭제(보존 만료·메시지 삭제)와 같은 문장/트랜잭션에서 함께 삭제. 실패도 캐시(재변환 폭주 방지), 단 `preview_busy`·timeout은 캐시하지 않음. 마이그레이션 `0015`(현재 최대 `0014_message_reminders.sql`).
   - 근거: 단일 원장·백업 일관성(ADR-001 D-4 ★), 보존 규칙 재사용.
   - 대안: 디스크 캐시 디렉터리(백업·삭제 일관성이 깨짐).
5. **텍스트 계열(★):** 서버 변환 없음. 웹이 기존 다운로드 경로에서 바이트를 받아(Range로 앞부분만) 메모리에서만 렌더. txt·코드·json·xml·yaml·md = 고정폭 `<pre>` 텍스트(`textContent`만), csv = 표(행 ★500·열 ★50 상한, RFC 4180 자체 파서, 셀은 텍스트로만). 미리보기 상한 ★1 MiB(초과분은 잘라서 표시 + 「일부만 표시」).
   - 근거: 텍스트는 파서 위험이 낮고 서버 자원이 필요 없다. md를 원문 그대로 두면 렌더러 경로가 늘지 않는다.
   - 대안: md에 기존 메시지 렌더러(`apps/web/src/features/conversation/MessageBody.tsx` + `render.ts` `parseBody`, `innerHTML`·`dangerouslySetInnerHTML` 0건 확인) 재사용 — DECISIONS 질문으로 남김.
6. **HTML(★):** 전용 경로 `GET /api/attachments/{id}/render`가 `text/html; charset=utf-8`로 응답하고 응답 CSP = `sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'`(스크립트 0·외부 요청 0·opaque origin). iframe도 `sandbox=""`(allow-* 없음) + `referrerpolicy="no-referrer"`. 전역 `frame-ancestors 'none'`은 이 경로에서만 `'self'`로 대체(TRD §5-1 S6). 사람 세션만 — 봇 경로는 기존대로 `text/plain`.
   - 근거: 응답 CSP의 `sandbox`(문서 쪽)와 iframe `sandbox`(삽입 쪽) 이중 차단이라 둘 중 하나만 빠져도 스크립트가 돌지 않는다.
   - 대안: HTML도 서버에서 PNG로 렌더(LibreOffice HTML 필터) — 텍스트 선택 불가·레이아웃 왜곡.
7. **매크로:** `has_macros=true` 문서는 미리보기 화면에도 같은 「매크로 포함」 표지. 변환은 매크로를 실행하지 않는다(설정 + 네트워크 0 + 일회용 컨테이너, THREAT_MODEL TM-ATT-07 개정 제안).
8. **Hermes 플러그인·봇 계약 변경 없음.** 미리보기 라우트는 메인 리스너(사람 세션)에만 등록하고 봇 리스너(`/api/bot/v1/**`)에는 없다. 어댑터·Hermes 쪽 코드·설정 변경 0.

## 3. 검토한 대안

| 대안 | 장점 | 기각·보류 사유 |
|---|---|---|
| 3-1. **PDF.js 클라이언트 렌더**(Office·HWP는 서버가 PDF까지만) | 텍스트 선택·검색·확대 품질 우수, 서버는 PNG 래스터화 비용 0 | 신뢰할 수 없는 PDF를 사용자 브라우저의 같은 출처에서 파싱. 번들 +수백 KB(`frontend-bundle-budget` 검토 필요), worker·`'wasm-unsafe-eval'` 등 CSP 검토(TRD §5-1 S6). 보류 — 품질 요구가 생기면 재검토 |
| 3-2. **macOS `qlmanage` 썸네일** | 설치 0, 빠름 | 첫 페이지 썸네일 위주(전체 페이지 미리보기 불가), Quick Look 플러그인이 호스트 사용자 권한으로 파싱(격리 없음), 출력·동작이 OS 버전에 의존, HWP 미지원 |
| 3-3. **호스트 LibreOffice + `sandbox-exec`** | Docker 불필요, 기동 빠름 | `sandbox-exec`는 Apple이 사용 중단(deprecated) 표시한 도구라 프로파일 유지보수 위험, 네트워크·파일 차단을 프로파일로 직접 증명해야 함, LibreOffice 사용자 프로필이 호스트에 남음. 격리 강도가 컨테이너보다 약함 |
| 3-4. **외부 온라인 뷰어**(클라우드 문서 뷰어 등) | 변환 품질 | **부적합** — 첨부 바이트가 외부로 나감(외부 전송 0 원칙·개인 전용 전제 위반, ADR-003 기각 사유와 같음), 공개 URL 필요 |
| 3-5. 업로드 시 선변환 | 첫 열람 지연 0 | 모든 문서에 변환 비용·저장량, 업로드 경로 지연·실패 모드 증가. lazy + 캐시로 충분(1인 규모) |

## 4. 결과

- 새 실행 의존: Docker 데몬(공용 Postgres가 이미 컨테이너로 운영 중이라 호스트 의존 자체는 기존과 같음 — `tools/restore-drill.sh`의 `docker exec` 참고) + 변환 이미지 1개(LibreOffice·poppler·한글 글꼴, 고정 digest). 새 npm 의존성 0.
- Docker를 쓸 수 없으면(데몬 정지·이미지 없음) 미리보기만 `unavailable`(`conversion_failed`가 아니라 캐시하지 않는 503 `preview_unavailable`)로 꺼지고 다운로드는 그대로다 — ADR-003의 「파일이 없으면 기능만 꺼짐」과 같은 원칙.
- DB 증가: PNG 페이지(★20쪽 × ★긴 변 1600px)가 원본 보존 기간 동안 함께 남는다. 백업·복원 드릴 측정에 `attachment_preview_pages` 바이트 합을 추가한다(TRD §6-1-2 (7)).
- 단계 분할(ADR-002 §5-6 「한 단계에 서버 계약 축 1개」): S1 텍스트·CSV·HTML(축 = `/render` 라우트) → S2 서버 변환 파이프라인 + PDF(축 = `/preview` 계약·테이블) → S3 Office(축 = 변환 이미지에 LibreOffice 추가, API 불변) → S4 HWP(축 = HWP 필터, 스파이크 통과 시만). 세부 DEV_DESIGN 6-8.
- HWP·HWPX: LibreOffice 내장 HWP 필터의 HWP 5.x·HWPX 품질은 확인되지 않았다(추정: 구형 형식 위주). S4 스파이크가 실패하면 HWP·HWPX는 `unavailable/unsupported`로 다운로드만 유지한다(영환님 결정 그대로).

## 5. 위험

| 위험 | 완화 | 잔여 |
|---|---|---|
| 변환기(LibreOffice·poppler) 파서 취약점 | 일회용 컨테이너·네트워크 0·읽기 전용·권한 0·비루트·digest 고정 + 정기 이미지 갱신 | 컨테이너 탈출 취약점(커널·런타임)은 남음 — Docker Desktop VM 경계가 추가 완화 |
| 자원 고갈(zip bomb·페이지 폭탄·거대 이미지) | 슬롯 1·대기열 2·전체 마감·메모리/CPU/pids 상한·페이지 상한 ★20·해상도 ★1600px | timeout은 DB에 캐시하지 않으므로 메모리 기억(★10분)이 지나거나 서버가 재시작되면 같은 병적 파일이 다시 마감까지 슬롯을 점유(기억 기간 값은 DECISIONS) |
| 변환 결과(PNG)에 원본 민감정보가 별도 사본으로 남음 | 원본 바이트 삭제와 같은 문장/트랜잭션에서 삭제, 변환 저장 시 원본 생존 재확인 | 백업에는 보존 기간 동안 함께 남음(원본과 같은 수준) |
| HTML 렌더 경로의 CSP 우회·클릭재킹 | 응답 CSP sandbox + iframe sandbox 이중, `frame-ancestors 'self'`, 스크립트·외부 요청 0 | 사용자가 iframe 안 링크를 누르면 iframe이 외부 페이지로 이동(사용자 동작 한정) |
| Docker 데몬 의존(가용성) | 미리보기만 꺼지고 다운로드·메시지 경로 영향 0 | Docker Desktop 정지 시 미리보기 불가 |

## 6. 롤백

- 기능 플래그 ★`PREVIEW_ENABLED=false`(env)로 라우트는 남기되 항상 `unavailable` — 웹은 기존 다운로드 행만 표시.
- 코드 롤백 = 이전 서버·웹 코드. 마이그레이션 `0015`는 추가형이라 DB는 유지(이전 서버는 새 테이블을 읽지 않음). 저장된 미리보기를 지우려면 사람이 `TRUNCATE attachment_preview_pages, attachment_previews`(운영 DB 작업은 런북 절차, 사람 승인).
- 변환 이미지 제거는 `docker image rm <digest>`(사람).
- 이 ADR이 기각되면 §1-1의 주석 2줄(ADR-002 §5-7·TRD §6-1-1)과 제안 절(TRD §6-1-2·PRD FR-OPS-10·DEV_DESIGN 6-8·THREAT_MODEL §4-9-1)을 되돌린다.
